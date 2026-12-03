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
    const bootstrap = container.workspace.getBootstrapPayload(ctx.userId);
    const pendingMainUpdates = container.notifications.getPendingPopupUpdates(ctx.userId);
    const notifications = container.notifications.listNotifications(ctx.userId, 40);
    const mergeRequests = container.vcs.listMergeRequests();
    const groups = await container.experiments.listGroups(ctx.tenantId, {
      scope: bootstrap.workspaceState.comparisonUi.scope,
      userId: ctx.userId,
      branchName: bootstrap.workspaceState.activeBranch,
    });
    const user = container.identity.getUserById(ctx.userId)!;

    return NextResponse.json({
      ok: true,
      user: {
        id: user.id,
        displayName: user.displayName,
        role: user.role,
        sessionEpoch: user.sessionEpoch,
      },
      session: {
        id: ctx.sessionId,
        expiresAt: ctx.sessionExpiresAt,
      },
      idleTimeoutSeconds: container.identity.getIdleTimeoutSeconds(),
      ...bootstrap,
      pendingMainUpdates,
      notifications: notifications.notifications,
      unreadCount: notifications.unreadCount,
      notificationCursor: notifications.cursor,
      mergeRequests,
      groups,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
