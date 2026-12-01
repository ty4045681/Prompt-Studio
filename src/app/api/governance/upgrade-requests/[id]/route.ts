import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { requireRequestContext } from "@/lib/server/request-context";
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
    const ctx = requireRequestContext(request, {
      touchActivity: true,
      requireRole: "main_maintainer",
    });
    const { id } = await context.params;
    const body = await parseJsonBody(request);
    const parsed = ReviewUpgradeSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(400, "VALIDATION_ERROR", "审批参数无效");
    }

    const container = getAppContainer();
    const req = container.governance.reviewUpgradeRequest({
      reviewerUserId: ctx.userId,
      requestId: decodeURIComponent(id),
      decision: parsed.data.decision,
      reviewNote: parsed.data.reviewNote,
    });
    const overview = container.governance.listMembersAndRequests(ctx.userId);
    return NextResponse.json({ ok: true, request: req, ...overview });
  } catch (err) {
    return handleRouteError(err);
  }
}
