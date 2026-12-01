import { NextResponse } from "next/server";
import { z } from "zod";
import { MAX_SKILL_FILE_BYTES } from "@/lib/constants";
import { apiError } from "@/lib/server/api-response";
import { resolveRequestContext } from "@/lib/server/request-context";
import {
  SkillValidationError,
  getSkillRepository,
  normalizeSkillFileName,
} from "@/lib/server/skill-repository";

export const runtime = "nodejs";

const CreateSkillJsonSchema = z.object({
  name: z.string().trim().min(1, "Skill 名称不能为空"),
  content: z.string(),
  overwrite: z.boolean().optional().default(false),
});

export async function GET(request: Request) {
  const ctx = resolveRequestContext(request);
  const repo = getSkillRepository();
  await repo.seedDefaults(ctx.tenantId);
  const skills = await repo.list(ctx.tenantId);
  return NextResponse.json({ ok: true, skills });
}

export async function POST(request: Request) {
  const ctx = resolveRequestContext(request);
  const repo = getSkillRepository();
  const contentType = request.headers.get("content-type") ?? "";

  try {
    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const overwrite = formData.get("overwrite") === "true";
      const files = formData
        .getAll("files")
        .filter((item): item is File => item instanceof File);

      if (files.length === 0) {
        return apiError(400, "NO_FILES", "请选择至少一个 .md 文件上传");
      }

      const uploaded: Array<{ name: string; fileName: string }> = [];
      const conflicts: string[] = [];
      const errors: Array<{ fileName: string; message: string }> = [];

      for (const file of files) {
        try {
          const { fileName } = normalizeSkillFileName(file.name);
          if (file.size > MAX_SKILL_FILE_BYTES) {
            errors.push({
              fileName: file.name,
              message: `文件体积超过 ${MAX_SKILL_FILE_BYTES / 1024} KB 上限`,
            });
            continue;
          }
          const existing = await repo.get(ctx.tenantId, fileName);
          if (existing && !overwrite) {
            conflicts.push(fileName);
            continue;
          }
          const text = await file.text();
          const saved = await repo.save(ctx.tenantId, fileName, text);
          uploaded.push({ name: saved.name, fileName: saved.fileName });
        } catch (err) {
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

      const skills = await repo.list(ctx.tenantId);
      return NextResponse.json({
        ok: true,
        uploaded,
        conflicts,
        errors,
        skills,
      });
    }

    const body = await request.json();
    const parsed = CreateSkillJsonSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        parsed.error.issues.map((i) => i.message).join("；"),
      );
    }

    const { fileName } = normalizeSkillFileName(parsed.data.name);
    const existing = await repo.get(ctx.tenantId, fileName);
    if (existing && !parsed.data.overwrite) {
      return apiError(409, "SKILL_EXISTS", `同名文档 ${fileName} 已存在`);
    }

    const skill = await repo.save(ctx.tenantId, fileName, parsed.data.content);
    const skills = await repo.list(ctx.tenantId);
    return NextResponse.json({ ok: true, skill, skills });
  } catch (err) {
    if (err instanceof SkillValidationError) {
      return apiError(err.status, err.code, err.message);
    }
    return apiError(
      500,
      "INTERNAL_ERROR",
      err instanceof Error ? err.message : "保存 Skill 文档失败",
    );
  }
}
