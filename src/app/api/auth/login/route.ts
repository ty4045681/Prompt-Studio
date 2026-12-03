import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { buildSessionCookieHeader } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

const LoginSchema = z.object({
  username: z.string(),
});

export async function POST(request: Request) {
  try {
    const body = await parseJsonBody(request);
    const parsed = LoginSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(400, "VALIDATION_ERROR", "请输入有效的用户名");
    }

    const container = getAppContainer();
    await container.ensureReady();
    const res = container.identity.login({
      username: parsed.data.username,
      userAgent: request.headers.get("user-agent"),
      onUserProvisionInTx: (ctx) => container.provisionUserInTx(ctx),
    });

    const pendingMainUpdates = container.notifications.getPendingPopupUpdates(
      res.user.id,
    );

    const response = NextResponse.json({
      ok: true,
      user: {
        id: res.user.id,
        displayName: res.user.displayName,
        role: res.user.role,
        sessionEpoch: res.user.sessionEpoch,
      },
      session: {
        id: res.session.id,
        deviceLabel: res.session.deviceLabel,
        expiresAt: res.session.expiresAt,
      },
      isNewUser: res.isNewUser,
      evictedSessionCount: res.evictedSessionCount,
      pendingMainUpdates,
    });

    response.headers.set("Set-Cookie", buildSessionCookieHeader(res.rawToken));
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}
