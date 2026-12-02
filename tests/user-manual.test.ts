import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  GUIDE_ROUTE_PATH,
  HELP_TOPICS,
  TOPBAR_FAQ_ANCHOR_ID,
  getGuideHref,
  getHelpTopic,
  listHelpTopics,
  type HelpTopicId,
} from "@/lib/help-topics";
import {
  DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS,
  DEFAULT_TEMPERATURE,
  LLM_REQUEST_TIMEOUT_MS,
  MAX_SKILL_FILE_BYTES,
  MODEL_FETCH_TIMEOUT_MS,
  PROVIDER_REGISTRY,
  STAGE1_VARIABLES,
  STAGE2_MAX_PARALLEL_MODELS,
  STAGE2_VARIABLES,
  WORKSPACE_AUTOSAVE_DEBOUNCE_MS,
} from "@/lib/constants";
import {
  ALLOWED_LINK_PROTOCOLS,
  MANUAL_DOC_RELATIVE_PATH,
  parseManualInlines,
  parseManualMarkdown,
  resolveManualTargetAnchor,
  sanitizeManualHref,
  searchManualDocument,
  type ManualBlock,
  type ManualInline,
  type ManualSection,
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

describe("help-topics registry & user-manual.md contract", () => {
  it("normalizes /guide hrefs with optional anchor IDs", () => {
    expect(GUIDE_ROUTE_PATH).toBe("/guide");
    expect(TOPBAR_FAQ_ANCHOR_ID).toBe("faq");
    expect(getGuideHref()).toBe("/guide");
    expect(getGuideHref("")).toBe("/guide");
    expect(getGuideHref("   ")).toBe("/guide");
    expect(getGuideHref("#")).toBe("/guide");
    expect(getGuideHref("stage1-params")).toBe("/guide#stage1-params");
    expect(getGuideHref("#faq")).toBe("/guide#faq");
    expect(getGuideHref("  #git-conflicts  ")).toBe("/guide#git-conflicts");
  });

  it("defines all 10 contextual help topics matching Spec Table 5 with concise summaries and bullets", () => {
    const expectedIds: HelpTopicId[] = [
      "stage1-variables",
      "stage1-params",
      "stage2-skill-matching",
      "stage2-controls",
      "comparison-overview",
      "providers-config",
      "skills-library",
      "git-collab-overview",
      "git-conflicts-resolve",
      "governance-roles",
    ];

    const topics = listHelpTopics();
    expect(topics).toHaveLength(10);
    expect(Object.keys(HELP_TOPICS).sort()).toEqual([...expectedIds].sort());

    for (const id of expectedIds) {
      const topic = getHelpTopic(id);
      expect(topic.id).toBe(id);
      expect(topic.title.trim().length).toBeGreaterThan(0);
      expect(topic.summary.trim().length).toBeGreaterThan(0);
      expect(topic.bullets.length).toBeGreaterThanOrEqual(2);
      expect(topic.bullets.length).toBeLessThanOrEqual(3);
      for (const bullet of topic.bullets) {
        expect(bullet.trim().length).toBeGreaterThan(0);
      }
      expect(topic.anchorId.trim().length).toBeGreaterThan(0);
      expect(topic.anchorId.startsWith("#")).toBe(false);
    }
  });

  it("parses real docs/user-manual.md with 9 chapters, all 13 contract anchors, valid topic targets, and source-verified facts", () => {
    const manualPath = path.join(process.cwd(), ...MANUAL_DOC_RELATIVE_PATH);
    const rawMarkdown = fs.readFileSync(manualPath, "utf8");
    const doc = parseManualMarkdown(rawMarkdown);

    expect(doc.sections).toHaveLength(9);
    expect(new Set(doc.allAnchors).size).toBe(doc.allAnchors.length);

    const expectedContractAnchors = [
      "quick-start",
      "providers",
      "skills",
      "skills-matching",
      "stage1",
      "stage1-variables",
      "stage1-params",
      "stage2",
      "comparison",
      "git-collab",
      "git-conflicts",
      "notifications-governance",
      "faq",
    ];
    for (const anchor of expectedContractAnchors) {
      expect(doc.allAnchors).toContain(anchor);
    }

    for (const topic of listHelpTopics()) {
      expect(doc.allAnchors).toContain(topic.anchorId);
    }
    expect(doc.allAnchors).toContain(TOPBAR_FAQ_ANCHOR_ID);

    // Baseline source constants & provider names must stay consistent in the manual
    expect(rawMarkdown).toContain(String(MAX_SKILL_FILE_BYTES / 1024)); // 512
    expect(rawMarkdown).toContain(String(LLM_REQUEST_TIMEOUT_MS / 1000)); // 90
    expect(rawMarkdown).toContain(String(MODEL_FETCH_TIMEOUT_MS / 1000)); // 15
    expect(rawMarkdown).toContain(String(DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS / 60)); // 60
    expect(rawMarkdown).toContain(String(STAGE2_MAX_PARALLEL_MODELS)); // 4
    expect(rawMarkdown).toContain(String(DEFAULT_TEMPERATURE)); // 0.2
    expect(rawMarkdown).toContain(String(WORKSPACE_AUTOSAVE_DEBOUNCE_MS)); // 600
    expect(rawMarkdown).toContain("branch_editor");
    expect(rawMarkdown).toContain("main_maintainer");

    for (const provider of Object.values(PROVIDER_REGISTRY)) {
      const shortName = provider.name.split("（")[0];
      expect(rawMarkdown).toContain(shortName);
    }
    for (const v of STAGE1_VARIABLES) {
      expect(rawMarkdown).toContain(v.key);
    }
    for (const v of STAGE2_VARIABLES) {
      expect(rawMarkdown).toContain(v.key);
    }

    // Must not contain raw javascript: or unsafe data: links
    expect(rawMarkdown).not.toMatch(/javascript:/i);
    expect(rawMarkdown).not.toMatch(/\]\(\s*data:/i);
  });

  it("contains no literal backticks inside parsed strong nodes across docs/user-manual.md", () => {
    const manualPath = path.join(process.cwd(), ...MANUAL_DOC_RELATIVE_PATH);
    const rawMarkdown = fs.readFileSync(manualPath, "utf8");
    const doc = parseManualMarkdown(rawMarkdown);

    const offendingStrongNodes: Array<{ location: string; text: string }> = [];

    const inspectInlines = (inlines: ManualInline[], location: string) => {
      for (const node of inlines) {
        if (node.type === "strong" && node.text.includes("`")) {
          offendingStrongNodes.push({ location, text: node.text });
        }
      }
    };

    const inspectBlocks = (blocks: ManualBlock[], location: string) => {
      for (const block of blocks) {
        switch (block.type) {
          case "paragraph":
          case "heading":
            inspectInlines(block.inlines, location);
            break;
          case "list":
            for (const item of block.items) {
              inspectInlines(item, location);
            }
            break;
          case "table":
            for (const header of block.headers) {
              inspectInlines(header, location);
            }
            for (const row of block.rows) {
              for (const cell of row) {
                inspectInlines(cell, location);
              }
            }
            break;
          case "blockquote":
            for (const line of block.quoteBlocks) {
              inspectInlines(line, location);
            }
            break;
          case "code":
          case "hr":
            break;
        }
      }
    };

    const inspectSections = (sections: ManualSection[]) => {
      for (const section of sections) {
        inspectBlocks(section.blocks, `${section.id} (${section.title})`);
        inspectSections(section.children);
      }
    };

    inspectBlocks(doc.introBlocks, "intro");
    inspectSections(doc.sections);

    expect(offendingStrongNodes).toEqual([]);
  });

  it("provides root README.md linking to docs/user-manual.md and /guide", () => {
    const readmePath = path.join(process.cwd(), "README.md");
    const readme = fs.readFileSync(readmePath, "utf8");
    expect(readme).toContain("docs/user-manual.md");
    expect(readme).toContain("/guide");
    expect(readme).not.toContain("](/guide)");
    expect(readme).toContain("pnpm dev");
    expect(readme).toContain("pnpm test");
  });
});

describe("ContextualHelpPopover mounts & XSS/a11y safety", () => {
  it("mounts all 10 HELP_TOPICS via topicId in studio components with zero orphan topics", () => {
    const studioDir = path.join(process.cwd(), "src", "components", "studio");
    const studioFiles = fs
      .readdirSync(studioDir)
      .filter((name) => name.endsWith(".tsx"))
      .map((name) => fs.readFileSync(path.join(studioDir, name), "utf8"));
    const combinedStudioSource = studioFiles.join("\n");

    const allTopicIds = Object.keys(HELP_TOPICS) as HelpTopicId[];
    expect(allTopicIds).toHaveLength(10);

    for (const topicId of allTopicIds) {
      expect(combinedStudioSource).toContain(`topicId="${topicId}"`);
    }
  });

  it("enforces z-[55], Escape propagation guard, and zero dangerouslySetInnerHTML in manual & popover components", () => {
    const stripComments = (src: string) =>
      src.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");

    const popoverPath = path.join(
      process.cwd(),
      "src",
      "components",
      "studio",
      "contextual-help-popover.tsx",
    );
    expect(fs.existsSync(popoverPath)).toBe(true);
    const popoverSource = fs.readFileSync(popoverPath, "utf8");
    expect(popoverSource).toContain("z-[55]");
    expect(popoverSource).toContain("onEscapeKeyDown");
    expect(popoverSource).toContain("collisionPadding={16}");
    expect(popoverSource).toContain("max-h-[75vh]");
    expect(popoverSource).toContain("overflow-y-auto");
    expect(popoverSource).not.toMatch(/\bmodal\s*=\s*\{?\s*true/);
    expect(stripComments(popoverSource)).not.toContain("dangerouslySetInnerHTML");

    const manualDir = path.join(process.cwd(), "src", "components", "manual");
    const manualFiles = fs
      .readdirSync(manualDir)
      .filter((name) => name.endsWith(".tsx"));
    expect(manualFiles.length).toBeGreaterThan(0);

    for (const fileName of manualFiles) {
      const source = fs.readFileSync(path.join(manualDir, fileName), "utf8");
      expect(stripComments(source)).not.toContain("dangerouslySetInnerHTML");
    }
  });
});
