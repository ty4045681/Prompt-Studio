# 全站编辑框能力升级技术设计文档

## 1. 背景、目标边界与选型对比

当前服务中涉及 Prompt 编排、上下文数据、Skill 文档与分支冲突合并的多行编辑框已统一收口在 [code-editor.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/editor/code-editor.tsx)，底层封装 `@uiw/react-codemirror`（CodeMirror 6）。然而现行封装仅开启了行号、基础语法高亮、括号匹配与自动换行，关闭了代码折叠与自动补全，未提供 Markdown 排版工具栏与源码规范化，未提供 Markdown 实时预览，也未对 `@codemirror/search` 面板做样式与交互定制；用户在任意编辑框按下 `Cmd/Ctrl+F` 时直接弹出 CodeMirror 默认未美化的原生浏览器表单控件，与页面整体 Tailwind CSS 和 Radix UI 视觉语言割裂。

### 1.1 目标、非目标与反目标

- **设计目标**：在保持源码编辑对模板变量与 Git 按行对比无损的前提下，为全站 16 处多行编辑框提供统一升级：
  1. **Markdown 格式化**：提供紧凑排版工具栏（标题、加粗、斜体、行内代码、代码块、无序/有序列表、引用、表格插入）与基于本地按需加载 Prettier 的一键源码规范化；
  2. **Markdown 实时预览**：支持在「源码 / 分栏 / 预览」三种视图间切换，按项目深浅色主题与 4 档字号渲染 GFM 语法与内联 `{{变量}}` 徽章；
  3. **智能自动补全**：在 Prompt 编辑框中按所属阶段提供 `{{变量}}` 与中文说明联想，在 Markdown 编辑框提供常用结构片段补全，在 JSON 编辑框提供关键字与当前文档键名补全，并同步开启 JSON 实时语法诊断与代码折叠；
  4. **统一风格的查找与替换面板**：通过 `@codemirror/search` 的 `createPanel` 接管 `Cmd/Ctrl+F` 与 `Cmd/Ctrl+H`，使用 `ReactDOM.createPortal` 渲染与页面主题、圆角、字号令牌一致的悬浮查找替换条；
  5. **全屏放大编辑**：支持所有编辑框一键弹出宽屏居中工作视图，Markdown 全屏默认启用分栏预览。
- **本期非目标**：
  - 不改动全站单行 `<Input>` 表单控件（例如模型参数、分支名、密钥配置与搜索框）；
  - 不改造只读文本弹窗（[prompt-preview-dialog.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/prompt-preview-dialog.tsx)、[raw-response-dialog.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/raw-response-dialog.tsx) 中的 `<pre>`）及分支对比只读视图（[git-collab-sheet.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/git-collab-sheet.tsx) 的 `LineDiffView`）；
  - 不改动 `/guide` 使用手册页面及 [manual-markdown-renderer.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/manual/manual-markdown-renderer.tsx)；
  - 不引入所见即所得（WYSIWYG）富文本模式、多人实时协同光标或外部 CDN 脚本依赖。
- **反目标（必须避免）**：
  - 不破坏 [code-editor-theme.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/code-editor-theme.test.ts) 对 `buildEditorTheme(isDark, readOnly)` 函数签名与 `EditorView.darkTheme` 的测试契约；
  - 不破坏 [onboarding-tour.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/onboarding-tour.test.ts) 依赖的 12 处 `data-tour` 锚点及焦点归还行为；
  - 不在 Prettier 格式化或 Markdown 预览解析过程中误转义、删改或拆断 `{{fence_data}}` 等双花括号模板变量；
  - 不在查找面板或全屏编辑弹窗内按下 `Esc` 时将关闭事件冒泡给外层的 [skill-library-sheet.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/skill-library-sheet.tsx) 或 [conflict-resolver-dialog.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/conflict-resolver-dialog.tsx)；
  - 不把 `prettier/standalone` 及其 Markdown 解析插件打入首屏初始 JavaScript 包。

### 1.2 第三方组件技术选型对比

围绕 React 19 与 Next.js 16 客户端水合兼容性、主工作台同屏挂载 6 个以上编辑框时的内存与渲染开销、深浅色与 4 档字号联动能力以及无外网 CDN 运行要求，对三条可行方案做如下评估（*表 1*）。此外，直接基于 `<textarea>` 的 `@uiw/react-md-editor` 缺乏编辑器级自动补全、括号匹配与精准查找高亮能力，而原生 DOM 管理的 `vditor` 与 React 19 严格模式清理及 Tailwind 样式体系存在较高冲突成本，两者在初筛阶段即已排除。

*表 1：全站编辑框第三方组件技术方案对比*

