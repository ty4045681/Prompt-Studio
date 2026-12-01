# 车载推荐服务二阶段 Prompt 调优网站设计文档

## 1. 背景与目标

产品与算法同学在迭代车载主动推荐服务的二阶段模型链路时，需要频繁修改 Stage 1（场景与决策域识别）和 Stage 2（工具选择与车机触达内容生成）的 Prompt 及上下文数据，并对比不同大模型在同一输入下的结构化输出效果。本项目在 `/home/ubuntu/car-rec-prompt-studio` 新建独立工程，提供一套本地/内网运行的 Web 调优工作台，在一个页面内打通「实时调整输入 → 真实多厂商模型调用 → 同名 `.md` Skill 自动挂载 → 固定入参多模型对照与保存」，帮助团队快速锁定最优 Prompt 并应用到正式方案。

### 1.1 目标、非目标与反目标

- **核心目标**：
  - **完整承载 Stage 1 的 6 类上下文输入与固定单条 3 字段输出规范**：
    - Stage 1 输入（共 6 类上下文 + 1 项输出格式规范）：(1) Stage 1 System Prompt、(2) Stage 1 User Prompt、(3) 围栏数据、(4) 真实数据快照、(5) 官方标准知识库、(6) 决策域候选集，以及 (7) Stage 1 输出格式规范。
    - Stage 1 输出（固定单条 3 字段）：(1) 思考过程、(2) 推荐场景、(3) 推荐的决策域。
  - **完整承载 Stage 2 的 6 类上下文输入与固定 8 字段输出规范**：
    - Stage 2 输入（共 6 类上下文 + 1 项输出结构规范）：(1) Stage 1 输出结果、(2) Stage 2 System Prompt、(3) Stage 2 User Prompt、(4) Stage 1 选中决策域对应的同名 `.md` Skill 文档（提供独立上传管理入口并按同名规则自动加载）、(5) 围栏数据、(6) 真实数据快照，以及 (7) Stage 2 输出结构规范。
    - Stage 2 输出（固定 8 字段，与 Stage 1 结果同表联合展示）：(1) 思考过程、(2) 选择的工具、(3) 卡片标题、(4) 卡片正文、(5) 卡片按钮、(6) 播报文本、(7) 紧急程度、(8) 提醒等级。
  - **按厂商分渠道接入 6 家真实模型平台**：支持 OpenAI、DeepSeek、通义千问（阿里云百炼）、豆包（火山方舟 Ark）、Google Gemini、OpenRouter，服务端 `.env` 托管各渠道默认 API Key，同时允许用户在界面填写个人 API Key 覆盖。
  - **支持保存与固定入参多模型横向对比**：支持保存 Stage 1 + Stage 2 联合输出结果，并在锁定 Stage 2 入参不变的前提下切换模型逐个运行或勾选多模型并行对比，汇总至对比区并支持 CSV / JSON 导出。
  - **内置真实感默认车载样例**：启动即带一套完整新能源车况默认输入与 4 份配套 `.md` Skill 文档，无需手工造数即可直接微调验证。
- **本期非目标（做好架构预留，便于后续平滑引入）**：
  - 不提供离线模拟模型（Mock 推理），所有运行均发起真实模型请求。
  - 本期不实现多租户账号登录、权限审批流及线上推荐服务的自动发布对接，但在接口上下文、数据存储层与版本状态模型中预留明确扩展边界（详见第 4.5 节），后续接入这些能力时无需重写二阶段调优主干。
  - 本期不做千条样本级离线批量评测与自动打分器。
- **反目标（即使功能能跑通也视为设计失败）**：
  - **服务端默认 Key 泄露**：将 `.env` 中的默认 API Key 明文下发给浏览器，或允许用户篡改自定义 Base URL 后借用服务端默认 Key 将凭据发往外部地址。
  - **Skill 漏载静默放行**：Stage 1 推荐的决策域未匹配到同名 `.md` 文档时静默传空文本继续跑 Stage 2，导致使用者误判 Prompt 质量。
  - **违背「界面自解释」原则的文字堆砌**：在页面中放置大段解释文字、使用指南卡片、多余副标题、大段灰色辅助说明或蓝底说明横幅来解释控件含义和流程规则；只要某处需要超过一句话解释，就必须重构布局或交互控件本身。
  - **过度装饰导致视觉重心分散与性能下降**：堆砌大面积毛玻璃（`backdrop-filter`）、霓虹渐变、重阴影、悬浮装饰徽章、无意义动效或为对称硬拆的空洞卡片，抢夺主操作注意力并拖慢滚动流畅度。
  - **只覆盖理想路径与脱离真实数据**：缺失加载态、空状态、报错与重试路径、删除/重置防误触；存在看起来像按钮却无法点击的假交互元素；面对数千字思考过程、长 JSON、中英文混排或缺失字段时发生排版溢出或重叠；低对比度文字或缺失键盘与语义化可访问性支持。

### 1.2 项目约束

