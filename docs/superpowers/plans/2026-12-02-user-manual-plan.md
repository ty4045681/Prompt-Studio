# 车载推荐 Prompt Studio 使用手册与站内微帮助 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 基于 `docs/user-manual.md` 单一事实源构建免登录独立手册页 `/guide`、全局帮助入口整合以及 10 处工作台原地速查微帮助浮层（`<ContextualHelpPopover>`），并通过自动化单测锁死所有站内锚点引用与可替换渲染接缝。

**Architecture:** 采用四层单向依赖架构：文档内容层（`docs/user-manual.md` + `README.md`）提供标准 GFM 与独立行 `<a id="slug"></a>` 锚点；纯逻辑层（`src/lib/manual-markdown.ts` 与 `src/lib/help-topics.ts`）完成解析、安全校验、检索与 10 处速查摘要注册；`/guide` 路由与阅读器外框（`ManualReader`）通过独立子组件 `ManualMarkdownRenderer` 隔离正文渲染（同时传递结构化 `blocks` 与章节原始 `rawMarkdown`），为后续切换第三方 Markdown 组件（如 `react-markdown` + `remark-gfm`）保留零耦合替换接缝；工作台集成层通过 `<ContextualHelpPopover>`（`z-[55]`）与顶栏「帮助」下拉菜单连接手册各章节。

**Tech Stack:** Next.js 16 App Router、React 19、TypeScript 5.9、Tailwind CSS 4、Radix UI（Popover / DropdownMenu）、lucide-react、Vitest 4（Node 测试环境）。

**Spec:** `docs/superpowers/specs/2026-12-02-user-manual-design.md`

## Global Constraints

- 零新增第三方运行时依赖（本期不修改 `package.json`）；Markdown 解析与渲染边界严格隔离在 `src/lib/manual-markdown.ts` 与 `src/components/manual/manual-markdown-renderer.tsx`，且 `docs/user-manual.md` 坚持标准 GFM 与独立行 `<a id="slug"></a>` 语法以支持后续平滑切换第三方组件。
- 禁止使用 `dangerouslySetInnerHTML`，链接协议白名单仅放行 `#`、`/`、`https://`、`http://`。
- 保持 PR #2 的 4 个章节 ID、13 个步骤 ID、12 处 `data-tour` 锚点与 `tests/onboarding-tour.test.ts` 全部通过。
- 严禁在已有 Radix `Popover` 内嵌套第二层 `Popover`；`<ContextualHelpPopover>` 显式使用 `z-[55]`（高于 `Sheet`/`Dialog` `z-50`，低于 `OnboardingTourOverlay` `z-[60]`/`z-[61]`），且在模态弹窗内按 `Escape` 只关闭微帮助自身而不关闭父弹窗。
- `/guide` 路由免登录访问，复用根布局 `ThemeProvider` 与 4 档 `FontSizeProvider`，带锚点标题统一应用 `scroll-mt-20` 避让 `h-14` 吸顶栏。
- 手册正文与摘要中的所有参数必须与源码常量一致：`DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS = 3600`（60 分钟）、用户名 2–32 字符、6 家服务商顺序（OpenRouter / OpenAI / DeepSeek / 通义千问 / 豆包 / Google Gemini）、`MAX_SKILL_FILE_BYTES = 524288`（512 KB）、`STAGE2_MAX_PARALLEL_MODELS = 4`、`DEFAULT_TEMPERATURE = 0.2`（范围 `0`–`1.5`，步长 `0.1`）、`LLM_REQUEST_TIMEOUT_MS = 90000`（90 秒）、`MODEL_FETCH_TIMEOUT_MS = 15000`（15 秒）、`WORKSPACE_AUTOSAVE_DEBOUNCE_MS = 600`、`STAGE1_VARIABLES` 5 个键名、`STAGE2_VARIABLES` 5 个键名。

## Review Focus

1. `docs/user-manual.md` 含 Windows CRLF（`\r\n`）换行或 UTF-8 BOM（`\uFEFF`）头时，`<a id="slug"></a>`、GFM 表格与围栏代码块必须正常解析（归属 Task 1 单测）。
2. 大小写混合或带前导空格的危险链接协议（如 `  JavaScript:alert(1)`、`DATA:text/html,...`）与原始内嵌 HTML（如 `<script>`、`<img onerror=...>`）必须被降级为转义纯文本，不得输出可点击非法链接（归属 Task 1 单测）。
3. 文件末尾未闭合的围栏代码块不得丢行，且未紧跟 `##`/`###` 标题的悬空 `<a id="..."></a>`（例如中间隔有段落或非标题块）必须丢弃而不误绑到后续无关标题（归属 Task 1 单测）。
4. 用户通过 `/guide#<anchor>` 进入或点击目录项时，若当前搜索过滤隐藏了目标章节需先自动清空检索再滚动定位；若 `#hash` 不存在则静默回退页面顶部不抛错（归属 Task 1 `resolveManualTargetAnchor` 单测 + Task 3 阅读器接线）。
5. 从顶栏 `DropdownMenu` 触发启动新手引导后，关闭引导必须把焦点归还给 `[data-tour="topbar-tour"]` 而非已卸载的 `[role="menuitem"]`，且全部 10 处站内微帮助主题必须实际挂载于业务组件中无孤立配置（焦点解析纯函数单测归属 Task 4，全部 10 处微帮助静态挂载校验归属 Task 5）。

