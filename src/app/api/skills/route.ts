import { NextResponse } from "next/server";
import { z } from "zod";
import { MAX_SKILL_FILE_BYTES } from "@/lib/constants";
import { apiError, handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { assertHasSessionCookie, requireRequestContext } from "@/lib/server/request-context";
import { normalizeSkillFileName } from "@/lib/server/skill-repository";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

const CreateSkillJsonSchema = z.object({
  name: z.string().trim().min(1, "Skill 名称不能为空"),
  content: z.string(),
  overwrite: z.boolean().optional().default(false),
  branchName: z.string().trim().optional(),
});

function resolveTargetBranch(userId: string, explicit?: string | null): string {
  if (explicit && explicit.trim()) return explicit.trim();
  return getAppContainer().workspace.getActiveBranch(userId);
}

export async function GET(request: Request) {
  try {
    const ctx = requireRequestContext(request, { touchActivity: false });
    const url = new URL(request.url);
    const branchName = resolveTargetBranch(ctx.userId, url.searchParams.get("branch"));
    const skills = getAppContainer().vcs.listSkillsForBranch(ctx.userId, branchName);
    return NextResponse.json({ ok: true, skills, branchName });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    assertHasSessionCookie(request);
    const container = getAppContainer();
    const contentType = request.headers.get("content-type") ?? "";
    const url = new URL(request.url);

    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const overwrite = formData.get("overwrite") === "true";
      const branchField = formData.get("branchName");
      const files = formData
        .getAll("files")
        .filter((item): item is File => item instanceof File);

      if (files.length === 0) {
        return apiError(400, "NO_FILES", "请选择至少一个 .md 文件上传");
      }

      const filePayloads = await Promise.all(
        files.map(async (file) => ({
          name: file.name,
          size: file.size,
          text: file.size <= MAX_SKILL_FILE_BYTES ? await file.text() : "",
        })),
      );

      const ctx = requireRequestContext(request, { touchActivity: true });
      const branchName = resolveTargetBranch(
        ctx.userId,
        typeof branchField === "string" ? branchField : url.searchParams.get("branch"),
      );

      const uploaded: Array<{ name: string; fileName: string }> = [];
      const conflicts: string[] = [];
      const errors: Array<{ fileName: string; message: string }> = [];

      for (const file of filePayloads) {
        try {
          const { fileName } = normalizeSkillFileName(file.name);
          if (file.size > MAX_SKILL_FILE_BYTES) {
            errors.push({
              fileName: file.name,
              message: `文件体积超过 ${MAX_SKILL_FILE_BYTES / 1024} KB 上限`,
            });
            continue;
          }
          const existing = container.vcs.getSkillForBranch(
            ctx.userId,
            branchName,
            fileName,
          );
          if (existing && !overwrite) {
            conflicts.push(fileName);
            continue;
          }
          const saved = container.vcs.saveSkillForBranch(
            ctx.userId,
            branchName,
            fileName,
            file.text,
            ctx.sessionId,
          );
          uploaded.push({ name: saved.name, fileName: saved.fileName });
        } catch (err) {
          const errCode =
            err && typeof err === "object" && "code" in err
              ? (err as { code?: string }).code
              : undefined;
          if (
            errCode === "PROTECTED_BRANCH" ||
            errCode === "SESSION_EVICTED" ||
            errCode === "SESSION_EXPIRED" ||
            errCode === "AUTH_REQUIRED"
          ) {
            throw err;
          }
          errors.push({
            fileName: file.name,
            message: err instanceof Error ? err.message : "上传失败",
          });
        }
      }

      if (uploaded.length === 0 && conflicts.length === 0 && errors.length > 0) {
        return apiError(400, "INVALID_SKILL_UPLOAD", errors[0].message, {
          detail: errors.map((e) => `${e.fileName}: ${e.message}`).join("; "),
        });
      }

      const skills = container.vcs.listSkillsForBranch(ctx.userId, branchName);
      const branchView = container.vcs.getEffectiveBranchView(ctx.userId, branchName);
      return NextResponse.json({
        ok: true,
        uploaded,
        conflicts,
        errors,
        skills,
        branchView,
      });
    }

    const body = await parseJsonBody(request);
    const ctx = requireRequestContext(request, { touchActivity: true });
    const parsed = CreateSkillJsonSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        parsed.error.issues.map((i) => i.message).join("；"),
      );
    }

    const branchName = resolveTargetBranch(
      ctx.userId,
      parsed.data.branchName ?? url.searchParams.get("branch"),
    );
    const { fileName } = normalizeSkillFileName(parsed.data.name);
    const existing = container.vcs.getSkillForBranch(ctx.userId, branchName, fileName);
    if (existing && !parsed.data.overwrite) {
      return apiError(409, "SKILL_EXISTS", `同名文档 ${fileName} 已存在`);
    }

    const skill = container.vcs.saveSkillForBranch(
      ctx.userId,
      branchName,
      fileName,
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