- **目录与本地运行约束**：项目位于 `/home/ubuntu/car-rec-prompt-studio`，基于本机已验证的 Node.js 24（v24.11.1）与 pnpm（12.18.0）运行，不引入独立外部数据库服务；Skill 文档保存在 `data/skills/` 目录，对比实验数据保存在本地 SQLite 文件 `data/studio.db`（优先使用 Node 24 内置 `node:sqlite`，并在构建期验证 Next.js 打包兼容性）。
- **业务协议约束**：Stage 1 单次推理固定输出 1 条推荐决策；Skill 文档统一为 `.md` 格式，按去除 `.md` 后缀后的文件名与 Stage 1 输出的推荐决策域自动匹配。
- **视觉与前端组件约束**：前端统一采用 **Tailwind CSS + shadcn/ui**（搭配 `lucide-react` 图标）与 **CodeMirror 6** 轻量代码编辑器构建现代工作台，默认浅色并支持**浅色 / 深色 / 跟随系统**三态主题无缝切换（含编辑器语法主题联动），呈现活力、高级、轻盈、直观与易阅读的体验，主页面严格遵循第 6 节的已确认三段式草图结构并满足全部自解释交互标准。

---

## 2. 架构方案对比与选型结论

对比 3 套落地形态后（*表 1*），最终选定 **方案 C（Next.js App Router 全栈单应用 + 本地目录与 SQLite 存储）**，以单进程单端口收口前端工作台、6 厂商推理代理与本地持久化逻辑。

*表 1：工程架构候选方案对比*

| 方案 | 架构组成 | 主要优势 | 主要代价 | 选型结论 |
|---|---|---|---|---|
| 方案 A：React Vite 前后端分离 | Vite 前端 + 独立 Node API 服务 + 本地 SQLite | 前端开发热更新最快，前后端物理隔离 | 需维护两个服务进程与代理转发，本地/内网启动多一步配置 | 未选用 |
| 方案 B：FastAPI + React 前端 | Python FastAPI 后端 + Vite 前端 + SQLite | 便于直接复用算法团队现有 Python Prompt 脚本 | 引入 Node 与 Python 两套运行时与依赖管理，启动链路偏长 | 未选用 |
| 方案 C：Next.js 全栈单应用 | Next.js App Router（Tailwind CSS + shadcn/ui 工作台 + Node.js Route Handlers）+ `data/` 目录与 SQLite | 单仓单端口，服务端天然托管 `.env` 默认 Key 并规避跨域，一条命令即可启动 | 开发态编译与内存开销略高于纯 Vite，且高交互页面较少使用 SSR | **已选用** |

---

## 3. 系统架构与核心数据流

工作台在单一 Next.js 服务内划分为浏览器交互层、Node.js Route Handler 接口层（统一经过 `RequestContext` 上下文入口）、服务端领域逻辑层与抽象仓储存储层（*图 1*）。所有后端 Route Handlers 显式声明 `runtime = "nodejs"`。

*图 1：系统组件边界与数据流向*

```mermaid
flowchart LR
  subgraph Browser["浏览器工作台（React Client Components）"]
    UI["三段式调优工作台（Stage 1 / Stage 2 / 对比区）"]
    LocalCfg["个人渠道配置存储（localStorage 自定义 Key 与模型）"]
  end

  subgraph NextServer["Next.js 服务端（Node.js Route Handlers）"]
    ReqCtx["请求上下文解析器 resolveRequestContext（预留租户与身份扩展）"]
    ApiProvider["渠道配置与模型发现 /api/providers 与 /api/providers/models"]
    ApiSkill["Skill 文档管理接口 /api/skills"]
    ApiRun["二阶段推理接口 /api/run/stage1 与 /api/run/stage2"]
    ApiExp["实验保存与导出接口 /api/experiments"]
  end

  subgraph Domain["服务端领域逻辑"]
    PromptEngine["Prompt 模板拼接器与输入指纹计算器"]
    SkillMatcher["Skill 文件名匹配器"]
    LlmGateway["6 厂商统一请求适配器与 JSON 容错解析器"]
  end

  subgraph Storage["抽象仓储层与本地持久化"]
    EnvFile["环境变量 .env（6 渠道默认 API Key 与地址）"]
    SkillRepo["SkillRepository -> 本地目录 data/skills/*.md"]
    ExpRepo["ExperimentRepository -> SQLite 数据库 data/studio.db"]
  end

  UI --> ReqCtx
  LocalCfg -. "单次推理请求按需透传个人 Key" .-> ReqCtx
  ReqCtx --> ApiProvider
  ReqCtx --> ApiSkill
  ReqCtx --> ApiRun
  ReqCtx --> ApiExp

  ApiProvider --> EnvFile
  ApiSkill --> SkillRepo
  ApiRun --> PromptEngine
  ApiRun --> SkillMatcher
  ApiRun --> LlmGateway
  SkillMatcher --> SkillRepo
  LlmGateway --> EnvFile
  ApiExp --> ExpRepo
```

### 3.1 二阶段推理与多模型对比时序

一次完整调优从 Stage 1 场景识别开始，串联同名 Skill 自动匹配与 Stage 2 策略生成，并在锁定 Stage 2 入参后切换模型或批量并行运行保存至同一对比组（*图 2*）。

*图 2：Stage 1 到 Stage 2 推理及多模型对比时序*