| 方案名称 | 核心组件组合 | 性能与多实例开销 | 风格一致与定制能力 | 选型结论 |
|---|---|---|---|---|
| 方案 A：CodeMirror 6 完整生态扩展（已选用） | `@codemirror/autocomplete`、`@codemirror/search`、`@codemirror/lint`、`@codemirror/commands`、`react-markdown`、`remark-gfm`、`prettier/standalone` | 编辑内核按需加载且无后台 Worker 内存膨胀，主工作台同屏挂载 6 个以上实例保持轻量响应，Prettier 通过动态导入延迟到首次格式化时加载 | 自定义查找面板经由 React Portal 接入，工具栏、补全弹窗与预览区全部复用项目设计令牌，Stage 1 与 Stage 2 变量补全可精确区分作用域 | **已选用**（用户确认） |
| 方案 B：替换为 Monaco Editor | `@monaco-editor/react`（或本地打包 `monaco-editor`）外接 `react-markdown` 与 `prettier` | 编辑器核心体积达数兆字节且为语言服务启动独立 Worker，同屏多实例切换和首屏初始化内存占用显著高于 CodeMirror 6，Next.js 本地 Worker 打包配置复杂 | 自带 Find Widget 与 IntelliSense 浮层采用 VS Code 独立样式体系，与页面 Tailwind/Radix 外观存在割裂，仍需自建 Markdown 工具栏与预览区 | 未选用 |
| 方案 C：按内容类型拆分为 `md-editor-rt` 与 CodeMirror 6 | 11 处 Markdown 编辑框改用 `md-editor-rt`，4 处 JSON 与冲突编辑框保留 CodeMirror 6 | 同一页面同时存在两套编辑器外框样式与查找交互，Stage 1 和 Stage 2 紧凑高度下成品工具栏空间偏挤 | `md-editor-rt` 默认通过外部 CDN 拉取 Prettier 脚本，且其 `codeMirrorExtensions` 为全局单例配置，难以按 Stage 区分变量补全与 4 档字号令牌 | 未选用 |

---

## 2. 总体架构与模块职责边界

升级后的编辑系统采用「纯逻辑编辑能力层 → 编辑器界面组件层 → 业务面板集成层」三层单向依赖结构，各层职责与依赖流向如 *图 1* 所示。其中纯逻辑层不引用 `react` 或浏览器 DOM 接口，可由 Vitest 在 Node 环境中直接测试。

*图 1：全站编辑框升级模块划分与依赖流向*

```mermaid
flowchart LR
  subgraph Pure["纯逻辑编辑能力层 (src/lib/editor)"]
    Fmt["markdown-formatter.ts (Markdown 命令变换与 Prettier 保护封装)"]
    Comp["completion-sources.ts (Stage 变量与 Markdown/JSON 补全源)"]
    Diag["json-diagnostics.ts (JSON 行列诊断与 2 空格格式化)"]
    VarScan["variable-highlight.ts (双花括号变量区间扫描器)"]
  end

  subgraph UI["编辑器界面组件层 (src/components/editor)"]
    Entry["code-editor.tsx (统一入口与 CodeMirror 6 装配)"]
    Toolbar["editor-toolbar.tsx (紧凑与完整工具栏)"]
    Search["editor-search-panel.tsx (Portal 自定义查找替换面板)"]
    Preview["markdown-preview.tsx (react-markdown 安全渲染与变量徽章)"]
    Fullscreen["editor-fullscreen-dialog.tsx (z-56/z-57 全屏工作弹窗)"]
  end

  subgraph Studio["业务面板集成层 (src/components/studio)"]
    PromptCard["prompt-editor-card.tsx (Stage 1/2 提示词模板)"]
    Stage1["stage1-panel.tsx (围栏/快照/知识库/候选集/规范)"]
    Stage2["stage2-panel.tsx (Skill/围栏/快照/思考过程/规范)"]
    SkillSheet["skill-library-sheet.tsx (Skill 文档编辑)"]
    ConflictDlg["conflict-resolver-dialog.tsx (分支冲突融合编辑)"]
  end

  Fmt --> Toolbar
  Fmt --> Entry
  Comp --> Entry
  Diag --> Entry
  Diag --> Toolbar
  VarScan --> Entry
  VarScan --> Preview
  Toolbar --> Entry
  Search --> Entry
  Preview --> Entry
  Fullscreen --> Entry
  Entry --> PromptCard
  Entry --> Stage1
  Entry --> Stage2
  Entry --> SkillSheet
  Entry --> ConflictDlg
```

### 2.1 纯逻辑编辑能力层（`src/lib/editor/`）

- **[markdown-formatter.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/editor/markdown-formatter.ts)**：
  - `applyMarkdownCommand(doc, selection, command)`：根据当前选区计算无副作用的文本替换变更与光标新位置，支持 `h2`、`h3`、`bold`、`italic`、`code`、`codeblock`、`ul`、`ol`、`quote`、`table` 十类快捷排版命令。对行内格式在非空选区自动包裹或去包裹标记，在空选区插入占位文本并选中占位词；对块级格式按当前行或选中多行前缀切换。
  - `formatMarkdownWithPrettier(source)`：异步动态加载 `prettier/standalone` 与 `prettier/plugins/markdown`，固定采用 `parser: "markdown"`、`proseWrap: "preserve"`、`tabWidth: 2`。针对 Prompt 模板中同行出现多个带下划线的 `{{var_a}} ... {{var_b}}` 占位符时 CommonMark 容易将两个下划线之间的内容误判为斜体并在格式化时改写符号的问题，执行三步保护：格式化前将全部 `{{...}}` 提取为不含下划线与 Markdown 特殊字符的哨兵令牌（形如 `@@CVAR0@@`）；格式化完成后按顺序核对所有哨兵数量与编号集合是否完全一致；一致时还原原始占位符并仅在文本确实变化时返回变更结果，任何哨兵丢失或数量漂移则立即中止并抛出受控保护错误。
