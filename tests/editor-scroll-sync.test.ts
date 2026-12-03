import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownPreview } from "@/components/editor/markdown-preview";
import { STAGE1_VARIABLES } from "@/lib/constants";
import {
  mapPreviewScrollTopToSourceLine,
  mapProportionalScrollTop,
  mapSourceLineToPreviewScrollTop,
  normalizeScrollAnchors,
  type ScrollAnchor,
} from "@/lib/editor/scroll-sync";

describe("markdown split-view scroll-sync math (Review Focus #5)", () => {
  it("normalizes unsorted, duplicate, and non-monotonic anchors cleanly", () => {
    const cleaned = normalizeScrollAnchors([
      { sourceLine: 10, previewTop: 300 },
      { sourceLine: 1, previewTop: 0 },
      { sourceLine: 5, previewTop: 120 },
      { sourceLine: 5, previewTop: 150 },
      { sourceLine: 8, previewTop: 90 }, // out-of-order top filtered
    ]);
    expect(cleaned).toEqual([
      { sourceLine: 1, previewTop: 0 },
      { sourceLine: 5, previewTop: 120 },
      { sourceLine: 10, previewTop: 300 },
    ]);
  });

  it("interpolates sourceLine <-> previewScrollTop accurately between anchors and at top/bottom bounds", () => {
    const anchors: ScrollAnchor[] = [
      { sourceLine: 1, previewTop: 0 },
      { sourceLine: 10, previewTop: 200 },
      { sourceLine: 20, previewTop: 600 },
    ];
    expect(mapSourceLineToPreviewScrollTop(1, 30, anchors, 1000)).toBe(0);
    expect(mapSourceLineToPreviewScrollTop(5.5, 30, anchors, 1000)).toBeCloseTo(100, 3);
    expect(mapSourceLineToPreviewScrollTop(15, 30, anchors, 1000)).toBeCloseTo(400, 3);
    expect(mapSourceLineToPreviewScrollTop(25, 30, anchors, 1000)).toBeCloseTo(800, 3);
    expect(mapSourceLineToPreviewScrollTop(30, 30, anchors, 1000)).toBe(1000);

    expect(mapPreviewScrollTopToSourceLine(0, 1000, 30, anchors)).toBe(1);
    expect(mapPreviewScrollTopToSourceLine(400, 1000, 30, anchors)).toBeCloseTo(15, 3);
    expect(mapPreviewScrollTopToSourceLine(1000, 1000, 30, anchors)).toBe(30);
  });

  it("falls back safely to proportional mapping with zero/degenerate anchors without NaN", () => {
    expect(mapSourceLineToPreviewScrollTop(15, 30, [], 1000)).toBeCloseTo((14 / 29) * 1000, 2);
    expect(mapSourceLineToPreviewScrollTop(1, 1, [], 0)).toBe(0);
    expect(mapPreviewScrollTopToSourceLine(500, 1000, 30, [])).toBeCloseTo(1 + 0.5 * 29, 2);
    expect(mapPreviewScrollTopToSourceLine(0, 0, 1, [])).toBe(1);
  });

  it("handles head/tail padding offsets, single anchors, and out-of-range inputs without NaN", () => {
    const paddedAnchors: ScrollAnchor[] = [
      { sourceLine: 5, previewTop: 100 },
    ];
    expect(mapSourceLineToPreviewScrollTop(3, 20, paddedAnchors, 500)).toBeCloseTo(50, 3);
    expect(mapSourceLineToPreviewScrollTop(5, 20, paddedAnchors, 500)).toBe(100);
    expect(mapSourceLineToPreviewScrollTop(12.5, 20, paddedAnchors, 500)).toBeCloseTo(300, 3);
    expect(mapPreviewScrollTopToSourceLine(50, 500, 20, paddedAnchors)).toBeCloseTo(3, 3);
    expect(mapPreviewScrollTopToSourceLine(300, 500, 20, paddedAnchors)).toBeCloseTo(12.5, 3);

    expect(mapSourceLineToPreviewScrollTop(Number.NaN, 20, paddedAnchors, 500)).toBe(0);
    expect(mapSourceLineToPreviewScrollTop(99, 20, paddedAnchors, 500)).toBe(500);
    expect(mapPreviewScrollTopToSourceLine(Number.NaN, 500, 20, paddedAnchors)).toBe(1);
    expect(mapPreviewScrollTopToSourceLine(999, 500, 20, paddedAnchors)).toBe(20);
  });

  it("maps single-line wrapped documents proportionally without NaN", () => {
    expect(mapProportionalScrollTop(0, 400, 800)).toBe(0);
    expect(mapProportionalScrollTop(200, 400, 800)).toBe(400);
    expect(mapProportionalScrollTop(500, 400, 800)).toBe(800);
    expect(mapProportionalScrollTop(100, 0, 800)).toBe(0);
    expect(mapProportionalScrollTop(100, 400, 0)).toBe(0);
    expect(mapProportionalScrollTop(Number.NaN, 400, 800)).toBe(0);
    expect(mapProportionalScrollTop(-50, 400, 800)).toBe(0);
  });
});

describe("MarkdownPreview data-source-line anchors", () => {
  it("attaches 1-based data-source-line attributes to block elements without leaking node props", () => {
    const md = [
      "# 一级标题",
      "",
      "## 二级标题",
      "",
      "### 三级标题",
      "",
      "#### 四级标题",
      "",
      "普通段落包含 {{fence_data}}",
      "",
      "- 无序列表项",
      "",
      "1. 有序列表项",
      "",
      "> 引用块内容",
      "",
      "---",
      "",
      "```json",
      '{"ok": true}',
      "```",
      "",
      "| 列1 | 列2 |",
      "| --- | --- |",
      "| A | B |",
    ].join("\n");

    const html = renderToStaticMarkup(
      React.createElement(MarkdownPreview, {
        value: md,
        variables: STAGE1_VARIABLES,
      }),
    );

    expect(html).toContain('<h1 data-source-line="1"');
    expect(html).toContain('<h2 data-source-line="3"');
    expect(html).toContain('<h3 data-source-line="5"');
    expect(html).toContain('<h4 data-source-line="7"');
    expect(html).toContain('<p data-source-line="9"');
    expect(html).toContain('<ul data-source-line="11"');
    expect(html).toContain('<ol data-source-line="13"');
    expect(html).toContain('<blockquote data-source-line="15"');
    expect(html).toContain('<hr data-source-line="17"');
    expect(html).toContain('<pre data-source-line="19"');
    expect(html).toContain('<div data-source-line="23"');
    expect(html).not.toContain("[object Object]");
  });
});
