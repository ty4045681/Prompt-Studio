import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { assertHasSessionCookie, requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

const ReviewUpgradeSchema = z.object({
  decision: z.enum(["approved", "rejected"]),
  reviewNote: z.string().max(240).optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertHasSessionCookie(request);
    const { id } = await context.params;
    let requestId: string;
    try {
      requestId = decodeURIComponent(id);
    } catch {
      return apiError(400, "VALIDATION_ERROR", "申请 ID 编码无效");
    }
    const body = await parseJsonBody(request);
    const parsed = ReviewUpgradeSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(400, "VALIDATION_ERROR", "审批参数无效");
    }
    const ctx = requireRequestContext(request, {
      touchActivity: true,
      requireRole: "main_maintainer",
    });

    const container = getAppContainer();
    const req = container.governance.reviewUpgradeRequest({
      reviewerUserId: ctx.userId,
      sessionId: ctx.sessionId,
      requestId,
      decision: parsed.data.decision,
      reviewNote: parsed.data.reviewNote,
    });
    const overview = container.governance.listMembersAndRequests(ctx.userId);
    return NextResponse.json({ ok: true, request: req, ...overview });
  } catch (err) {
    return handleRouteError(err);
  }
}
