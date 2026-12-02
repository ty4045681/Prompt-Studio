# 车载推荐 Prompt Studio 使用手册与站内微帮助技术设计文档

## 1. 背景、目标边界与选型对比

车载推荐 Prompt Studio 已具备两阶段提示词调优流水线（Stage 1 场景与决策域识别、Stage 2 策略生成与多模型横向对比）、纯界面化的 Git 分支协作与权限治理体系，以及基于 [onboarding-tour.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/onboarding-tour.ts) 的 4 章 13 步聚光灯新手引导（`OnboardingTourOverlay`）。新手引导解决了首次登录时在约 2 分钟内识别工作区各功能位置的问题，但聚光灯浮层篇幅受限、必须登录后才可触发、不支持全文关键词检索与离线打印导出，无法承担系统化的参考手册与故障排查职能。

### 1.1 目标、非目标与反目标

- **设计目标**：建立以仓库文件 `docs/user-manual.md` 为单一事实源的使用手册体系；提供免登录独立路由 `/guide`（支持左侧吸顶目录、滚动位置追踪、关键词实时检索、章节锚点复制、浏览器打印导出 PDF，并原生复用全局深浅主题与 4 档字号）；将顶部工具栏现有的 `?` 入口升级为「帮助」下拉菜单（保留 `data-tour="topbar-tour"` 锚点与焦点归还语义），并在登录页卡片底部及新手引导第 13 步收尾卡片补充手册入口；在工作台 10 处高频困惑位置挂载统一微帮助组件 `<ContextualHelpPopover>`，点击原地弹出 2–3 句精简速查卡并附带跳转 `/guide#<anchor>` 的新标签链接；通过自动化单元测试强制校验所有站内微帮助锚点与帮助菜单链接在手册中真实存在。此外，设计方建议在仓库根目录补充精简的 `README.md` 指向 `docs/user-manual.md` 与本地开发启动命令（属于设计方决策，待审阅确认）。
- **本期非目标**：不建设后端文档管理系统或在线编辑后台；不采集服务端手册阅读埋点或反馈评价数据；本期不提供英文多语言版本；不在手册正文中嵌入静态界面截图（改用结构化表格、提示框与文本流程卡，避免界面改版与深浅主题/4 档字号下的截图失真）；不引入重型文档站点框架或第三方 Markdown 解析/渲染库。
- **反目标（必须避免）**：不破坏 PR #2 已落地的 12 处 `data-tour` 页面锚点与 [onboarding-tour.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/onboarding-tour.test.ts) 契约；不在用户查看站内微帮助时打断当前 Prompt 编辑状态、中断正在运行的模型请求或关闭已打开的侧边抽屉与模态弹窗；不使用 `dangerouslySetInnerHTML` 渲染手册正文而引入跨站脚本风险；不在已有的 Radix `Popover` 内部嵌套第二层 `Popover`（例如 Stage 1 的 `T=` 温度设置浮层）；不维护独立于 `docs/user-manual.md` 之外的第二份长文副本。

### 1.2 交付形态与微帮助交互选型

围绕单一内容源维护成本、免登录分享能力、React 19 兼容性与工作台不中断体验，对比如下方案后确定采用**方式 4（单一 Markdown 内容源 + `/guide` 独立手册页 + 站内上下文微帮助）**与**交互方案 A（原地弹出精简速查卡 + 跳转完整章节）**。

*表 1：使用手册交付形态与微帮助交互方案对比*

| 决策维度 | 候选方案 | 核心实现方式 | 主要代价与风险 | 选型结论 |
|---|---|---|---|---|
| 手册交付形态 | 方式 1：独立 `/guide` 手册页 | 服务端读取 `docs/user-manual.md` 渲染免登录 `/guide` 页面，顶栏提供帮助下拉菜单 | 用户在工作台具体面板遇到困惑时仍需自行到手册目录翻找对应章节 | 未单独选用（作为方式 4 底座） |
| 手册交付形态 | 方式 2：工作台右侧抽屉（`Sheet`） | 在工作台内复用右侧 `Sheet` 组件渲染手册，边调 Prompt 边查阅 | 抽屉宽度偏窄不利于长表格精读，且未登录用户无法通过独立链接直接访问 | 未选用 |
| 手册交付形态 | 方式 3：纯静态文档或离线单文件 HTML | 仅输出 `docs/user-manual.md` 或导出独立 HTML，不修改前端路由与工作台界面 | 脱离工作台使用现场，成员遇到卡点时缺乏站内入口引导 | 未选用 |
| 手册交付形态 | 方式 4：单一内容源 + `/guide` + 站内上下文微帮助 | 以 `docs/user-manual.md` 为唯一正文，同时提供 `/guide` 阅读页与 10 处面板微帮助锚点联动 | 需维护统一微帮助组件与 10 条锚点映射，并确保不破坏既有弹窗层叠与新手引导锚点 | **已选用** |
| 微帮助点击交互 | 方案 A：原地精简速查卡 + 新标签跳完整章节 | 点击 `?` 原地弹出 2–3 句结论，底部提供「在新标签查看完整章节」跳往 `/guide#<anchor>` | 需维护一份轻量速查摘要注册表，但锚点一致性可由单元测试自动校验 | **已选用** |
| 微帮助点击交互 | 方案 B：点击 `?` 直接新标签打开 `/guide#<anchor>` | 触发按钮直接渲染外部锚点链接，无需维护速查浮层组件 | 即使只想确认一个参数含义也会立刻切换浏览器标签页，打断调试心流 | 未选用 |