```mermaid
sequenceDiagram
  actor User as 产品或算法同学
  participant UI as 浏览器工作台
  participant RunApi as Next.js 推理接口
  participant SkillApi as Skill 目录服务
  participant LLM as 上游大模型厂商接口
  participant DB as SQLite 实验库

  User->>UI: 编辑 Stage 1 六项输入并选择模型，点击运行
  UI->>RunApi: POST /api/run/stage1（输入内容、渠道与模型、可选个人 Key）
  RunApi->>LLM: 拼接最终 Prompt 并请求结构化 JSON 输出
  LLM-->>RunApi: 返回模型文本与 Token 统计
  RunApi-->>UI: 返回 Stage 1 表格结果、实发 Prompt 快照与耗时
  UI->>SkillApi: GET /api/skills/match（按推荐决策域查询同名文档）
  SkillApi-->>UI: 返回命中的 .md 内容，或返回未命中告警与候选列表

  User->>UI: 确认 Stage 2 输入并锁定入参，选单个或多个模型运行
  UI->>RunApi: POST /api/run/stage2（锁定入参、已解析 Skill 与模型列表）
  RunApi->>LLM: 并发调用所选各模型接口
  LLM-->>RunApi: 返回各模型 Stage 2 结构化结果
  RunApi-->>UI: 返回 Stage 1 与 Stage 2 联合结果及输入指纹
  User->>UI: 点击保存到对比集
  UI->>DB: POST /api/experiments（按输入指纹归入同一对比组）
  DB-->>UI: 返回刷新后的同组多模型对比记录
```

### 3.2 Stage 2 固定入参锁定与状态流转

为防止在横向对比多模型过程中误改 Prompt 或被上方 Stage 1 改动连带覆盖，Stage 2 工作区通过显式锁定状态冻结输入快照（*图 3*）。

*图 3：Stage 2 入参编辑、锁定与多模型对比状态流转*

```mermaid
stateDiagram-v2
  [*] --> Idle: 初始加载默认样例或清空 Stage 1 输出

  state "Stage 2 活跃工作区" as ACTIVE {
    Idle --> ReadyUnlocked: Stage 1 运行完成并自动带入结果
    ReadyUnlocked --> SkillMissing: 推荐决策域未匹配到同名 Skill 文档
    SkillMissing --> ReadyUnlocked: 上传同名文档、手动指定兜底或允许裸跑
    ReadyUnlocked --> LockedComparing: 开启锁定 Stage 2 入参，冻结全部 7 项入参快照
    LockedComparing --> LockedComparing: 切换模型或勾选多模型继续运行并保存至同一对比组
    LockedComparing --> ReadyUnlocked: 主动解锁并修改任意 Stage 2 入参，生成新输入指纹
  }

  ACTIVE --> Idle: 确认载入默认样例
```

---

## 4. 模块契约与关键机制设计

### 4.1 6 大模型渠道与 API Key 安全托管契约

服务端统一通过 OpenAI 兼容 Chat Completions 协议（`POST {baseUrl}/chat/completions`）适配全部 6 家厂商（*表 2*），并在客户端配置抽屉中允许用户为每个渠道独立输入个人 API Key、自定义 Base URL、增删自定义模型 ID，以及自动向各渠道服务端获取可用模型列表。

- **厂商差异适配**：OpenRouter 放在渠道列表第一位，其请求自动附带 `HTTP-Referer` 与 `X-Title: Car-Rec-Prompt-Studio` 请求头；Gemini 默认走 Google 官方 OpenAI 兼容端点，并在拉取模型列表时剥离 `models/` 前缀。
- **服务端模型发现（`POST /api/providers/models`）**：界面初始化时为已就绪渠道后台拉取模型列表，配置抽屉修改凭据失焦后自动刷新，也支持单渠道「获取模型」与「全部刷新」。接口复用 `resolveProviderCredentials` 校验边界，调用 `GET {baseUrl}/models`（超时 `MODEL_FETCH_TIMEOUT_MS`），去重排序后合并入前端模型选择器；配置抽屉内的服务端可用模型胶囊支持直接点击一键加入或移出本地自定义模型列表。
- **凭据解析与防泄露边界**：
  - 服务端 `GET /api/providers` 仅返回各渠道的 `hasDefaultKey: boolean` 与默认 Base URL，不下发 `.env` 默认 API Key 原文，也不再返回写死的过时预置模型列表；可用模型完全来源于 `POST /api/providers/models` 动态拉取及用户在本地增删的自定义模型。
  - 单次推理或拉取模型列表请求若未填写自定义 Base URL：优先使用请求中透传的用户个人 API Key，未传时回落服务端 `.env` 对应渠道的默认 Key。
  - **自定义 Base URL 与默认 Key 严格隔离**：如果用户在前端覆写了自定义 Base URL，服务端拒绝附带 `.env` 默认 API Key，要求用户同时填写个人 API Key（否则返回 HTTP 400 `CUSTOM_BASE_URL_REQUIRES_KEY`），避免通过修改目标地址窃取服务端默认 Key。个人配置允许指向内网 `http://` 或 `https://` 兼容网关，仅保存于用户本地浏览器 `localStorage`，不落库也不写服务端日志。

*表 2：6 大模型渠道环境变量覆写与代码默认配置*

