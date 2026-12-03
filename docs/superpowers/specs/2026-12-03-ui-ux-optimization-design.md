# 车载推荐 Prompt Studio UI/UX 优化技术设计文档

## 1. 背景意图、范围边界与选型结论

用户在日常使用工作台进行两阶段 Prompt 编排与多模型对比时，暴露出六处高频体验问题：配置抽屉里手动勾选模型后主页下拉仍列出全量 400 余个远端模型、模型调用参数仅有 `temperature` 一项且无法留空走模型默认、Stage 1 与 Stage 2 右侧上下文面板下方存在约 200–260px 空白区域、Markdown 工具栏缺少 H1 且 System Prompt 隐藏了排版按钮、Markdown 分栏预览无法左右同步滚动，以及 Stage 2 多模型并行模式下无法分辨参数作用范围且无法按模型或同模型多组参数独立配置。

本次改造从仓库默认分支 `master` 切出新分支 `feat/ui-ux-optimization` 进行，旨在把上述六项体验问题收口为一致的交互与数据模型。

### 1.1 目标、非目标与反目标

- **设计目标**：
  1. 主页模型列表严格遵循配置抽屉中的已选白名单，并在抽屉内补充安全的批量添加与清空操作；
  2. 建立涵盖 7 项通用及推理参数的统一调用模型，并按 6 家云服务 OpenAI 兼容协议完成字段映射与留空透传；
  3. 将 Stage 2 并行对比升级为最多 4 个独立运行槽位，支持不同模型各自配参以及同一模型配置多组参数并行消融；
  4. 通过桌面端双栏等高约束消除 Stage 1「上下文与知识输入」与 Stage 2「上下文与承接输入」下方留白；
  5. 为 Markdown 工具栏补齐 H1 并将 System Prompt 切回完整工具栏；
  6. 为 Markdown 内联分栏与全屏分栏增加基于源码行号锚点的双向同步滚动。
- **本期非目标**：
  - 不新增第 7 家模型服务商或改造 API Key 的 AES-256-GCM 加密托管流程；
  - 不改动「输出格式规范」「Stage 1 思考过程」「冲突解决融合框」的紧凑工具栏定位；
  - 不改变两阶段 Prompt 渲染、变量替换及 Skill 同名匹配的核心推理语义；
  - 不引入流式 SSE 输出展示或额外第三方富文本编辑器依赖。
- **反目标（必须避免）**：
  - 避免在用户清空渠道已选模型时把远端 400+ 模型回灌到主页下拉框；
  - 避免把用户未填写的可选参数强行填入上游请求体，防止触发 Claude 禁止同传 `temperature` 与 `top_p` 或推理模型拒收采样参数；
  - 避免右栏拉伸后被超长 JSON 或知识库文档反向撑破页面高度；
  - 避免破坏全站 12 处 `data-tour` 引导锚点及 `buildEditorTheme(isDark, readOnly)` 现有导出签名；
  - 避免同模型多槽位重试时按 `providerId:modelId` 误覆盖同模型的其他参数槽位。

### 1.2 架构路线对比与选型结论

围绕工作区状态、运行接口及 SQLite 实验记录的数据模型演进，评估了两条工程路线（*表 1*）。初筛阶段已排除两条体验明显失真的局部实现：其一是仅按 `scrollTop` 百分比做分栏同步滚动（遇到长代码块或表格时行高与预览高度非线性，左右很快错位）；其二是把每模型 7 项参数塞进原复选框下拉面板（空间拥挤且无法表达同模型多组参数对比）。

*表 1：数据模型改造路线对比*

