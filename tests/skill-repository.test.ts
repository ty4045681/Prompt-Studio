import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FileSkillRepository, SkillValidationError } from "@/lib/server/skill-repository";

describe("skill-repository", () => {
  let tmpDir: string;
  let repo: FileSkillRepository;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "skills-test-"));
    repo = new FileSkillRepository(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("rejects traversal, subdirectories, non-.md files, control chars, and oversized content", async () => {
    await expect(repo.save("default", "../secret.md", "# bad")).rejects.toThrow(
      SkillValidationError,
    );
    await expect(repo.save("default", "sub/file.md", "# bad")).rejects.toThrow(
      SkillValidationError,
    );
    await expect(repo.save("default", "sub\\file.md", "# bad")).rejects.toThrow(
      SkillValidationError,
    );
    await expect(repo.save("default", "notes.txt", "text")).rejects.toThrow(
      SkillValidationError,
    );
    await expect(repo.save("default", "bad\u0000name.md", "# bad")).rejects.toThrow(
      SkillValidationError,
    );
    const huge = "a".repeat(524_289);
    await expect(repo.save("default", "huge.md", huge)).rejects.toThrow(
      SkillValidationError,
    );
  });

  it("supports save, list, get, delete and domain matching rules", async () => {
    await repo.save("default", "充电规划域.md", "# 充电规则");
    await repo.save("default", "RouteGuard.md", "# English Skill");

    const list = await repo.list("default");
    expect(list.map((s) => s.fileName).sort()).toEqual(["RouteGuard.md", "充电规划域.md"]);

    const exact = await repo.matchByDomain("default", "充电规划域");
    expect(exact.matched).toBe(true);
    expect(exact.skill?.fileName).toBe("充电规划域.md");

    const withExtAndSpaces = await repo.matchByDomain("default", "  充电规划域.md  ");
    expect(withExtAndSpaces.matched).toBe(true);

    const caseInsensitive = await repo.matchByDomain("default", "routeguard");
    expect(caseInsensitive.matched).toBe(true);
    expect(caseInsensitive.skill?.fileName).toBe("RouteGuard.md");

    const miss = await repo.matchByDomain("default", "未知决策域");
    expect(miss.matched).toBe(false);
    expect(miss.skill).toBeNull();

    await repo.delete("default", "RouteGuard.md");
    const afterDelete = await repo.list("default");
    expect(afterDelete).toHaveLength(1);
  });

  it("seeds defaults only when missing and preserves existing user edits", async () => {
    await repo.save("default", "充电规划域.md", "# 用户自定义版本");
    await repo.seedDefaults("default");

    const custom = await repo.get("default", "充电规划域.md");
    expect(custom?.content).toBe("# 用户自定义版本");

    const all = await repo.list("default");
    expect(all).toHaveLength(4);
  });
});