| 渠道标识 | 渠道显示名 | 环境变量 API Key 键 | 环境变量 Base URL 覆写键 | 代码默认 Base URL |
|---|---|---|---|---|
| `openrouter` | OpenRouter | `OPENROUTER_API_KEY` | `OPENROUTER_BASE_URL` | `https://openrouter.ai/api/v1` |
| `openai` | OpenAI | `OPENAI_API_KEY` | `OPENAI_BASE_URL` | `https://api.openai.com/v1` |
| `deepseek` | DeepSeek | `DEEPSEEK_API_KEY` | `DEEPSEEK_BASE_URL` | `https://api.deepseek.com/v1` |
| `qwen` | 通义千问（百炼） | `QWEN_API_KEY` | `QWEN_BASE_URL` | `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| `doubao` | 豆包（火山方舟） | `DOUBAO_API_KEY` | `DOUBAO_BASE_URL` | `https://ark.cn-beijing.volces.com/api/v3` |
| `gemini` | Google Gemini | `GEMINI_API_KEY` | `GEMINI_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta/openai` |

*表 3：服务端推理与上传内部固定常量*

| 内部常量名 | 固定值 | 作用说明 |
|---|---|---|
| `LLM_REQUEST_TIMEOUT_MS` | `90000`（90 秒） | 单次上游大模型 HTTP 推理请求超时上限，兼顾深度推理模型响应时间 |
| `MODEL_FETCH_TIMEOUT_MS` | `15000`（15 秒） | 单次上游 `/models` 可用模型列表发现请求超时上限 |
| `STAGE2_MAX_PARALLEL_MODELS` | `4` | Stage 2 单次并行对比最多同时选择的模型数量，防止触发上游并发限流 |
| `DEFAULT_TEMPERATURE` | `0.2` | 默认采样温度，偏向稳定结构化输出；界面高级参数区允许在 `0.0` 到 `1.5` 间调整 |
| `MAX_SKILL_FILE_BYTES` | `524288`（512 KB） | 单个 `.md` Skill 文档上传体积上限 |

### 4.2 Prompt 模板拼接与结构化输出契约

Stage 1 与 Stage 2 均采用**占位符替换优先 + 未引用字段自动追加**策略，并把输出格式规范本身作为可查看、可微调的输入项（固定 JSON 键名契约见 *表 4* 与 *表 5*）：