---

## 2. 总体架构与模块职责边界

使用手册与站内微帮助系统由文档内容层、纯逻辑解析与注册层、独立路由与阅读器层、工作台入口与微帮助集成层四层构成，整体数据依赖保持单向（*图 1*）。

*图 1：使用手册与站内微帮助系统模块边界与依赖流向*

```mermaid
flowchart LR
  subgraph Content["文档内容层 (仓库静态文件)"]
    ManualMd["docs/user-manual.md (单一长文事实源与显式锚点)"]
    ReadmeMd["README.md (项目入口与启动说明)"]
  end

  subgraph Core["纯逻辑解析与注册层 (Node 可直接单测)"]
    Parser["src/lib/manual-markdown.ts (Markdown AST 解析与检索纯函数)"]
    Topics["src/lib/help-topics.ts (10 处微帮助摘要与锚点注册表)"]
  end

  subgraph Guide["独立手册路由与阅读器层 (免登录)"]
    GuidePage["src/app/guide/page.tsx (服务端读取与解析)"]
    GuideReader["src/components/manual/manual-reader.tsx (目录/检索/打印外框)"]
    GuideRenderer["src/components/manual/manual-markdown-renderer.tsx (可替换正文渲染器)"]
    PrintCss["src/app/globals.css (@media print 样式规则)"]
  end

  subgraph Studio["工作台入口与微帮助集成层"]
    HelpPopover["ContextualHelpPopover (z-55 原地速查浮层)"]
    TopBarMenu["TopBar 帮助下拉菜单 (保留 topbar-tour 锚点)"]
    EntryLinks["LoginScreen 与 OnboardingTourOverlay 第 13 步入口"]
    PanelMounts["10 处业务面板与抽屉/弹窗触发点"]
  end

  ManualMd --> GuidePage
  Parser --> GuidePage
  GuidePage --> GuideReader
  GuideReader --> GuideRenderer
  PrintCss -. "控制打印分页与隐藏工具栏" .-> GuideReader
  Topics --> HelpPopover
  HelpPopover --> PanelMounts
  Topics -. "统一生成 /guide#anchor 链接" .-> TopBarMenu
  Topics -. "提供 #faq 等基础路径" .-> EntryLinks
  GuideReader -. "命中对应章节锚点" .-> Topics
```

各层模块边界与文件落点如下：

