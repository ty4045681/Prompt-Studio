# 全站编辑框能力升级 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 基于现有 CodeMirror 6 底座，为全站 5 个业务组件共 16 处多行编辑框统一补齐 Markdown 快捷排版与 Prettier 源码规范化、Markdown 实时切换/分栏安全预览、Stage 差异化 `{{变量}}`/Markdown/JSON 自动补全与实时语法诊断、页面风格统一的 `Cmd/Ctrl+F` 悬浮查找替换条，以及嵌套安全的全屏工作视图。

**Architecture:** 采用三层单向依赖架构：纯逻辑编辑能力层（`src/lib/editor/`，无 DOM/React 依赖，Node 下 Vitest 直接单测）承载变量扫描/预览安全预处理、JSON 行列诊断与格式化、Markdown 排版命令及 Prettier 哨兵保护格式化、三类 CodeMirror 补全源；编辑器 UI 组件层（`src/components/editor/`）封装单行工具栏、React Portal 查找替换面板、`react-markdown` 安全预览、`z-[56]`/`z-[57]` 独立全屏弹窗及统一入口 `CodeEditor`；业务集成层将 16 处调用点按职责接入并清理外置重复 JSON 格式化控件。

**Tech Stack:** Next.js 16 App Router、React 19、TypeScript 5.9、Tailwind CSS 4、Radix UI（Dialog）、`@uiw/react-codemirror`、`@codemirror/autocomplete`、`@codemirror/commands`、`@codemirror/lint`、`@codemirror/search`、`react-markdown`、`remark-gfm`、`prettier`（`prettier/standalone` + `prettier/plugins/markdown` 按需动态导入）、Vitest 4。

**Spec:** `docs/superpowers/specs/2026-12-03-editor-upgrade-design.md`

## Global Constraints

- 全部 7 个新增依赖均本地安装打包（`@codemirror/autocomplete`、`@codemirror/commands`、`@codemirror/lint`、`@codemirror/search`、`react-markdown`、`remark-gfm`、`prettier`），禁止外部 CDN；`prettier/standalone` 与 `prettier/plugins/markdown` 必须通过动态 `import()` 懒加载，不得进入首屏 JS 包。
- 严格保留 `src/components/editor/code-editor.tsx` 中 `buildEditorTheme(isDark: boolean, readOnly: boolean)` 的签名与 `EditorView.darkTheme` 行为契约，确保 `tests/code-editor-theme.test.ts` 与既有全量 92 条测试持续通过。
- 严格保留 `CodeEditorHandle.insertAtCursor(snippet: string): void` 向后兼容（全屏打开期间须转发至全屏内活动编辑器实例）。
- 严格保留 PR #2 的 12 处 `data-tour` 锚点及 `tests/onboarding-tour.test.ts` 契约；不改动单行 `<Input>`、`PromptPreviewDialog`、`RawResponseDialog`、`GitCollabSheet`、`ManualMarkdownRenderer` 与 `/guide`。
- `EditorFullscreenDialog` 使用独立 Radix Dialog 遮罩 `z-[56]` 与主体 `z-[57]`（高于 `Sheet`/`Dialog` `z-50` 与 `ContextualHelpPopover` `z-[55]`，严格低于 `OnboardingTourOverlay` `z-[60]`/`z-[61]`）；CM6 补全/诊断浮窗使用 `z-[58]` 且留在 `.cm-editor` 内（`CodeEditor` 外层不使用 `overflow-hidden`，避免裁切浮窗且保证在 Radix 模态弹窗内可正常点击）。
- `Esc` 键严格分层关闭：「补全浮窗 → 查找面板 → 全屏弹窗 → 外层 Sheet/Dialog」，在补全浮窗与查找面板内关闭时必须同时 `preventDefault()` 与 `stopPropagation()`。
- Vitest 运行在 Node 环境（`vitest.config.ts` 中 `environment: "node"`），所有 `src/lib/editor/*.ts` 模块严禁导入 React 或依赖浏览器 `window`/`document`。

## Review Focus