| 路线名称 | 核心改动方式 | 权衡与代价 | 选型结论 |
|---|---|---|---|
| 方案 A：增量兼容扩展 | 在工作区状态、请求体与 SQLite `experiment_runs` 中同时保留旧字段（`stage1Temp`、`stage2Temp`、`stage2MultiTargets`、`temperature`）与新字段，运行期做双向归一 | 历史工作区、旧测试与外部调用方无需调整，但类型定义与业务代码长期背负新旧两套字段判空逻辑 | 未选用 |
| 方案 B：数据结构彻底重构（已选用） | 在类型定义、API 契约、组件状态和 SQLite 表结构中直接用 `ModelCallParams` 与 `Stage2RunSlot[]` 取代旧字段，并在 SQLite `schema_migrations` v2 迁移中一次性原地转换既有本地库数据 | 需要同步更新 API、实验导出（`PromptBundle` 升至 `2.0`）及相关单测契约，但系统内部只维护单一干净的数据结构，后续扩展新参数无历史包袱 | **已选用**（用户确认） |

---

## 2. 总体架构与模块边界

本次改造沿现有分层边界展开，新增纯逻辑模块（参数规范与摘要、分栏滚动锚点插值）均不依赖 React 或浏览器 DOM，便于在 Vitest 中直接验证。跨模块依赖关系如 *图 1* 所示。

*图 1：UI/UX 优化涉及的模块边界与依赖流向*

```mermaid
flowchart LR
  subgraph SharedLib["共享纯逻辑层 (src/lib)"]
    ParamsLib["model-params.ts (7 参数校验、清洗与摘要)"]
    ScrollLib["editor/scroll-sync.ts (行号锚点双向插值)"]
    MdFmt["editor/markdown-formatter.ts (新增 h1 命令)"]
  end

  subgraph Backend["服务端与存储层 (src/lib/server, src/shared, src/modules)"]
    Gateway["llm-gateway.ts (6 家协议映射与按槽并发)"]
    Migration["sqlite-db.ts (schema v2 一次性迁移)"]
    ExpRepo["experiment-repository.ts (params_json 读写与导出)"]
    WsSync["workspace-sync (新工作区载荷存储)"]
  end

  subgraph StudioUI["工作台与编辑器界面层 (src/components)"]
    Drawer["provider-config-sheet.tsx (白名单批量操作)"]
    Selector["model-selector.tsx (纯白名单单选)"]
    ParamsUI["model-params-popover.tsx (三处共用调参弹层)"]
    SlotsBar["stage2-parallel-slots-bar.tsx (1-4 组运行槽位)"]
    Panels["stage1-panel.tsx / stage2-panel.tsx (等高布局与结果表)"]
    Editor["code-editor.tsx / editor-toolbar.tsx / markdown-preview.tsx"]
  end

  ParamsLib --> Gateway
  ParamsLib --> ExpRepo
  ParamsLib --> ParamsUI
  ParamsLib --> SlotsBar
  ScrollLib --> Editor
  MdFmt --> Editor
  Migration --> ExpRepo
  Migration --> WsSync
  Selector --> Panels
  Selector --> SlotsBar
  ParamsUI --> Panels
  ParamsUI --> SlotsBar
  SlotsBar --> Panels
  Drawer --> Selector
```

---

## 3. 模型白名单筛选与配置抽屉交互

本模块解决抽屉选型与主页模型列表不一致的问题，采用用户确认的**严格白名单**语义。

- **单一模型来源**：`getProviderModels(provider, overrides)`（位于 `src/components/studio/types.ts`）移除 `remoteModels` 入参，仅返回 `overrides[provider.id]?.customModels ?? []` 经过去首尾空白与保序去重后的列表。`SingleModelSelect` 及主工作台选型逻辑不再读取 `remoteModels`。
- **主页空态与回退**：某渠道 `customModels` 为空时，该渠道不在主页模型下拉列表中显示。当全部渠道均无已选模型时，下拉框空态文案提示「暂无已选模型，请在右上角「模型与 Key」勾选或添加模型」。
- **选型失效自动校正**：`studio-workspace.tsx` 在 `providers.length > 0` 后核对当前选中的模型是否仍在对应渠道白名单中（不再以 `remoteModels.fetchedAt` 为条件）：
  - `stage1Target` 与 `stage2SingleTarget` 若已被移出白名单，自动回退到首个可用白名单模型（就绪渠道优先），白名单全空时置为 `null`；
  - `stage2ParallelSlots` 过滤掉已不在白名单中的槽位；若过滤后为空且存在可用白名单模型，自动补建 1 个采用默认参数的槽位；若白名单全空则置为空数组。
