import { NextResponse } from "next/server";
import { handleRouteError } from "@/lib/server/api-response";
import { requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const ctx = requireRequestContext(request, { touchActivity: false });
    const container = getAppContainer();
    await container.ensureReady();
    const user = container.identity.getUserById(ctx.userId)!;
    const pendingMainUpdates = container.notifications.getPendingPopupUpdates(ctx.userId);
    const notificationSummary = container.notifications.listNotifications(ctx.userId, 20);

    return NextResponse.json({
      ok: true,
      user: {
        id: user.id,
        displayName: user.displayName,
        role: user.role,
        sessionEpoch: user.sessionEpoch,
      },
      sessionId: ctx.sessionId,
      session: {
        id: ctx.sessionId,
        expiresAt: ctx.sessionExpiresAt,
      },
      idleTimeoutSeconds: container.identity.getIdleTimeoutSeconds(),
      pendingMainUpdates,
      unreadCount: notificationSummary.unreadCount,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