- **[completion-sources.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/editor/completion-sources.ts)**：
  - `createPromptVariableCompletionSource(variables)`：当编辑器绑定了 `variables` 且光标左侧匹配 `/\{\{[a-zA-Z0-9_]*$/` 或 `/\{[a-zA-Z0-9_]*$/` 时触发补全列表，展示 `{{key}}`、中文 `label` 与变量说明；应用补全时向前吞掉已输入的前缀 `{` 或 `{{`，并向后检测紧邻字符是否为 `}` 或 `}}`，避免产出 `{{fence_data}}}}` 之类的多余右括号。
  - `createMarkdownSnippetCompletionSource()`：在 `language === "markdown"` 时，于行首或空白符后匹配 `/\/[a-z0-9]*$/`（斜杠命令）或显式按 `Ctrl+Space` 触发时，提供标题、代码块（含 `json` 围栏）、表格模板、任务列表、引用块与分割线共 6 组常用 Markdown 结构片段（使用 CodeMirror `snippetCompletion` 支持 `${}` 光标占位跳转）。
  - `createJsonCompletionSource()`：在 `language === "json"` 时，于引号外提供 `true`、`false`、`null` 关键字补全，并在输入键名引号内提取当前 JSON 文档中已出现过的字段名作为上下文补全候选项（对超过 200 KB 的文本跳过正则扫描以控制耗时）。
- **[json-diagnostics.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/editor/json-diagnostics.ts)**：
  - `parseJsonDiagnostic(text)`：当文本去空白后为空时不报语法错误（允许空草稿状态）；非空时调用 `JSON.parse`，若失败则从 V8/JavaScript 引擎异常消息中解析位置信息（适配 `at position N` 及 `line X column Y` 两种格式），换算为 clamped `offset`、1-based `line` 与 `column` 以及简明中文提示，供 `@codemirror/lint` 的 `linter` 回调与工具栏错误胶囊共用。
  - `formatJsonText(text)`：执行 `JSON.stringify(JSON.parse(text), null, 2)`；合法时返回格式化文本，非法时返回 `parseJsonDiagnostic` 诊断对象，替代原本散落在 [stage1-panel.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/stage1-panel.tsx) 与 [stage2-panel.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/stage2-panel.tsx) 中的两份 `tryFormatJson`。
- **[variable-highlight.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/editor/variable-highlight.ts)**：
  - `scanTemplateVariables(text, allowedKeys)`：扫描文档中所有符合 `/\{\{([a-zA-Z0-9_]+)\}\}/g` 的区间，当传入 `allowedKeys` 时区分「已声明变量（valid）」与「未识别变量（unknown）」。该纯函数同时驱动 CodeMirror 编辑区装饰器插件（`ViewPlugin`）与 Markdown 预览区的内联变量徽章预处理。

### 2.2 编辑器界面组件层（`src/components/editor/`）

- **[code-editor.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/editor/code-editor.tsx)**：保留现有 `CodeEditor`、`CodeEditorHandle`、`CodeEditorLanguage` 与 `buildEditorTheme(isDark, readOnly)` 导出；扩展 `basicSetup` 装配（开启 `foldGutter`、`foldKeymap`、`autocompletion`、`closeBrackets`、`closeBracketsKeymap`、`highlightSelectionMatches`，关闭默认 `searchKeymap` 对原生查找框的依赖，改由自定义 `search({ top: true, createPanel })` 与定制 `keymap` 接管）；协调工具栏、源码区/分栏/预览区布局、查找面板 Portal 与全屏工作弹窗。
- **[editor-toolbar.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/editor/editor-toolbar.tsx)**：渲染高度固定 `h-8` 的单行工具栏，依据 `language`、`toolbarMode`、`readOnly` 与当前视图模式动态编排工具按钮、Prettier 加载态、JSON 实时语法错误胶囊（点击可将光标滚动并定位到报错行），以及查找替换入口与全屏展开按钮。
- **[editor-search-panel.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/editor/editor-search-panel.tsx)**：通过 `ReactDOM.createPortal` 渲染进 `@codemirror/search` `createPanel(view)` 提供的原生 Panel DOM 容器中，使其天然继承外层 `ThemeProvider` 与 `FontSizeProvider` 上下文，无需额外创建独立 React Root。查找输入框显式标注 `main-field="true"` 以满足 CodeMirror 自动聚焦约定；支持双向同步 `getSearchQuery(view.state)`、实时计数（使用 `query.getCursor(state.doc)` 迭代，上限 5000 处避免大文档阻塞主线程，超出显示 `5000+`）、大小写敏感/全词/正则切换、非法正则表达式红框校验提示、可折叠替换行（`readOnly` 时隐藏替换区），以及在搜索输入框内拦截 `Esc` 冒泡并调用 `closeSearchPanel(view)` 归还焦点到编辑器。
- **[markdown-preview.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/editor/markdown-preview.tsx)**：使用 `react-markdown` 与 `remark-gfm`（不启用 `rehype-raw`，保持默认 HTML 转义）渲染预览内容，并通过 `React.useDeferredValue` 缓冲高频键入。内置轻量 `remark` 文本节点转换器，将 `{{key}}` 替换为自定义内联节点后渲染为圆角徽章，既避免同行多个含下划线的变量被 CommonMark 解析为 `<em>`，又能按 `variables` 注册列表高亮已识别与未识别变量。自定义 `urlTransform` 仅放行 `https://`、`http://`、`/` 与 `#` 链接，外链默认附带 `target="_blank" rel="noopener noreferrer"`；容器样式绑定 `var(--editor-font-size)` 与项目深浅色变量。
- **[editor-fullscreen-dialog.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/editor/editor-fullscreen-dialog.tsx)**：基于 `@radix-ui/react-dialog` 原语独立封装遮罩（`z-[56]`）与弹窗内容（`z-[57]`），使全屏容器在层级上位于外层的 `Sheet`/`Dialog`（`z-50`）与 `ContextualHelpPopover`（`z-[55]`）之上，同时严格低于 `OnboardingTourOverlay`（`z-[60]`/`z-[61]`）。尺寸为 `w-[94vw] max-w-6xl h-[88vh]`；打开全屏时原位编辑器退化为轻量提示占位框并卸载原位 CodeMirror 实例，避免双实例竞争选区或产生分叉的撤销历史栈；若调用方传入 `variables`，全屏弹窗顶部渲染可点击的变量插入芯片条；Markdown 编辑框在全屏模式下默认切换为「分栏预览」视图。