---

## File Structure

| 文件路径 | 操作 | 职责说明 | 归属 Task |
|---|---|---|---|
| `src/lib/manual-markdown.ts` | Create | 纯函数 Markdown 解析、显式 `<a id>` 提取、安全协议过滤、全文检索与目标锚点解析 | Task 1 |
| `tests/user-manual.test.ts` | Create | 解析器边界单测、真实手册 13 锚点与 `HELP_TOPICS` 交叉契约测试、源码挂载接线测试 | Task 1, 2, 5 |
| `src/lib/help-topics.ts` | Create | 10 处微帮助主题注册表 `HELP_TOPICS`、`GUIDE_ROUTE_PATH` 与 `getGuideHref` 工具 | Task 2 |
| `docs/user-manual.md` | Create | 9 章完整中文使用手册单一事实源（含 13 处显式英文锚点与全部核实参数） | Task 2 |
| `README.md` | Create | 仓库根目录入口说明、本地启动与测试指令、指向手册与 `/guide` 的链接 | Task 2 |
| `src/components/manual/manual-markdown-renderer.tsx` | Create | 可替换的正文 Markdown 渲染组件（同时接收 `blocks` 与 `rawMarkdown`） | Task 3 |
| `src/components/manual/manual-reader.tsx` | Create | `/guide` 客户端阅读器外框（吸顶顶栏、检索、吸顶/折叠目录、ScrollSpy、锚点复制、打印触发） | Task 3 |
| `src/app/guide/page.tsx` | Create | 免登录 Next.js Server Component 手册页，读取 `docs/user-manual.md` 并降级容错 | Task 3 |
| `src/app/globals.css` | Modify (`159-168` 后) | 增加 `@media print` 打印导出 PDF 排版规则 | Task 3 |
| `src/components/ui/dropdown-menu.tsx` | Modify (`1-42`) | 补充导出 `DropdownMenuSeparator` | Task 4 |
| `src/lib/onboarding-tour.ts` | Modify (`274-287`, 末尾) | 更新第 13 步文案提及「帮助」按钮，并新增 `resolveTourReturnFocusTarget` 纯函数 | Task 4 |
| `src/components/studio/top-bar.tsx` | Modify (`250-269`) | 将 `data-tour="topbar-tour"` 按钮升级为「帮助」下拉菜单触发器 | Task 4 |
| `src/components/studio/studio-workspace.tsx` | Modify (`2089-2111`) | 使用 `resolveTourReturnFocusTarget` 修复从菜单启动引导后的焦点归还目标 | Task 4 |
| `src/components/studio/login-screen.tsx` | Modify (`1-10`, `115-136`) | 登录卡片底部增加 `<Link href="/guide">` 入口 | Task 4 |
| `src/components/studio/onboarding-tour-overlay.tsx` | Modify (`737-745`) | 第 13 步检查清单底部补充「打开完整使用手册 ↗」新标签链接 | Task 4 |
| `tests/onboarding-tour.test.ts` | Modify (末尾) | 增加 `resolveTourReturnFocusTarget` 焦点归还测试 | Task 4 |
| `src/components/studio/contextual-help-popover.tsx` | Create | 统一 `<ContextualHelpPopover>`（`z-[55]`、`Escape` 隔离、碰撞避让与新标签跳手册） | Task 5 |
| `src/components/studio/stage1-panel.tsx` | Modify (`242-256`, `168-205`) | 挂载 `stage1-variables` 与 `stage1-params`（位于 `T=` Popover 兄弟节点） | Task 5 |
| `src/components/studio/stage2-panel.tsx` | Modify (`247-273`, `422-436`) | 挂载 `stage2-controls` 与 `stage2-skill-matching`（承接有无 Stage 1 结果双态可见） | Task 5 |
| `src/components/studio/comparison-panel.tsx` | Modify (`130-140`) | 挂载 `comparison-overview` | Task 5 |
| `src/components/studio/provider-config-sheet.tsx` | Modify (`324-326`) | 挂载 `providers-config` | Task 5 |
| `src/components/studio/skill-library-sheet.tsx` | Modify (`306-314`) | 挂载 `skills-library` | Task 5 |
| `src/components/studio/git-collab-sheet.tsx` | Modify (`705-714`) | 挂载 `git-collab-overview` | Task 5 |
| `src/components/studio/conflict-resolver-dialog.tsx` | Modify (`97-111`) | 挂载 `git-conflicts-resolve` | Task 5 |
| `src/components/studio/governance-sheet.tsx` | Modify (`201-210`) | 挂载 `governance-roles` | Task 5 |

