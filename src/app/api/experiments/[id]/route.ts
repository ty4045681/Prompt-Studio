import { NextResponse } from "next/server";
import { apiError } from "@/lib/server/api-response";
import { getExperimentRepository } from "@/lib/server/experiment-repository";
import { resolveRequestContext } from "@/lib/server/request-context";

export const runtime = "nodejs";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const ctx = resolveRequestContext(request);
  const { id } = await context.params;

  const repo = getExperimentRepository();
  const deleted = await repo.deleteRun(ctx.tenantId, id);
  if (!deleted) {
    return apiError(404, "RUN_NOT_FOUND", "未找到该实验运行记录");
  }

  const groups = await repo.listGroups(ctx.tenantId);
  return NextResponse.json({ ok: true, groups });
}