- **配置抽屉快捷操作**：在 `provider-config-sheet.tsx` 保留远端拉取、关键词搜索与单胶囊点选，并补充两项快捷操作：
  - **清空已选**：当 `cfg.customModels.length > 0` 时展示于已选徽标区域旁，点击清空该渠道白名单并立即加密持久化；
  - **添加筛选结果**：展示于远端模型筛选栏，受内部常量 `BULK_ADD_REMOTE_CAP = 30` 约束；当当前筛选结果数量为 0 或超过 30 时按钮禁用并提示「请先输入关键词将结果缩小至 30 个以内再批量添加」，在 1–30 之间且存在未加入项时一键批量加入并持久化。

---

## 4. 统一调用参数模型与 6 家云服务网关适配

### 4.1 统一参数字段定义

新建 `src/lib/model-params.ts` 与 `src/types/studio.ts` 中的 `ModelCallParams` 契约，覆盖用户确认的方案 C 全部 7 项参数（*表 2*）。所有字段均为可选；值为 `undefined` 时代表「跟随模型默认」，网关组装请求体时不发送该字段。

*表 2：模型调用参数字段定义与校验范围*

| 字段名 | 类型与校验范围 | 新建槽位 / 阶段默认值 | 请求体缺省语义 | UI 分组与说明 |
|---|---|---|---|---|
| `temperature` | `number`，`0` 到 `2`，步长 `0.1` | `0.2`（沿用 `DEFAULT_TEMPERATURE`） | 留空时不发送 | 常用区；提供「留空」快捷按钮，供推理模型或改用 `topP` 时避免冲突 |
| `reasoningEffort` | 枚举 `"off" \| "minimal" \| "low" \| "medium" \| "high"` | `undefined`（跟随模型默认） | 不发送 | 常用区；按当前渠道自动映射到对应思考强度或深度思考开关字段 |
| `topP` | `number`，`0` 到 `1`，步长 `0.05` | `undefined` | 不发送 | 高级区（默认折叠）；核采样阈值，代理 Claude 时提示勿与 `temperature` 同传 |
| `maxTokens` | 正整数，`1` 到 `131072` | `undefined` | 不发送 | 高级区；控制回复输出上限，思考模型场景需涵盖思维链与正文 |
| `presencePenalty` | `number`，`-2` 到 `2`，步长 `0.1` | `undefined` | 不发送 | 高级区；存在惩罚系数，鼓励引入新话题 |
| `frequencyPenalty` | `number`，`-2` 到 `2`，步长 `0.1` | `undefined` | 不发送 | 高级区；频率惩罚系数，抑制重复字词 |
| `seed` | 整数，`0` 到 `2147483647` | `undefined` | 不发送 | 高级区；确定性采样随机种子，提升重复实验可复现性 |

内部固定常量保持于 `src/lib/constants.ts`：`DEFAULT_TEMPERATURE = 0.2`、`STAGE2_MAX_PARALLEL_MODELS = 4`、`LLM_REQUEST_TIMEOUT_MS = 90_000`、`MODEL_FETCH_TIMEOUT_MS = 15_000`、`BULK_ADD_REMOTE_CAP = 30`。新增导出常量 `DEFAULT_MODEL_PARAMS: ModelCallParams = { temperature: DEFAULT_TEMPERATURE }`。

### 4.2 6 家云服务 OpenAI 兼容协议映射

在 `src/lib/server/llm-gateway.ts` 中抽离纯函数 `buildChatCompletionPayload({ providerId, modelId, systemPrompt, userPrompt, params, includeResponseFormat, maxTokensKey })`，负责将统一 `ModelCallParams` 转换为各家 `/chat/completions` 请求体（*表 3*）。

*表 3：6 家云服务调用参数与推理强度协议映射*

