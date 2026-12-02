# 车载推荐 Prompt Studio 新手引导功能技术设计文档

## 1. 背景、定位与设计约束

车载推荐 Prompt Studio（[DESIGN.md](file:///home/ubuntu/car-rec-prompt-studio/DESIGN.md)）已具备完整的二阶段提示词调优流水线（`Stage 1 场景与决策域识别 → Stage 2 策略生成 → 多模型横向对比`），并已通过 [2026-12-01-multi-user-collab-git-design.md](file:///home/ubuntu/car-rec-prompt-studio/docs/superpowers/specs/2026-12-01-multi-user-collab-git-design.md) 接入了无密码账号登录、个人起始分支、受保护主干 `main`、云端实时漫游与主干更新通知机制。对于首次进入工作台的非工程背景或初次接触该工具的使用者，页面同时呈现顶部工具栏（分支、通知、重置、Skill 库、模型与 Key、字号/主题、权限）与三段式主工作区，缺乏一条从环境准备到结果沉淀、再到团队协作的渐进式导览路径。

### 1.1 目标与非目标

- 引导覆盖全部核心能力：以新手视角在约 2 分钟内串讲模型 Key 配置、Skill 文档作用、默认样例兜底、Stage 1 与 Stage 2 核心概念、多模型横向对比以及个人分支协作与通知设置，共 4 章 13 步。
- 引导进度跨设备一致：完成或跳过状态随账号写入服务端工作区状态并同步镜像到浏览器本地存储，换设备登录不再重复弹出，但允许用户随时从顶部工具栏重新打开或按目录跳看任意一步。
- 避免抢占高优先级系统弹窗：当会话互斥顶号、离线主干更新汇总弹窗、合并冲突解决弹窗或任意侧边抽屉打开时，自动引导保持延后；若引导开启期间发生会话失效，立刻关闭引导浮层而不改写持久化状态。
- 本期非目标：不采集服务端步骤级埋点漏斗，不改造业务表单的交互校验逻辑，也不在引导蒙层激活期间开放“边操作底层输入边自动推进步骤”的半透明穿透模式。

### 1.2 既有基线与兼容性约束

- 保持既有 `uiPreferences` 结构稳定：`tests/workspace-integration.test.ts` 与存量接口默认 `uiPreferences` 仅包含 `{ theme, fontSize }`。引导状态 `onboardingTour` 作为顶层可选字段挂在 `GlobalWorkspaceStatePayload` 下，不混入 `uiPreferences`。
- 兼容存量数据库旧记录与受保护 `main` 分支：历史版本写入 `user_workspace_states.state_json` 时不含 `onboardingTour` 字段，读取时由服务端归一化补全默认值；即使用户处于只读 `main` 分支，保存 `onboardingTour` 状态时前端不附带 `branchSnapshot`，从而允许个人全局引导状态正常落库而不触发 `PROTECTED_BRANCH`。
- 遵循零外部引导库依赖与现有 UI 规范：基于项目已有的 React 19、Tailwind CSS 与 `lucide-react` 图标实现，不额外引入第三方 Tour 依赖，确保 4 档字号（`sm`/`md`/`lg`/`xl`）与浅色/深色主题下文字清晰且操作按钮不被视口裁剪。

---

## 2. 引导实现方案选型对比

围绕零新增依赖、React 19 兼容性、粘性顶栏与折叠面板动态交互需求，评估了三套前端实现路径。

*表 1：新手引导实现方案对比*

| 候选方案 | 核心实现方式 | 主要优势 | 主要代价与风险 | 选型结论 |
|---|---|---|---|---|
| 方案一：自研 SVG 镂空聚光灯与纯函数定位引擎 | 基于 `createPortal` 渲染全屏 SVG `<mask>` 遮罩与高亮框，用无 DOM 依赖的纯函数模块计算粘性顶栏裁剪与四向防重叠浮层坐标 | 与 React 19、Tailwind 主题变量及 4 档字号直接融为一体；纯函数定位与状态机可直接在 Node 环境单测；按需展开折叠面板与动态检查清单可控性强 | 需自行维护焦点陷阱、键盘导航、滚动稳定重算与页面锚点属性 `data-tour` | **已选用** |
| 方案二：集成第三方引导库（如 `driver.js` 或 `react-joyride`） | 引入外部 DOM 驱动或 React 引导组件库，通过选择器配置驱动弹出层 | 开箱即用提供遮罩动画与基础按钮布局 | 第三方组件在 React 19 下的 peer dependency 与样式隔离成本高；粘性顶栏裁剪、折叠面板自动展开及最后一步动态检查清单仍需大量覆写 | 未选用 |
| 方案三：顶部入口静态帮助文档弹窗 | 在顶部工具栏增加帮助按钮，点击后弹出集中展示图文说明的居中模态框 | 开发成本最低，不依赖主工作区各区域的 DOM 位置 | 脱离实际界面位置，新手需要在纯文字与工作区按钮之间反复对照寻找，无法建立 Stage 1 到对比区的空间流程感 | 未选用 |

---

## 3. 总体架构与模块边界

引导子系统跨前端工作台宿主、纯逻辑状态与定位模块、门户浮层组件以及服务端工作区同步域四层协作（*图 1*）。

*图 1：新手引导子系统模块边界与数据流向*

```mermaid
flowchart LR
  subgraph Host["工作台宿主层 (StudioWorkspace 与各面板)"]
    Anchors["12 处 data-tour 页面锚点 (TopBar / Stage1 / Stage2 / Comparison)"]
    Trigger["顶部工具栏 新手引导 按钮与待引导提示圆点"]
    Lifecycle["StudioWorkspace 引导编排 (阻塞守卫 / 面板展开 / 双端同步)"]
  end

  subgraph Core["纯逻辑编排与定位层 (Node 可单测)"]
    Catalog["引导目录与状态机 (src/lib/onboarding-tour.ts)"]
    Positioning["聚光灯裁剪与防重叠定位引擎 (src/lib/tour-positioning.ts)"]
  end

  subgraph View["浮层视图层 (Portal)"]
    Overlay["OnboardingTourOverlay (SVG 遮罩 / 高亮框 / 目录跳转 / 检查清单)"]
  end

  subgraph Backend["服务端工作区持久化层"]
    ApiRoutes["GET /api/workspace/bootstrap 与 PUT /api/workspace/state"]
    WorkspaceSvc["WorkspaceService 归一化与 CAS 落库"]
    SqliteTbl["SQLite user_workspace_states.state_json"]
  end

  Trigger --> Lifecycle
  Lifecycle --> Catalog
  Lifecycle --> Overlay
  Overlay --> Catalog
  Overlay --> Positioning
  Overlay -. "查询 DOM 坐标与监听尺寸变化" .-> Anchors
  Lifecycle -- "SyncOutbox 立即刷新" --> ApiRoutes
  ApiRoutes --> WorkspaceSvc
  WorkspaceSvc --> SqliteTbl
```

各模块职责边界保持单向清晰：

- **引导状态（[onboarding-tour.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/onboarding-tour.ts)）**：定义 4 个章节与 13 个步骤的文案、锚点与动态上下文提示函数；提供浏览器本地存储读写、双端状态合并、自动触发判定、不可逆降级的状态转移以及章节进度汇总纯函数。
- **定位引擎（[tour-positioning.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/tour-positioning.ts)）**：纯数学计算聚光灯在粘性顶栏下方的安全裁剪框、目标元素是否需要触发页面滚动，以及浮层卡片在四向避让失败时的右下/底部居中停靠降级坐标，不直接接触 `window` 或 `document`。
- **浮层组件（[onboarding-tour-overlay.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/onboarding-tour-overlay.tsx)）**：通过 `createPortal` 挂载至 `document.body`，负责渲染 SVG 遮罩镂空、高亮描边、4 章节可点击进度条、可展开目录清单、第 1 步三段式概览图与第 13 步实时检查清单，并承担滚动稳定重算与无障碍键盘交互。
- **宿主与锚点（[studio-workspace.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/studio-workspace.tsx) 等）**：工作台宿主持有引导持久化状态与开关状态，在拉取工作区初始化数据时合并服务端与本地引导状态，调度阻塞弹窗避让与折叠面板展开，并在各业务组件上声明 `data-tour` 锚点。
- **服务端同步域（[models.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/workspace-sync/domain/models.ts)、[workspace-service.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/workspace-sync/application/workspace-service.ts)）**：将 `onboardingTour` 作为用户全局工作区状态的一部分，在初始化读取与状态保存时执行字段归一化，并通过既有的乐观锁机制写入 `user_workspace_states` 表。

---

## 4. 引导状态模型、持久化与生命周期

### 4.1 持久化数据结构与固定常量

引导持久化对象 `OnboardingTourState` 作为顶层可选字段存于 `GlobalWorkspaceStatePayload` 中，在服务端序列化存入 SQLite `user_workspace_states.state_json`，并在客户端同步写入 `localStorage` 键 `car_rec_onboarding_tour_v1:<userId>`。各字段定义与校验边界见 *表 2*，当前引导子系统无环境变量或外部动态配置项，所有内部固定常量集中列于 *表 3*。

*表 2：OnboardingTourState 数据结构字段与归一化规则*

| 字段名 | 类型与允许值 | 代码默认值 | 服务端 `normalizeOnboardingTourState` 归一化规则 |
|---|---|---|---|
| `version` | 正整数 `number` | `1`（取 `ONBOARDING_TOUR_VERSION`） | 仅接受满足 `Number.isInteger(v) && v > 0` 的数值，否则回退为 `ONBOARDING_TOUR_VERSION`（`1`） |
| `status` | `"pending" \| "completed" \| "dismissed"` | `"pending"` | 非法字符串、缺失或非对象载荷统一回退为 `"pending"` |
| `updatedAt` | `string \| null`（ISO-8601 时间戳） | `null` | 仅保留 `typeof raw.updatedAt === "string"` 的值，其余回退为 `null` |

*表 3：引导子系统内部固定常量与配置项说明（环境变量配置项：无）*

| 常量名 | 所属模块 | 固定取值 | 作用说明 |
|---|---|---|---|
| `ONBOARDING_TOUR_VERSION` | `workspace-sync/domain/models.ts` | `1` | 当前引导内容版本；将来大改版递增该版本可对既有用户重新触发自动引导 |
| `DEFAULT_STICKY_HEADER_HEIGHT` | `tour-positioning.ts`（`onboarding-tour-overlay.tsx` 复用其作为回退默认值） | `56`（像素） | 运行时优先动态测量 `<header>` 实际高度以适配 4 档字号；无法读取时回退为 `56px` |
| `VIEWPORT_MARGIN` | `tour-positioning.ts` | `16`（像素） | 浮层卡片距离浏览器四条视口边界的最小安全留白 |
| `POPOVER_GAP` | `tour-positioning.ts` | `14`（像素） | 浮层卡片与聚光灯高亮区域边缘之间的间距 |
| `CLEARANCE_PADDING` | `tour-positioning.ts` | `8`（像素） | 判定浮层卡片与聚光灯区域是否重叠时额外预留的冲突缓冲像素 |
| `retryFrames` 上限 | `onboarding-tour-overlay.tsx` | `12`（帧） | 触发面板自动展开后，等待目标 `data-tour` 节点挂载到 DOM 的最大 `requestAnimationFrame` 重试帧数 |
| 滚动稳定重算延迟 | `onboarding-tour-overlay.tsx` | `380`（毫秒） | 调用 `window.scrollTo` 后补发一次坐标重算的延时，用于平滑滚动结束后的最终对齐 |

### 4.2 状态流转与版本分层

需要明确区分两个不同层级的版本号：其一是引导自身的版本字段 `onboardingTour.version`（`number`，当前为 `1`），用于控制引导内容大改版时是否重新向老用户弹出；其二是整个用户工作区的乐观锁版本号 `workspaceState.revision`（每次 `PUT /api/workspace/state` 递增 `1`），用于防止多设备并发写冲突。

用户从登录加载到完成、跳过或手动重开引导的完整状态转移如下（*图 2*）：

*图 2：新手引导持久化状态与浮层展示状态转移*

```mermaid
stateDiagram-v2
  [*] --> Hydrating : "拉取 /api/workspace/bootstrap 并读取 localStorage"
  Hydrating --> Pending : "合并结果为 pending 或 onboardingTour.version 小于当前版本 (1)"
  Hydrating --> Settled : "合并结果为 dismissed 或 completed 且版本匹配"

  Pending --> OverlayActive : "无高优先级阻塞弹窗且本会话尚未自动触发"
  Settled --> OverlayActive : "用户点击顶栏 新手引导 按钮手动重开"

  state "引导浮层打开阶段" as OverlayActive {
    [*] --> ShowingStep : "默认第 0 步 (重开也从第 0 步开始)"
    ShowingStep --> ShowingStep : "上一步 / 下一步 / 目录或章节条直跳"
    ShowingStep --> [*] : "点击跳过、关闭按钮或按 Esc"
  }

  OverlayActive --> Dismissed : "原状态未完成时退出，写入 status=dismissed"
  OverlayActive --> Completed : "最后一步点击完成或快捷按钮；或原状态已为当前版本 completed 时退出"
  OverlayActive --> SessionClosed : "运行中发生 SESSION_EVICTED，仅关闭浮层不修改持久化状态"
```

### 4.3 自动触发防抢占与跨端同步时序

首次登录后的自动触发由工作台宿主里的 `shouldAutoStartOnboardingTour` 门控函数统一把关。只有当 `booting === false`、`authUser` 存在、引导处于 `pending`（或旧版本）、当前没有高优先级阻断弹窗，且本次页面生命周期尚未自动触发过（`tourAutoTriggeredRef` 为 `false`）时，才会自动打开引导。

高优先级阻断集合包含 7 类界面状态：同一账号在其他设备登录引起的互斥弹窗（`evictionState.open`）、离线期间主干更新汇总弹窗（`pendingPopupUpdates.length > 0`）、合并冲突解决弹窗（`conflictContext`）、以及 Skill 库 / 模型与 Key / Git 协作 / 权限管理四个侧边抽屉。当用户在离线主干更新弹窗上点击「稍后处理」或关闭抽屉使阻断解除时，若仍满足 `pending` 与未自动触发条件，工作台随后自动打开引导；反之，若引导开启期间任一互斥弹窗或抽屉被打开，引导立即关闭让位，且 `MainUpdatePopupDialog` 在引导开启期间延后展示，避免 Radix 模态层与引导浮层并存。

双端写入与切分支保持的交互顺序如下（*图 3*）：

*图 3：首次引导自动展示、双端同步与切分支保持时序*

```mermaid
sequenceDiagram
  actor User as 新用户
  participant Studio as StudioWorkspace
  participant Overlay as OnboardingTourOverlay
  participant Storage as 浏览器 localStorage
  participant Outbox as SyncOutbox & /api/workspace/state
  participant DB as SQLite user_workspace_states

  User->>Studio: "首次用户名登录进入工作台"
  Studio->>Outbox: "GET /api/workspace/bootstrap"
  Outbox-->>Studio: "返回 workspaceState.onboardingTour (pending, v1)"
  Studio->>Storage: "读取 car_rec_onboarding_tour_v1:<userId>"
  Studio->>Studio: "mergeTourStates 合并，双向同步本地镜像与补传落后服务端"
  Studio->>Overlay: "open=true, stepIndex=0"

  User->>Overlay: "点击 下一步 到达第 5 步 (stage1-inputs)"
  Overlay->>Studio: "onPrepareStep(step)"
  Studio->>Studio: "若 stage1Collapsed=true 则自动设为 false"
  Overlay->>Overlay: "等待 DOM 挂载并滚动对齐聚光灯"

  User->>Overlay: "在第 13 步点击 完成并开始使用"
  Overlay->>Studio: "onComplete()"
  Studio->>Storage: "立即写入 status=completed 与 updatedAt"
  Studio->>Outbox: "onboardingTourState 变更触发 flushNow()"
  Outbox->>DB: "CAS 更新 user_workspace_states.state_json"

  User->>Studio: "刷新页面或切换分支到 main 再切回"
  Studio->>Outbox: "bootstrap / switchBranch 返回 state_json"
  Outbox-->>Studio: "onboardingTour 仍为 completed"
  Studio->>Studio: "shouldAutoStartOnboardingTour 返回 false，不再自动弹出"
```

值得说明的是，在只读 `main` 分支上点击完成引导时，`buildCurrentSyncPayload` 会将 `branchSnapshot` 设为 `undefined`，服务端 `WorkspaceService.saveWorkspaceState` 传入 `VcsService.saveBranchDraftInTx` 后会跳过资产快照写入与 `PROTECTED_BRANCH` 保护校验（仅保留运行态草稿写入）并正常更新用户全局 `user_workspace_states.state_json`，因此不会触发错误。此外，水合阶段若合并结果为远端领先，会立即刷新本地 `localStorage`；若合并结果为本地领先服务端（例如此前离线完成过引导），在水合守卫解除后会主动补发一次 `flushNow` 同步至服务端。

---

## 5. 章节编排与页面锚点映射

全部引导共划分为 4 个章节、13 个步骤，按「建立心智模型 → 环境前置准备 → 三步核心调优 → 团队协作与收口」的顺序覆盖工作台全部核心能力（*表 4*）。

*表 4：新手引导 4 章节 13 步与页面锚点映射表*

| 序号 | 步骤 ID | 所属章节 | 页面锚点（`data-tour`） | 粘性顶栏 | 默认方位 | 特殊交互与动态提示行为 |
|---|---|---|---|---|---|---|
| 1 | `welcome` | 快速认识 | 无（居中弹窗） | 否 | `center` | 展示 3 张工作流概览卡；根据 `isMainBranch` 提示个人分支安全试错或切出开发分支 |
| 2 | `providers` | 前置准备 | `topbar-providers` | 是 | `bottom` | `readyProviderCount === 0` 时展示琥珀色待配置提醒，否则展示已就绪数量 |
| 3 | `skills` | 前置准备 | `topbar-skills` | 是 | `bottom` | 动态展示当前分支可用 Skill 文档数量（`ctx.skillCount`） |
| 4 | `reset-default` | 前置准备 | `topbar-reset` | 是 | `bottom` | 当处于只读 `main` 分支时提示该重置按钮处于保护锁定状态 |
| 5 | `stage1-inputs` | 三步调优 | `stage1-inputs` | 否 | `top` | 触发 `expandPanel: "stage1"`，若输入区已折叠则自动展开后测量位置 |
| 6 | `stage1-run` | 三步调优 | `stage1-actions` | 否 | `bottom` | 讲解模型选择、`T=` 温度含义、`完整 Prompt` 预览与运行触发 |
| 7 | `stage2-bridge` | 三步调优 | `stage2-bridge` | 否 | `bottom` | 触发 `expandPanel: "stage2"` 自动展开；根据 `hasStage1Result` 切换已承接或待运行提示 |
| 8 | `stage2-run` | 三步调优 | `stage2-header` | 否 | `bottom` | 讲解「锁定入参」开关、单模型与多模型并行切换、车机卡片预览与保存对比 |
| 9 | `comparison` | 三步调优 | `comparison-panel` | 否 | `top` | 讲解按相同输入自动分组、3 种视角筛选、表格/卡片切换与 CSV/JSON 导出 |
| 10 | `git-branch` | 协作与设置 | `topbar-branch` | 是 | `bottom` | 用「个人专属草稿本」类比解释差异、提交、MR 与同步；在 `main` 分支时提示新建开发分支 |
| 11 | `notifications` | 协作与设置 | `topbar-notifications` | 是 | `bottom` | 讲解主干合入红点提醒、离线登录弹窗与全部已读 |
| 12 | `prefs-governance` | 协作与设置 | `topbar-prefs-governance` | 是 | `bottom` | 讲解 4 档字号、浅深主题同步以及「分支编辑 / 主干维护」角色申请 |
| 13 | `complete` | 协作与设置 | `topbar-tour` | 是 | `bottom` | 指向顶栏重开按钮；展示实时「上手前 3 步检查清单」，缺 Key 或在 `main` 时提供直达跳转按钮 |

除上述步骤外，顶部工具栏中的 `topbar-tour` 按钮在 `onboardingTourState.status === "pending"` 或版本号落后时展示一个主色调小圆点提示；点击按钮打开引导前会先自动收起当前可能打开的任意侧边抽屉，并记录当时获得焦点的元素以便关闭时归还焦点。

---

## 6. 聚光灯定位引擎、无障碍交互与主题适配

### 6.1 聚光灯裁剪与四向防重叠算法

浮层展示需要同时处理三类容易出错的视口边界场景：粘性顶栏（`56px`）遮挡主区顶部、大容器无法在上下左右留出足够弹窗空间，以及平滑滚动尚未结束导致初始测量框偏位。定位引擎与浮层配合通过以下机制解决：

- **粘性顶栏区分裁剪**：`clampSpotlightRect` 首先过滤宽或高 `<= 0` 的隐藏节点，随后对普通区域目标（`isStickyHeaderTarget === false`）强制把高亮框上边界裁剪在动态测量的顶栏高度（`stickyHeaderHeight + 4`）以下，防止遮罩镂空穿透到固定顶栏背后；对顶栏自身按钮（`isStickyHeaderTarget === true`）则允许上边界放宽至 `4px`，保证顶栏按钮完整亮出。顶栏锚点内边距 `5px`、圆角 `10px`，主区锚点内边距 `8px`、圆角 `14px`；当目标完全滑出可视区（裁剪后宽或高 `<= 8px`）时隐藏高亮框并回退居中显示卡片。
- **自动滚动与延迟稳定重算**：切换到非顶栏锚点时，若元素未完整落在 `[stickyHeaderHeight + 20, viewportHeight - 24]` 安全区内，`computeScrollTopForTarget` 计算使其停在顶栏下方 `24px` 处的目标滚动位置，按系统 `prefers-reduced-motion` 偏好决定使用 `smooth` 或 `auto` 滚动，并在 `380ms` 后再触发一次坐标重算以消除平滑滚动尾帧误差；在顶栏或欢迎步也会更新最近滚动步骤记录，保证退回主区步骤时能再次触发对齐滚动。
- **四向避让与停靠降级**：`computeTourPopoverPosition` 按去重后的 `[preferredPlacement, "bottom", "top", "right", "left"]` 顺序尝试放置浮层，对齐目标中心并裁剪到距视口边缘至少 `16px`，要求与聚光灯区域保持至少 `8px` 净距（零重叠）。当 `stage1-inputs` 或 `comparison-panel` 等大区块占满屏幕导致四个方向均无空位时，降级为停靠模式（`isDockedFallback = true`）：宽屏（`>= 640px`）固定停靠在右下角，窄屏（`< 640px`）固定停靠在底部水平居中位置。
- **异步挂载重试与尺寸监听**：调用 `onPrepareStep` 展开折叠面板时，目标 DOM 节点可能尚未在当前帧渲染，浮层组件使用 `useLayoutEffect` 在绘制前完成首帧定位（测量完成前暂隐卡片避免左上角闪烁），未命中时以 `requestAnimationFrame` 最多重试 `12` 帧；同时通过 `window.scroll`（捕获阶段且忽略浮层卡片自身内部滚动）、`window.resize` 以及针对目标元素与卡片容器的 `ResizeObserver` 持续同步坐标。

### 6.2 键盘交互、焦点管理与显示适配

- **弹窗语义与语音播报**：浮层根卡片声明 `role="dialog"`、`aria-modal="true"`、标题与描述关联 ID，并通过 `aria-live="polite"` 的屏幕阅读器隐藏区在切步时播报当前步数与标题。
- **键盘导航与焦点陷阱**：支持 `Escape` 随时关闭退出、`ArrowRight` / `ArrowLeft` 前进与后退（焦点位于 `INPUT`/`TEXTAREA` 内或带有 `Alt`/`Ctrl`/`Meta` 修饰键时自动让渡，避免干扰输入或浏览器快捷键），以及 `Tab` / `Shift+Tab` 在浮层内部可聚焦元素间循环锁定（含焦点初始位于卡片容器本身时反向 `Shift+Tab` 收拢至末尾按钮）；点击遮罩暗区会把焦点拉回浮层卡片，避免误点穿透底层按钮。退出或完成引导后通过 `requestAnimationFrame` 检查触发元素仍在文档中后归还焦点；若用户点击第 13 步检查清单的「去配置模型与Key」或「基于 main 新建开发分支」，则显式放弃回退焦点以便新抽屉或新分支接管焦点。
- **字号与明暗主题兼容**：浮层卡片采用 `flex max-h-[calc(100vh-32px)] flex-col overflow-hidden` 三段式结构（固定顶栏进度条、中部 `overflow-y-auto` 滚动正文、固定底部操作栏），在 `大号` 字号或小屏高度下只滚动中间正文，底部「跳过引导」「上一步」「下一步 / 完成并开始使用」按钮不会被推到视口之外；遮罩与提示条均使用语义化 CSS 变量与 `dark:` 变体适配深色模式。

---

## 7. 异常场景与降级恢复策略

引导子系统在多端存储异常、DOM 延迟挂载、小视口遮挡或会话抢占时按确定路径降级，避免阻塞主工作台操作（*表 5*）。

*表 5：新手引导异常场景与降级恢复策略*

| 异常场景 | 触发条件 | 恢复与降级行为 | 对用户状态的影响 |
|---|---|---|---|
| 服务端工作区同步失败或离线完成引导 | 用户在网络异常或 `PUT /api/workspace/state` 失败时完成/跳过引导 | 客户端同步写入 `localStorage` 作为本地兜底，同时保留状态在 `SyncOutbox` 中待网络恢复或下次操作时再落库 | 本机刷新页面仍会读取 `localStorage` 合并结果而不重复弹出 |
| 历史数据库记录缺省或损坏的引导载荷 | 旧版记录不含 `onboardingTour` 字段，或 `state_json` 中的 `version` / `status` 非法 | `normalizeOnboardingTourState` 自动回退为 `{ version: 1, status: "pending", updatedAt: null }`，不抛异常也不影响同对象中的 `uiPreferences` | 旧账号首次升级上线后可正常触发一次新手引导 |
| 浏览器本地存储读取或写入受限 | SSR 渲染期间无 `window`，或隐私模式 / 配额满导致 `localStorage` 抛异常 | `readLocalTourState` 与 `writeLocalTourState` 捕获异常并静默降级为仅依赖内存与服务端状态 | 界面不崩溃，引导流程继续可用 |
| 目标 DOM 锚点未在首帧出现或目标过大无法避让 | 折叠面板展开延迟超过 `12` 帧、目标已滚出可视区，或目标占据绝大多数视口 | 未找到锚点时隐藏聚光灯并将卡片安全居中；四向均重叠时启用 `isDockedFallback` 停靠至右下角或底部居中 | 始终保证引导文字与按钮可阅读、可点击 |
| 引导开启期间遇到高优先级系统事件 | 账号在另一设备登录触发 `SESSION_EVICTED`，或引导弹出前已有弹窗/抽屉打开 | 高优先级弹窗打开时阻断自动弹出；已打开引导时一旦出现 `evictionState.open`，立即关闭浮层让位给互斥登录提示框 | 不修改持久化的 `onboardingTourState`，重新登录后仍可继续或重开 |

---

## 8. 设计取舍与已知限制

1. **采用与 JSX 结构绑定的 `data-tour` 属性锚点而非独立路由或坐标配置**：将 12 处锚点直接写在 `TopBar`、`Stage1Panel`、`Stage2Panel` 与 `ComparisonPanel` 组件标签上，避免了脆弱的 CSS 类名选择器；代价是后续若重构面板层级或拆分按钮位置，必须同步检查对应 `data-tour` 锚点是否仍在可见容器上，否则该步骤会在重试 `12` 帧后退化为无聚光灯居中卡片。
2. **引导期间采用全屏阻断式遮罩，不支持直接交互底层目标控件**：为了保证新手把注意力集中在当前步骤讲解上并防止误触修改 Prompt 或触发模型调用，SVG `<mask>` 覆盖层会拦截底层点击；用户在第 2 步看到「模型与 Key」或第 10 步看到「分支管理」时，需先结束引导或通过第 13 步检查清单的快捷按钮进入对应抽屉，不能在半途直接打开抽屉操作后再自动跳回下一步。
3. **自动展开面板后退出不自动折叠复原**：当用户浏览第 5 步或第 7 步时，若 Stage 1 或 Stage 2 原本处于折叠状态，`handlePrepareTourStep` 会将其展开（该布尔值同时通过 `SyncOutbox` 同步到工作区状态），退出引导后不会自动重新折叠回去。这样做的原因是避免用户刚看完输入区准备动手时面板突然收起造成困惑。
4. **当前自动化测试仅覆盖纯逻辑与持久化层，缺少真实浏览器 E2E 视觉回归**：`tests/onboarding-tour.test.ts` 与 `tests/workspace-sync.test.ts` 在 Node 环境下完整验证了 13 步目录校验、状态机合并与防降级、四向定位与停靠算法、以及 SQLite 旧数据兼容和切换分支后的持久化；但由于测试环境尚未引入 Playwright / Headless Chrome 且当前宿主机未启用 Chrome 远程调试端口，真实 DOM 滚动定位、`ResizeObserver` 重算及 4 档字号下的视觉布局仍需人工在浏览器中走查确认。
5. **版本升级强制重弹缺少精细化“仅增量提示”机制**：当未来递增 `ONBOARDING_TOUR_VERSION`（例如从 `1` 升至 `2`）时，`shouldAutoStartOnboardingTour` 会对所有老用户重新从第 1 步自动开启完整 13 步引导，暂不支持“仅高亮本次新增功能步骤”的增量模式。

---

## 9. 验证与测试覆盖

### 9.1 自动化测试覆盖

- **核心纯逻辑与定位单元测试（[onboarding-tour.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/onboarding-tour.test.ts)，10 个用例）**：校验 4 章节 13 步结构完整性与 12 处唯一锚点集合；验证 `shouldAutoStartOnboardingTour` 对 `pending`/`completed`/`dismissed`/版本升级/阻塞弹窗/单会话防重放的判定；验证 `resolveNextTourStatus` 不会在重看按 `Esc` 退出时将已完成状态降级为 `dismissed`；验证 `normalizeOnboardingTourState` 对非法字段回退、`mergeTourStates` 与 `isTourStateAhead` 状态/时间戳比较、`getContextualTip` 动态分支及 SSR 环境 `localStorage` 容错；验证 `clampSpotlightRect` 对粘性顶栏裁剪与零宽高节点过滤、`computeTourPopoverPosition` 四向避让与桌面/移动端停靠降级以及 `computeScrollTopForTarget` 滚动边界。
- **服务端归一化与跨分支持久化测试（[workspace-sync.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/workspace-sync.test.ts)）**：构造不含 `onboardingTour` 字段的历史 `user_workspace_states.state_json` 记录验证向后兼容归一化与 `uiPreferences` 键结构不受污染；验证 `saveWorkspaceState` 保存完成态后跨 `switchBranch("main")` 与重新引导仍保持完成状态，并验证直接停留在受保护 `main` 分支更新 `onboardingTour` 不触发 `PROTECTED_BRANCH` 以及损坏载荷保存时的服务端归一化。

### 9.2 浏览器端走查清单

部署到可访问的测试环境后，按以下顺序完成真实浏览器核验：

1. 使用全新用户名登录，确认在无阻塞弹窗时自动居中弹出第 1 步欢迎卡片，顶栏「新手引导」按钮旁显示蓝色提示圆点。
2. 预先将 Stage 1 与 Stage 2 设为折叠状态并重开引导，走到第 5 步与第 7 步时确认对应折叠区自动展开且聚光灯准确套住输入区与承接条。
3. 连续走完 13 步，确认所有顶部工具栏按钮（步骤 2–4、10–13）聚光灯高亮不被 `56px` 顶栏裁断、右侧按钮浮层不超出视口右边界、第 13 步检查清单实时反映就绪模型数与当前分支状态。
4. 点击「完成并开始使用」后刷新页面，确认引导不再自动弹出；点击顶栏「新手引导」重开，通过「目录」直接跳转到第 9 步并按 `Escape` 退出，再次刷新确认仍保持已完成状态不自动弹出。
5. 切换浅色/深色主题与 `xl` 特大字号，确认第 1 步与第 13 步卡片内部正文可滚动且底部操作按钮始终完整可见。
