import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { assertHasSessionCookie, requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

const UpgradeRequestSchema = z.object({
  reason: z.string(),
});

export async function POST(request: Request) {
  try {
    assertHasSessionCookie(request);
    const body = await parseJsonBody(request);
    const parsed = UpgradeRequestSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(400, "VALIDATION_ERROR", "请填写有效的升级申请理由");
    }
    const ctx = requireRequestContext(request, { touchActivity: true });

    const container = getAppContainer();
    const req = container.governance.submitUpgradeRequest({
      userId: ctx.userId,
      sessionId: ctx.sessionId,
      reason: parsed.data.reason,
    });
    const overview = container.governance.listMembersAndRequests(ctx.userId);
    return NextResponse.json({ ok: true, request: req, ...overview });
  } catch (err) {
    return handleRouteError(err);
  }
}
