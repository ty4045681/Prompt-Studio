import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function readStudioComponent(fileName: string): string {
  return readFileSync(
    path.resolve(process.cwd(), "src/components/studio", fileName),
    "utf8",
  );
}

describe("editor integration contract across all 16 studio surfaces", () => {
  it("wires PromptEditorCard with variables, accent, toolbarMode, and title for System & User prompts", () => {
    const src = readStudioComponent("prompt-editor-card.tsx");
    const matches = src.match(/<CodeEditor\b/g) ?? [];
    expect(matches).toHaveLength(2);
    expect(src).toContain('toolbarMode="compact"');
    expect(src).toContain('toolbarMode="full"');
    expect(src).toContain("variables={variables}");
    expect(src).toContain("accent={accent}");
    expect(src).toContain('title="System Prompt"');
    expect(src).toContain('title="User Prompt"');
  });

  it("removes duplicate external JSON format buttons in Stage1Panel and configures all 5 CodeEditors", () => {
    const src = readStudioComponent("stage1-panel.tsx");
    const matches = src.match(/<CodeEditor\b/g) ?? [];
    expect(matches).toHaveLength(5);
    expect(src).not.toContain("tryFormatJson");
    expect(src).not.toContain("formatField(");
    expect(src).not.toContain("jsonFormatWarn");
    expect(src).toContain('title="Stage 1 围栏数据"');
    expect(src).toContain('title="Stage 1 真实数据快照"');
    expect(src).toContain('title="官方标准知识库"');
    expect(src).toContain('title="决策域候选集"');
    expect(src).toContain('title="Stage 1 输出格式规范"');
    expect(src).toContain('toolbarMode="compact"');
    expect(src).toContain('data-tour="stage1-inputs"');
    expect(src).toContain('data-tour="stage1-actions"');
  });

  it("removes duplicate external JSON format buttons in Stage2Panel while preserving sync switches and all 5 CodeEditors", () => {
    const src = readStudioComponent("stage2-panel.tsx");
    const matches = src.match(/<CodeEditor\b/g) ?? [];
    expect(matches).toHaveLength(5);
    expect(src).not.toContain("formatJsonField");
    expect(src).not.toContain("jsonWarn");
    expect(src).toContain("同步 Stage 1");
    expect(src).toContain("在 Skill 库编辑");
    expect(src).toContain('title="命中 Skill 文档"');
    expect(src).toContain('title="Stage 2 围栏数据"');
    expect(src).toContain('title="Stage 2 真实数据快照"');
    expect(src).toContain('title="Stage 1 思考过程"');
    expect(src).toContain('title="Stage 2 输出结构规范"');
    expect(src).toContain('data-tour="stage2-header"');
    expect(src).toContain('data-tour="stage2-bridge"');
  });

  it("wires SkillLibrarySheet and ConflictResolverDialog cleanly with titles and compact conflict mode", () => {
    const skillSrc = readStudioComponent("skill-library-sheet.tsx");
    expect(skillSrc.match(/<CodeEditor\b/g) ?? []).toHaveLength(1);
    expect(skillSrc).toContain("title={activeDoc.fileName}");

    const conflictSrc = readStudioComponent("conflict-resolver-dialog.tsx");
    expect(conflictSrc.match(/<CodeEditor\b/g) ?? []).toHaveLength(1);
    expect(conflictSrc).toContain('toolbarMode="compact"');
    expect(conflictSrc).toContain("title={`融合结果 · ${active.label}`}");
  });
});
