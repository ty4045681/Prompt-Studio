import { NextResponse } from "next/server";
import { apiError, handleRouteError } from "@/lib/server/api-response";
import { requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = requireRequestContext(request, { touchActivity: true });
    const { id } = await context.params;
    const url = new URL(request.url);
    const scope = (url.searchParams.get("scope") as "mine" | "branch" | "team") || "mine";
    const branchName = url.searchParams.get("branch") ?? undefined;

    const container = getAppContainer();
    const deleted = await container.experiments.deleteRun(ctx.tenantId, id, {
      userId: ctx.userId,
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
