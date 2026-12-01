import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { assertHasSessionCookie, requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

const UpdateSkillSchema = z.object({
  content: z.string(),
  branchName: z.string().trim().optional(),
});

function resolveTargetBranch(userId: string, explicit?: string | null): string {
  if (explicit && explicit.trim()) return explicit.trim();
  return getAppContainer().workspace.getActiveBranch(userId);
}

function decodeSkillName(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

export async function GET(
  request: Request,
  context: { params: Promise<{ name: string }> },
) {
  try {
    const ctx = requireRequestContext(request, { touchActivity: false });
    const { name } = await context.params;
    const decoded = decodeSkillName(name);
    if (decoded === null) {
      return apiError(400, "VALIDATION_ERROR", "Skill 文档名称编码无效");
    }
    const url = new URL(request.url);
    const branchName = resolveTargetBranch(ctx.userId, url.searchParams.get("branch"));

    const skill = getAppContainer().vcs.getSkillForBranch(ctx.userId, branchName, decoded);
    if (!skill) {
      return apiError(404, "SKILL_NOT_FOUND", `未找到 Skill 文档：${decoded}`);
    }
    return NextResponse.json({ ok: true, skill });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ name: string }> },
) {
  try {
    assertHasSessionCookie(request);
    const { name } = await context.params;
    const decoded = decodeSkillName(name);
    if (decoded === null) {
      return apiError(400, "VALIDATION_ERROR", "Skill 文档名称编码无效");
    }
    const url = new URL(request.url);

    const body = await parseJsonBody(request);
    const ctx = requireRequestContext(request, { touchActivity: true });
    const parsed = UpdateSkillSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(400, "VALIDATION_ERROR", "缺少有效的文档内容");
    }

    const branchName = resolveTargetBranch(
      ctx.userId,
      parsed.data.branchName ?? url.searchParams.get("branch"),
    );
    const container = getAppContainer();
    const skill = container.vcs.saveSkillForBranch(
      ctx.userId,
      branchName,
      decoded,
      parsed.data.content,
      ctx.sessionId,
    );
    const skills = container.vcs.listSkillsForBranch(ctx.userId, branchName);
    const branchView = container.vcs.getEffectiveBranchView(ctx.userId, branchName);
    return NextResponse.json({ ok: true, skill, skills, branchView });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ name: string }> },
) {
  try {
    assertHasSessionCookie(request);
    const { name } = await context.params;
    const decoded = decodeSkillName(name);
    if (decoded === null) {
      return apiError(400, "VALIDATION_ERROR", "Skill 文档名称编码无效");
    }
    const ctx = requireRequestContext(request, { touchActivity: true });
    const url = new URL(request.url);
    const branchName = resolveTargetBranch(ctx.userId, url.searchParams.get("branch"));

    const container = getAppContainer();
    const removed = container.vcs.deleteSkillForBranch(
      ctx.userId,
      branchName,
      decoded,
      ctx.sessionId,
    );
    if (!removed) {
      return apiError(404, "SKILL_NOT_FOUND", `未找到 Skill 文档：${decoded}`);
    }
    const skills = container.vcs.listSkillsForBranch(ctx.userId, branchName);
    const branchView = container.vcs.getEffectiveBranchView(ctx.userId, branchName);
    return NextResponse.json({ ok: true, skills, branchView });
  } catch (err) {
    return handleRouteError(err);
  }
}
