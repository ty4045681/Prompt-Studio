import { readFileSync } from "node:fs";
import path from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CodeEditor } from "@/components/editor/code-editor";
import { MarkdownPreview } from "@/components/editor/markdown-preview";

function readComponent(group: "studio" | "editor", fileName: string): string {
  return readFileSync(
    path.resolve(process.cwd(), "src/components", group, fileName),
    "utf8",
  );
}

describe("editor integration contract across all 16 studio surfaces", () => {
  it("wires PromptEditorCard with variables, accent, toolbarMode='full', and title for both System & User prompts", () => {
    const src = readComponent("studio", "prompt-editor-card.tsx");
    const matches = src.match(/<CodeEditor\b/g) ?? [];
    expect(matches).toHaveLength(2);
    expect(src).not.toContain('toolbarMode="compact"');
    expect(src.match(/toolbarMode="full"/g) ?? []).toHaveLength(2);
    expect(src).toContain("variables={variables}");
    expect(src).toContain("accent={accent}");
    expect(src).toContain('title="System Prompt"');
    expect(src).toContain('title="User Prompt"');
  });

  it("includes Heading1 (cmd: 'h1') in EditorToolbar", () => {
    const src = readComponent("editor", "editor-toolbar.tsx");
    expect(src).toContain("Heading1");
    expect(src).toContain('cmd: "h1"');
  });

  it("removes duplicate external JSON format buttons in Stage1Panel and configures equal-height fillHeight right column", () => {
    const src = readComponent("studio", "stage1-panel.tsx");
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
    expect(src.match(/toolbarMode="compact"/g) ?? []).toHaveLength(1);
    expect(src).toContain('data-tour="stage1-inputs"');
    expect(src).toContain('data-tour="stage1-actions"');
    expect(src).toContain("lg:relative");
    expect(src).toContain("lg:absolute");
    expect(src).toContain("data-[state=inactive]:hidden");
    expect(src.match(/\bfillHeight\b/g) ?? []).toHaveLength(4);
  });

  it("removes duplicate external JSON format buttons in Stage2Panel while preserving sync switches, equal-height fillHeight right column, and all 5 CodeEditors", () => {
    const src = readComponent("studio", "stage2-panel.tsx");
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
    expect(src.match(/toolbarMode="compact"/g) ?? []).toHaveLength(2);
    expect(src).toContain('data-tour="stage2-header"');
    expect(src).toContain('data-tour="stage2-bridge"');
    expect(src).toContain("lg:relative");
    expect(src).toContain("lg:absolute");
    expect(src).toContain("data-[state=inactive]:hidden");
    expect(src.match(/\bfillHeight\b/g) ?? []).toHaveLength(4);
  });

  it("wires SkillLibrarySheet and ConflictResolverDialog cleanly with titles and compact conflict mode", () => {
    const skillSrc = readComponent("studio", "skill-library-sheet.tsx");
    expect(skillSrc.match(/<CodeEditor\b/g) ?? []).toHaveLength(1);
    expect(skillSrc).toContain("title={activeDoc.fileName}");

    const conflictSrc = readComponent("studio", "conflict-resolver-dialog.tsx");
    expect(conflictSrc.match(/<CodeEditor\b/g) ?? []).toHaveLength(1);
    expect(conflictSrc).toContain('toolbarMode="compact"');
    expect(conflictSrc).toContain("title={`融合结果 · ${active.label}`}");
  });

  it("omits inline min/max height styles on MarkdownPreview when fillHeight is enabled", () => {
    const nonEmptyHtml = renderToStaticMarkup(
      React.createElement(MarkdownPreview, {
        value: "# 标题\n\n正文内容",
        minHeight: "360px",
        maxHeight: "460px",
        fillHeight: true,
      }),
    );
    expect(nonEmptyHtml).not.toContain("min-height:360px");
    expect(nonEmptyHtml).not.toContain("max-height:460px");
    expect(nonEmptyHtml).toContain("lg:h-full");
    expect(nonEmptyHtml).toContain("lg:max-h-none");

    const emptyHtml = renderToStaticMarkup(
      React.createElement(MarkdownPreview, {
        value: "",
        minHeight: "360px",
        maxHeight: "460px",
        fillHeight: true,
      }),
    );
    expect(emptyHtml).not.toContain("min-height:360px");
    expect(emptyHtml).not.toContain("max-height:460px");
    expect(emptyHtml).toContain("lg:h-full");
    expect(emptyHtml).toContain("lg:max-h-none");
  });

  it("renders CodeEditor with fillHeight classes across source, split, and preview modes without leaking inline preview heights", () => {
    const sourceHtml = renderToStaticMarkup(
      React.createElement(CodeEditor, {
        value: "# 标题",
        language: "markdown",
        minHeight: "360px",
        maxHeight: "460px",
        fillHeight: true,
        defaultViewMode: "source",
      }),
    );
    expect(sourceHtml).toContain('aria-label="一级标题"');
    expect(sourceHtml).toContain("min-h-[220px]");
    expect(sourceHtml).toContain("max-h-[460px]");
    expect(sourceHtml).toContain("lg:h-full");
    expect(sourceHtml).toContain("lg:max-h-none");

    const splitHtml = renderToStaticMarkup(
      React.createElement(CodeEditor, {
        value: "# 标题\n\n正文",
        language: "markdown",
        minHeight: "360px",
        maxHeight: "460px",
        fillHeight: true,
        defaultViewMode: "split",
      }),
    );
    expect(splitHtml).toContain("lg:grid-rows-[minmax(0,1fr)]");
    expect(splitHtml).not.toContain("min-height:360px");
    expect(splitHtml).not.toContain("max-height:460px");

    const previewHtml = renderToStaticMarkup(
      React.createElement(CodeEditor, {
        value: "# 标题\n\n正文",
        language: "markdown",
        minHeight: "360px",
        maxHeight: "460px",
        fillHeight: true,
        defaultViewMode: "preview",
      }),
    );
    expect(previewHtml).toContain("lg:h-full");
    expect(previewHtml).toContain("lg:max-h-none");
    expect(previewHtml).not.toContain("min-height:360px");
    expect(previewHtml).not.toContain("max-height:460px");
  });
});