| 渠道 (`providerId`) | `maxTokens` 默认发送键名 | `reasoningEffort = "off"` 映射 | `reasoningEffort = "minimal" \| "low" \| "medium" \| "high"` 映射 | 已知厂商行为差异 |
|---|---|---|---|---|
| `openrouter` | `max_tokens` | `reasoning: { effort: "none" }` | `reasoning: { effort: value }` | 经由 OpenRouter 调 Anthropic 模型时，若同时传 `temperature` 与 `top_p` 上游可能拒收 |
| `openai` | `max_completion_tokens` | `reasoning_effort: "none"` | `reasoning_effort: value` | 部分推理模型拒绝自定义 `temperature`；若自定义 Base URL 指向旧代理报 400 提示不支持 `max_completion_tokens`，自动降级为 `max_tokens` 重试 |
| `deepseek` | `max_tokens` | `thinking: { type: "disabled" }` | `thinking: { type: "enabled" }` 且附带 `reasoning_effort: value` | 开启思考模式后 `temperature`、`top_p` 与惩罚参数会被服务端静默忽略；`max_tokens` 仅限制最终正文 |
| `qwen`（阿里云百炼） | `max_tokens` | `enable_thinking: false` | `enable_thinking: true` 且附带 `reasoning_effort: value` | 顶层直接发送非标准扩展字段；不与 `thinking_budget` 同时发送以避免互斥报错 |
| `doubao`（火山方舟） | `max_tokens` | `thinking: { type: "disabled" }` | `thinking: { type: "enabled" }` 且附带 `reasoning_effort: value` | `max_tokens` 同时计入思考与最终正文，开启思考时需避免设得过小 |
| `gemini`（OpenAI 兼容） | `max_tokens` | `reasoning_effort: "none"` | `reasoning_effort: value` | 始终推理架构（如 Gemini 2.5 Pro/3/4）传 `"none"` 会报校验错；部分模型对 `presence_penalty`、`frequency_penalty` 返回 400 或忽略 |

所有 6 家均按相同键名透传用户实际填写的 `temperature`、`top_p`、`presence_penalty`、`frequency_penalty`、`seed`。当 `maxTokens` 未填写时，不发送 `max_tokens` 也不发送 `max_completion_tokens`；当 `reasoningEffort` 未填写时，不发送任何思考控制字段。

### 4.3 共用参数弹层交互

新增 `src/components/studio/model-params-popover.tsx` 组件，在 Stage 1 顶栏、Stage 2 单模型顶栏与 Stage 2 并行每个槽位卡片三处统一复用：

- **触发按钮摘要**：调用 `formatModelParamsSummary(params)` 展示紧凑标签。仅默认温度时显示 `T=0.2`；全空时显示 `默认参数`；同时设置多项时优先展示 `T` 与 `思考` 档位并在超出 2 项时追加 `· +N项`（例如 `T=0.2 · 思考:high · +2项`）。
- **弹层内容**：上方为常用区（`Temperature` 数字输入 + 「留空」复位、`推理强度` 选项及当前渠道 1 行兼容提示）；下方为可折叠「高级参数」区（若已有任意高级项非空，标题旁显示已设数量徽标）；底部提供「默认 T=0.2」与「全部留空」两个复位按钮。

---

## 5. Stage 2 并行运行槽位与数据模型重构

### 5.1 槽位与持久化模型（方案 B）