1. **同行多下划线变量防斜体误解析与哨兵防碰撞**：输入 `结合 {{fence_data}} 和 {{data_snapshot}} 判断` 以及原文自带 `@@CVAR0:` 时，`prepareMarkdownForPreview` 与 `formatMarkdownWithPrettier` 均不得误解析 `_` 为斜体、不得转义下划线、不得与正文已有哨兵碰撞（归属 Task 1 & Task 2 单测）。
2. **变量自动补全防重复 `}}`**：光标位于 `{{fen|}}` 或 `{{fen|}` 时接受 `fence_data` 补全，必须吞掉右侧已有 `}`/`}}`，产出精确的 `{{fence_data}}` 而非 `{{fence_data}}}}`（归属 Task 3 单测）。
3. **JSON 空文档、多行语法错位与超长文档性能保护**：空字符串/纯空白不报错；多行缺逗号/引号错误能定位准确 1-based 行号与列号且 `offset` 不越界；大于 200 KB（`204_800` 字节）的 JSON 跳过键名扫描不卡顿（归属 Task 1 & Task 3 单测）。
4. **Markdown 预览 XSS 防护与代码围栏隔离**：`sanitizePreviewUrl` 剥离大小写混合或带前导空格的 `javascript:`/`data:`/`vbscript:` 链接；`prepareMarkdownForPreview` 跳过围栏代码块（```` ``` ```` / `~~~`）和行内反引号内的 `` `{{fence_data}}` ``，保持代码字面显示（归属 Task 1 单测）。
5. **全屏与嵌套弹窗层级 + `Esc` 逐层关闭 + `insertAtCursor` 转发**：在 `SkillLibrarySheet`、`ConflictResolverDialog` 内打开全屏，并在全屏内触发查找面板与补全浮窗后按 `Esc` 逐层关闭不误关外层；全屏时卸载原位 CM6 实例避免双实例竞争，点击变量芯片仍准确插入光标处（归属 Task 4 & Task 5 实现 + Task 7 浏览器端实测）。

---

## File Structure

| 文件路径 | 操作 | 职责说明 | 归属 Task |
|---|---|---|---|
| `package.json`, `pnpm-lock.yaml` | Modify | 安装 7 个编辑器扩展与 Markdown/Prettier 依赖 | Task 1 |
| `src/lib/editor/variable-highlight.ts` | Create | 变量扫描、`pickSafeSentinelPrefix`、预览安全预处理与 URL 白名单过滤 | Task 1 |
| `src/lib/editor/json-diagnostics.ts` | Create | JSON 行列错误解析与 2 空格格式化纯函数 | Task 1 |
| `tests/editor-variable-highlight.test.ts` | Create | 变量扫描、同行多变量防斜体、代码围栏隔离与 XSS URL 过滤测试 | Task 1 |
| `tests/editor-json-diagnostics.test.ts` | Create | JSON 空文本、合法/非法行列定位与格式化测试 | Task 1 |
| `src/lib/editor/markdown-formatter.ts` | Create | 10 类 Markdown 快捷排版命令与 Prettier 哨兵保护异步格式化 | Task 2 |
| `tests/editor-markdown-formatter.test.ts` | Create | 排版命令切替、真实 Prettier 规范化与哨兵保护测试 | Task 2 |
| `src/lib/editor/completion-sources.ts` | Create | Stage 变量、Markdown `/` 片段与 JSON 关键字/键名补全源 | Task 3 |
| `tests/editor-completions.test.ts` | Create | 基于 `EditorState`/`CompletionContext` 的三类补全与防重复 `}}` 测试 | Task 3 |
| `src/components/editor/editor-search-panel.tsx` | Create | `countSearchMatches` 计数助手与 Portal 自定义查找替换面板 | Task 4 |
| `src/components/editor/markdown-preview.tsx` | Create | `react-markdown` + `remark-gfm` 安全渲染与变量胶囊徽章 | Task 4 |
| `src/components/editor/editor-fullscreen-dialog.tsx` | Create | `z-[56]`/`z-[57]` 全屏弹窗容器（支持嵌套在 Sheet/Dialog 之上） | Task 4 |
| `src/components/editor/editor-toolbar.tsx` | Create | 紧凑/完整单行工具栏、JSON 状态胶囊、视图切换与全屏按钮 | Task 4 |
| `tests/editor-search-helpers.test.ts` | Create | 搜索匹配计数、活动索引与非法正则安全降级测试 | Task 4 |
| `src/components/editor/code-editor.tsx` | Modify | 统一入口升级：主题扩展、变量高亮插件、Portal 查找、JSON lint、全屏接管 | Task 5 |
| `tests/code-editor-theme.test.ts` | Modify | 保持既有深浅主题 facet 契约并覆盖新增主题规则 | Task 5 |
| `src/components/studio/prompt-editor-card.tsx` | Modify | 透传 `variables`/`accent`/`toolbarMode`/`title` | Task 6 |
| `src/components/studio/stage1-panel.tsx` | Modify | 接入升级参数并移除重复外置 JSON 格式化按钮 | Task 6 |
| `src/components/studio/stage2-panel.tsx` | Modify | 接入升级参数并移除重复外置 JSON 格式化按钮（保留同步开关） | Task 6 |
| `src/components/studio/skill-library-sheet.tsx` | Modify | 传入 `title` 并移除遮挡 tooltip 的多余滚动裁切 | Task 6 |
| `src/components/studio/conflict-resolver-dialog.tsx` | Modify | 融合编辑器传入 `toolbarMode="compact"` 与动态标题 | Task 6 |
| `tests/editor-integration-contract.test.ts` | Create | 校验 16 处接入、重复按钮移除与既有 `data-tour` 契约 | Task 6 |

---

### Task 1: 安装依赖并实现纯逻辑基础模块（变量扫描/预览预处理 + JSON 诊断/格式化）

**Files:**
- Modify: `package.json`, `pnpm-lock.yaml`
- Create: `src/lib/editor/variable-highlight.ts`
- Create: `src/lib/editor/json-diagnostics.ts`
- Create: `tests/editor-variable-highlight.test.ts`
- Create: `tests/editor-json-diagnostics.test.ts`

**Interfaces:**
- Produces (`src/lib/editor/variable-highlight.ts`):
  - `export interface EditorVariableSpec { readonly key: string; readonly label: string; }`
  - `export interface TemplateVariableMatch { key: string; from: number; to: number; status: "valid" | "unknown"; }`
  - `export function scanTemplateVariables(text: string, allowedKeys?: ReadonlySet<string>): TemplateVariableMatch[]`
  - `export function pickSafeSentinelPrefix(source: string, base?: string): string`
  - `export function prepareMarkdownForPreview(source: string): { markdown: string; sentinelPrefix: string }`
  - `export function extractPreviewVariableKey(codeText: string, sentinelPrefix: string): string | null`
  - `export function sanitizePreviewUrl(rawUrl: string): string`
- Produces (`src/lib/editor/json-diagnostics.ts`):
  - `export interface JsonDiagnostic { offset: number; line: number; column: number; message: string; rawMessage: string; }`
  - `export function parseJsonDiagnostic(text: string): JsonDiagnostic | null`
  - `export function formatJsonText(text: string): { ok: true; text: string } | { ok: false; diagnostic: JsonDiagnostic }`

- [ ] **Step 1: 安装 7 个新增依赖**
  Run: `pnpm add @codemirror/autocomplete @codemirror/commands @codemirror/lint @codemirror/search react-markdown remark-gfm prettier`
- [ ] **Step 2: 编写失败单测 `tests/editor-variable-highlight.test.ts` 与 `tests/editor-json-diagnostics.test.ts`**
- [ ] **Step 3: 运行单测确认红灯**
  Run: `pnpm vitest run tests/editor-variable-highlight.test.ts tests/editor-json-diagnostics.test.ts`
- [ ] **Step 4: 实现 `src/lib/editor/variable-highlight.ts` 与 `src/lib/editor/json-diagnostics.ts`**
- [ ] **Step 5: 运行 `pnpm test && pnpm typecheck` 确认通过**
- [ ] **Step 6: 提交 Task 1**

---

### Task 2: 纯逻辑模块 — Markdown 快捷排版命令与 Prettier 哨兵保护格式化

**Files:**
- Create: `src/lib/editor/markdown-formatter.ts`
- Create: `tests/editor-markdown-formatter.test.ts`

**Interfaces:**
- Consumes: `pickSafeSentinelPrefix` from `@/lib/editor/variable-highlight`
- Produces (`src/lib/editor/markdown-formatter.ts`):
  - `export type MarkdownToolbarCommand = "h2" | "h3" | "bold" | "italic" | "code" | "codeblock" | "ul" | "ol" | "quote" | "table";`
  - `export interface TextEditResult { from: number; to: number; insert: string; selectionFrom: number; selectionTo: number; }`
  - `export function applyMarkdownCommand(doc: string, from: number, to: number, command: MarkdownToolbarCommand): TextEditResult`
  - `export interface ProtectedVariablesResult { text: string; sentinelPrefix: string; tokens: string[]; }`
  - `export function protectTemplateVariables(source: string): ProtectedVariablesResult`
  - `export function restoreTemplateVariables(formatted: string, protectedData: ProtectedVariablesResult): { ok: true; text: string } | { ok: false; reason: string }`
  - `export type MarkdownFormatResult = { ok: true; text: string; changed: boolean } | { ok: false; code: "SENTINEL_MISMATCH" | "FORMAT_ERROR"; message: string };`
  - `export async function formatMarkdownWithPrettier(source: string, customFormatter?: (text: string) => Promise<string>): Promise<MarkdownFormatResult>`

- [ ] **Step 1: 编写失败单测 `tests/editor-markdown-formatter.test.ts`**
- [ ] **Step 2: 运行单测确认红灯**
- [ ] **Step 3: 实现 `src/lib/editor/markdown-formatter.ts`**
- [ ] **Step 4: 运行 `pnpm test && pnpm typecheck` 确认通过**
- [ ] **Step 5: 提交 Task 2**

---

### Task 3: 纯逻辑模块 — Stage 变量、Markdown 片段与 JSON 自动补全源

**Files:**
- Create: `src/lib/editor/completion-sources.ts`
- Create: `tests/editor-completions.test.ts`

**Interfaces:**
- Consumes: `EditorVariableSpec` from `@/lib/editor/variable-highlight`, `@codemirror/autocomplete`
- Produces (`src/lib/editor/completion-sources.ts`):
  - `export const MAX_JSON_KEY_SCAN_BYTES = 204_800;`
  - `export function computeVariableCompletionReplaceTo(doc: string, pos: number): number`
  - `export function createPromptVariableCompletionSource(variables: readonly EditorVariableSpec[]): CompletionSource`
  - `export function createMarkdownSnippetCompletionSource(): CompletionSource`
  - `export function extractJsonDocumentKeys(text: string): string[]`
  - `export function createJsonCompletionSource(): CompletionSource`

- [ ] **Step 1: 编写失败单测 `tests/editor-completions.test.ts`**
- [ ] **Step 2: 运行单测确认红灯**
- [ ] **Step 3: 实现 `src/lib/editor/completion-sources.ts`**
- [ ] **Step 4: 运行 `pnpm test && pnpm typecheck` 确认通过**
- [ ] **Step 5: 提交 Task 3**

---

### Task 4: 编辑器子 UI 组件（查找替换面板、Markdown 安全预览、全屏弹窗、工具栏）

**Files:**
- Create: `src/components/editor/editor-search-panel.tsx`
- Create: `src/components/editor/markdown-preview.tsx`
- Create: `src/components/editor/editor-fullscreen-dialog.tsx`
- Create: `src/components/editor/editor-toolbar.tsx`
- Create: `tests/editor-search-helpers.test.ts`

- [ ] **Step 1: 编写失败单测 `tests/editor-search-helpers.test.ts`**
- [ ] **Step 2: 运行单测确认红灯**
- [ ] **Step 3: 实现 `editor-search-panel.tsx`、`markdown-preview.tsx`、`editor-fullscreen-dialog.tsx`、`editor-toolbar.tsx`**
- [ ] **Step 4: 运行 `pnpm test && pnpm typecheck` 确认通过**
- [ ] **Step 5: 提交 Task 4**

---

### Task 5: 升级统一入口 `CodeEditor` 与主题、补全、诊断、快捷键、全屏装配

**Files:**
- Modify: `src/components/editor/code-editor.tsx`
- Modify: `tests/code-editor-theme.test.ts`

- [ ] **Step 1: 在 `tests/code-editor-theme.test.ts` 追加新主题/扩展测试并确认红灯**
- [ ] **Step 2: 升级 `src/components/editor/code-editor.tsx`**
- [ ] **Step 3: 运行 `pnpm test && pnpm typecheck` 确认通过**
- [ ] **Step 4: 提交 Task 5**

---

### Task 6: 全站 5 个业务组件（16 处编辑框）接入与契约测试

**Files:**
- Modify: `src/components/studio/prompt-editor-card.tsx`
- Modify: `src/components/studio/stage1-panel.tsx`
- Modify: `src/components/studio/stage2-panel.tsx`
- Modify: `src/components/studio/skill-library-sheet.tsx`
- Modify: `src/components/studio/conflict-resolver-dialog.tsx`
- Create: `tests/editor-integration-contract.test.ts`

- [ ] **Step 1: 接入全部 5 个业务组件（16 处 `CodeEditor` 实例）**
- [ ] **Step 2: 编写 `tests/editor-integration-contract.test.ts` 验证全部接入与契约**
- [ ] **Step 3: 运行 `pnpm typecheck && pnpm test` 确认全部通过**
- [ ] **Step 4: 提交 Task 6**

---

### Task 7: 生产构建校验与浏览器端真实交互验收

- [ ] **Step 1: 运行 `pnpm typecheck && pnpm test && pnpm build` 验证零报错构建**
- [ ] **Step 2: 启动生产服务并由 `browser` 子代理实测登录、Stage 1 Markdown/JSON、查找替换、深浅色与字号联动、Skill 库全屏 `Esc` 分层关闭**
- [ ] **Step 3: 停止后台服务，处理验收问题（若有），并运行最终全套验证输出汇报**
