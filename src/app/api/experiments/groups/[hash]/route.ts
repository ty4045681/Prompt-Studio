import { NextResponse } from "next/server";
import { apiError } from "@/lib/server/api-response";
import { getExperimentRepository } from "@/lib/server/experiment-repository";
import { resolveRequestContext } from "@/lib/server/request-context";
import { RenameGroupRequestSchema } from "@/types/studio";

export const runtime = "nodejs";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ hash: string }> },
) {
  const ctx = resolveRequestContext(request);
  const { hash } = await context.params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(400, "INVALID_JSON", "请求体必须是合法 JSON");
  }

  const parsed = RenameGroupRequestSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues.map((i) => i.message).join("；"),
    );
  }

  const repo = getExperimentRepository();
  const updated = await repo.renameGroup(ctx.tenantId, hash, parsed.data.title);
  if (!updated) {
    return apiError(404, "GROUP_NOT_FOUND", "未找到对应的对比组");
  }

  const groups = await repo.listGroups(ctx.tenantId);
  return NextResponse.json({ ok: true, groups });
}