1. **核心类型**（`src/types/studio.ts`）：
   - `Stage2RunSlot`：`{ slotId: string; providerId: ProviderId; modelId: string; params: ModelCallParams }`。`slotId` 由客户端在创建或复制槽位时生成（如 `slot_<shortId>`），允许不同槽位指向同一 `(providerId, modelId)`。
   - `Stage1RunRequestSchema`：字段为 `{ inputs, target, params: ModelCallParamsSchema, userCredentials? }`；响应 `Stage1RunSuccess` 增加 `params: ModelCallParams`。
   - `Stage2RunRequestSchema`：字段为 `{ inputs, slots: z.array(Stage2RunSlotSchema).min(1).max(4), userCredentials? }`；响应 `runs` 中每条 `Stage2SingleModelSuccess` 与 `Stage2SingleModelFailure` 均携带 `slotId: string` 与 `params: ModelCallParams`。
   - `SaveExperimentRequestSchema`、`ExperimentRun` 与 `PromptBundle`（`bundleVersion: "2.0"`）：移除顶层 `temperature: number`，统一改为 `params: ModelCallParams`。
   - `GlobalWorkspaceStatePayload`（`src/modules/workspace-sync/domain/models.ts`）：移除 `stage1Temp`、`stage2Temp`、`stage2MultiTargets`，改为 `stage1Params: ModelCallParams`、`stage2SingleParams: ModelCallParams`、`stage2ParallelSlots: Stage2RunSlot[]`。
   - `CachedStage1RunView` 与 `CachedStage2RunView`（`src/modules/version-control/domain/models.ts`）：补齐 `params: ModelCallParams`，后者同时补齐 `slotId: string`。

2. **SQLite Schema v2 一次性迁移**（`src/shared/sqlite-db.ts`）：
   - 在 `runMigrations(db)` 中新增受 `schema_migrations.version = 2` 保护的事务迁移：
     - 重建 `experiment_runs` 表，以 `params_json TEXT NOT NULL` 替代 `temperature REAL NOT NULL`；存量行将旧 `temperature` 转为 `json_object('temperature', temperature)` 写入 `params_json`，并重建 `idx_runs_group_created` 索引；
     - 遍历 `user_workspace_states` 表，把存量 `state_json` 中的 `stage1Temp`、`stage2Temp`、`stage2MultiTargets` 一次性转换为 `stage1Params`、`stage2SingleParams`、`stage2ParallelSlots`（按槽位顺序生成 `slotId`）并删除旧键；
     - 遍历 `user_branch_drafts` 表的 `runtime_state_json`，为存量缓存的 `stage1Result` 与 `stage2Runs` 补齐缺失的 `params: {}` 与 `slotId`，防止旧分支草稿打开时缺字段。

### 5.2 Stage 2 并行调用与重试链路

单模型与多模型并行共用同一条后端批量接口，单槽失败重试严格按 `slotId` 隔离，请求与合并流程如 *图 2* 所示。

*图 2：Stage 2 并行槽位调用、协议降级与按槽重试时序*

```mermaid
sequenceDiagram
  participant UI as StudioWorkspace / Stage2Panel
  participant API as POST /api/run/stage2
  participant GW as llm-gateway (runStage2Batch)
  participant Cloud as 上游云服务

  UI->>API: 发送 inputs 与 slots (1-4 组，每组含 slotId 与独立 params)
  API->>GW: 校验 slots 并按各槽位 providerId 解析密钥
  par 每个槽位并发独立调用
    GW->>GW: buildChatCompletionPayload(providerId, slot.params)
    GW->>Cloud: POST /chat/completions
    alt HTTP 400 且提示 response_format 或 max_completion_tokens 不支持
      GW->>Cloud: 降级对应协议字段后重试一次
    end
    Cloud-->>GW: 返回响应或错误
  end
  GW-->>API: 返回按槽位顺序对齐的 runs (每条带 slotId 与实际 params)
  API-->>UI: JSON 响应
  Note over UI: 单槽重试时仅提交该 slot，回包后按 slotId 替换对应行，不影响同模型其他槽位
```

### 5.3 Stage 2 槽位队列与对比展示界面

- **并行模式顶栏与槽位栏**：切换到「多模型并行」后，顶栏隐藏旧的单一 `T=0.2` 按钮与 `MultiModelPopover`，仅保留 `[单模型 | 多模型并行]`、槽位计数徽标、`[+ 添加槽位]`（满 4 个时禁用）、`[完整 Prompt]` 和 `[运行 Stage 2]`。顶栏下方展开 `<Stage2ParallelSlotsBar>`，以紧凑列表或两列网格展示每个槽位：
  - 槽位序号 `#1`～`#4`；
  - 复用 `SingleModelSelect` 选择该槽位模型（允许与其它槽位选同一模型）；
  - 复用 `<ModelParamsPopover>` 独立配置该槽位 7 项参数；
  - 槽位动作：复制槽位（拷贝当前模型与参数新增一个槽位，满 4 个时禁用）、同步参数到全部槽位（将当前槽位参数一键覆盖到其余槽位，仅槽位数 ≥ 2 时显示）、移除槽位（仅剩 1 个槽位时禁用删除，确保队列非空）。