- **Stage 1 支持的模板变量**：`{{fence_data}}`（围栏数据）、`{{data_snapshot}}`（真实数据快照）、`{{knowledge_base}}`（官方标准知识库）、`{{candidate_domains}}`（决策域候选集）、`{{output_schema}}`（Stage 1 输出格式规范）。
- **Stage 2 支持的模板变量**：`{{stage1_result}}`（Stage 1 输出结果 JSON）、`{{skill_doc}}`（自动加载的决策域 Skill 文档全文）、`{{fence_data}}`（围栏数据）、`{{data_snapshot}}`（真实数据快照）、`{{output_schema}}`（Stage 2 输出结构规范）。
- **未引用输入自动追加与实发 Prompt 预览**：系统先将 System Prompt 与 User Prompt 中出现的 `{{变量名}}` 替换为对应内容；若某个非空输入未在 Prompt 中显式引用，则按固定二级 Markdown 标题顺序自动追加到 User Message 末尾。界面提供「预览完整 Prompt」弹窗，实时展示与服务端实发一致的 `system` 和 `user` 消息体。
- **JSON 结构约束、推理回填与 Token 明细提取**：请求默认携带 `response_format: { type: "json_object" }`；若上游返回 HTTP 400 提示不支持该字段（如部分推理模型），适配器自动去掉 `response_format` 重试 1 次。解析器依次尝试直接 `JSON.parse`、提取 Markdown ```` ```json ```` 代码块、提取首尾平衡花括号对象；若上游返回 `message.reasoning_content` 且 JSON 中 `thinking_process` 为空，自动回填 `reasoning_content`。`extractTokenUsage` 统一提取 `prompt_tokens`、`completion_tokens`、`total_tokens`，以及可选的 `reasoning_tokens`（兼容 `completion_tokens_details.reasoning_tokens`、`reasoning_tokens`、`thoughts_token_count`）、`output_tokens`（自动区分 `reasoning_tokens` 内含于 `completion_tokens` 与独立计数两种口径）和 `cached_tokens`。

*表 4：Stage 1 输出结构字段契约（固定单条输出）*

| JSON 键名 | 表格展示列名 | 数据类型 | 业务含义与流转作用 |
|---|---|---|---|
| `thinking_process` | 思考过程 | `string` | 模型结合围栏数据、真实数据快照、官方标准知识库与决策域候选集推理场景的完整过程 |
| `recommended_scene` | 推荐场景 | `string` | 识别出的具体车载主动推荐场景名称（例如「晚高峰低电量沿途补能」） |
| `recommended_domain` | 推荐的决策域 | `string` | 从决策域候选集中选出的唯一决策域名称，用作 Stage 2 同名 `.md` Skill 匹配键 |

*表 5：Stage 2 输出结构字段契约（与 Stage 1 结果合并展示）*

| JSON 键名 | 表格展示列名 | 数据类型 | 业务含义与解析规范 |
|---|---|---|---|
| `thinking_process` | 思考过程 | `string` | 模型结合 Stage 1 结果、命中 Skill 规则与车况数据生成触达策略的完整推理过程 |
| `selected_tool` | 选择的工具 | `string` | 按 Skill 文档选定的车控或服务工具名及核心调用参数说明 |
| `card_title` | 卡片标题 | `string` | 车机中控推荐卡片主标题 |
| `card_body` | 卡片正文 | `string` | 车机卡片核心说明文案 |
| `card_buttons` | 卡片按钮 | `string[]` | 卡片交互按钮列表；解析器兼容模型返回逗号分隔字符串并自动规范化为数组 |
| `broadcast_text` | 播报文本 | `string` | 车内语音 TTS 主动播报口语文案 |
| `urgency_level` | 紧急程度 | `string` | 事务紧急度分级（默认规范：`低` / `中` / `高` / `紧急`，兼容模型自定义值展示） |
| `reminder_level` | 提醒等级 | `string` | 车机触达打扰级别（默认规范：`静默卡片` / `轻提示` / `强弹窗` / `语音强提醒`，兼容模型自定义值展示） |

### 4.3 Skill `.md` 文档库与决策域同名自动匹配规则

- **Skill 文件本地存储与路径安全校验**：全部文档经由 `SkillRepository` 读写，本期默认实现以独立文件保存在 `data/skills/*.md`。接口严格拒绝包含 `/`、`\`、`..` 及控制字符的文件名，仅允许 `.md` 后缀且单文件不超过 512 KB。
- **Skill 文档库管理入口能力**：顶部「Skill 文档库」侧滑抽屉支持批量拖拽上传 `.md`、新建空白文档、在线预览与编辑保存、覆盖确认、下载与删除。
- **决策域同名 Skill 自动匹配规则**：当 Stage 1 返回 `recommended_domain`（或用户在 Stage 2 中手动微调该决策域字段）时，前端即时调用 `GET /api/skills/match?domain=...`：
  1. 去除首尾空白及末尾可能附带的 `.md` 后缀，得到归一化名称 `N`。
  2. 优先查找文件名（去 `.md`）与 `N` 完全一致的文档；未命中时再执行忽略英文字母大小写的全等匹配。
  3. 命中时 Stage 2 状态条直接呈现绿色文件药丸 `充电规划域.md`（点击即可展开查看原文）；未命中时呈现琥珀色缺件药丸与就地操作按钮（`上传 <N>.md`、`选兜底文档`、`无 Skill 运行`），未显式选择前禁用 Stage 2 运行按钮。

### 4.4 Stage 2 入参锁定、输入指纹与本地持久化

- **Stage 1/2 围栏与快照同步机制**：Stage 2 的「围栏数据」与「真实数据快照」默认开启「同步 Stage 1」联动，支持单项关闭联动改为独立编辑。
- **入参锁定冻结行为**：开启「锁定 Stage 2 入参」后，Stage 2 立即冻结全部 7 项入参快照（Stage 1 结果、Stage 2 System/User Prompt、Stage 2 输出规范、已解析 Skill 名称与全文、Stage 2 围栏数据、Stage 2 真实数据快照），此时编辑上方 Stage 1 不会修改已锁定的 Stage 2 入参。
- **输入指纹 `input_hash` 与对比组归集**：`input_hash` 是上述 7 项 Stage 2 规范化入参文本的 SHA-256 摘要，用于在数据库中自动归集「同一套二阶段入参」。本地 SQLite 文件 `data/studio.db` 维护两张表：
  - `comparison_groups`（对比组表，主键 `input_hash`）：保存 `tenant_id`、`created_by`、`lifecycle_status`（默认 `draft`）、对比组标题（默认取「推荐场景 · 推荐决策域」，可重命名备注）、完整的 Stage 1 输入/输出快照与 Stage 2 七项入参快照、创建时间与更新时间。
  - `experiment_runs`（模型运行记录表，主键 `id`，外键 `group_hash`）：保存 `tenant_id`、`created_by`、`provider_id`、`model_id`、`temperature`、Stage 1 来源模型、Stage 2 八字段结构化结果、实发完整 Prompt、原始模型响应、`latency_ms`、Token 统计与创建时间。
- **对比导出接口**：`GET /api/experiments/export?groupHash=...&format=csv|json` 支持导出当前对比组全部模型记录，CSV 写入 UTF-8 BOM 以兼容 Excel 直接打开中文，并包含 `输入Tokens`、`推理Tokens`、`输出Tokens`、`总Tokens` 四列明细。

### 4.5 面向多租户鉴权、权限审批与线上发布的扩展架构预留

本期不实现账号登录界面、权限审批流程和线上推荐服务发布功能，但在服务端架构中通过 4 个低成本边界把未来接入路径留顺，避免后期伤筋动骨重写：

- **统一请求上下文入口（`resolveRequestContext`）**：所有 Route Handlers 统一调用 `resolveRequestContext(request)` 获取 `RequestContext`（含 `tenantId`、`workspaceId`、`actorId`、`roles`）并向下传递给业务与仓储层。本期默认返回单租户本地上下文（`tenantId = "default"`、`workspaceId = "default"`、`actorId = "local"`、`roles = ["admin"]`）；未来接入公司 SSO / OAuth / RBAC 鉴权时，只需在该中间件内解析会话或 JWT 并校验角色权限，所有业务路由签名保持不变。
- **仓储接口抽象与租户归属字段**：Skill 读写与实验读写分别封装在 `SkillRepository` 和 `ExperimentRepository` 接口后，所有查询与写入方法显式接收 `tenantId`；SQLite 表结构从首版起预留 `tenant_id`、`created_by` 列与联合索引（`(tenant_id, updated_at)`），未来从单机文件/SQLite 迁移至多租户对象存储与 PostgreSQL 时只需新增仓储实现类。
- **Prompt 快照生命周期状态位**：`comparison_groups` 表预留 `lifecycle_status` 字段（枚举集合预定义 `draft | pending_review | approved | published`，本期默认 `draft`）及 `published_version` 可选字段；后续引入产品/算法双人审批流时，可围绕该状态位新增审批记录表与状态流转接口，不影响既有对比数据。
- **标准化 `PromptBundle` 契约与发布适配器接口**：定义与前端渲染解耦的纯 JSON `PromptBundle` 结构（完整包含 Stage 1/2 System & User Prompt、输出规范、关联决策域与 Skill 版本摘要、推荐选定模型参数及对比实测证据），并声明 `PromptPublisher` 接口签名（`publish(bundle, ctx)`）；本期导出 JSON 直接复用该结构，未来对接正式车载推荐服务配置中心或 Git 仓库发布时，只需注册真实发布适配器并开放发布动作按钮。

---

## 5. 内置默认车载推荐样例

通过 `GET /api/presets/default` 提供一套可直接微调验证的新能源车况默认数据（触发「载入默认样例」需轻量确认，仅重置页面编辑器输入，不删除用户已上传的自定义 Skill 或已保存对比记录）；服务端首次初始化时如 `data/skills/` 中缺少预置文档则自动写入以下 4 份 `.md`（若同名文件已存在则跳过以保留用户改动）：

- **默认车况场景**：工作日晚高峰 18:20，纯电 SUV 返回「望京科技园」，当前 SOC 14%（表显续航 58 km），导航剩余 36 km 且前方 8 km 重度拥堵伴中雨；沿途 3.2 km 商圈有 4 个空闲 120 kW 快充桩（电价平段），主驾连续驾驶 75 分钟，车内 PM2.5 为 68。
- **预置 4 份 `.md` Skill 文档**：`充电规划域.md`、`座舱舒适域.md`、`路线护航域.md`、`周边生活域.md`，均包含适用边界、可选车控/服务工具清单、卡片文案与按钮规范、语音播报约束及紧急程度/提醒等级分级矩阵。

---

## 6. 视觉风格与自解释交互规格

界面设计既要体现活力、高级、轻盈、直观与易阅读，也严格规避 AI 生成网页常见的 7 类体验陷阱（视觉过度装饰、缺失边界状态、真数据排版崩坏、低对比度与可访问性短板、偏离高频工作流、重特效拖慢性能，以及依赖堆砌文字解释界面）。

### 6.1 核心 UI/UX 硬约束（界面自解释与工程可读性）

- **统一组件体系、深浅双主题与设计令牌（shadcn/ui + Tailwind CSS + CodeMirror 6）**：全页控件统一基于 **shadcn/ui**（`Button`、`Card`、`Tabs`、`Sheet`、`Dialog`、`AlertDialog`、`Select`、`Switch`、`Badge`、`Table`、`Popover`、`Skeleton` 等）与 **Tailwind CSS** 构建，集中通过 CSS 语义变量驱动**浅色 / 深色 / 跟随系统**三态主题切换（基于 `next-themes` 持久化至 `localStorage` 且首屏防闪烁）；Prompt、围栏 JSON、真实数据快照、知识库与 `.md` Skill 编辑区统一接入 **CodeMirror 6**（搭配 JSON / Markdown 语言扩展，支持行号、语法高亮、自动换行、光标处插入 `{{变量}}`、锁定只读态），并与页面深浅主题实时联动切换配色。
- **界面自解释，禁止文字堆砌**：页面不放使用指南卡片、操作说明横幅、多余副标题或解释规则的大段灰色辅助文案。若某处需要超过一句话才能讲清规则，必须通过控件形态与即时内联状态让用户直觉理解：
  - Skill 匹配状态直接表现为绿色文件药丸（`充电规划域.md` 点击即看原文）或琥珀色缺件药丸配就地操作按钮（`上传` / `选兜底` / `裸跑`），不写“自动匹配机制说明”。
  - Stage 2 入参锁定直接表现为顶部锁头切换开关 + 锁定后编辑区切为只读浅灰底态与锁定角标，不挂蓝色说明横幅。
  - Stage 1/2 围栏与数据快照联动直接表现为标签页右上角「同步 Stage 1」开关与实时同步态，关闭即解锁独立编辑。
  - Prompt 编辑器顶部的 `{{变量}}` 芯片自带双态视觉（已写入 Prompt 呈靛蓝实心、未写入呈浅灰虚线并标注 `自动附带`），点击即可插入光标位置，一眼看懂拼装结果，无需文字教程。
- **克制装饰与深浅一致的视觉层级**：浅色模式采用浅云白底（`#F6F8FC`）+ 纯白描边卡片（`#FFFFFF` / `#E2E8F0`）；深色模式采用深石板底（`#0B1120`）+ 柔和深灰描边卡片（`#111827` / `#1E293B`），统一 `14px` 圆角，禁用大面积 `backdrop-filter` 毛玻璃、霓虹渐变背景和重阴影动画，保证滚动顺滑与零布局抖动。每个阶段卡片仅设 1 个高对比度主按钮（Stage 1 晴空靛蓝，Stage 2 活力翠青，深浅主题分别校准明度），其余辅助操作采用低调线性或文字样式；不为了排版对称强行拉齐无意义的空卡片。
- **全边界状态与防误触闭环**：完整实现空状态（无 Skill、无保存对比组时给出直接操作入口）、加载态（表格骨架屏 + 实时耗时读秒 + 运行中防重复点击）、单模型失败就地错误卡片与一键重试、危险操作二次确认（删除 Skill、删除对比记录、重置默认样例覆盖当前未保存修改）。严格区分交互与非交互元素：不可点击的紧急程度/提醒等级状态药丸绝不使用按钮样式、hover 抬起或手指光标。
- **极端真实数据与屏幕适配耐受**：针对数千字思考过程、超长中英文混排模型名、多层嵌套 JSON、缺失字段和多个卡片按钮做真实压测排版——长文本单元格设定合理最大行高并提供就地展开或侧滑原文抽屉，按钮组自动换行不溢出；表格支持平滑横向滚动与关键列固定；在 1280px 及以上常见工作屏下无元素重叠，吸顶顶栏高度控制在 `56px` 且不遮挡锚点内容。
- **双主题对比度、全局字号调节与键盘可访问性**：浅色（主文 `#0F172A` / 辅文 `#475569`）与深色（主文 `#F1F5F9` / 辅文 `#94A3B8`）双模式下正文、辅文及语义药丸均满足 WCAG AA 对比度（`>= 4.5:1`）。工作台支持四档全局字号实时调节（`紧凑 13px` / `标准 14px` / `舒适 16px` / `大号 18px`，默认标准 14px，持久化于 `localStorage` 并通过首屏初始化脚本防闪烁），同步驱动 CSS 变量 `--editor-font-size` / `--editor-gutter-size` 并触发 CodeMirror 6 重新测量行高与光标位置。所有可交互控件使用语义化原生元素，保留清晰焦点环（Focus Ring）、合理 Tab 顺序、`Esc` 关闭侧滑抽屉，并兼容 `prefers-reduced-motion`。
- **Stage 1 / Stage 2 输入输出视觉分层与 Token 构成设计**：Stage 1 与 Stage 2 内部均设置明确的「输入」顶栏与双栏分隔线，并以带阶段主色上边框（`border-t-2`）和浅色调背景的通栏「输出区」将输入与推理结果清晰隔开；结果及对比区中的 Token 统计通过色块分段进度条与可点击公式卡片（`输入 + 推理 + 输出 = 总计`，含各部分百分比与口径推导说明）呈现，避免纯文本罗列；快照、原始响应与完整 Prompt 弹窗统一限制在视口高度内（`max-h-[88vh]`），固定顶部标题与 Tab 栏，正文区域独立纵向滚动以展示完整内容。

### 6.2 三段式主工作区草图布局

主工作区严格遵循已确认的三段式纵向卡片流结构，把产品和算法同学最高频的「调 Prompt → 跑 Stage 1 → 确认 Skill → 锁定入参多模型跑 Stage 2 → 横向对比」放在无遮挡主视觉路径上：

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│  🚗 车载推荐 Prompt Studio [载入默认] [📚 Skill库] [🔑 模型与Key] [A 字号] [🌓] │
├──────────────────────────────────────────────────────────────────────────────┤
│  ① Stage 1 · 场景与决策域识别                     [模型检索选择 ▾] [▶ 运行 S1] │
│  ├── [输入] 左侧：Prompt 模板（双态 {{变量}} 芯片） | 右侧：4 类上下文数据标签页  │
│  ══════════════ ▼ 输出区（Stage 1 浅蓝分区）═══════════════════════════════════ │
│  └── Stage 1 输出表：[ 思考过程 | 推荐场景 | 推荐的决策域 | 模型/耗时/Token条 ] │
├──────────────────────────────────────────────────────────────────────────────┤
│  ② Stage 2 · 策略生成与多模型对比    [🔒 锁定入参] [单/多模型检索 ▾] [▶ 运行 S2] │
│  ├── [输入] 承接条 + Skill 药丸 | 左侧：Prompt 模板 | 右侧：Skill/围栏/快照/S1 │
│  ══════════════ ▼ 输出区（Stage 2 浅青分区）═══════════════════════════════════ │
│  └── Stage 1 + Stage 2 联合结果表（Token 构成条 + 车机卡片与播报实时预览）       │
├──────────────────────────────────────────────────────────────────────────────┤
│  ③ 多模型横向对比区（已保存 N 组 · 相同二阶段入参） [表格/并排卡片] [导出 CSV/JSON]│
│  └── 按模型对照：Stage 1 场景与域 + Stage 2 八大字段 + Token 分段条 + 滚动快照   │
└──────────────────────────────────────────────────────────────────────────────┘
```

- **顶部工具栏**：品牌标题、「载入默认样例」、「Skill 文档库（文件数角标）」抽屉开关、「模型与 Key 配置（已就绪渠道数角标）」抽屉开关、「界面字号调节（紧凑 / 标准 / 舒适 / 大号）」按钮、「主题切换（浅色 / 深色 / 跟随系统）」菜单按钮。
- **Stage 1 / Stage 2 卡片头部与分区**：支持关键词检索和折叠展开的模型选择器（OpenRouter 排在首位，自动合并自定义与服务端拉取模型）、「预览完整 Prompt」与运行主按钮；Stage 2 头部增加「锁定入参」开关与「单模型 / 并行多模型（最多 4 个）」切换。卡片内部清晰划分为「输入」区与通栏浅底「输出区」。
- **联合结果区与车机效果预览**：Stage 2 运行完成后以联合结果表同屏呈现 Stage 1 + Stage 2 全部合并字段与可展开 Token 计算明细卡片，紧接下方呈现「车机中控卡片 + 语音播报气泡」实时预览，点击任意结果行即可切换预览。
- **底部多模型横向对比区**：默认提供「标准对照表视图（每行 1 个模型，列对齐全部 Stage 1 + Stage 2 字段与 Token 构成条）」，支持切换「并排卡片对照视图」，支持切换历史对比组、修改对比组备注、单条删除、查看可上下滚动的完整运行快照弹窗与一键导出 CSV / JSON。

---

## 7. 异常场景与失败降级策略

服务端统一返回 `{ ok: false, errorCode, message, detail? }` 错误体，前端以就地告警与重试动作呈现，不伪造模拟输出（*表 6*）。

*表 6：异常场景与处理行为*

| 异常类型 | 触发条件 | 服务端与前端处理行为 |
|---|---|---|
| 渠道未配置可用 API Key | 用户未填写个人 Key，且服务端 `.env` 对应渠道也未配置默认 Key | 返回 HTTP 400（`MISSING_API_KEY`），前端就地展示错误提示与直达「模型与 Key 配置」抽屉的按钮 |
| 自定义 Base URL 缺少个人 Key | 用户覆写了渠道自定义 Base URL，但未提供个人 API Key | 服务端拒绝借用 `.env` 默认 Key 并返回 HTTP 400（`CUSTOM_BASE_URL_REQUIRES_KEY`）；前端配置表单保存前同步拦截 |
| 上游接口鉴权、限流、网络或超时异常 | 上游返回 401/403/429/5xx、网络不可达，或单次请求超过 90 秒 | 服务端透传脱敏后的可读错误摘要与状态码；多模型并行运行时按单模型隔离失败并支持单条一键重试，其余成功模型正常展示 |
| 上游模型不支持 JSON 模式参数 | 上游因 `response_format` 字段返回 HTTP 400 参数错误 | 服务端自动剥离 `response_format` 重试 1 次，并用容错提取器解析结构化 JSON |
| 模型输出未遵循合法 JSON 结构 | 模型返回纯文本、截断 JSON 或缺失必填业务键 | 返回 `PARSE_ERROR` 并附带模型原始输出文本；前端展示原始响应排查抽屉，不将脏数据写入对比表 |
| Skill 文档未命中或上传非法文件 | 推荐决策域无同名 `.md`，或上传非 `.md` / 超 512 KB / 非法路径文件名 | 上传接口返回 HTTP 400 明确拦截原因；Stage 2 未命中时显示琥珀色缺件药丸并阻断静默运行，等待用户上传、指定兜底或显式勾选裸跑 |

---

## 8. 设计取舍与已知限制

1. **个人 API Key 透传与内网使用边界**：本期免去账号登录流程，个人 API Key 保存在浏览器 `localStorage` 并随推理请求发往同源 Next.js 服务端代理，同时允许自定义 Base URL 指向公司内网网关（`http://` 或 `https://`）。代价是当前形态仅适用于本机或受信任内网团队协作；若未来公网开放，需基于第 4.5 节预留的 `RequestContext` 接入登录鉴权、强制 HTTPS 与出站白名单限制。
2. **6 大厂商统一走 OpenAI 兼容协议**：将 Gemini 纳入 OpenAI 兼容接口极大精简了多厂商适配与错误治理，但代价是无法直接透传各家独有的非兼容参数（如 Gemini 原生思考预算或特定厂商缓存扩展）；当某厂商调整兼容端点路径时，可通过 `.env` 或前端渠道 Base URL 覆写临时应对。
3. **本地单文件 SQLite 并发边界**：选用 Node 24 内置 `node:sqlite` 免除了原生 C++ 编译依赖与外部数据库运维成本，但代价是启动时可能输出 Node 实验特性提示，且单文件写入面向几人至十几人的小团队调优场景；如需多节点扩容，需基于第 4.5 节的 `ExperimentRepository` 替换为外部关系型数据库。
4. **非流式完整响应渲染**：为保证严格 JSON 校验、精确 Token 统计与多模型并排对照表完整渲染，接口采用非流式请求。代价是调用深度推理模型（如 `deepseek-reasoner`）时需等待 10–40 秒才出表，界面通过实时读秒计时器与表格骨架屏缓解等待感。
5. **未来扩展字段的轻量前置冗余**：数据表和接口上下文提前纳入 `tenant_id`、`created_by`、`lifecycle_status` 与 `PromptBundle` 结构会增加少量样板字段（本期均填充默认值），以此换取后续引入多租户、审批流与线上发布时免于破坏性数据迁移和接口返工。

---

## 9. 已确认的工程组件选型与实现自由度

- **已确认选型**：
  - 主题切换：`next-themes` 驱动浅色 / 深色 / 跟随系统三态切换，联动 shadcn/ui CSS 变量与 CodeMirror 6 双主题。
  - 轻量代码编辑器：CodeMirror 6（搭配 JSON 与 Markdown 语言扩展）。
  - 运行时参数与响应校验：`zod`。
  - 自动化测试：Vitest（覆盖 Prompt 拼接器、JSON 容错解析器、Skill 同名匹配器、输入指纹、安全凭据解析与 SQLite 仓储）。
- **留给实现阶段自主决定的细节**：具体子目录划分、React 状态拆分粒度以及表格长文本展开交互的细节微调。