### 2.3 新增依赖清单

本次升级引入的 7 个 npm 包及其客户端加载策略如 *表 2* 所示，全部由本地构建打包，不依赖任何外部 CDN。

*表 2：全站编辑框升级新增第三方依赖清单*

| 包名 | 用途说明 | 打包与加载方式 |
|---|---|---|
| `@codemirror/autocomplete` | 提供变量、Markdown 片段与 JSON 补全浮窗及括号自动闭合 | 客户端常规打包 |
| `@codemirror/commands` | 提供编辑器撤销/重做单事务命令与默认编辑快捷键扩展 | 客户端常规打包 |
| `@codemirror/lint` | 提供 JSON 实时语法诊断波浪线、行号槽错误图标与错误悬停提示 | 客户端常规打包 |
| `@codemirror/search` | 提供搜索状态管理、`SearchQuery` 匹配高亮与自定义 `createPanel` 宿主能力 | 客户端常规打包 |
| `react-markdown` | 安全渲染 Markdown 实时预览区，原生兼容 React 19 | 客户端常规打包 |
| `remark-gfm` | 为 `react-markdown` 补充表格、任务列表、删除线与自动链接支持 | 客户端常规打包 |
| `prettier` | 通过 `prettier/standalone` 与 `prettier/plugins/markdown` 规范化 Markdown 源码 | 动态 `import()` 懒加载，不进入首屏包 |

---

## 3. 组件接口契约、交互状态机与工具栏规范

### 3.1 `CodeEditor` 公开接口契约

升级后的 `CodeEditor` 保持对所有既有必选与可选属性的向后兼容，新增能力均通过可选属性开启，公开契约如 *表 3* 所示。

*表 3：`CodeEditorProps` 与 `CodeEditorHandle` 公开契约*

| 所属符号 | 属性或方法名 | 类型与允许值 | 默认值 | 行为与约束说明 |
|---|---|---|---|---|
| `CodeEditorProps` | `value` | `string` | 必填 | 受控文本内容；外部修改（如切换预设、同步 Stage 1）时同步更新编辑器文档 |
| `CodeEditorProps` | `onChange` | `(val: string) => void` | `undefined` | 文档变化回调；包含键入、工具栏命令、Prettier/JSON 格式化与查找替换 |
| `CodeEditorProps` | `language` | `"markdown" \| "json" \| "text"` | `"markdown"` | 控制语法高亮、补全源、诊断规则与工具栏功能集 |
| `CodeEditorProps` | `readOnly` | `boolean` | `false` | 只读态隐藏格式化/排版按钮与查找替换行，保留折叠、查找与预览/全屏 |
| `CodeEditorProps` | `height` | `string` | `undefined` | 固定高度（若设置则透传给 CodeMirror） |
| `CodeEditorProps` | `minHeight` | `string` | `"140px"` | 源码区最小高度；预览区与分栏容器同步沿用此约束 |
| `CodeEditorProps` | `maxHeight` | `string` | `"340px"` | 源码区与预览区最大高度；内容超出时独立滚动 |
| `CodeEditorProps` | `placeholder` | `string` | `undefined` | 空内容提示文本 |
| `CodeEditorProps` | `className` | `string` | `undefined` | 外层容器追加样式类名 |
| `CodeEditorProps` | `ariaLabel` | `string` | `undefined` | 透传至 CodeMirror 内容区 `aria-label` 与无障碍标识 |
| `CodeEditorProps` | `variables` | `readonly { key: string; label: string }[]` | `undefined` | 传入后启用 `{{变量}}` 补全、高亮装饰、未知变量提醒与预览变量徽章 |
| `CodeEditorProps` | `accent` | `"stage1" \| "stage2" \| "default"` | `"default"` | 决定已识别变量胶囊在编辑区与预览区的主题色系 |
| `CodeEditorProps` | `toolbarMode` | `"full" \| "compact" \| "none"` | `"full"` | `full` 展示全部排版与视图按钮；`compact` 精简为格式化、视图切换、查找与全屏 |
| `CodeEditorProps` | `title` | `string` | `undefined` | 全屏弹窗标题；未传时回退为 `ariaLabel` 或 `"编辑器"` |
| `CodeEditorProps` | `defaultViewMode` | `"source" \| "split" \| "preview"` | `"source"` | Markdown 编辑器初始展示视图；非 Markdown 语言固定为 `"source"` |
| `CodeEditorProps` | `enableFullscreen` | `boolean` | `true` | 控制工具栏右侧是否提供「全屏编辑」入口按钮 |
| `CodeEditorHandle` | `insertAtCursor` | `(snippet: string) => void` | 实例方法 | 在当前活动实例光标选区插入文本；全屏打开期间自动转发至全屏内实例 |