---

### Task 1: 纯函数 Markdown 解析、锚点提取与检索引擎

**Files:**
- Create: `src/lib/manual-markdown.ts`
- Create: `tests/user-manual.test.ts`

**Interfaces:**
- Consumes: 标准字符串输入（Node `fs/promises` 读取的 Markdown 文本，无 DOM/React 依赖）
- Produces (`src/lib/manual-markdown.ts`):
  - `export const MANUAL_DOC_RELATIVE_PATH = ["docs", "user-manual.md"] as const;`
  - `export const ALLOWED_LINK_PROTOCOLS = ["#", "/", "https://", "http://"] as const;`
  - `export type ManualInline = { type: "text"; text: string } | { type: "strong"; text: string } | { type: "code"; text: string } | { type: "link"; text: string; href: string };`
  - `export type ManualBlock = { type: "paragraph"; inlines: ManualInline[] } | { type: "heading"; headingLevel: 4 | 5 | 6; inlines: ManualInline[] } | { type: "list"; ordered: boolean; items: ManualInline[][] } | { type: "table"; headers: ManualInline[][]; rows: ManualInline[][][] } | { type: "code"; language: string; code: string } | { type: "blockquote"; tone: "default" | "tip" | "warning"; quoteBlocks: ManualInline[][] } | { type: "hr" };`
  - `export interface ManualSection { id: string; level: 2 | 3; title: string; rawMarkdown: string; blocks: ManualBlock[]; children: ManualSection[]; plainText: string; }`
  - `export interface ManualDocument { title: string; introRawMarkdown: string; introBlocks: ManualBlock[]; sections: ManualSection[]; allAnchors: string[]; }`
  - `export interface ManualSearchMatch { sectionId: string; parentId: string; title: string; level: 2 | 3; snippet: string; }`
  - `export function sanitizeManualHref(rawHref: string): string | null`
  - `export function parseManualInlines(text: string): ManualInline[]`
  - `export function parseManualMarkdown(markdown: string): ManualDocument`
  - `export function searchManualDocument(doc: ManualDocument, query: string): ManualSearchMatch[]`
  - `export function resolveManualTargetAnchor(doc: ManualDocument, rawHash: string, hasActiveQuery: boolean): { anchorId: string | null; shouldClearSearch: boolean }`

- [ ] **Step 1: 编写覆盖语法、安全过滤、Review Focus #1–#4 的失败单测**

在 `tests/user-manual.test.ts` 中写入针对 `src/lib/manual-markdown.ts` 的单元测试：
```ts
import { describe, expect, it } from "vitest";
import {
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
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm vitest run tests/user-manual.test.ts`
Expected: FAIL（提示找不到 `@/lib/manual-markdown` 模块）。

- [ ] **Step 3: 实现 `src/lib/manual-markdown.ts`**

在 `src/lib/manual-markdown.ts` 中实现上述所有导出符号，注意以下边界条件：
- 预处理剥离 UTF-8 BOM（`\uFEFF`）并统一替换 `\r\n` 为 `\n`。
- 独立行 `<a id="([a-z0-9-]+)"></a>`（前后允许空白）仅作为紧邻下一条 `##` 或 `###` 标题的显式 `id`；遇到非标题内容行时立即清空挂起锚点，且显式锚点行不进入 `introRawMarkdown` 与 `section.rawMarkdown`（保留原始正文以便后续直接喂给第三方 Markdown 组件）。
- 仅将 `##` 与 `###` 解析为树状 `ManualSection`；`####`–`######` 作为所属章节内的 `heading` 块处理。
- `parseManualInlines` 按反斜杠转义 → 行内代码 `` ` `` → 加粗 `**` → 链接 `[label](href)` 顺序扫描；对链接 `href` 调用 `sanitizeManualHref` 校验（忽略首尾空白后匹配白名单协议），不合法时退化为 `type: "text"`。
- 围栏代码块（`` ``` ``）到达文件末尾若未遇到闭合围栏，仍将已收集行输出为 `code` 块。
- `resolveManualTargetAnchor` 去除 `#` 并 `decodeURIComponent`（包裹 `try/catch` 防畸形百分号编码抛异常），仅当命中 `doc.allAnchors` 时返回有效 `anchorId` 与 `shouldClearSearch: hasActiveQuery`。

