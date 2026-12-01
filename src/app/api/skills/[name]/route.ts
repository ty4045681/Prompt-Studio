import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/server/api-response";
import { resolveRequestContext } from "@/lib/server/request-context";
import { SkillValidationError, getSkillRepository } from "@/lib/server/skill-repository";

export const runtime = "nodejs";

const UpdateSkillSchema = z.object({
  content: z.string(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ name: string }> },
) {
  const ctx = resolveRequestContext(request);
  const { name } = await context.params;
  const decoded = decodeURIComponent(name);

  try {
    const skill = await getSkillRepository().get(ctx.tenantId, decoded);
    if (!skill) {
      return apiError(404, "SKILL_NOT_FOUND", `未找到 Skill 文档：${decoded}`);
    }
    return NextResponse.json({ ok: true, skill });
  } catch (err) {
    if (err instanceof SkillValidationError) {
      return apiError(err.status, err.code, err.message);
    }
    return apiError(500, "INTERNAL_ERROR", "读取 Skill 文档失败");
  }
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ name: string }> },
) {
  const ctx = resolveRequestContext(request);
  const { name } = await context.params;
  const decoded = decodeURIComponent(name);

  try {
    const body = await request.json();
    const parsed = UpdateSkillSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(400, "VALIDATION_ERROR", "缺少有效的文档内容");
    }

    const repo = getSkillRepository();
    const skill = await repo.save(ctx.tenantId, decoded, parsed.data.content);
    const skills = await repo.list(ctx.tenantId);
    return NextResponse.json({ ok: true, skill, skills });
  } catch (err) {
    if (err instanceof SkillValidationError) {
      return apiError(err.status, err.code, err.message);
    }
    return apiError(500, "INTERNAL_ERROR", "更新 Skill 文档失败");
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ name: string }> },
) {
  const ctx = resolveRequestContext(request);
  const { name } = await context.params;
  const decoded = decodeURIComponent(name);

  try {
    const repo = getSkillRepository();
    const removed = await repo.delete(ctx.tenantId, decoded);
    if (!removed) {
      return apiError(404, "SKILL_NOT_FOUND", `未找到 Skill 文档：${decoded}`);
    }
    const skills = await repo.list(ctx.tenantId);
    return NextResponse.json({ ok: true, skills });
  } catch (err) {
    if (err instanceof SkillValidationError) {
      return apiError(err.status, err.code, err.message);
    }
    return apiError(500, "INTERNAL_ERROR", "删除 Skill 文档失败");
  }
}