- **单模型向多模型切换衔接**：首次进入并行模式且 `stage2ParallelSlots` 为空时，自动以当前 `stage2SingleTarget`（或首个白名单模型）加 `stage2SingleParams` 生成 `#1` 槽位；切回单模型模式时保留已配好的并行槽位不丢失。
- **结果表与对比集展示**：
  - Stage 2 实时结果表首列（模型 / 耗时 / Token）下方新增该行实际参数摘要标签；失败卡片标题同步标出该槽位参数摘要，且「重试该模型」按钮按 `slotId` 原样重跑该槽位的参数；
  - 对比集（`comparison-panel.tsx`）的表格视图与并排卡片视图统一展示 `formatModelParamsSummary(run.params)`；
  - CSV 导出（`formatComparisonCsv`）在「Stage 2 模型」列后新增「调用参数」列。

---

## 6. 左右等高布局、工具栏补全与分栏同步滚动

### 6.1 Stage 1 / Stage 2 右栏等高拉伸（消除下方留白）

- **核心约束**：Stage 1（`stage1-panel.tsx`）与 Stage 2（`stage2-panel.tsx`）桌面端双栏采用 `grid gap-5 lg:grid-cols-2`。为避免右栏超长文本反过来把整行高度无限拉长，桌面端（`>= lg`）由左栏自然决定网格行高，右栏外层设为 `lg:relative`，内部内容壳使用 `lg:absolute lg:inset-y-0 lg:right-0 lg:left-5 flex flex-col space-y-2.5` 严格贴合左栏上沿与底边；窄屏（`< lg`）回退为常规纵向流并保持既有最小高度。
- **`CodeEditor` 填满容器模式**：为 `CodeEditor` 与 `MarkdownPreview` 新增 `fillHeight?: boolean`（默认 `false`）。开启 `fillHeight` 且处于非全屏态时，组件外层、`EditorSurface`、源码区容器与预览区容器使用 `flex min-h-0 flex-1 flex-col`，桌面端通过 `lg:h-full [&_.cm-editor]:lg:h-full [&_.cm-scroller]:lg:overflow-auto` 让编辑区与预览区自动撑满父容器剩余高度并启用内部滚动，窄屏保留 `minHeight` 与 `maxHeight` 避免塌缩。
- **各 Tab 适配**：
  - Stage 1「上下文与知识输入」4 个 Tab（围栏数据、真实数据快照、官方标准知识库、决策域候选集）均设为 `flex min-h-0 flex-1 flex-col`，内部 `CodeEditor` 开启 `fillHeight`；
  - Stage 2「上下文与承接输入」中 `skill`、`fence`、`snapshot` 三个 Tab 的顶部工具条设为 `shrink-0`，编辑器开启 `fillHeight`；`stage1` Tab 中的「推荐场景」与「推荐的决策域」输入框设为 `shrink-0`，下方「Stage 1 思考过程」编辑器开启 `fillHeight` 撑满剩余高度。

### 6.2 工具栏 H1 补全与 System Prompt 完整工具栏

- `src/lib/editor/markdown-formatter.ts`：`MarkdownToolbarCommand` 联合类型新增 `"h1"`；`applyLinePrefixCommand` 为 `"h1"` 使用 `"# "` 前缀（已全部以 `"# "` 开头时移除前缀，否则替换原有 `^#{1,6}\s+` 前缀为 `"# "`）。
- `src/components/editor/editor-toolbar.tsx`：在 `MARKDOWN_FORMAT_BUTTONS` 首位新增一级标题按钮（`Heading1` 图标，标题「一级标题」）。
- `src/components/studio/prompt-editor-card.tsx`：将 `System Prompt` 的 `CodeEditor` 由 `toolbarMode="compact"` 调整为 `toolbarMode="full"`，与 `User Prompt` 保持完全一致；其余辅助编辑框（输出格式规范、Stage 1 思考过程、分支冲突融合框）维持 `toolbarMode="compact"`。