- [ ] **Step 4: 运行单元测试确认通过**

Run: `pnpm vitest run tests/user-manual.test.ts`
Expected: PASS（4 个测试用例全部通过）。

- [ ] **Step 5: 提交 Task 1**

```bash
git add src/lib/manual-markdown.ts tests/user-manual.test.ts
git commit -m "feat(manual): add pure Markdown parser, anchor extractor, and search helpers"
```

---

### Task 2: 微帮助主题注册表、9 章使用手册单一内容源、`README.md` 与契约测试

**Files:**
- Create: `src/lib/help-topics.ts`
- Create: `docs/user-manual.md`
- Create: `README.md`
- Modify: `tests/user-manual.test.ts` (追加真实文档与交叉契约测试)

**Interfaces:**
- Consumes: `parseManualMarkdown`, `MANUAL_DOC_RELATIVE_PATH` (`@/lib/manual-markdown`)
- Produces (`src/lib/help-topics.ts`):
  - `export const GUIDE_ROUTE_PATH = "/guide" as const;`
  - `export const TOPBAR_FAQ_ANCHOR_ID = "faq" as const;`
  - `export type HelpTopicId = "stage1-variables" | "stage1-params" | "stage2-skill-matching" | "stage2-controls" | "comparison-overview" | "providers-config" | "skills-library" | "git-collab-overview" | "git-conflicts-resolve" | "governance-roles";`
  - `export interface HelpTopicDefinition { id: HelpTopicId; title: string; summary: string; bullets: string[]; anchorId: string; }`
  - `export const HELP_TOPICS: Record<HelpTopicId, HelpTopicDefinition>`
  - `export function getGuideHref(anchorId?: string): string`
  - `export function getHelpTopic(topicId: HelpTopicId): HelpTopicDefinition`
  - `export function listHelpTopics(): HelpTopicDefinition[]`

- [ ] **Step 1: 在 `tests/user-manual.test.ts` 追加跨文件锚点与事实契约测试**

追加导入 `fs`/`path` 与 `@/lib/help-topics`，新增测试断言：
1. `getGuideHref()` 返回 `"/guide"`，`getGuideHref("stage1-params")` 返回 `"/guide#stage1-params"`，`getGuideHref("#faq")` 规范化为 `"/guide#faq"`。
2. `listHelpTopics()` 恰好返回 10 个主题，每条 `title` / `summary` 非空且 `bullets` 长度为 2–3 条，且全部 10 个 `HelpTopicId` 键名与 Spec 表 5 一致。
3. 读取真实仓库文件 `path.join(process.cwd(), ...MANUAL_DOC_RELATIVE_PATH)`（即 `docs/user-manual.md`），调用 `parseManualMarkdown` 后：
   - `doc.sections` 数量恰好为 `9`；
   - `doc.allAnchors` 无重复项，且包含全部 13 个契约锚点：`["quick-start", "providers", "skills", "skills-matching", "stage1", "stage1-variables", "stage1-params", "stage2", "comparison", "git-collab", "git-conflicts", "notifications-governance", "faq"]`；
   - `HELP_TOPICS` 中每一项的 `anchorId` 以及 `TOPBAR_FAQ_ANCHOR_ID` 均存在于 `doc.allAnchors`；
   - 手册正文包含关键源码基线事实（`512`、`90`、`60`、`OpenRouter`、`fence_data`、`stage1_result`、`4` 等），且不含有未处理的 `javascript:` 链接。

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm vitest run tests/user-manual.test.ts`
Expected: FAIL（提示找不到 `@/lib/help-topics` 与 `docs/user-manual.md`）。

- [ ] **Step 3: 创建 `src/lib/help-topics.ts`、`docs/user-manual.md` 与 `README.md`**

1. 创建 `src/lib/help-topics.ts`，实现 `GUIDE_ROUTE_PATH`、`TOPBAR_FAQ_ANCHOR_ID`、`HELP_TOPICS`（10 条口语化精简速查文案，精准对应 Spec 表 5 的 `anchorId`）、`getGuideHref`、`getHelpTopic`、`listHelpTopics`。
2. 创建 `docs/user-manual.md`：
   - 严格使用标准 GFM + 独立行 `<a id="slug"></a>`（不嵌原生 HTML 布局标签，不嵌静态截图），覆盖 Spec 表 4 全部 9 个 `##` 主章节与 4 个 `###` 子锚点（共 13 个契约锚点）。
   - 正文所有参数与常量严格对齐 Spec 表 3（2–32 字符无密码登录、60 分钟无操作自动登出、异端登录顶号、6 家服务商按 OpenRouter/OpenAI/DeepSeek/通义千问/豆包/Google Gemini 顺序、AES-256-GCM 加密托管与掩码只写、15s 拉取模型/90s 对话超时、`.md` Skill 上限 512 KB、`STAGE1_VARIABLES` 5 个占位符与 `STAGE2_VARIABLES` 5 个占位符、温度范围 `0`–`1.5` 默认 `0.2` 步长 `0.1`、Stage 2 最多 4 模型并行与锁定入参、对比集 3 视角及 CSV/JSON 导出、600ms 草稿自动云端保存、`main` 只读保护与 Myers Diff / 三方冲突解决 / MR 流程、`branch_editor` 与 `main_maintainer` 角色及末位维护者保护、4 档字号与明暗主题同步）。
