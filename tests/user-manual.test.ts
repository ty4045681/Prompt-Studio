import { describe, expect, it } from "vitest";
import {
  ALLOWED_LINK_PROTOCOLS,
  MANUAL_DOC_RELATIVE_PATH,
  parseManualInlines,
  parseManualMarkdown,
  resolveManualTargetAnchor,
  sanitizeManualHref,
  searchManualDocument,
} from "@/lib/manual-markdown";

describe("manual-markdown parser & search engine", () => {
  it("parses explicit <a id> anchors, sections, rawMarkdown slices, tables, lists, and code blocks with CRLF/BOM", () => {
    const md = [
      "\uFEFF# 产品手册",
      "",
      "导读段落，含 **加粗** 与 `行内代码`。",
      "",
      '<a id="quick-start"></a>',
      "## 1. 快速上手",
      "",
      "> 提示：先用默认样例跑通一次。",
      "",
      "| 字段 | 取值 |",
      "|---|---|",
      "| 温度 | `0.2` |",
      "",
      '<a id="stage1-params"></a>',
      "### 1.1 参数说明",
      "",
      "1. 第一步",
      "2. 第二步",
      "",
      "```json",
      '{"ok": true}',
      "```",
    ].join("\r\n");

    const doc = parseManualMarkdown(md);
    expect(doc.title).toBe("产品手册");
    expect(doc.introBlocks).toHaveLength(1);
    expect(doc.introRawMarkdown).toContain("导读段落");
    expect(doc.sections).toHaveLength(1);
    expect(doc.sections[0]?.id).toBe("quick-start");
    expect(doc.sections[0]?.rawMarkdown).toContain("> 提示：先用默认样例跑通一次。");
    expect(doc.sections[0]?.rawMarkdown).not.toContain('<a id="quick-start"></a>');
    expect(doc.sections[0]?.blocks.some((b) => b.type === "blockquote" && b.tone === "tip")).toBe(true);
    expect(doc.sections[0]?.blocks.some((b) => b.type === "table")).toBe(true);
    expect(doc.sections[0]?.children[0]?.id).toBe("stage1-params");
    expect(doc.sections[0]?.children[0]?.blocks.some((b) => b.type === "code" && b.language === "json")).toBe(true);
    expect(doc.allAnchors).toEqual(["quick-start", "stage1-params"]);
  });

  it("drops dangling <a id> separated by non-heading content and deduplicates missing/repeated slugs", () => {
    const md = [
      "# 手册",
      "",
      '<a id="dangling-anchor"></a>',
      "中间隔了一段普通文字",
      "",
      "## 纯中文标题",
      "",
      "## 纯中文标题",
    ].join("\n");

    const doc = parseManualMarkdown(md);
    expect(doc.allAnchors).not.toContain("dangling-anchor");
    expect(doc.sections).toHaveLength(2);
    expect(new Set(doc.allAnchors).size).toBe(2);
  });

  it("sanitizes unsafe href protocols, escapes raw HTML, and preserves unclosed fenced code blocks", () => {
    expect(sanitizeManualHref("#stage1")).toBe("#stage1");
    expect(sanitizeManualHref("/guide#faq")).toBe("/guide#faq");
    expect(sanitizeManualHref("https://example.com/doc")).toBe("https://example.com/doc");
    expect(sanitizeManualHref("  JavaScript:alert(1)")).toBeNull();
    expect(sanitizeManualHref("DATA:text/html,<script>alert(1)</script>")).toBeNull();

    const inlines = parseManualInlines("点[恶意](  JavaScript:alert(1))和<script>alert(1)</script>");
    expect(inlines.some((node) => node.type === "link")).toBe(false);

    const doc = parseManualMarkdown("# T\n\n## A\n\n```ts\nconst x = 1;\n// unclosed EOF");
    const codeBlock = doc.sections[0]?.blocks.find((b) => b.type === "code");
    expect(codeBlock?.type === "code" ? codeBlock.code : "").toContain("// unclosed EOF");
  });

  it("searches case-insensitively and resolves anchor navigation with search-clear state", () => {
    const doc = parseManualMarkdown(
      '# 手册\n\n<a id="stage1"></a>\n## Stage 1\n\n配置 Temperature 参数。',
    );
    expect(searchManualDocument(doc, "   ")).toEqual([]);
    const hits = searchManualDocument(doc, "temperature");
    expect(hits).toHaveLength(1);
    expect(hits[0]?.sectionId).toBe("stage1");

    expect(resolveManualTargetAnchor(doc, "#stage1", true)).toEqual({
      anchorId: "stage1",
      shouldClearSearch: true,
    });
    expect(resolveManualTargetAnchor(doc, "#unknown-id", true)).toEqual({
      anchorId: null,
      shouldClearSearch: false,
    });
  });

  it("exposes expected constants and handles H4-H6 headings, warning quotes, unordered lists, hr, and title fallback", () => {
    expect(MANUAL_DOC_RELATIVE_PATH).toEqual(["docs", "user-manual.md"]);
    expect(ALLOWED_LINK_PROTOCOLS).toEqual(["#", "/", "https://", "http://"]);

    const md = [
      "没有一级标题时的导读。",
      "",
      '<a id="dropped-multi-blank"></a>',
      "",
      "",
      "## Overview",
      "",
      "#### 子项标题",
      "",
      "##### 五级标题",
      "",
      "###### 六级标题",
      "",
      "> 注意：不要泄露密钥。",
      "",
      "- 项目 A",
      "* 项目 B",
      "",
      "---",
      "",
      "```md",
      '<a id="fake-inside-code"></a>',
      "## 假标题",
      "```",
    ].join("\n");

    const doc = parseManualMarkdown(md);
    expect(doc.title).toBe("车载推荐 Prompt Studio 使用手册");
    expect(doc.introBlocks).toHaveLength(1);
    expect(doc.allAnchors).toEqual(["overview"]);
    expect(doc.allAnchors).not.toContain("dropped-multi-blank");
    expect(doc.allAnchors).not.toContain("fake-inside-code");

    const blocks = doc.sections[0]?.blocks ?? [];
    expect(blocks.filter((b) => b.type === "heading").map((b) => (b.type === "heading" ? b.headingLevel : 0))).toEqual([
      4, 5, 6,
    ]);
    expect(blocks.some((b) => b.type === "blockquote" && b.tone === "warning")).toBe(true);
    expect(blocks.some((b) => b.type === "list" && b.ordered === false && b.items.length === 2)).toBe(true);
    expect(blocks.some((b) => b.type === "hr")).toBe(true);
  });

  it("handles inline escapes, unclosed markers, valid links, protocol-relative URLs, child section search, and malformed hash", () => {
    expect(sanitizeManualHref("http://localhost:3000/guide")).toBe("http://localhost:3000/guide");
    expect(sanitizeManualHref("//evil.example.com")).toBeNull();
    expect(sanitizeManualHref("vbscript:msgbox(1)")).toBeNull();
    expect(sanitizeManualHref("")).toBeNull();

    const inlines = parseManualInlines("转义\\*与`代码`和[安全]( https://example.com )及**加粗**");
    expect(inlines).toEqual([
      { type: "text", text: "转义*与" },
      { type: "code", text: "代码" },
      { type: "text", text: "和" },
      { type: "link", text: "安全", href: "https://example.com" },
      { type: "text", text: "及" },
      { type: "strong", text: "加粗" },
    ]);

    expect(parseManualInlines("含**未闭合加粗和`未闭合代码")).toEqual([
      { type: "text", text: "含**未闭合加粗和`未闭合代码" },
    ]);

    expect(parseManualInlines("**含`**`加粗**")).toEqual([
      { type: "strong", text: "含`**`加粗" },
    ]);

    const tableAndListDoc = parseManualMarkdown(
      [
        "# 手册",
        "",
        "## Table Edge",
        "",
        "| 表达式 | 含义 |",
        "|---|---|",
        "| `a | b` | 含管道符 \\| 转义 |",
        "- 紧跟列表 | 不应并入表格",
      ].join("\n"),
    );
    const tableBlock = tableAndListDoc.sections[0]?.blocks.find((b) => b.type === "table");
    const listBlock = tableAndListDoc.sections[0]?.blocks.find((b) => b.type === "list");
    expect(tableBlock?.type === "table" ? tableBlock.rows : []).toEqual([
      [[{ type: "code", text: "a | b" }], [{ type: "text", text: "含管道符 | 转义" }]],
    ]);
    expect(listBlock?.type === "list" ? listBlock.items : []).toEqual([
      [{ type: "text", text: "紧跟列表 | 不应并入表格" }],
    ]);

    const doc = parseManualMarkdown(
      [
        "# 手册",
        "",
        '<a id="git-collab"></a>',
        "## 7. 协作",
        "",
        "分支概述",
        "",
        '<a id="git-conflicts"></a>',
        "### 7.4 冲突",
        "",
        "处理 merge conflict 步骤。",
      ].join("\n"),
    );

    const hits = searchManualDocument(doc, "conflict");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      sectionId: "git-conflicts",
      parentId: "git-collab",
      level: 3,
      title: "7.4 冲突",
    });

    expect(resolveManualTargetAnchor(doc, "#%E0%A4%A", true)).toEqual({
      anchorId: null,
      shouldClearSearch: false,
    });
    expect(resolveManualTargetAnchor(doc, "#git-conflicts", false)).toEqual({
      anchorId: "git-conflicts",
      shouldClearSearch: false,
    });
  });

  it("detects tip and warning blockquote tones when bold markers close before the colon", () => {
    const doc = parseManualMarkdown(
      [
        "# 手册",
        "",
        "## Callouts",
        "",
        "> **提示**：先配置服务商 Key。",
        "",
        "> **提示：**也可以把冒号放进加粗里。",
        "",
        "> **注意**：不要在公开环境泄露密钥。",
        "",
        "> **注意：**确认当前工作分支。",
        "",
        "> 普通引用内容应保持默认样式。",
      ].join("\n"),
    );

    const tones = (doc.sections[0]?.blocks ?? [])
      .filter((b) => b.type === "blockquote")
      .map((b) => (b.type === "blockquote" ? b.tone : null));

    expect(tones).toEqual(["tip", "tip", "warning", "warning", "default"]);
  });
});
