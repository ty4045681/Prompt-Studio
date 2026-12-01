import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { assertHasSessionCookie, requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

const RolePatchSchema = z.object({
  role: z.enum(["branch_editor", "main_maintainer"]),
  note: z.string().max(240).optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ userId: string }> },
) {
  try {
    assertHasSessionCookie(request);
    const { userId } = await context.params;
    let targetUserId: string;
    try {
      targetUserId = decodeURIComponent(userId);
    } catch {
      return apiError(400, "VALIDATION_ERROR", "成员 ID 编码无效");
    }
    const body = await parseJsonBody(request);
    const parsed = RolePatchSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(400, "VALIDATION_ERROR", "权限参数无效");
    }
    const ctx = requireRequestContext(request, {
      touchActivity: true,
      requireRole: "main_maintainer",
    });

    const container = getAppContainer();
    const updated = container.governance.setMemberRole({
      actorUserId: ctx.userId,
      sessionId: ctx.sessionId,
      targetUserId,
      newRole: parsed.data.role,
      note: parsed.data.note,
    });
    const overview = container.governance.listMembersAndRequests(ctx.userId);
    return NextResponse.json({ ok: true, updated, ...overview });
  } catch (err) {
    return handleRouteError(err);
  }
}