3. 创建 `README.md`：精简说明项目定位（车载主动推荐服务二阶段 Prompt 调优与多模型协作工作台）、运行环境要求（Node 24 + pnpm）、`.env.example` 配置、本地启动/类型检查/测试命令（`pnpm dev`、`pnpm typecheck`、`pnpm test`、`pnpm build`），并提供指向 [docs/user-manual.md](docs/user-manual.md) 与站内 `/guide` 页面的链接。

- [ ] **Step 4: 运行单元测试确认通过**

Run: `pnpm vitest run tests/user-manual.test.ts`
Expected: PASS（全部单测与跨文件锚点契约测试通过）。

- [ ] **Step 5: 提交 Task 2**

```bash
git add src/lib/help-topics.ts docs/user-manual.md README.md tests/user-manual.test.ts
git commit -m "docs(manual): add user manual, README, help topics registry, and contract tests"
```

---

### Task 3: 免登录 `/guide` 页面、可替换 Markdown 渲染器、交互阅读器与打印样式

**Files:**
- Create: `src/components/manual/manual-markdown-renderer.tsx`
- Create: `src/components/manual/manual-reader.tsx`
- Create: `src/app/guide/page.tsx`
- Modify: `src/app/globals.css:159-168` (在文件末尾追加 `@media print`)

**Interfaces:**
- Consumes: `ManualDocument`, `ManualBlock`, `ManualInline`, `ManualSection`, `MANUAL_DOC_RELATIVE_PATH`, `searchManualDocument`, `resolveManualTargetAnchor` (`@/lib/manual-markdown`); `FontSizeToggle` (`@/components/font-size-toggle`); `ThemeToggle` (`@/components/theme-toggle`)
- Produces:
  - `src/components/manual/manual-markdown-renderer.tsx`: `export function ManualMarkdownRenderer({ blocks, rawMarkdown, className }: { blocks: ManualBlock[]; rawMarkdown?: string; className?: string })`（注释标明后续切换第三方 Markdown 组件时仅替换本组件与 `manual-markdown.ts`，`rawMarkdown` 已按章节就绪）
  - `src/components/manual/manual-reader.tsx`: `export function ManualReader({ document, loadError }: { document: ManualDocument | null; loadError?: string | null })`
  - `src/app/guide/page.tsx`: 默认导出 Next.js Server Component（导出 `metadata`）

- [ ] **Step 1: 创建可替换渲染子组件 `src/components/manual/manual-markdown-renderer.tsx`**

实现纯 React JSX 渲染（禁止 `dangerouslySetInnerHTML`），完整渲染 `ManualBlock`（`paragraph`、`heading`、`list`、`table`、`code` 带右上角一键复制按钮、`blockquote` 按 `tip`/`warning`/`default` 套用语义色、`hr`）与 `ManualInline`（`text`、`strong`、`code`、`link` 对站外 `http(s)` 自动带 `target="_blank" rel="noopener noreferrer"`）。在组件顶部的 JSDoc 中明确记录：`rawMarkdown` 参数专为后续切换第三方 Markdown 组件预留，当前版本消费 `blocks`。

- [ ] **Step 2: 创建交互式阅读器 `src/components/manual/manual-reader.tsx`**

