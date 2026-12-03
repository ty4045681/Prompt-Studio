import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_SKILLS, DEFAULT_STAGE1_INPUTS, DEFAULT_STAGE2_PROMPT } from "@/lib/presets";
import { SNAPSHOT_FIELD_DEFS, type WorkspaceAssetSnapshot } from "@/modules/version-control/domain/models";
import {
  clearSnapshotNormalizationCache,
  normalizeAssetSnapshot,
  normalizeConflictResolutions,
  normalizeSnapshotValue,
} from "@/modules/version-control/domain/snapshot-normalizer";

afterEach(() => {
  clearSnapshotNormalizationCache();
});

describe("snapshot-normalizer", () => {
  it("normalizes markdown with blank lines after headings, padded GFM tables, trailing newline, and intact {{var}} tokens", async () => {
    const raw = [
      "## 标题",
      "- 项目 {{fence_data}} 与 {{data_snapshot}}",
      "",
      "| 条件 | 结果 |",
      "|---|---|",
      "| A | B |",
    ].join("\n");

    const normalized = await normalizeSnapshotValue(raw, "markdown");
    expect(normalized).toContain("## 标题\n\n- 项目 {{fence_data}} 与 {{data_snapshot}}");
    expect(normalized).toContain("| 条件 | 结果 |\n| ---- | ---- |");
    expect(normalized.endsWith("\n")).toBe(true);

    // Idempotent
    const second = await normalizeSnapshotValue(normalized, "markdown");
    expect(second).toBe(normalized);
  });

  it("formats valid JSON with 2-space indentation and safely falls back on invalid JSON", async () => {
    const compact = '{"b":2,"a":[1,2]}';
    const normalized = await normalizeSnapshotValue(compact, "json");
    expect(normalized).toBe('{\n  "b": 2,\n  "a": [\n    1,\n    2\n  ]\n}');

    const invalid = '{"a": 1, broken\r\n';
    const fallback = await normalizeSnapshotValue(invalid, "json");
    expect(fallback).toBe('{"a": 1, broken\n');
  });

  it("normalizes full WorkspaceAssetSnapshot according to field languages and skills", async () => {
    const raw: WorkspaceAssetSnapshot = {
      stage1SystemPrompt: "## Sys\r\nLine 1",
      stage1UserPrompt: "### User\n{{fence_data}}",
      stage1FenceData: '{"x":1}',
      stage1DataSnapshot: '{"y":2}',
      stage1KnowledgeBase: "1. Rule A\n2. Rule B",
      stage1CandidateDomains: "- A\n- B",
      stage1OutputSchema: "Schema:\n\n```json\n{\"a\": 1}\n```",
      stage2SystemPrompt: "## S2 Sys\nBody",
      stage2UserPrompt: "### S2\n{{skill_doc}}",
      stage2OutputSchema: "S2 Schema",
      skills: {
        "测试.md": "# Skill\n- item",
      },
    };

    const normalized = await normalizeAssetSnapshot(raw);
    expect(normalized.stage1SystemPrompt).toBe("## Sys\n\nLine 1\n");
    expect(normalized.stage1UserPrompt).toBe("### User\n\n{{fence_data}}\n");
    expect(normalized.stage1FenceData).toBe('{\n  "x": 1\n}');
    expect(normalized.stage1DataSnapshot).toBe('{\n  "y": 2\n}');
    expect(normalized.skills["测试.md"]).toBe("# Skill\n\n- item\n");
    // Second pass is strictly identical
    expect(await normalizeAssetSnapshot(normalized)).toEqual(normalized);
  });

  it("normalizes custom conflict resolutions by target field/skill language and leaves ours/theirs/null untouched", async () => {
    const resolved = await normalizeConflictResolutions({
      "field:stage1SystemPrompt": { choice: "custom", customValue: "## Custom\nLine" },
      "field:stage1FenceData": { choice: "custom", customValue: '{"ok":true}' },
      "skill:充电规划域.md": { choice: "custom", customValue: "# Title\nContent" },
      "skill:已删除.md": { choice: "custom", customValue: null },
      "field:stage2UserPrompt": { choice: "ours" },
      "field:stage2OutputSchema": { choice: "theirs" },
    });

    expect(resolved?.["field:stage1SystemPrompt"]).toEqual({
      choice: "custom",
      customValue: "## Custom\n\nLine\n",
    });
    expect(resolved?.["field:stage1FenceData"]).toEqual({
      choice: "custom",
      customValue: '{\n  "ok": true\n}',
    });
    expect(resolved?.["skill:充电规划域.md"]).toEqual({
      choice: "custom",
      customValue: "# Title\n\nContent\n",
    });
    expect(resolved?.["skill:已删除.md"]).toEqual({ choice: "custom", customValue: null });
    expect(resolved?.["field:stage2UserPrompt"]).toEqual({ choice: "ours" });
    expect(resolved?.["field:stage2OutputSchema"]).toEqual({ choice: "theirs" });
  });

  it("enforces canonical baseline invariants on presets.ts and data/skills/*.md", async () => {
    const presetSnapshot: WorkspaceAssetSnapshot = {
      stage1SystemPrompt: DEFAULT_STAGE1_INPUTS.systemPrompt,
      stage1UserPrompt: DEFAULT_STAGE1_INPUTS.userPrompt,
      stage1FenceData: DEFAULT_STAGE1_INPUTS.fenceData,
      stage1DataSnapshot: DEFAULT_STAGE1_INPUTS.dataSnapshot,
      stage1KnowledgeBase: DEFAULT_STAGE1_INPUTS.knowledgeBase,
      stage1CandidateDomains: DEFAULT_STAGE1_INPUTS.candidateDomains,
      stage1OutputSchema: DEFAULT_STAGE1_INPUTS.outputSchema,
      stage2SystemPrompt: DEFAULT_STAGE2_PROMPT.systemPrompt,
      stage2UserPrompt: DEFAULT_STAGE2_PROMPT.userPrompt,
      stage2OutputSchema: DEFAULT_STAGE2_PROMPT.outputSchema,
      skills: Object.fromEntries(DEFAULT_SKILLS.map((s) => [`${s.name}.md`, s.content])),
    };

    expect(DEFAULT_STAGE1_INPUTS.outputSchema).toContain("```json");
    expect(DEFAULT_STAGE2_PROMPT.outputSchema).toContain("```json");

    for (const def of SNAPSHOT_FIELD_DEFS) {
      const normalized = await normalizeSnapshotValue(presetSnapshot[def.key], def.language);
      expect(presetSnapshot[def.key]).toBe(normalized);
    }

    for (const skill of DEFAULT_SKILLS) {
      const normalized = await normalizeSnapshotValue(skill.content, "markdown");
      expect(skill.content).toBe(normalized);

      const diskPath = path.join(process.cwd(), "data", "skills", `${skill.name}.md`);
      const diskContent = fs.readFileSync(diskPath, "utf8");
      expect(diskContent).toBe(skill.content);
    }
  });
});
