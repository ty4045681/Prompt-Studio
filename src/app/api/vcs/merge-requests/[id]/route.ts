import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { assertHasSessionCookie, requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

const PatchMergeRequestSchema = z
  .object({
    action: z.literal("close").optional(),
    status: z.literal("closed").optional(),
    reviewNote: z.string().max(400).optional(),
  })
  .refine((data) => data.action === "close" || data.status === "closed", {
    message: "仅支持关闭合并请求（action: 'close' 或 status: 'closed'）",
  });

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertHasSessionCookie(request);
    const { id } = await context.params;
    let mergeRequestId: string;
    try {
      mergeRequestId = decodeURIComponent(id);
    } catch {
      return apiError(400, "VALIDATION_ERROR", "合并请求 ID 编码无效");
    }
    const body = await parseJsonBody(request);
    const parsed = PatchMergeRequestSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        parsed.error.issues.map((i) => i.message).join("；") || "合并请求参数无效",
      );
    }
    const ctx = requireRequestContext(request, { touchActivity: true });
    const container = getAppContainer();
    const mergeRequest = container.vcs.closeMergeRequest({
      userId: ctx.userId,
      sessionId: ctx.sessionId,
      mergeRequestId,
      reviewNote: parsed.data.reviewNote,
    });
    return NextResponse.json({
      ok: true,
      mergeRequest,
      mergeRequests: container.vcs.listMergeRequests(),
      branches: container.vcs.listBranches(ctx.userId),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