实现以下功能，全部遵循全局约束与异常降级表：
- 顶部 `h-14` 吸顶工具栏（`data-print-hidden` 标记打印隐藏）：左侧「返回工作台」`<Link href="/">` 与文档标题；右侧关键词搜索框（带清空按钮）、`导出 PDF / 打印` 按钮（调用 `window.print()`）、`<FontSizeToggle />`、`<ThemeToggle />`。
- 若 `loadError` 非空或 `!document`，渲染友好降级卡片与「返回工作台」按钮，不崩溃。
- 桌面端（`lg:block`）`w-[240px]` 吸顶左侧目录树（含 9 章与子章节，高亮当前 ScrollSpy 命中项）；移动端（`lg:hidden`）提供可折叠目录面板，点击目录项自动收起面板。
- 挂载及 `hashchange` 时调用 `resolveManualTargetAnchor(document, window.location.hash, Boolean(query.trim()))`：若需清空搜索则先清 `query`，并在下一帧按 `element.scrollIntoView({ behavior: "smooth" })` 定位；所有 `##`/`###` 标题均带 `scroll-mt-20` 与悬浮「复制章节链接」按钮（拷贝含 `#anchorId` 的完整 URL 并显示短暂已复制状态）。
- 搜索态：利用 `searchManualDocument` 过滤展示匹配章节与关键词高亮摘要片段；命中数为 `0` 时展示友好空状态卡片与「清空搜索条件」按钮，且左侧目录始终可点（点击立即清搜索并滚动至对应章节）。
- 各章节正文统一通过 `<ManualMarkdownRenderer blocks={...} rawMarkdown={...} />` 渲染。

- [ ] **Step 3: 创建免登录路由 `src/app/guide/page.tsx` 并更新 `src/app/globals.css`**

1. `src/app/guide/page.tsx`：设置为无登录检查的服务端组件（`export const dynamic = "force-dynamic"` 或直接服务端读取），通过 `fs/promises` 读取 `path.join(process.cwd(), ...MANUAL_DOC_RELATIVE_PATH)` 并用 `try/catch` 捕获文件缺失错误，成功时传 `parseManualMarkdown(raw)` 给 `<ManualReader>`，失败时传 `document={null}` 与 `loadError`；导出页面 `metadata`（title: `"使用手册 - 车载推荐 Prompt Studio"`）。
2. `src/app/globals.css`：末尾追加 `@media print` 规则——隐藏 `[data-print-hidden]` 元素、强制正文背景纯白高对比文字、去掉 sticky 定位、标题设置 `break-after: avoid`、表格/代码块设置 `break-inside: avoid`。

- [ ] **Step 4: 验证类型、单测与 Next.js 生产构建**

Run: `pnpm typecheck && pnpm test && pnpm build`
Expected: 零类型错误、全部 Vitest 测试通过、`next build` 成功输出 `/guide` 路由且无警告报错。

- [ ] **Step 5: 提交 Task 3**

```bash
git add src/components/manual/manual-markdown-renderer.tsx src/components/manual/manual-reader.tsx src/app/guide/page.tsx src/app/globals.css
git commit -m "feat(guide): add unauthenticated /guide manual page, reader, and print styles"
```

---

### Task 4: 全局帮助入口整合（顶栏菜单、焦点归还修复、登录页与新手引导第 13 步）

**Files:**
- Modify: `src/components/ui/dropdown-menu.tsx:1-42`
- Modify: `src/lib/onboarding-tour.ts:274-287,末尾`
- Modify: `src/components/studio/top-bar.tsx:1-40,250-269`
- Modify: `src/components/studio/studio-workspace.tsx:2089-2111`
- Modify: `src/components/studio/login-screen.tsx:1-10,115-136`
- Modify: `src/components/studio/onboarding-tour-overlay.tsx:1-35,737-745`
- Modify: `tests/onboarding-tour.test.ts:末尾`

**Interfaces:**
- Consumes: `getGuideHref`, `TOPBAR_FAQ_ANCHOR_ID` (`@/lib/help-topics`)
- Produces (`src/lib/onboarding-tour.ts`):
  - `export function resolveTourReturnFocusTarget(activeElement: Element | null, doc: Pick<Document, "querySelector"> | null): HTMLElement | null`

- [ ] **Step 1: 为焦点归还纯函数编写失败单测**