### 3.2 全站 16 处编辑框配置映射

全站 5 个业务组件中的 16 处多行编辑框均通过调整现有 `<CodeEditor>` 调用参数完成接入，具体分布与外层容器调整见 *表 4*。

*表 4：全站 16 处 `CodeEditor` 业务接入配置映射*

| 所在组件 | 对应编辑字段（数量） | `language` | `toolbarMode` | `variables` 与 `accent` | 外层调用方清理或保留元素 |
|---|---|---|---|---|---|
| `PromptEditorCard`（Stage 1） | System Prompt（1 处） | `"markdown"` | `"compact"` | `STAGE1_VARIABLES` + `"stage1"` | 保留顶部变量芯片栏、字数统计与 `onFocusCapture` |
| `PromptEditorCard`（Stage 1） | User Prompt（1 处） | `"markdown"` | `"full"` | `STAGE1_VARIABLES` + `"stage1"` | 保留顶部变量芯片栏、字数统计与 `onFocusCapture` |
| `PromptEditorCard`（Stage 2） | System Prompt（1 处） | `"markdown"` | `"compact"` | `STAGE2_VARIABLES` + `"stage2"` | 保留顶部变量芯片栏、字数统计与 `onFocusCapture` |
| `PromptEditorCard`（Stage 2） | User Prompt（1 处） | `"markdown"` | `"full"` | `STAGE2_VARIABLES` + `"stage2"` | 保留顶部变量芯片栏、字数统计与 `onFocusCapture` |
| `Stage1Panel` | 围栏数据、真实数据快照（2 处） | `"json"` | `"full"` | 不传入 | 移除顶部外置的「格式化 JSON」按钮与 `tryFormatJson`、`jsonFormatWarn` 状态 |
| `Stage1Panel` | 官方标准知识库、决策域候选集（2 处） | `"markdown"` | `"full"` | 不传入 | 无外层按钮需要移除 |
| `Stage1Panel` | 输出格式规范（1 处） | `"markdown"` | `"compact"` | 不传入 | 保留外层折叠条与输出字段徽章 |
| `Stage2Panel` | 命中 Skill 文档内容（1 处） | `"markdown"` | `"full"` | 不传入 | 保留外层文件名标识与「在 Skill 库编辑」跳转按钮 |
| `Stage2Panel` | 围栏数据、真实数据快照（2 处） | `"json"` | `"full"` | 不传入 | 保留外层「同步 Stage 1」`Switch`；移除外置「格式化 JSON」按钮与 `tryFormatJson`、`jsonWarn` 状态 |
| `Stage2Panel` | Stage 1 思考过程（1 处） | `"markdown"` | `"compact"` | 不传入 | 无外层按钮需要移除 |
| `Stage2Panel` | 输出结构规范（1 处） | `"markdown"` | `"compact"` | 不传入 | 保留外层折叠条与输出字段徽章 |
| `SkillLibrarySheet` | Skill 文档编辑区（1 处） | `"markdown"` | `"full"` | 不传入 | 保留外层下载、删除、保存与重命名控件 |
| `ConflictResolverDialog` | 融合结果编辑区（1 处） | `"json"` 或 `"markdown"` | `"compact"` | 不传入 | 保留上方 Base/Ours/Theirs 三栏只读对比与「采用当前/采用目标/手动融合」按钮 |

### 3.3 工具栏分布与交互状态流转