### 6.3 Markdown 分栏行号锚点双向同步滚动

- **行号锚点标记**（`src/components/editor/markdown-preview.tsx`）：
  - `prepareMarkdownForPreview` 仅做同行占位符替换而不增减换行，因此 `react-markdown` 解析得到的 HAST `node.position.start.line` 与原始源码 1-based 行号严格对应。
  - 在 `h1`、`h2`、`h3`、`h4`、`p`、`ul`、`ol`、`blockquote`、`hr`、`pre` 以及 `table` 外层容器上读取 `node?.position?.start?.line`，挂载 `data-source-line` 属性；`MarkdownPreview` 新增 `scrollContainerRef` 与 `onScroll` 属性供上层绑定。
- **插值算法**（`src/lib/editor/scroll-sync.ts`）：
  - 采集预览滚动容器内所有带 `data-source-line` 的元素相对滚动内容顶部的偏移量，构造按 `sourceLine` 与 `previewTop` 单调递增的锚点数组（自动过滤异常逆序节点）。
  - `mapSourceLineToPreviewScrollTop(sourceLine, totalLines, anchors, previewMaxScroll)`：当 `sourceLine <= 1` 返回 `0`；在相邻锚点间做线性插值；超出最后一个锚点时在末锚点到文档末尾间线性插值到 `previewMaxScroll`；锚点不足时退化为比例映射。
  - `mapPreviewScrollTopToSourceLine(previewScrollTop, previewMaxScroll, totalLines, anchors)`：按相同分段规则反向插值求得目标浮点源码行号。
- **双向联动与防抖防震荡**（`src/components/editor/code-editor.tsx`）：
  - 仅在 `effectiveViewMode === "split"` 时生效（同时覆盖内联分栏与全屏分栏）。
  - 左侧滚动时通过 `view.lineBlockAtHeight(scrollTop)` 换算精确浮点行号，通过 `requestAnimationFrame` 更新右侧 `previewEl.scrollTop`；右侧滚动时反向换算目标源码行与行内偏移，更新 `view.scrollDOM.scrollTop`。两端滚到最底（距底 ≤ 2px）时直接贴底对齐。
  - 引入方向锁 `activeScrollSourceRef`（`"editor" | "preview" | null`）与约 `100ms` 释放计时器：程序化修改被动侧 `scrollTop` 期间忽略被动侧触发的 `scroll` 事件，防止左右互相拉扯抖动。首次切入 `split` 视图或打开全屏 `split` 时，自动按左侧当前位置执行一次单向同步。

---

## 7. 失败处理与降级边界

*表 4：跨模块异常场景的恢复与降级策略*

| 异常场景 | 触发条件 | 系统处理与用户反馈 |
|---|---|---|
| 上游拒绝兼容协议字段（`response_format` / `max_completion_tokens`） | 云服务返回 HTTP 400 且错误文本命中对应字段关键词 | 网关自动剔除 `response_format` 或互换 `max_completion_tokens` 与 `max_tokens` 后重试（单次调用最多重试 2 次），对用户无感降级 |
| 上游拒绝用户显式配置的采样或思考参数 | 例如给强制推理模型传 `reasoningEffort: "off"`，或向不支持惩罚项的 Gemini 变体传 `frequency_penalty` | 不静默丢弃用户参数，直接返回 `UPSTREAM_ERROR` 并展示上游原文摘要，提示用户将对应参数留空走模型默认 |
| 某渠道白名单模型被移除或全部清空 | 用户在抽屉取消勾选仍在 Stage 1/2 选中的模型 | 主页选型自动回退至其余白名单模型或空态并引导前往「模型与 Key」配置；不会回灌全量远端模型 |
| Stage 2 并行队列中部分槽位失败 | 并发调用中个别模型超时（>90s）、报错或 JSON 解析失败 | 仅该槽位展示错误卡片并附带其参数摘要，其余成功槽位正常展示结果与车机预览；点击重试仅按 `slotId` 重跑该槽位 |
| 分栏预览缺少有效行号锚点 | 预览内容为空、纯 HTML 文本或首次延迟渲染尚未完成 | 锚点映射自动退化为安全比例滚动或无操作，不抛出 DOM 越界异常且不影响正常键入 |
| 旧版 SQLite 数据库或工作区草稿启动加载 | 现有本地 `data/studio.db` 停留在 `schema_migrations` v1 | 启动时在单事务内完成 v2 表重建与 `state_json` / `runtime_state_json` 字段转换，转换失败整事务回滚保护原库 |