在 `tests/onboarding-tour.test.ts` 末尾追加测试：
1. 当 `activeElement` 位于 `[role="menu"]` 内（模拟从顶栏 `DropdownMenuItem` 点击启动新手引导）时，`resolveTourReturnFocusTarget` 返回 `doc.querySelector('[data-tour="topbar-tour"]')` 触发按钮而非即将卸载的菜单项。
2. 当 `activeElement` 不在 `[role="menu"]` 内且为可聚焦元素时，直接返回该 `activeElement`。

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm vitest run tests/onboarding-tour.test.ts`
Expected: FAIL（`resolveTourReturnFocusTarget` 尚未导出）。

- [ ] **Step 3: 实现 `resolveTourReturnFocusTarget` 并完成全局入口改造**

1. `src/components/ui/dropdown-menu.tsx`：补充导出 `DropdownMenuSeparator`（包裹 `DropdownPrimitive.Separator`）。
2. `src/lib/onboarding-tour.ts`：实现 `resolveTourReturnFocusTarget`（用 `activeElement.closest?.('[role="menu"]')` 判定，若命中则返回 `doc?.querySelector('[data-tour="topbar-tour"]') as HTMLElement | null`）；同步微调第 13 步（`id: "complete"`）`summary` 文案，把「点击右上角的「新手引导」按钮」更新为「点击右上角的「帮助」按钮」，保持 4 个章节 ID、13 个步骤 ID 与 12 个 `targetTourId` 不变。
3. `src/components/studio/top-bar.tsx`：导入 `DropdownMenu` / `DropdownMenuTrigger` / `DropdownMenuContent` / `DropdownMenuItem` / `DropdownMenuSeparator` 与 `getGuideHref`、`TOPBAR_FAQ_ANCHOR_ID`；将 `data-tour="topbar-tour"` 按钮升级为 `DropdownMenuTrigger`（保留 `data-tour="topbar-tour"` 属性、`tourPending` 主色圆点，`aria-label="打开帮助菜单"`，宽屏 `2xl` 显示「帮助」）；下拉菜单包含：
   - `新手引导（2 分钟交互导览）`（触发 `onStartTour`）
   - `完整使用手册`（`<a href={getGuideHref()} target="_blank" rel="noopener noreferrer">`）
   - `<DropdownMenuSeparator />`
   - `常见问题与排查`（`<a href={getGuideHref(TOPBAR_FAQ_ANCHOR_ID)} target="_blank" rel="noopener noreferrer">`）
4. `src/components/studio/studio-workspace.tsx`：在 `handleStartTour` 中改为调用 `resolveTourReturnFocusTarget(document.activeElement, document)` 写入 `tourReturnFocusRef.current`。
5. `src/components/studio/login-screen.tsx`：在提交按钮下方增加轻量居中入口「第一次使用？查看使用手册 →」（`<Link href={getGuideHref()}>`）。
6. `src/components/studio/onboarding-tour-overlay.tsx`：在第 13 步检查清单容器下方补充「需要查字段或排障？打开完整使用手册 ↗」新标签链接（`<a href={getGuideHref()} target="_blank" rel="noopener noreferrer">`）。

- [ ] **Step 4: 验证单测与类型检查**

Run: `pnpm vitest run tests/onboarding-tour.test.ts tests/user-manual.test.ts && pnpm typecheck`
Expected: PASS（既有新手引导测试与新增焦点归还测试均通过，零类型错误）。

- [ ] **Step 5: 提交 Task 4**

```bash
git add src/components/ui/dropdown-menu.tsx src/lib/onboarding-tour.ts src/components/studio/top-bar.tsx src/components/studio/studio-workspace.tsx src/components/studio/login-screen.tsx src/components/studio/onboarding-tour-overlay.tsx tests/onboarding-tour.test.ts
git commit -m "feat(help): unify topbar help menu, login/tour manual entries, and menu focus return"
```

---

### Task 5: 统一 `<ContextualHelpPopover>` 组件、工作台 10 处挂载与端到端校验

**Files:**
- Create: `src/components/studio/contextual-help-popover.tsx`
- Modify: `src/components/studio/stage1-panel.tsx:168-205,242-256`
- Modify: `src/components/studio/stage2-panel.tsx:247-273,422-460`
- Modify: `src/components/studio/comparison-panel.tsx:130-140`
- Modify: `src/components/studio/provider-config-sheet.tsx:324-326`
- Modify: `src/components/studio/skill-library-sheet.tsx:306-314`
- Modify: `src/components/studio/git-collab-sheet.tsx:705-714`
- Modify: `src/components/studio/conflict-resolver-dialog.tsx:97-111`
- Modify: `src/components/studio/governance-sheet.tsx:201-210`
- Modify: `tests/user-manual.test.ts:末尾`

**Interfaces:**
- Consumes: `getHelpTopic`, `getGuideHref`, `HELP_TOPICS`, `HelpTopicId` (`@/lib/help-topics`); `Popover`, `PopoverTrigger`, `PopoverContent` (`@/components/ui/popover`)
- Produces (`src/components/studio/contextual-help-popover.tsx`):
  - `export function ContextualHelpPopover({ topicId, align = "start", side = "bottom", className }: { topicId: HelpTopicId; align?: "start" | "center" | "end"; side?: "top" | "right" | "bottom" | "left"; className?: string })`

- [ ] **Step 1: 在 `tests/user-manual.test.ts` 追加 10 处微帮助源码挂载静态校验测试**

新增测试用例读取 `src/components/studio/` 下全部 `.tsx` 文件内容，断言：
1. `HELP_TOPICS` 的全部 10 个 `HelpTopicId` 都在 `src/components/studio/` 组件中以 `topicId="<id>"` 实际挂载，零孤立主题。
2. `src/components/studio/contextual-help-popover.tsx` 显式包含 `z-[55]` 与 `onEscapeKeyDown`，且 `src/components/manual/` 与 `src/components/studio/contextual-help-popover.tsx` 均不含 `dangerouslySetInnerHTML`。

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm vitest run tests/user-manual.test.ts`
Expected: FAIL（`contextual-help-popover.tsx` 与 10 处挂载尚未实现）。

