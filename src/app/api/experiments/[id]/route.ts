import { NextResponse } from "next/server";
import { apiError, handleRouteError } from "@/lib/server/api-response";
import { assertHasSessionCookie, requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertHasSessionCookie(request);
    const { id } = await context.params;
    let decodedId: string;
    try {
      decodedId = decodeURIComponent(id);
    } catch {
      return apiError(400, "VALIDATION_ERROR", "记录 ID 编码无效");
    }
    const ctx = requireRequestContext(request, { touchActivity: true });
    const url = new URL(request.url);
    const scope = (url.searchParams.get("scope") as "mine" | "branch" | "team") || "mine";
    const branchName = url.searchParams.get("branch") ?? undefined;

    const container = getAppContainer();
    const deleted = await container.experiments.deleteRun(ctx.tenantId, decodedId, {
      userId: ctx.userId,
      sessionId: ctx.sessionId,
      role: ctx.role,
    });
    if (!deleted) {
      return apiError(404, "RUN_NOT_FOUND", "未找到该实验运行记录");
    }

    const groups = await container.experiments.listGroups(ctx.tenantId, {
      scope,
      userId: ctx.userId,
      branchName,
    });
    return NextResponse.json({ ok: true, groups });
  } catch (err) {
    return handleRouteError(err);
  }
}
