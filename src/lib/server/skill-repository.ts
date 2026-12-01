import fs from "node:fs";
import path from "node:path";
import { MAX_SKILL_FILE_BYTES } from "@/lib/constants";
import { DEFAULT_SKILLS } from "@/lib/presets";
import type { SkillDocument, SkillMatchResult, SkillMeta } from "@/types/studio";

export class SkillValidationError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = "SkillValidationError";
    this.code = code;
    this.status = status;
  }
}

export interface SkillRepository {
  list(tenantId: string): Promise<SkillMeta[]>;
  get(tenantId: string, fileNameOrName: string): Promise<SkillDocument | null>;
  save(tenantId: string, fileNameOrName: string, content: string): Promise<SkillDocument>;
  delete(tenantId: string, fileNameOrName: string): Promise<boolean>;
  matchByDomain(tenantId: string, domain: string): Promise<SkillMatchResult>;
  seedDefaults(tenantId: string): Promise<void>;
}

export function normalizeSkillFileName(rawName: string): { name: string; fileName: string } {
  const trimmed = rawName.trim();
  if (!trimmed) {
    throw new SkillValidationError("INVALID_SKILL_NAME", "Skill 文件名不能为空");
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new SkillValidationError("INVALID_SKILL_NAME", "文件名包含非法控制字符");
  }
  if (trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes("..")) {
    throw new SkillValidationError("INVALID_SKILL_NAME", "文件名禁止包含路径分隔符或 ..");
  }

  const lower = trimmed.toLowerCase();
  // Reject explicit non-.md extensions when user provides an extension
  if (trimmed.includes(".") && !lower.endsWith(".md")) {
    throw new SkillValidationError("INVALID_SKILL_TYPE", "Skill 文档仅支持 .md 格式");
  }

  const fileName = lower.endsWith(".md") ? `${trimmed.slice(0, -3)}.md` : `${trimmed}.md`;
  const name = fileName.slice(0, -3);
  if (!name.trim()) {
    throw new SkillValidationError("INVALID_SKILL_NAME", "Skill 名称不能为空");
  }

  return { name, fileName };
}

export class FileSkillRepository implements SkillRepository {
  private readonly baseDir: string;

  constructor(baseDir = path.join(process.cwd(), "data", "skills")) {
    this.baseDir = path.resolve(baseDir);
  }

  private resolveTenantDir(tenantId: string): string {
    const safeTenant = tenantId.replace(/[^a-zA-Z0-9_-]/g, "") || "default";
    const dir = safeTenant === "default" ? this.baseDir : path.join(this.baseDir, safeTenant);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private resolveSafePath(tenantId: string, fileName: string): string {
    const dir = this.resolveTenantDir(tenantId);
    const target = path.resolve(dir, fileName);
    if (!target.startsWith(`${dir}${path.sep}`)) {
      throw new SkillValidationError("INVALID_SKILL_NAME", "非法文件路径");
    }
    return target;
  }

  async list(tenantId: string): Promise<SkillMeta[]> {
    const dir = this.resolveTenantDir(tenantId);
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const items: SkillMeta[] = [];

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".md")) continue;
      const fullPath = path.join(dir, entry.name);
      const stat = fs.statSync(fullPath);
      items.push({
        name: entry.name.slice(0, -3),
        fileName: entry.name,
        sizeBytes: stat.size,
        updatedAt: stat.mtime.toISOString(),
      });
    }

    return items.sort((a, b) => a.fileName.localeCompare(b.fileName, "zh-CN"));
  }

  async get(tenantId: string, fileNameOrName: string): Promise<SkillDocument | null> {
    const { name, fileName } = normalizeSkillFileName(fileNameOrName);
    const fullPath = this.resolveSafePath(tenantId, fileName);
    if (!fs.existsSync(fullPath)) return null;

    const stat = fs.statSync(fullPath);
    const content = fs.readFileSync(fullPath, "utf8");
    return {
      name,
      fileName,
      sizeBytes: stat.size,
      updatedAt: stat.mtime.toISOString(),
      content,
    };
  }

  async save(
    tenantId: string,
    fileNameOrName: string,
    content: string,
  ): Promise<SkillDocument> {
    const { name, fileName } = normalizeSkillFileName(fileNameOrName);
    const byteLength = Buffer.byteLength(content, "utf8");
    if (byteLength > MAX_SKILL_FILE_BYTES) {
      throw new SkillValidationError(
        "SKILL_TOO_LARGE",
        `Skill 文档体积超过上限（最大 ${MAX_SKILL_FILE_BYTES / 1024} KB）`,
      );
    }

    const fullPath = this.resolveSafePath(tenantId, fileName);
    fs.writeFileSync(fullPath, content, "utf8");
    const stat = fs.statSync(fullPath);

    return {
      name,
      fileName,
      sizeBytes: stat.size,
      updatedAt: stat.mtime.toISOString(),
      content,
    };
  }

  async delete(tenantId: string, fileNameOrName: string): Promise<boolean> {
    const { fileName } = normalizeSkillFileName(fileNameOrName);
    const fullPath = this.resolveSafePath(tenantId, fileName);
    if (!fs.existsSync(fullPath)) return false;
    fs.unlinkSync(fullPath);
    return true;
  }

  async matchByDomain(tenantId: string, domain: string): Promise<SkillMatchResult> {
    const trimmed = domain.trim();
    const normalizedName = trimmed.toLowerCase().endsWith(".md")
      ? trimmed.slice(0, -3).trim()
      : trimmed;

    if (!normalizedName) {
      return { domain, normalizedName: "", matched: false, skill: null };
    }

    const skills = await this.list(tenantId);
    const exact = skills.find((s) => s.name === normalizedName);
    const chosen =
      exact ??
      skills.find((s) => s.name.toLowerCase() === normalizedName.toLowerCase());

    if (!chosen) {
      return { domain, normalizedName, matched: false, skill: null };
    }

    const doc = await this.get(tenantId, chosen.fileName);
    return {
      domain,
      normalizedName,
      matched: Boolean(doc),
      skill: doc,
    };
  }

  async seedDefaults(tenantId: string): Promise<void> {
    const dir = this.resolveTenantDir(tenantId);
    for (const preset of DEFAULT_SKILLS) {
      const { fileName } = normalizeSkillFileName(preset.name);
      const target = path.join(dir, fileName);
      if (!fs.existsSync(target)) {
        fs.writeFileSync(target, preset.content, "utf8");
      }
    }
  }
}

let sharedSkillRepo: FileSkillRepository | null = null;

export function getSkillRepository(): FileSkillRepository {
  if (!sharedSkillRepo) {
    sharedSkillRepo = new FileSkillRepository();
  }
  return sharedSkillRepo;
}