工具栏固定在编辑框顶部边框内侧（`border-b border-border bg-muted/40 h-8 px-2`），按如下区域从左到右排布，并随屏幕宽度不足自动横向折叠或隐藏次要标签文字：
- **`markdown` + `toolbarMode="full"`**：左侧「标题 H2/H3、加粗、斜体、行内代码、代码块、无序列表、引用、表格」，紧接分隔线与「规范化（Prettier）」按钮；右侧「源码 / 分栏 / 预览」三段切换、查找替换图标按钮、全屏展开按钮。
- **`markdown` + `toolbarMode="compact"`**：省略排版快捷图标，保留「规范化（Prettier）」、右侧「源码 / 分栏 / 预览」切换、查找替换与全屏展开按钮。
- **`json`**：左侧「格式化 JSON」按钮与折叠/展开辅助提示，右侧实时语法状态徽标（「JSON 合法」或红色可点击「第 N 行有语法错误」）、查找替换与全屏展开按钮。
- **只读模式（`readOnly === true`）**：隐藏所有修改类操作（Markdown 排版按钮、Prettier 按钮、JSON 格式化按钮），保留 Markdown 视图切换、JSON 语法错误状态徽标、查找按钮与全屏展开按钮（只读全屏便于大段阅读）。

编辑框在视图切换、查找替换、全屏打开以及 `Esc` 分层退出时的状态流转如 *图 2* 所示。

*图 2：编辑器视图模式、查找面板与全屏弹窗状态流转*

```mermaid
stateDiagram-v2
  [*] --> InPlace: 挂载编辑器

  state "原位编辑状态 (InPlace)" as InPlace {
    [*] --> SourceOnly: "非 Markdown 或默认 source"
    SourceOnly --> SplitView: "点击分栏 (仅 Markdown)"
    SourceOnly --> PreviewOnly: "点击预览 (仅 Markdown)"
    SplitView --> SourceOnly: "点击源码"
    SplitView --> PreviewOnly: "点击预览"
    PreviewOnly --> SourceOnly: "点击源码或按 Mod+F 查找"
    PreviewOnly --> SplitView: "点击分栏"
  }

  state "全屏工作状态 (Fullscreen)" as Fullscreen {
    [*] --> FsSplit: "Markdown 默认进入分栏"
    [*] --> FsSource: "JSON/Text 进入源码"
    FsSplit --> FsSource: "点击源码"
    FsSplit --> FsPreview: "点击预览"
    FsSource --> FsSplit: "点击分栏 (仅 Markdown)"
    FsPreview --> FsSource: "点击源码或按 Mod+F 查找"
  }

  InPlace --> Fullscreen: "点击全屏展开，卸载原位实例并保留当前视图"
  Fullscreen --> InPlace: "点击关闭或按 Esc (无未关闭的补全/查找层)，恢复原位实例"
```

针对最容易发生时序竞争的两个用户动作——点击 Prettier 异步规范化与通过 `Cmd/Ctrl+F` 唤醒自定义查找面板——其完整对象交互顺序如 *图 3* 所示。

*图 3：Prettier 异步保护格式化与 Portal 查找面板挂载时序*

```mermaid
sequenceDiagram
  actor User as 用户
  participant Toolbar as EditorToolbar
  participant CM as CodeMirror View
  participant Fmt as markdown-formatter
  participant Search as EditorSearchPanel

  User->>Toolbar: 点击「规范化」或按 Shift+Alt+F
  Toolbar->>Fmt: 传入当前 doc 与变量哨兵保护
  Fmt->>Fmt: 动态 import prettier/standalone 与 markdown 插件
  Fmt->>Fmt: 替换为哨兵令牌并格式化后校验哨兵集合一致
  alt 哨兵一致且文本有变更
    Fmt-->>CM: dispatch 单事务替换全文并聚焦
    Toolbar-->>User: 短暂显示「已规范化」
  else 哨兵缺失或模块加载失败
    Fmt-->>Toolbar: 返回受控异常，不改动编辑器文本
    Toolbar-->>User: 内联提示保留原文 2.5 秒
  end

  User->>CM: 按下 Cmd/Ctrl+F (或点击工具栏查找图标)
  CM->>CM: createPanel 创建宿主 DOM 并触发状态更新
  CM-->>Search: ReactDOM.createPortal 挂载查找替换面板并聚焦 main-field
  User->>Search: 输入查找词 / 切换正则 / 点击替换或按 Esc
  alt 按下 Esc
    Search->>Search: stopPropagation 阻止外层 Sheet/Dialog 关闭
    Search->>CM: closeSearchPanel(view) 并归还焦点
  else 更新查找词
    Search->>CM: dispatch setSearchQuery 更新文档高亮与匹配计数
  end
```

### 3.4 快捷键与主题字号同步规范

全站编辑器统一绑定如 *表 5* 所列的键盘快捷键；其中在纯预览模式下按 `Mod+F` 时，先切换回源码（或分栏）视图使 CodeMirror 挂载完毕后再打开查找面板，避免找不到编辑器视图而静默无响应。

*表 5：编辑器快捷键绑定与冒泡隔离契约*