- [ ] **Step 3: 实现 `ContextualHelpPopover` 并完成 8 个业务组件的 10 处挂载**

1. 创建 `src/components/studio/contextual-help-popover.tsx`：
   - 触发按钮采用紧凑圆形/圆角 `?` 图标（`CircleHelp`，`aria-label={\`查看「${topic.title}」帮助\`}`），不打断表单布局。
   - `<Popover>` 保持默认非模态模式（不传 `modal={true}`），避免破坏 `Sheet`/`Dialog` 的父级焦点管理。
   - `<PopoverContent side={side} align={align} collisionPadding={16} onEscapeKeyDown={(e) => e.stopPropagation()} className="z-[55] w-80 max-h-[75vh] overflow-y-auto ...">`：展示 `topic.title`、`topic.summary`、`topic.bullets` 列表，底部放「查看手册完整章节 ↗」外链（`href={getGuideHref(topic.anchorId)}`、`target="_blank"`、`rel="noopener noreferrer"`）。
2. 按 Spec 表 5 精确挂载全部 10 处微帮助（每处均避免嵌套进已有 Popover，且抽屉/弹窗内的挂载紧邻标题或徽标而不与右上角 `top-4 right-4` 关闭按钮重叠）：
   - `stage1-panel.tsx`：输入区顶部说明右侧挂载 `topicId="stage1-variables"`；`data-tour="stage1-actions"` 工具栏内、温度 `T=` Popover 触发按钮之后的兄弟位置挂载 `topicId="stage1-params"`（`align="end"`）。
   - `stage2-panel.tsx`：`data-tour="stage2-header"` 「锁定入参」胶囊开关右侧挂载 `topicId="stage2-controls"`；`data-tour="stage2-bridge"` 在 `!hasStage1Result` 空提示与 `hasStage1Result` 承接信息条两侧均挂载 `topicId="stage2-skill-matching"`（保证两种状态下均可见）。
   - `comparison-panel.tsx`：`CardHeader` 标题与分组数量徽标右侧挂载 `topicId="comparison-overview"`。
   - `provider-config-sheet.tsx`：`SheetHeader` 内将 `<SheetTitle>` 与 `<ContextualHelpPopover topicId="providers-config" />` 放在同一行左侧容器（`<div className="flex items-center gap-2">`），不干扰右侧「全部刷新 / 保存配置」按钮组。
   - `skill-library-sheet.tsx`：`SheetHeader` 内用 `<div className="flex flex-wrap items-center gap-2">` 并列放置 `<SheetTitle>` 与 `<ContextualHelpPopover topicId="skills-library" />`（避免按钮嵌套进 `h2` 标题影响无障碍读屏）。
   - `git-collab-sheet.tsx`：`SheetHeader` 内用 `<div className="flex flex-wrap items-center gap-2">` 并列放置 `<SheetTitle>` 与 `<ContextualHelpPopover topicId="git-collab-overview" />`。
   - `conflict-resolver-dialog.tsx`：`DialogHeader` 内用 `<div className="flex flex-wrap items-center gap-2">` 并列放置 `<DialogTitle>` 与 `<ContextualHelpPopover topicId="git-conflicts-resolve" />`。
   - `governance-sheet.tsx`：`SheetHeader` 内用 `<div className="flex flex-wrap items-center gap-2">` 并列放置 `<SheetTitle>` 与 `<ContextualHelpPopover topicId="governance-roles" />`。

- [ ] **Step 4: 全量校验类型检查、测试套件与生产构建**

Run: `pnpm typecheck && pnpm test && pnpm build`
Expected: PASS（TypeScript 零错误、全部 Vitest 测试包括 `user-manual.test.ts` 与 `onboarding-tour.test.ts` 全绿、`next build` 成功构建 `/` 与 `/guide`）。

- [ ] **Step 5: 提交 Task 5**

```bash
git add src/components/studio/contextual-help-popover.tsx src/components/studio/stage1-panel.tsx src/components/studio/stage2-panel.tsx src/components/studio/comparison-panel.tsx src/components/studio/provider-config-sheet.tsx src/components/studio/skill-library-sheet.tsx src/components/studio/git-collab-sheet.tsx src/components/studio/conflict-resolver-dialog.tsx src/components/studio/governance-sheet.tsx tests/user-manual.test.ts
git commit -m "feat(help): add ContextualHelpPopover and wire all 10 studio contextual help topics"
```