- **文档内容层（`docs/user-manual.md`、`README.md`）**：`docs/user-manual.md` 采用标准 GitHub Flavored Markdown 编写 9 个核心章节，并在主章节及高频微帮助子小节上方使用独立行 `<a id="slug"></a>` 声明稳定英文锚点；该语法在代码托管平台直接预览时不可见且可正常页内跳转，同时便于解析器精确绑定标题锚点。根目录 `README.md` 提供项目简介、本地环境启动命令与使用手册直达链接。
- **纯逻辑解析与注册层（[manual-markdown.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/manual-markdown.ts)、[help-topics.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/help-topics.ts)）**：两个模块均不依赖 DOM 与 React，可在 Node 环境下由 Vitest 直接执行测试。`manual-markdown.ts` 负责把 Markdown 文本解析为带章节树的 `ManualDocument` 抽象语法树，完成行内格式识别与链接协议白名单校验（仅允许 `#`、`/`、`https://`、`http://`），并提供关键词检索过滤纯函数；`help-topics.ts` 导出强类型的 `HELP_TOPICS` 注册表与 `getGuideHref(anchorId?)` 工具函数，集中托管 10 处微帮助的标题、2–3 句速查要点及目标锚点。
- **独立手册路由与阅读器层（[page.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/app/guide/page.tsx)、[manual-reader.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/manual/manual-reader.tsx)、[manual-markdown-renderer.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/manual/manual-markdown-renderer.tsx)、[globals.css](file:///home/ubuntu/car-rec-prompt-studio/src/app/globals.css)）**：`/guide` 为免登录 Next.js App Router 服务端组件页面，自动继承根布局 [layout.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/app/layout.tsx) 中的 `ThemeProvider` 与 `FontSizeProvider`。服务端读取 `docs/user-manual.md` 并完成解析，将结构化 `ManualDocument` 传给客户端组件 `ManualReader`；`ManualReader` 负责与正文渲染引擎解耦的外框能力——与工作台一致的 `h-14` 吸顶顶栏（返回工作台、实时搜索框、导出 PDF 打印按钮、字号切换与主题切换）、桌面端 `240px` 吸顶侧栏目录、移动端折叠目录、基于 `IntersectionObserver` 的滚动位置高亮（ScrollSpy）以及标题悬浮复制锚点链接按钮；各章节正文与代码块一键复制等渲染逻辑独立拆出至 `ManualMarkdownRenderer`，使其同时接收 AST 块数组与章节原始 Markdown 文本 `rawMarkdown`，以便后续特性将自研解析渲染无缝切换为第三方 Markdown 组件（如 `react-markdown` + `remark-gfm`）时无需改动 `ManualReader` 外框、`docs/user-manual.md`、`HELP_TOPICS` 或业务面板。`globals.css` 增加 `@media print` 样式规则以支持浏览器原生导出整洁的 PDF。
- **工作台入口与微帮助集成层**：
  - [contextual-help-popover.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/contextual-help-popover.tsx)：封装统一的 `<ContextualHelpPopover topicId="..." />` 组件，渲染低视觉干扰的 `?` 图标触发按钮，点击后原地弹出 `w-80` 速查卡片，显式设置 `z-[55]`（高于 `Sheet` 和 `Dialog` 的 `z-50`，严格低于 `OnboardingTourOverlay` 的 `z-[60]`/`z-[61]`），并传入 `collisionPadding={16}` 防止在视口边缘或 `xl` 18px 字号下被裁剪。
  - [dropdown-menu.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/ui/dropdown-menu.tsx)：补充导出 `DropdownMenuSeparator` 基础原语供顶栏帮助菜单分隔主操作与排查入口。
  - [top-bar.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/top-bar.tsx)：保留现有 `data-tour="topbar-tour"` 属性与 `tourPending` 主色未读小圆点，将原本直接打开引导的按钮改为「帮助」`DropdownMenuTrigger`（宽屏 `2xl` 下标签显示为「帮助」，`aria-label="打开帮助菜单"`）；下拉菜单包含「新手引导（2 分钟交互导览）」「完整使用手册（新标签打开 `/guide`）」与分隔线后的「常见问题与排查（新标签打开 `/guide#faq`）」。
  - [studio-workspace.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/studio-workspace.tsx)：修复 `handleStartTour` 在下拉菜单关闭后的焦点归还问题。原本 `handleStartTour` 直接记录 `document.activeElement` 作为关闭引导后的归还目标；当用户从下拉菜单项触发时，菜单关闭会卸载 `[role="menuitem"]`，导致归还焦点时 `target.isConnected` 为 `false` 而丢失焦点。调整后，若触发时的活动元素位于 `[role="menu"]` 内，则改记录 `[data-tour="topbar-tour"]` 触发按钮本身。
  - [login-screen.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/login-screen.tsx)：在登录提交按钮下方增加轻量链接「第一次使用？查看使用手册 →」，使用 `<Link href="/guide">` 在当前页打开（设计方决策：用户未登录前通常先阅读手册再通过手册页左上角「返回工作台」回到登录页，无需多开标签）。
  - [onboarding-tour-overlay.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/onboarding-tour-overlay.tsx) 与 [onboarding-tour.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/onboarding-tour.ts)：第 13 步收尾文案同步改为提及右上角「帮助」按钮，并在第 13 步检查清单底部补充「打开完整使用手册 ↗」新标签链接；4 个章节 ID、13 个步骤 ID 与 12 处 `targetTourId` 均保持不变。

---

## 3. 数据结构、解析规范与常量契约

### 3.1 核心数据结构

Markdown 解析产物与微帮助注册表采用如下强类型数据结构，保证构建期与单测期可静态校验（*表 2*）。

*表 2：手册解析树与微帮助主题数据结构字段契约*

| 所属类型 | 字段名 | 类型与允许值 | 约束与语义说明 |
|---|---|---|---|
| `ManualDocument` | `title` | `string` | 手册一级标题文本（取首个 `#` 标题，缺失时回退为 `"车载推荐 Prompt Studio 使用手册"`） |
| `ManualDocument` | `introRawMarkdown` | `string` | 导读区域去除显式锚点行后的原始 Markdown 文本，为后续切换第三方渲染组件保留输入接缝 |
| `ManualDocument` | `introBlocks` | `ManualBlock[]` | 一级标题下方、首个 `##` 主章节之前的导读块列表 |
| `ManualDocument` | `sections` | `ManualSection[]` | 按文档出现顺序排列的 `##` 级主章节列表 |
| `ManualDocument` | `allAnchors` | `string[]` | 全文所有 `##` 与 `###` 章节的唯一锚点 ID 集合，供索引查找与单测断言 |
| `ManualSection` | `id` | `string` | 章节锚点 ID，优先取紧邻标题上方的 `<a id="..."></a>`，缺失时回退生成去重 slug |
| `ManualSection` | `level` | `2 \| 3` | 对应 Markdown 的 `##` 主章节或 `###` 子章节 |
| `ManualSection` | `title` | `string` | 去除前缀 `#` 后的纯标题文本（供目录渲染与搜索匹配） |
| `ManualSection` | `rawMarkdown` | `string` | 当前章节直属正文（不含标题行与显式 `<a id="..."></a>` 行）的原始 Markdown 片段，供后续切换第三方组件直接消费 |
| `ManualSection` | `blocks` | `ManualBlock[]` | 当前章节直属的内容块列表（不含子章节内的块） |
| `ManualSection` | `children` | `ManualSection[]` | 挂在当前 `##` 章节下的 `###` 子章节列表（`level === 3` 时恒为空数组） |
| `ManualSection` | `plainText` | `string` | 提取自标题与直属内容块的纯文本拼接串，用于大小写不敏感的全文检索 |
| `ManualBlock` | `type` | `"paragraph" \| "heading" \| "list" \| "table" \| "code" \| "blockquote" \| "hr"` | 区分块级 AST 节点类型；四级及以下标题（`####`）统一归入 `"heading"` |
| `ManualBlock` | `inlines` | `ManualInline[]` | 用于 `"paragraph"` 与 `"heading"` 块的行内节点序列 |
| `ManualBlock` | `headingLevel` | `4 \| 5 \| 6` | 仅在 `type === "heading"` 时存在，标识四级及以下子标题层级 |
| `ManualBlock` | `ordered` | `boolean` | 仅在 `type === "list"` 时存在，区分有序列表与无序列表 |
| `ManualBlock` | `items` | `ManualInline[][]` | 仅在 `type === "list"` 时存在，每个列表条目对应一组行内节点 |
| `ManualBlock` | `headers` | `ManualInline[][]` | 仅在 `type === "table"` 时存在，表示表格表头各单元格内容 |
| `ManualBlock` | `rows` | `ManualInline[][][]` | 仅在 `type === "table"` 时存在，表示表格数据行与单元格二维行内节点 |
| `ManualBlock` | `language` | `string` | 仅在 `type === "code"` 时存在，保留围栏语言标记（未声明时为空字符串） |
| `ManualBlock` | `code` | `string` | 仅在 `type === "code"` 时存在，保留原始代码块文本用于展示与一键复制 |
| `ManualBlock` | `tone` | `"default" \| "tip" \| "warning"` | 仅在 `type === "blockquote"` 时存在，区分普通引用与提示/注意高亮块 |
| `ManualBlock` | `quoteBlocks` | `ManualInline[][]` | 仅在 `type === "blockquote"` 时存在，存储引用块内各行内容 |
| `ManualInline` | `type` | `"text" \| "strong" \| "code" \| "link"` | 行内节点类型；未闭合语法按纯文本 `"text"` 渲染 |
| `ManualInline` | `href` | `string \| undefined` | 仅当 `type === "link"` 且协议命中白名单时保留；非法协议链接降级为 `"text"` 节点 |
| `HelpTopicDefinition` | `id` | `HelpTopicId` | 10 处微帮助的联合字面量唯一标识 |
| `HelpTopicDefinition` | `title` | `string` | 速查浮层顶部标题（建议不超过 18 个汉字） |
| `HelpTopicDefinition` | `summary` | `string` | 1–2 句核心解释正文 |
| `HelpTopicDefinition` | `bullets` | `string[]` | 2–3 条关键操作提示或避坑要点 |
| `HelpTopicDefinition` | `anchorId` | `string` | 目标手册章节锚点（不带前导 `#`），由单元测试校验必须存在于 `ManualDocument.allAnchors` |

### 3.2 Markdown 解析子集与显式锚点规则

- **显式锚点语法（设计方决策）**：在 `docs/user-manual.md` 中允许在 `##` 或 `###` 标题行的紧邻上一行书写单独一行的 `<a id="slug"></a>`（`slug` 仅允许匹配 `/^[a-z0-9-]+$/`）。解析器扫描到该锚点行后将其缓存为下一条标题的显式 `id`，且不把 `<a id="..."></a>` 渲染成可见段落；若存在多个连续空白行后仍未出现标题，或后续遇到非标题块，则丢弃该挂起锚点。若某标题未声明显式锚点，解析器先保留 ASCII 字母数字与连字符生成的 slug，对纯中文标题或重复 slug 追加确定性序号后缀（如 `sec-1`、`-2`）以确保 `allAnchors` 全文唯一。
- **支持的块级与行内语法**：块级支持 `#`–`####` 标题、空行分段文本、无序列表（`-` / `*`）与有序列表（`1.`）、围栏代码块（`` ``` ``，含语言标记）、引用块（`>`，支持识别首词为 `提示：` / `注意：` 的语义高亮提示框）、GFM 管道表格（含对齐分隔行 `|---|`）以及水平分割线（`---`）。行内按优先级支持转义反斜杠、行内代码（`` `code` ``）、加粗（`**bold**`）与链接（`[label](href)`）。
- **安全与容错边界**：解析器全程不执行任何 HTML 字符串拼接，也禁止使用 `dangerouslySetInnerHTML`。所有未命中上述语法的原始 HTML 标签（除独立行的合法 `<a id="..."></a>` 外）一律作为普通文本转义渲染；链接地址仅放行以 `#`、`/`、`https://` 或 `http://` 开头的路径，其余如 `javascript:` 或 `data:` 协议自动剥离链接态并退化为普通文字。

### 3.3 内部固定常量与核实后的产品事实基线

手册内容与系统运行依赖的常量分为本次新增的内部固定常量，以及已对照源码核实的现有业务规则基线（*表 3*）。

*表 3：使用手册子系统内部常量与核实后的产品规则基线*

| 归属类别 | 常量名或配置项 | 核实取值 | 源码位置与约束说明 |
|---|---|---|---|
| 新增内部常量 | `MANUAL_DOC_RELATIVE_PATH` | `["docs", "user-manual.md"]` | `src/lib/manual-markdown.ts`；服务端通过 `path.join(process.cwd(), ...)` 拼接读取 |
| 新增内部常量 | `GUIDE_ROUTE_PATH` | `"/guide"` | `src/lib/help-topics.ts`；`getGuideHref(anchorId)` 统一生成站内跳转地址 |
| 新增内部常量 | `CONTEXTUAL_POPOVER_Z_INDEX` | `z-[55]`（数值 `55`） | `contextual-help-popover.tsx`；高于 `Sheet`/`Dialog` 的 `z-50`，低于新手引导的 `z-[60]` |
| 新增内部常量 | `HEADING_SCROLL_MARGIN_CLASS` | `"scroll-mt-20"`（`80px`） | `manual-reader.tsx`；避让 `h-14`（`56px`）吸顶工具栏并留出 `24px` 呼吸间距 |
| 新增内部常量 | `ALLOWED_LINK_PROTOCOLS` | `#`、`/`、`https://`、`http://` | `manual-markdown.ts`；链接解析时白名单过滤，其余协议降级为纯文本 |
| 既有产品基线 | `DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS` | `3600`（60 分钟） | [constants.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/constants.ts#L10)；无操作超时自动登出，同一账号异端登录立即顶替旧设备 |
| 既有产品基线 | `PROVIDER_REGISTRY` 渠道清单 | 6 家服务商 | [constants.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/constants.ts#L21-L64)；顺序为 OpenRouter、OpenAI、DeepSeek、通义千问、豆包、Google Gemini |
| 既有产品基线 | `MAX_SKILL_FILE_BYTES` | `524288`（512 KB） | [constants.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/constants.ts#L7)；单个 `.md` Skill 文档体积上限 |
| 既有产品基线 | `STAGE2_MAX_PARALLEL_MODELS` | `4`（最多 4 模型并行） | [constants.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/constants.ts#L5)；Stage 2 开启多模型并行时的单次最大勾选数 |
| 既有产品基线 | `DEFAULT_TEMPERATURE` | `0.2`（允许范围 `0`–`1.5`） | [constants.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/constants.ts#L6) 与 [stage1-panel.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/stage1-panel.tsx#L190-L192)；Stage 1 与 Stage 2 温度输入框步长 `0.1` |
| 既有产品基线 | `LLM_REQUEST_TIMEOUT_MS` | `90000`（90 秒） | [constants.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/constants.ts#L3)；模型调用单次请求超时阈值（模型列表拉取 `15` 秒） |
| 既有产品基线 | `STAGE1_VARIABLES` 模板变量 | 5 个占位符键名 | [constants.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/constants.ts#L66-L72)；`fence_data`、`data_snapshot`、`knowledge_base`、`candidate_domains`、`output_schema` |
| 既有产品基线 | `STAGE2_VARIABLES` 模板变量 | 5 个占位符键名 | [constants.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/constants.ts#L74-L80)；`stage1_result`、`skill_doc`、`fence_data`、`data_snapshot`、`output_schema` |

---

## 4. 手册章节结构与站内微帮助映射

### 4.1 手册 9 大主章节与精确子锚点

`docs/user-manual.md` 划分 9 个 `##` 主章节，并在高频细节位置声明 4 个 `###` 子锚点（共 13 个契约锚点），分别承接全链路查阅与站内精准跳转（*表 4*）。

*表 4：使用手册章节目录与契约锚点定义*

| 序号 | 锚点 ID（`#id`） | 层级 | 章节标题 | 覆盖的核心内容与操作说明 |
|---|---|---|---|---|
| 1 | `quick-start` | `##` | 1. 快速上手与账号登录 | 无密码用户名登录（2–32 字符）、个人默认开发分支自动初始化、5 分钟跑通「新能源晚高峰」内置样例、60 分钟无操作登出与异端顶号机制 |
| 2 | `providers` | `##` | 2. 模型服务商与 API Key 配置 | 6 大模型渠道、个人密钥 AES-256-GCM 加密托管与脱敏掩码只写规则、自定义 Base URL 隔离边界、服务端 `/models` 自动拉取与本地旧版配置导入 |
| 3 | `skills` | `##` | 3. Skill 文档库与管理规范 | `.md` 规则文档定位、单文件 512 KB 体积上限、在线新建/编辑/上传/导出、分支维度资产隔离以及 `main` 分支只读保护 |
| 4 | `skills-matching` | `###` | 3.3 Stage 2 同名匹配与兜底策略 | 基于 Stage 1 `recommended_domain` 精准匹配同名 Skill、缺失时现场上传/选兜底文档或「无 Skill 裸跑」的适用边界 |
| 5 | `stage1` | `##` | 4. Stage 1：场景与决策域识别 | 一阶段定位、输入与输出阅读分区、自动折叠规则以及如何从识别结果排查决策域偏差 |
| 6 | `stage1-variables` | `###` | 4.1 五类上下文输入与变量语法 | `{{fence_data}}`、`{{data_snapshot}}`、`{{knowledge_base}}`、`{{candidate_domains}}`、`{{output_schema}}` 含义、变量胶囊插入与未引用自动追加规则 |
| 7 | `stage1-params` | `###` | 4.2 模型选择、温度调节与完整 Prompt 预览 | 单模型搜索选型、温度 `T=`（`0`–`1.5`，默认 `0.2`）调参建议、运行前点「完整 Prompt」检查变量替换与 Token 构成条解读 |
| 8 | `stage2` | `##` | 5. Stage 2：策略生成与多模型并行 | 自动承接 Stage 1 结果、围栏/快照自动同步开关、「锁定入参」防误改机制、最多 4 模型并行运行及车机推荐卡片实时预览 |
| 9 | `comparison` | `##` | 6. 多模型横向对比与数据导出 | 基于输入哈希的自动归组机制、「我的对比 / 当前分支 / 全部团队」三种视角、重命名与删除权限边界、表格/卡片切换及 CSV（含推理 Token）/ JSON 导出 |
| 10 | `git-collab` | `##` | 7. 团队版本协作与分支管理 | `main` 主干只读保护、600ms 草稿自动云端保存与正式版本提交差异、Myers 逐行 Diff、拉取同分支最新提交（`sync-head`）与发起/合并 MR |
| 11 | `git-conflicts` | `###` | 7.4 三方合并冲突解决指南 | 逐字段处理「保留当前分支 / 采用目标版本 / 融合编辑器手动合并」的操作顺序、全部冲突标绿后提交与异常回退新建救援分支策略 |
| 12 | `notifications-governance` | `##` | 8. 主干通知、角色权限与显示偏好 | 在线实时提醒与离线登录主干更新弹窗、`branch_editor`（分支编辑）与 `main_maintainer`（主干维护）权限边界及申请审批流程（含末位维护者保护）、4 档字号与明暗主题同步 |
| 13 | `faq` | `##` | 9. 常见问题与故障排查 | 无可用模型 Key、模型返回 JSON 解析失败、90 秒调用超时、找不到同名 Skill、`main` 分支按钮置灰锁定、会话被顶号或超时登出等高频问题排查 |

### 4.2 工作台 10 处上下文微帮助落点

站内微帮助只挂载在容易产生概念混淆的标题或控件旁，不覆盖输入框主体；所有挂载点严格避开已有的 Radix `Popover` 内部，以保证聚焦与键盘关闭行为可预测（*表 5*）。

*表 5：工作台 10 处上下文微帮助组件落点与层叠约束*

| 序号 | `topicId` 标识 | 挂载源码文件 | 精确界面挂载位置 | 目标 `#anchorId` | 所在层叠上下文 |
|---|---|---|---|---|---|
| 1 | `stage1-variables` | [stage1-panel.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/stage1-panel.tsx) | Stage 1 输入分区标签「输入」与变量列表说明文字右侧 | `stage1-variables` | 主工作区文档流 |
| 2 | `stage1-params` | [stage1-panel.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/stage1-panel.tsx) | `data-tour="stage1-actions"` 工具栏内、温度 `T=` Popover 触发按钮的相邻兄弟位置（不嵌在温度 Popover 内部） | `stage1-params` | 主工作区文档流 |
| 3 | `stage2-skill-matching` | [stage2-panel.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/stage2-panel.tsx) | `data-tour="stage2-bridge"` 自动承接与 Skill 匹配状态条标题文字旁 | `skills-matching` | 主工作区文档流 |
| 4 | `stage2-controls` | [stage2-panel.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/stage2-panel.tsx) | `data-tour="stage2-header"` 头部「锁定入参」胶囊开关右侧 | `stage2` | 主工作区文档流 |
| 5 | `comparison-overview` | [comparison-panel.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/comparison-panel.tsx) | `CardHeader` 标题「多模型横向对比」与分组数量徽标右侧 | `comparison` | 主工作区文档流 |
| 6 | `providers-config` | [provider-config-sheet.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/provider-config-sheet.tsx) | `SheetHeader` 标题「模型与 API Key 配置」紧邻右侧 | `providers` | 右侧 `Sheet`（`z-50`） |
| 7 | `skills-library` | [skill-library-sheet.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/skill-library-sheet.tsx) | `SheetHeader` 标题「Skill 文档库」紧邻右侧 | `skills` | 右侧 `Sheet`（`z-50`） |
| 8 | `git-collab-overview` | [git-collab-sheet.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/git-collab-sheet.tsx) | `SheetHeader` 标题「版本协作管理」与分支状态徽标右侧 | `git-collab` | 右侧 `Sheet`（`z-50`） |
| 9 | `git-conflicts-resolve` | [conflict-resolver-dialog.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/conflict-resolver-dialog.tsx) | `DialogHeader` 标题「解决合并冲突」与处理进度徽标右侧 | `git-conflicts` | 模态 `Dialog`（`z-50`） |
| 10 | `governance-roles` | [governance-sheet.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/governance-sheet.tsx) | `SheetHeader` 标题「成员与主干权限治理」与角色徽标右侧 | `notifications-governance` | 右侧 `Sheet`（`z-50`） |

需要特别注意两点技术细节：第一，Radix `SheetContent` 与 `DialogContent` 右上角固定放置了绝对定位的关闭按钮（`top-4 right-4`），`SheetHeader` 与 `DialogHeader` 已内建 `pr-12` / `pr-8` 留白，上述第 6–10 处 `?` 图标放在标题或徽标紧邻位置，不会与右上角关闭按钮重叠；第二，当 `providers-config` 或 `git-collab-overview` 处于宽幅 `Sheet` 内部时，`<ContextualHelpPopover>` 必须渲染在 Radix `PopoverContent`（`z-[55]`）内且不得把 `modal={true}` 设为破坏父级焦点的模式，同时在 `Sheet` 标题栏内保持 `align="start"` 或 `align="end"` 自适应避让。

---

## 5. 关键交互时序与阅读器状态流转

### 5.1 模态弹窗内呼出微帮助与跨页跳转时序

当用户在模态 `Dialog`（或右侧 `Sheet`）内遇到复杂概念并点击 `<ContextualHelpPopover>` 时，需要保证浮层可见、键盘 `Escape` 只收起最内层微帮助而不误关父级合并冲突弹窗，并在点击「查看手册完整章节」后于独立标签准确滚动至安全视口位置（*图 2*）。

*图 2：模态弹窗内触发微帮助与跳转独立手册页交互时序*

```mermaid
sequenceDiagram
  actor User as 用户
  participant Dialog as ConflictResolverDialog (z-50)
  participant HelpPop as ContextualHelpPopover (z-55)
  participant Browser as 浏览器新标签 (/guide#git-conflicts)
  participant GuidePage as /guide 服务端与 ManualReader

  User->>Dialog: "处理三方合并冲突时点击标题旁 ? 按钮"
  Dialog->>HelpPop: "打开 Radix Popover (z-[55])"
  HelpPop-->>User: "在当前弹窗上方原地展示 3 条决策要点"

  alt 用户仅需快速确认后继续操作
    User->>HelpPop: "按 Escape 键或点击弹窗空白区"
    HelpPop->>HelpPop: "仅关闭微帮助 Popover，拦截冒泡避免误关 ConflictResolverDialog"
    HelpPop-->>Dialog: "焦点安全留在父弹窗内"
  else 用户点击「查看手册完整章节」
    User->>HelpPop: "点击 target=_blank 锚点链接"
    HelpPop->>Browser: "打开 /guide#git-conflicts（原工作台保持未中断）"
    Browser->>GuidePage: "服务端读取 docs/user-manual.md 并返回解析树"
    GuidePage->>GuidePage: "定位 #git-conflicts，依据 scroll-mt-20 避让 56px 吸顶栏并高亮目录"
  end
```

### 5.2 独立手册页阅读器运行状态流转

`/guide` 客户端阅读器在「全文阅读与目录追踪」「关键词检索过滤」「浏览器打印导出」三种工作模式之间切换（*图 3*）。

*图 3：独立手册页阅读器核心状态流转*

```mermaid
stateDiagram-v2
  [*] --> FullReading : "服务端注入 ManualDocument，若有 #hash 则自动平滑滚动"

  state "交互阅读阶段" as ReadingActive {
    FullReading --> SearchFiltering : "用户输入非空搜索关键词"
    SearchFiltering --> FullReading : "清空搜索词或点击重置检索"
    FullReading --> FullReading : "点击左侧目录项或滚动页面触发 ScrollSpy 更新高亮"
    SearchFiltering --> SearchFiltering : "修改关键词重新过滤命中章节与高亮片段"
  }

  ReadingActive --> PrintExporting : "点击顶部「导出 PDF / 打印」触发 window.print()"
  PrintExporting --> ReadingActive : "打印预览关闭，@media print 样式自动退出"
```

---

## 6. 异常场景与降级恢复策略

手册系统在文件读取异常、无效URL哈希、未支持语法或极端显示条件下均按确定路径降级，避免白屏或阻塞工作台业务操作（*表 6*）。

*表 6：异常场景与降级恢复策略*

| 异常场景 | 触发条件 | 恢复与降级行为 | 对用户体验与业务的影响 |
|---|---|---|---|
| 手册源文档缺失或服务端读取失败 | `docs/user-manual.md` 被误删、重命名或文件权限不可读 | `/guide` 服务端捕获文件异常并返回降级空文档标识，`ManualReader` 展示引导提示卡片与「返回工作台」按钮；同时 Vitest 契约测试会在本地或 CI 阶段直接拦截该缺失 | 独立手册页不崩溃返回 500；工作台 10 处站内微帮助卡片仍可正常弹出速查摘要 |
| URL 锚点无效或处于搜索隐藏态 | 用户访问 `/guide#unknown-id`，或当前搜索过滤隐藏了目标章节 | 初始化时若哈希未命中 `allAnchors`，忽略跳转停留在页面顶部；若因搜索过滤导致节点未挂载，先自动清空搜索关键词并在下一帧重新滚动定位 | 链接不会报错，点击站内跳转总能落到可读位置 |
| 手册中存在未支持语法或危险链接 | 文档出现原生 HTML 标签、`javascript:` / `data:` 链接或未闭合标记 | 非法协议链接由解析器剥离跳转属性降级为不可点击文本；原生 HTML（合法锚点行除外）与未闭合标记按纯文本转义渲染，全程不调用 `dangerouslySetInnerHTML` | 消除脚本注入风险，极端语法仅表现为纯文本而不打断解析 |
| 关键词检索无命中或输入空白字符 | 用户在搜索框输入冷门词组导致 0 个章节匹配 | 阅读器主区域展示「未找到包含该关键词的章节」提示卡片与「清空搜索条件」按钮，左侧目录仍保持完整可点，点击任一目录项立即清空检索并直达该章 | 用户可一键恢复全文阅读，不会困在空白页面 |
| 小屏视口、大号字号或打印输出 | 视口宽度小于 `lg`、`fontSize="xl"`（`18px`）或浏览器发起打印 | 移动端将侧栏目录收折为顶部可展开目录面板；微帮助 `PopoverContent` 通过 `max-h-[75vh] overflow-y-auto` 与 `collisionPadding={16}` 防视口裁切；打印态隐藏顶栏操作区与目录并切为浅色高对比排版 | 不同屏幕尺寸、字号及 PDF 导出下正文与操作按钮均完整可读 |

---

## 7. 设计取舍与已知限制

1. **采用自研轻量纯函数 Markdown 解析器而非引入第三方渲染库（预留第三方替换接缝）**：本仓库目前未安装 `react-markdown` 或 `remark`/`rehype` 生态包；选择编写约 250–350 行的 `manual-markdown.ts`，可延续 PR #2 的零新增外部依赖原则、免除 `dangerouslySetInnerHTML` 安全风险，并能在 Node 环境下对每条语法规则和锚点提取做直接单测。**工程代价**：仅支持本设计约定的一组 GFM 子集，若后续需要在手册中混排复杂嵌套表格、多级嵌套引用或自定义 HTML 卡片，需要同步扩展 `manual-markdown.ts` 解析器。**演进路径**：已在接口层将正文渲染拆入 `ManualMarkdownRenderer`（同时接收 `blocks` 与章节原始 `rawMarkdown`），并在 `docs/user-manual.md` 坚持标准 GFM 与独立行 `<a id="slug"></a>` 语法；后续特性若需切换为第三方 Markdown 组件，只需替换 `manual-markdown.ts` 与 `ManualMarkdownRenderer` 内部实现，无需改动手册内容源、`ManualReader` 外框或工作台微帮助接线。
2. **微帮助速查摘要（`help-topics.ts`）与手册长文（`docs/user-manual.md`）分文件维护**：为了保证点击 `?` 原地弹出 2–3 句精准口语化结论而不是硬截取长文首段，两者内容分别存放在 `help-topics.ts` 与 `docs/user-manual.md`。**工程代价**：单元测试 `tests/user-manual.test.ts` 可以自动拦截「`anchorId` 不存在」的死链问题，但无法自动校验速查摘要文本与长文正文的语义是否一致，功能升级（如修改并行模型上限或新增环境变量）时需人工核对两处表述。
3. **手册正文使用结构化表格、提示块与文本流程卡替代静态 UI 截图**：项目支持浅色/深色主题与 4 档字号，且界面正处于快速迭代期，静态 PNG 截图极易与真实界面产生色差和文案脱节。**工程代价**：对于完全不打开工作台的纯离线读者，文字和结构化表格的直观度略低于带红框标注的真实界面截图，但在站内场景下该短板已由 PR #2 的聚光灯交互引导补足。
4. **顶栏 `?` 按钮合并为「帮助」下拉菜单使重开新手引导多出一次点击**：为维持顶部工具栏在高密度按钮下的横向空间（避免再增加一个独立的「手册」顶栏按钮），将 `data-tour="topbar-tour"` 按钮改为「帮助」下拉触发器。**工程代价**：老用户手动重开「新手引导」由原来的 1 次点击变为 2 次点击（先展开菜单再点击首项），且在 `studio-workspace.tsx` 中需要额外处理菜单卸载时的焦点归还目标修正；此外首次登录时的自动新手引导弹窗逻辑不受影响，依然直接自动弹出。

---

## 8. 验证策略与留给实现者的自由度

### 8.1 自动化测试与构建验证契约

实现完成后需通过以下四项自动化验证，方可进入评审合入阶段：

1. **新增单元测试 `tests/user-manual.test.ts`**：
   - 验证 `manual-markdown.ts` 对标题、`#`/`##`/`###` 锚点优先级（显式 `<a id="..."></a>` 与自动去重 slug）、列表、GFM 表格、代码块、提示引用块及非法链接协议（`javascript:` / `data:`）过滤的正确性。
   - 读取真实的仓库文件 `docs/user-manual.md`，断言能成功解析、主章节数量为 9、且不含重复锚点。
   - 遍历 `HELP_TOPICS` 全部 10 条定义以及帮助菜单引用的 `#faq` 锚点，断言每一个 `anchorId` 都存在于 `docs/user-manual.md` 的 `allAnchors` 列表中，从根源阻断站内微帮助死链。
   - 验证 `getGuideHref` 路径拼接与阅读器关键词检索纯函数在大小写、空白与无命中场景下的行为。
2. **既有单元测试全量回归**：运行 `pnpm test`，确保包含 `tests/onboarding-tour.test.ts`、`tests/workspace-sync.test.ts` 在内的全部既有测试套件保持通过。
3. **静态类型检查**：运行 `pnpm typecheck`（`tsc --noEmit`）零错误。
4. **生产构建验证**：运行 `pnpm build`，验证免登录 `/guide` 页面在 Next.js App Router 下的服务端读取、静态/动态渲染构建及样式打包无报错。

### 8.2 留给实现者的细节自由度

以下细节不影响系统契约，由后续实现阶段按工程与阅读体验自行把握：

- `docs/user-manual.md` 各章节的具体中文措辞、示例对话片段与排版节奏（须完整覆盖 *表 3* 全部参数事实与 *表 4* 全部 13 个锚点）。
- `HELP_TOPICS` 10 条微帮助卡片的口语化摘要文案与要点排序（须保持 2–3 条短句风格，避免长篇堆砌）。
- `README.md` 的章节编排（涵盖项目定位、环境依赖、`.env.example` 说明、本地开发/测试指令与指向 `docs/user-manual.md` / `/guide` 的链接）。
- `/guide` 阅读器内部搜索命中摘要的字符截断长度、目录激活态左侧指示条样式以及 `@media print` 的具体页边距数值。