---

## 8. 设计取舍与已知限制

1. **严格白名单带来的首次配置门槛**：选择严格白名单后，即使是服务端 `.env` 已预置默认 Key 的渠道，新用户仍需先打开「模型与 Key」抽屉点选至少一个模型（或通过「添加筛选结果」批量加入）才能在主页选用。我们在抽屉提供 30 条以内的批量添加按钮来降低小渠道操作成本，但没有为服务端默认 Key 自动预填固定模型清单，以避免写死过时的模型 ID。
2. **思考强度参数跨模型语义并不完全等价**：6 家云服务及同一渠道下的不同模型（如 DeepSeek 思考版与非思考版、Gemini 2.5 与 Gemini 4、Claude 与 GPT 系列）对 `reasoning_effort`、`thinking` 与 `enable_thinking` 的支持档位存在固有差异。系统选择“按渠道做协议层标准映射 + 默认不传 + 报错原样透传”，而不是在前端维护一份数百个模型的静态能力黑名单表（维护成本过高且极易过时）。
3. **方案 B 彻底重构带来的版本边界**：`PromptBundle` 导出格式升级为 `bundleVersion: "2.0"`（运行项由 `temperature` 改为 `params`），且外部若直接调用 `/api/run/stage1`、`/api/run/stage2` 或 `/api/experiments` 需使用新请求体结构；既有本地 SQLite 数据通过 v2 迁移无损转换，但不支持从 v2 自动降级回旧版二进制代码。
4. **分栏同步滚动的块级粒度限制**：锚点挂载在 Markdown 块级元素（标题、段落、列表、代码块、表格）上，对于单个长达数十行的超大代码块或超长单段落，块内滚动依靠首尾线性插值，视觉对齐精度可能存在 1–2 行轻微偏差。
5. **桌面端右栏锁定左栏高度后的滚动前提**：当左栏 Prompt 较短（例如仅保留默认几行）而右栏 JSON 较长时，右栏高度跟随左栏并依赖内部滚动查看；若用户需要宽大阅读面积，可直接使用编辑框工具栏现有的全屏编辑按钮。

---

## 9. 留给实施阶段自行决定的细节

以下实现细节不影响整体交互与接口契约，由后续实施计划与编码阶段结合具体文件决定：

- `ModelParamsPopover` 内部滑块与数字输入框的具体 Tailwind 间距、颜色令牌与微交互动效；
- `Stage2ParallelSlotsBar` 在 2/3/4 个槽位下的响应式列数断点与卡片视觉密度；
- `scroll-sync.ts` 中防抖释放时长（建议 80–120ms 区间）以及锚点缓存的刷新时机（内容变更 / `ResizeObserver`）；
- `src/lib/help-topics.ts`（`providers-config`、`stage1-params`、`stage2-controls`）具体引导措辞更新；
- 现有测试套件（`tests/llm-gateway.test.ts`、`tests/experiment-repository.test.ts`、`tests/workspace-sync.test.ts`、`tests/api-collab-routes.test.ts`、`tests/workspace-integration.test.ts`、`tests/editor-integration-contract.test.ts` 等）随方案 B 重构后的断言更新及新增单测组织方式。