| 按键组合 | 适用语言与状态 | 执行动作 | 边界与防冲突规则 |
|---|---|---|---|
| `Mod+F` | 全语言（含只读） | 打开自定义查找面板并聚焦查找输入 | 若单行选区非空则自动填入查询词；纯预览态先切回源码视图 |
| `Mod+H` | 全语言（仅非只读） | 打开自定义查找面板并展开替换行 | 只读态忽略替换行展开，仅打开查找面板 |
| `Shift+Alt+F` | Markdown / JSON（非只读） | Markdown 触发 Prettier 规范化；JSON 触发 2 空格格式化 | 规范化结果记入单步撤销历史，支持 `Mod+Z` 一步撤回 |
| `Mod+B` / `Mod+I` / `` Mod+` `` | Markdown（非只读） | 插入或切换加粗、斜体、行内代码标记 | 仅在 CodeMirror 焦点内生效，不拦截浏览器或外层菜单全局键 |
| `Ctrl+Space` | 全语言（非只读） | 手动触发 CodeMirror 自动补全列表 | 无可匹配候选项时不弹出空浮窗 |
| `Mod+Z` / `Mod+Shift+Z` | 全语言（非只读） | 撤销或重做最近一次编辑或格式化操作 | 所有快捷命令与格式化均通过单事务 `dispatch` 写入历史栈 |
| `Esc` | 全语言 | 按「补全浮窗 → 查找面板 → 全屏弹窗」顺序逐层关闭 | 查找面板与补全浮窗内阻止向 Radix `Sheet`/`Dialog` 冒泡 |

主题与 4 档字号联动延续 [code-editor.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/editor/code-editor.tsx) 与 [globals.css](file:///home/ubuntu/car-rec-prompt-studio/src/app/globals.css) 既有机制：
- 保留 `buildEditorTheme(isDark, readOnly)` 函数签名及对 `EditorView.darkTheme` 的 facet 设置，避免破坏既有 [code-editor-theme.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/code-editor-theme.test.ts) 测试；
- 在 `buildEditorTheme` 内部补充 `.cm-tooltip`、`.cm-tooltip-autocomplete`、`.cm-completionDetail`、`.cm-completionMatchedText`、`.cm-foldGutter`、`.cm-foldPlaceholder`、`.cm-lintRange-error`、`.cm-lint-marker-error` 与 Prompt 变量装饰类名（`.cm-prompt-var-valid` / `.cm-prompt-var-unknown`）的深浅色配色，字体尺寸统一读取 `var(--editor-font-size, 13px)` 与 `var(--editor-gutter-size, 11px)`；
- 为避免全屏打开、变量高亮或自动补全在 `Stage1Panel`/`Stage2Panel` 的卡片或 `Dialog`/`Sheet` 内被裁切，补全浮窗启用 `EditorView.theme` 或配置 `tooltipSpace` / `parent` 策略确保在弹窗与抽屉内正常悬浮可见（`z-[58]`，位于全屏内容之上且不影响引导层 `z-[60]`）。

---

## 4. 异常降级、安全边界与测试验证策略

### 4.1 失败降级与安全防御策略

编辑框运行过程中面对的外部模块异常、正则或语法输入错误以及不可信 Markdown 内容，按恢复路径合并为 *表 6* 所示 5 类处理策略。

*表 6：编辑器异常场景与安全降级策略*

| 异常场景 | 触发条件 | 降级与恢复行为 | 界面反馈形式 |
|---|---|---|---|
| Prettier 模块加载失败或格式化异常 | 离线缓存未命中、Chunk 加载失败或极端语法导致 Prettier 抛错 | 捕获异常并保持编辑器原文本与光标位置不变，不写入脏历史 | 工具栏内联显示「格式化失败，已保留原文」2.5 秒后自动消退 |
| Prettier 变量占位符哨兵校验未通过 | 格式化后哨兵数量变化、缺失或无法与原文一一还原 | 主动放弃本次格式化输出，编辑器文本零改动 | 工具栏内联显示「检测到变量占位符受损，已取消格式化」2.5 秒 |
| JSON 文本语法不合法 | 用户编辑 JSON 过程中缺逗号、引号未闭合或尾随逗号 | `@codemirror/lint` 实时标红波浪线与行号标记；点击格式化不改写文本 | 工具栏状态胶囊转为红色「第 X 行有语法错误」，点击将光标跳转至该行 |
| 查找面板正则表达式无效 | 勾选正则开关后输入未闭合括号（如 `[abc`） | 不抛出未捕获异常，清空当前文档查找高亮并返回 `0/0` 计数 | 查找输入框显示红色边框及简短语法无效提示，允许继续修改 |
| Markdown 预览包含原始 HTML 或危险链接协议 | 文档内含 `<script>`、`<iframe>` 或 `[点击](javascript:...)` | 不加载 `rehype-raw`（原生转义 HTML 标签），`urlTransform` 剥离非法协议链接为纯文本 | 预览区安全展示转义后的字面文本，不执行任何内联脚本 |

### 4.2 验证与测试方案

- **Node 环境单元测试（Vitest）**：
  - **既有主题与引擎回归测试**：继续执行 `tests/code-editor-theme.test.ts` 与全仓既有 92 条测试，确保主题 facet 契约、Prompt 渲染引擎与引导锚点无回归；
  - **新增 `tests/editor-markdown-formatter.test.ts`**：覆盖 10 种快捷排版命令在空选区、单行选区、多行选区与重复切换时的文本与选区结果；覆盖 `formatMarkdownWithPrettier` 对真实 Markdown 表格/列表的规范化、同行多变量 `{{fence_data}}` + `{{data_snapshot}}` 防下划线斜体转义保护，以及哨兵篡改异常中止行为；
  - **新增 `tests/editor-completions.test.ts`**：基于 `@codemirror/state` 的 `EditorState.create` 与 `CompletionContext` 验证 `{{` 与 `{` 触发 Stage 1/2 变量列表、右侧已有 `}}` 时不重复闭合、Markdown `/` 片段补全以及 JSON 关键字与文档键名联想；
  - **新增 `tests/editor-json-diagnostics.test.ts`**：验证空文本不报错、合法 JSON 返回 `null` 诊断、多行 JSON 错误提取准确行列号与中文说明，以及 `formatJsonText` 合法格式化与非法回退行为；
  - **新增 `tests/editor-variable-highlight.test.ts`**：验证已声明变量与未识别变量扫描区间及偏移边界。
- **静态检查与 Next.js 构建验证**：依次执行 `pnpm typecheck`、`pnpm test` 与 `pnpm build`，重点核验 Next.js 16 客户端组件边界（`"use client"`）、`prettier/standalone` 动态分包产物构建以及无 SSR `window`/`document` 访问报错。
- **浏览器端交互验收**：在本地启动开发/预览服务后逐项核验深浅色模式、4 档字号切换、Stage 1 + Stage 2 同屏多实例输入流畅度、`Cmd/Ctrl+F` 悬浮查找替换、`SkillLibrarySheet` 与 `ConflictResolverDialog` 内嵌全屏弹窗的层级遮罩与 `Esc` 逐层关闭行为。

---

## 5. 设计取舍与已知限制

### 5.1 工程代价与功能边界

1. **分栏模式下源码与预览区采用独立滚动，不做逐行 AST 双向对齐**：精确的源行号到预览 DOM 节点双向滚动同步需要额外挂载源码行号注入插件并持续计算高度映射，在容器高度受限（`130px~460px`）且包含折叠代码块与表格时容易产生抖动。鉴于本服务 Prompt 与 Skill 文档通常为 30 至 200 行，分栏预览采用独立滚动配合全屏宽视图已能满足实时核对需求，但在数百行超长文档分栏对比时需手动分别滚动两侧。
2. **Prettier 首次点击存在一次性模块加载延迟与裸 JSON 段落整理约束**：虽然动态导入将 `prettier/standalone`（gzip 压缩后约 200 KB）移出了首屏初始加载路径，但用户在单次会话首次点击「规范化」时仍会触发一次本地异步 chunk 下载并看到短暂加载态（后续调用命中浏览器缓存即时完成）。此外，Stage 1/2 的「输出格式规范」若未将示例 JSON 包裹在 ```` ```json ```` 代码块中，Prettier 会将其视作普通 Markdown 段落调整换行，因此规范化仅由用户显式点击或按 `Shift+Alt+F` 触发且支持 `Mod+Z` 单步撤回。
3. **JSON 自动补全聚焦语法关键字与文档内已有键名，不内置业务 JSON Schema 约束**：围栏数据与车辆数据快照随业务场景和阶段迭代频繁增减字段，本期不在前端硬编码静态 JSON Schema 校验规则，以避免业务字段扩展后产生误报红线；若未来数据结构收敛稳定，可在 [json-diagnostics.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/editor/json-diagnostics.ts) 与 [completion-sources.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/editor/completion-sources.ts) 中平滑挂接 Schema 校验与字段补全。

### 5.2 设计方默认决策清单（待用户审阅确认）

在已选定「方案 A + 源码工具栏/格式化 + 切换/分栏预览」的基础上，以下 4 项实现边界由设计方暂定为默认方案，审阅时可直接提出调整：

1. **将 JSON 格式化入口统一收口至编辑器工具栏**：由 `CodeEditor` 内置的 JSON 工具栏统一承载「格式化 JSON」按钮与实时错误提示，移除 `Stage1Panel` 与 `Stage2Panel` 卡片外层重复的两个外置「格式化 JSON」按钮（保留 Stage 2 的「同步 Stage 1」开关）。
2. **全屏放大编辑作为所有编辑框的内置标配能力**：所有 16 处编辑框默认启用全屏放大按钮（`enableFullscreen=true`，`z-[56]`/`z-[57]` 弹窗），Markdown 编辑框切入全屏时自动默认打开分栏预览。
3. **按编辑框职责区分工具栏密度**：`PromptEditorCard` 的 System Prompt、Stage 1/2 的输出格式规范、Stage 2 承接的 Stage 1 思考过程以及 `ConflictResolverDialog` 融合编辑器默认使用 `toolbarMode="compact"`，其余主内容编辑框使用完整工具栏（`toolbarMode="full"`）。
4. **隔离 `/guide` 手册与只读结果弹窗**：本期改造严格限定在交互式多行编辑框范围，不联动改写 `/guide` 手册渲染引擎及 `PromptPreviewDialog`、`RawResponseDialog` 等只读展示弹窗，以控制回归风险。
