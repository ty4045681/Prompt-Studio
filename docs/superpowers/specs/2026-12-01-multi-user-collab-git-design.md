# 车载推荐 Prompt Studio 多人协作与类 Git 管理技术设计文档

## 1. 背景、目标与项目约束

车载推荐 Prompt Studio 当前为本地单机工作台（架构基线见 [DESIGN.md](file:///home/ubuntu/car-rec-prompt-studio/DESIGN.md)），完整工作区状态停留在浏览器内存与 `localStorage`，`data/skills/*.md` 与 `data/studio.db` 均全局共享且缺少用户隔离与版本控制能力。为支持产品与算法团队多人长期协作、跨设备接续调优，并受控管理团队公共 Prompt 与 Skill 基线资产，系统需要升级为带身份会话、实时状态漫游、纯 UI 类 Git 版本协作及分级权限治理的多人工作台。

### 1.1 新增使用场景映射

系统围绕 8 项核心使用场景扩展能力边界：

- **UC-1 极简用户名登录**：用户打开网站后若尚未建立有效会话，界面渲染独立登录页，输入用户名即可直接登录进入工作台。
- **UC-2 顶栏身份展示与手动登出**：登录成功后，顶部工具栏最右侧展示当前登录用户名与角色标识，用户名紧邻右侧放置「登出」按钮，点击后先完成当前工作区未同步数据落库，再销毁服务端会话并返回登录页。
- **UC-3 同账号异端登录互斥与旧端弹窗**：同一用户名在其他设备或浏览器打开并登录时，新端原子接管账号会话并将旧端标记为被顶替；旧端通过实时推送与接口校验立即感知，弹出不可误关的互斥提示框，说明账号已在其他位置登录，仅提供「登出」与「重新登录」两个按钮。
- **UC-4 60 分钟无操作自动登出**：用户登录后若连续 60 分钟未发生主动操作（编辑、点击运行、切换面板、发起协作动作），服务端会话自动过期失效；在线界面在感知超时后弹出超时说明并引导重新登录，服务端后台巡检同步清理失效会话。
- **UC-5 全量操作实时保存与跨设备状态接续**：用户填写渠道 API Key 与自定义模型、选择 Stage 1/2 模型与温度、编辑 Prompt 与上下文、调整锁定或同步开关、执行测试并查看结果或对比记录时，系统自动分节奏持久化到服务端；用户从状态 A 登出后重登，或从 PC 切换到手机端登录同一账号，工作台直接还原至状态 A。
- **UC-6 纯 UI 类 Git 协作体验**：多人登录各自账号后，无需接触命令行即可通过界面创建并切换分支、查看当前改动逐字段与逐行 Diff、提交分支版本、对比历史提交、向受保护主干发起合并或处理合并冲突。
- **UC-7 分级主干权限治理**：可修改主干分支（`main`）的用户集合是可修改普通分支用户的严格子集；每位首次登录的新用户默认获得普通分支编辑权限，可通过界面申请升级为主干维护者，由现有主干维护者审批授权或撤销。
- **UC-8 主干更新全员触达与离线弹窗**：当任意新改动合入主干分支后，正在使用网站的在线用户会收到实时横幅提示且更新记录计入通知栏未读列表；当时未在线的用户在下次登录进入平台时，系统会显式弹出主干变动汇总弹窗，列出遗漏的主干更新摘要并引导查看或同步。

### 1.2 目标、非目标与反目标

- **核心目标**：
  - 建立无密码用户名登录、单设备互斥顶号及 60 分钟滑动无操作自动登出闭环。
  - 实现个人 6 渠道 API Key 服务端加密托管与前端全量工作区状态跨设备连续漫游。
  - 基于内容寻址数据库版本引擎提供纯 UI 类 Git 分支开发、结构化 Diff、历史回溯、三方冲突合并与合并请求流程。
  - 落地受保护主干分支与分级角色控制，保证任意单点更新都能稳定触达在线与离线团队成员。
  - 围绕模块化单体、六边形端口适配、领域事件驱动与 SQLite 同步短事务规范，确保高并发请求下不发生死锁、状态覆盖或跨端错乱。
- **本期非目标（保留端口与数据结构扩展边界）**：
  - 不接入企业 SSO、OAuth 2.0 或密码体系，但在身份认证入口预留 `AuthProvider` 端口以便后续无缝替换。
  - 不实现同一分支上多人的毫秒级光标协同编辑（CRDT/OT），协作遵循一人一分支并合入主干的 Git 工作流。
  - 不向外部 Git 仓库自动执行 `git push` 或双向拉取；如需向线上配置中心或外部 Git 仓库发布，继续通过既有的 `PromptPublisher` 接口扩展（详见 [prompt-publisher.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/server/prompt-publisher.ts)）。
- **反目标（即使功能可用也视为设计失败）**：
  - **个人明文密钥外泄或混入团队主干**：将个人 API Key 明文回传浏览器缓存、写入团队版本快照或通过自定义 Base URL 借用服务端 `.env` 默认密钥。
  - **被顶旧设备延迟请求覆盖新设备工作区**：旧设备网络延迟的自动保存请求晚于新设备登录后到达，覆盖新设备已编辑的内容。
  - **数据库写锁或锁顺序反转引发死锁**：在事务持有期间执行异步网络请求或大模型推理，或不同事务以相反顺序锁表导致线程/连接相互阻塞。
  - **离线成员遗漏主干更新或在线成员反复弹窗**：主干合入后离线用户无显式提醒，或已确认过的更新在每次刷新页面时重复弹窗。
  - **破坏原有界面自解释原则与顶栏简洁度**：在页面堆砌规则说明长文，或把 `56px` 顶栏挤出换行和溢出。

### 1.3 已确认业务边界与既有基线约束

- **版本纳管资产与个人运行态边界（已确认口径）**：
  - **纳入分支与 `main` 主干的版本化资产**：Stage 1 的 7 项配置输入（`systemPrompt`、`userPrompt`、`fenceData`、`dataSnapshot`、`knowledgeBase`、`candidateDomains`、`outputSchema`）、Stage 2 的 3 项规则模板输入（`systemPrompt`、`userPrompt`、`outputSchema`），以及整套 `.md` Skill 文档库（文件增删改）。
  - **分支工作区运行态按分支隔离，模型与界面偏好随账号全局共享**：`stage1Target`、`stage1Temp`、`stage2ParallelMode`、`stage2SingleTarget`、`stage2MultiTargets`、`stage2Temp`、`comparisonUi` 与界面主题/字号（`sm`/`md`/`lg`/`xl`）随账号全局同步；而当前分支的未提交资产草稿、Stage 1 最新运行结果、Stage 2 入参锁定开关、围栏/快照同步开关与 Stage 2 最新运行结果按 `(user_id, branch_name)` 独立保存，防止切换分支时把分支 A 锁定的 Prompt 或 Skill 混入分支 B。对比实验记录按创建人与分支标记，并支持团队切换查看。
- **主干修改与权限升级边界（已确认口径）**：
  - `main` 分支对所有角色设为受保护只读状态；即使是主干维护者，也遵循在开发分支修改后再合入 `main` 的路径，确保每次主干变动都有清晰提交历史与全员通知摘要。
  - **新用户默认起始分支（设计补全决策）**：为同时满足首次登录即可直接编辑保存与 `main` 受保护只读不冲突，新用户首次登录时在登录事务内原子创建一个基于当前 `main` 头提交的个人起始分支（默认命名 `work/<username>`）并默认停留在可编辑的个人分支上；手动切回 `main` 时才呈现受保护只读浏览状态。
  - 权限升级采用管理员审批授权机制：服务端通过环境变量 `INITIAL_MAIN_MAINTAINERS` 指定初始主干维护者（未配置时首个登录用户自动成为初始维护者）；普通分支编辑者在界面提交升级申请，由现有维护者批准或直接授权。
- **内网互信安全前提与既有基线兼容**：
  - 由于登录仅输入用户名而不设密码，系统默认运行在受信任的内网团队环境；任何输入他人用户名的操作均可触发顶号并接入对应工作区，服务端通过加密托管与前端只写不回显防止已有 Key 原文被直接读取。
  - 继续基于当前项目已验证的 Next.js App Router（`runtime = "nodejs"`）、Node.js 24 内置 `node:sqlite`（`DatabaseSync`，已配置 `serverExternalPackages: ["node:sqlite"]`）、`zod`、CodeMirror 6、shadcn/ui 与 Tailwind CSS 运行，兼容既有 `data/studio.db` 与 `data/skills/*.md` 初始数据。

---

## 2. 架构候选方案对比与选型结论

围绕「高可用、低耦合、高内聚、易扩展」目标以及当前单进程零外部依赖的工程基线，对比三套可行方案并最终选定 **方案一**（*表 1*）。

*表 1：多人协作升级架构候选方案对比*

| 候选方案 | 核心架构组成 | 工程优势 | 主要代价与风险 | 选型结论 |
|---|---|---|---|---|
| 方案一：模块化单体 + 六边形架构 + 领域事件 + 内容寻址数据库版本引擎 | Next.js 服务端划分 5 个独立业务域，通过 Port 接口隔离存储与事件总线，业务表与不可变版本快照统一落盘至 `node:sqlite`（WAL 模式） | 领域边界清晰且单进程零外部运维即可跑通；结构化字段级三方合并精准无锁文件竞争；未来替换 PostgreSQL 与 Redis 适配器即可横向扩展为多活集群 | 默认单节点内存总线仅覆盖单实例部署；版本历史存数据库而非原生 `.git` 目录，外推 Git 平台需额外对接发布适配器 | **已选用** |
| 方案二：外置原生 Git 仓库引擎 + SQLite 业务库 | 会话与草稿存 SQLite，团队 Prompt 拆分为磁盘文件并调用 `git` CLI 或 `isomorphic-git` 操作服务端本地仓库 | 原生生成标准 Git 提交历史，可以直接执行 `git push` 对接外部代码托管仓库 | 多用户并发切分支与合入需管理多工作树或全局排他锁，极易遭遇 `.git/index.lock` 争用阻塞；文本冲突标记破坏 JSON 与字段级界面合并；难以扩展到多节点服务 | 未选用 |
| 方案三：首期即强制 PostgreSQL + Redis 分布式基础设施 | 与方案一相同的模块分层，但首期放弃 `node:sqlite`，直接要求外部 PostgreSQL 与 Redis Pub/Sub 集群支撑会话与实时广播 | 天生支持多副本无状态节点水平扩展与分布式心跳超时 | 打破本项目单机一条命令启动的运维约束，大幅抬高本地开发、自动化测试与内网部署门槛，超出当前团队协作规模需求 | 未选用 |

---

## 3. 系统总体架构与设计范式落地

系统在单一 Next.js 进程内采用**模块化单体（Modular Monolith）**划分业务边界，在每个模块内部贯彻**六边形架构（Ports & Adapters）**实现核心逻辑与基础设施解耦，并通过**领域事件（Domain Events）**连接跨模块副作用（*图 1*）。

*图 1：模块化单体五域边界、六边形端口适配层与领域事件流向*

```mermaid
flowchart LR
  subgraph Client["浏览器工作台（React Client Components）"]
    LoginUI["登录页与顶号/离线提醒弹窗"]
    WorkspaceUI["三段式调优工作台与自动保存队列"]
    GitUI["分支管理/Diff/三方合并/MR 抽屉"]
    GovNotifyUI["成员权限抽屉与主干通知栏"]
  end

  subgraph Inbound["Next.js 接口适配层（Node.js Route Handlers）"]
    ReqCtx["请求上下文守卫 resolveRequestContext"]
    AuthApi["会话路由 /api/auth/*"]
    SyncApi["工作区与密钥路由 /api/workspace 与 /api/providers"]
    VcsApi["版本控制与合并路由 /api/vcs/*"]
    GovApi["权限审批路由 /api/governance/*"]
    NotifySseApi["通知与 SSE 流路由 /api/notifications 与 /api/events/stream"]
  end

  subgraph Modules["五大数据内聚业务域（Application + Domain）"]
    IdentityDomain["identity-session 身份与单设备互斥域"]
    SyncDomain["workspace-sync 工作区漫游与加密凭据域"]
    VcsDomain["version-control 内容寻址版本与三方合并域"]
    GovDomain["governance 分级权限审批与审计域"]
    NotifyDomain["realtime-notification 事件广播与离线通知域"]
  end

  subgraph PortsAndInfra["六边形输出端口与默认适配器"]
    EventBusPort["EventBus（默认进程内总线 / 可换 Redis PubSub）"]
    CipherPort["SecretCipher（AES-256-GCM 密文托管）"]
    SqliteInfra["SQLite WAL 短事务仓储与结构化表"]
  end

  Client --> ReqCtx
  ReqCtx --> AuthApi
  ReqCtx --> SyncApi
  ReqCtx --> VcsApi
  ReqCtx --> GovApi
  ReqCtx --> NotifySseApi

  AuthApi --> IdentityDomain
  SyncApi --> SyncDomain
  VcsApi --> VcsDomain
  GovApi --> GovDomain
  NotifySseApi --> NotifyDomain

  IdentityDomain -. "发布顶号与过期事件" .-> EventBusPort
  VcsDomain -. "发布主干更新与合并请求事件" .-> EventBusPort
  GovDomain -. "发布角色变更事件" .-> EventBusPort
  EventBusPort --> NotifyDomain

  SyncDomain --> CipherPort
  IdentityDomain --> SqliteInfra
  SyncDomain --> SqliteInfra
  VcsDomain --> SqliteInfra
  GovDomain --> SqliteInfra
  NotifyDomain --> SqliteInfra
```

### 3.1 五大限界上下文与模块自治边界

各业务域对所属数据和领域规则保持完全内聚，严禁跨模块直接执行 SQL 查询或修改对方实体状态；跨模块协作只能通过应用服务公开门面接口或领域事件完成（*表 2*）。

*表 2：五大限界上下文职责、独占数据表与领域事件边界*

| 业务域模块 | 核心业务职责 | 独占数据表 | 发布的领域事件 | 消费的外部事件 |
|---|---|---|---|---|
| `identity-session` | 用户名登录、Cookie 令牌签发与验证、单设备会话纪元递增顶号、60 分钟无操作滑动过期清理 | `users`、`user_sessions` | `UserLoggedInEvent`、`SessionEvictedEvent`、`SessionExpiredEvent` | 无 |
| `workspace-sync` | 个人 6 渠道 API Key 加解密托管、工作区状态防抖与即时同步、个人对比组隔离与保存 | `user_workspace_states`、`user_provider_secrets`、`comparison_groups`、`experiment_runs` | 无 | `UserLoggedInEvent`（新用户初始化默认工作区状态） |
| `version-control` | 团队资产内容寻址快照存储、分支指针原子迁移、字段与行级 Diff、三方合并、合并请求全生命周期 | `vcs_blobs`、`vcs_commits`、`vcs_branches`、`vcs_merge_requests`、`user_branch_drafts` | `MainBranchUpdatedEvent`、`MergeRequestUpdatedEvent` | 无 |
| `governance` | 初始主干维护者引导、主干权限申请/审批/直接授权/撤销、末位维护者保护与审计记录 | `role_upgrade_requests`、`governance_audit_logs` | `RoleChangedEvent` | `UserLoggedInEvent`（首次登录匹配 `.env` 或引导初始维护者） |
| `realtime-notification` | 持久化主干更新通知流水、在线与离线未读双游标管理、SSE 长连接维护与断线重连补推 | `notifications`、`user_notification_cursors`、`domain_events` | 无 | `SessionEvictedEvent`、`SessionExpiredEvent`、`MainBranchUpdatedEvent`、`RoleChangedEvent`、`MergeRequestUpdatedEvent` |

### 3.2 六边形端口适配层与多节点高可用演进路径

应用层与领域层仅面向 TypeScript 接口（Ports）编程，所有具体存储引擎、加密算法、认证策略及消息通道在进程组合根（Composition Root）注入，并挂载到 `globalThis` 单例容器中（*表 3*）。当单节点承载达到瓶颈需要水平扩展为多实例服务时，只需替换适配器实现而无需改动领域模型与 API 接口契约。

*表 3：核心端口接口与单节点默认实现及多节点高可用替换方案*

| 端口接口名称 | 端口职责边界 | 单节点默认适配器 | 多节点高可用替换适配器 |
|---|---|---|---|
| `UnitOfWork` | 提供显式写事务边界与固定拓扑表序提交保证 | `SqliteImmediateUnitOfWork`（`node:sqlite` + `BEGIN IMMEDIATE`） | `PostgresUnitOfWork`（PostgreSQL 事务 + 行级锁） |
| `SessionStore` | 读写用户主档、会话令牌哈希与单设备活跃会话纪元 | `SqliteSessionStore` | `PostgresSessionStore` + `RedisSessionCache` |
| `WorkspaceStateRepository` | 读写个人工作区状态快照与单调乐观锁版本号 | `SqliteWorkspaceStateRepository` | `PostgresWorkspaceStateRepository` |
| `SecretCipher` | 对称加密与脱敏掩码生成，隔离密钥算法与主密钥来源 | `Aes256GcmCipher`（支持多版本密钥前缀轮换） | KMS / Vault 托管信封加密适配器 |
| `VcsRepository` | 读写不可变资产快照、分支头指针 CAS 更新、提交树与 MR | `SqliteVcsRepository` | `PostgresVcsRepository` |
| `GovernanceRepository` | 读写主干权限申请、角色变更与合规审计流水 | `SqliteGovernanceRepository` | `PostgresGovernanceRepository` |
| `NotificationRepository` | 写入通知流水序号、维护弹窗确认与通知栏已读双游标 | `SqliteNotificationRepository` | `PostgresNotificationRepository` |
| `EventBus` | 在事务提交成功后向在线 SSE 连接中心分发领域事件 | `InMemoryEventBus`（同进程同步监听异步派发） | `RedisPubSubEventBus`（跨实例广播至所有节点 SSE 连接） |
| `AuthProvider` | 校验登录凭证并返回标准化用户标识，隔离登录方式演进 | `TrustUsernameAuthProvider`（内网用户名直接认证） | `OidcSsoAuthProvider`（接入公司统一登录网关） |

### 3.3 工程目录分层约定

在现有 `src/` 结构下增量收敛代码组织，既有的 `src/lib/server/*` 模块通过门面保留向后兼容或下沉至对应领域适配器：

- `src/shared/`：存放与业务无关的基础设施契约，包括 `UnitOfWork` 接口与 SQLite 初始化包装、`EventBus` 接口与实现、`SecretCipher` 接口与 AES-256-GCM 实现、进程单例容器 `getAppContainer()`，以及统一错误基类与错误码枚举。
- `src/modules/<context>/domain/`：存放纯粹的领域实体、值对象、不可变规则校验（如受保护主干判定、三方合并算法、权限矩阵判定）和输入输出端口接口，零外部框架依赖。
- `src/modules/<context>/application/`：存放以用例为单位的应用服务（如 `LoginUseCase`、`SyncWorkspaceUseCase`、`MergeBranchUseCase`、`ApproveRoleUpgradeUseCase`），负责在事务边界外执行重计算与 I/O，在事务边界内协调端口写入。
- `src/modules/<context>/infrastructure/`：存放 SQLite 仓储实现、领域事件订阅处理器与可选磁盘镜像同步器。
- `src/lib/server/request-context.ts`：升级原有 `resolveRequestContext`，从空桩升级为强校验服务端会话、单设备互斥状态与 60 分钟空闲超时的核心守卫。

---

## 4. 并发模型、防死锁与防竞态设计

Node.js 运行在单线程事件循环上，配合 `node:sqlite` 的同步调用特性，只要严格约束事务作用域与跨资源获取顺序，即可同时避免单进程连接阻塞和多表交叉锁死，并为未来演进至 PostgreSQL 多连接池打下无死锁基础。

### 4.1 同步短事务边界与全局拓扑加锁序

所有写入数据库的路径必须遵守以下四条硬性并发规则：

1. **事务块内禁止异步等待与外部网络请求**：`UnitOfWork.runInWriteTransaction` 仅接受纯同步回调（或无外呼内存状态计算），严禁在开启事务期间调用 `fetch`、等待 LLM 推理（最长 90 秒）、等待浏览器 SSE 响应或写入大型临时文件。大模型推理、`/models` 拉取、Myers Diff 计算与 JSON 序列化全部在事务之外完成，单次数据库写事务执行时间控制在毫秒级。
2. **写事务统一以 `BEGIN IMMEDIATE` 起手**：SQLite 初始化时强制执行 `PRAGMA journal_mode = WAL`、`PRAGMA synchronous = NORMAL`、`PRAGMA busy_timeout = 5000` 和 `PRAGMA foreign_keys = ON`。所有修改数据的事务一律使用 `BEGIN IMMEDIATE` 直接申请写锁，严禁使用默认 `DEFERRED` 事务在读取后中途升级为写锁，从根本上消除两个并发事务同时读后升级写锁引发的瞬时 `SQLITE_BUSY` 死锁。
3. **多表写入严格遵循全局单向拓扑序**：凡在同一个写事务内操作多张表的用例，必须严格按照固定顺序读写，禁止逆序交叉加锁或通过事件监听器在原事务内回调重入修改上游表：
   `users` → `user_sessions` → `role_upgrade_requests` → `governance_audit_logs` → `vcs_blobs` → `vcs_commits` → `vcs_branches` → `vcs_merge_requests` → `user_branch_drafts` → `user_workspace_states` → `user_provider_secrets` → `comparison_groups` / `experiment_runs` → `notifications` → `user_notification_cursors` → `domain_events`。
4. **进程单例容器挂载到 `globalThis`**：在 Next.js 开发态热更新或路由按需加载时，如果重复创建 `DatabaseSync` 实例、SSE 连接映射表或后台定时器，会导致连接泄漏与句柄竞争。所有全局资源统一挂入 `globalThis.__carRecAppContainer`，保证单进程内仅存在一个数据库连接句柄、一个事件总线与一个巡检定时器。

### 4.2 事务提交后事件分发与持久化事件日志

模块间解耦若处理不当，极易在事件回调内开启二次事务引发重入死锁。系统采用「同事务落库 + 提交后异步广播」的持久化事件箱（Transactional Outbox）两步模型，先在数据库保底事件再异步推给在线用户：

- **业务状态与持久化通知同事务提交**：当发生主干合并、异端顶号或角色变更等必须被离线端感知的事件时，触发模块在同一个 `BEGIN IMMEDIATE` 写事务内（按照全局拓扑序靠后位置）同步写入 `notifications` 或 `domain_events` 记录。
- **提交成功后独立触发实时广播**：只有在 `COMMIT` 成功返回后，应用服务才在独立 `try/catch` 块中通过 `EventBus.publish(...)` 将内存事件投递给 `realtime-notification` 的 SSE 连接中心向在线客户端推送。内存广播失败仅记录告警日志，绝不回滚已提交的数据库状态，客户端重连后仍可通过 `domain_events` 与 `notifications` 序号补齐状态。

### 4.3 九类高风险并发竞态场景与确定性防护机制

针对登录顶号、跨端自动保存、长耗时推理、并发合并主干、同分支协作提交及断网重连等高频并发场景，系统采用确定性版本控制与原子校验组合防护（*表 4*）。

*表 4：高风险并发竞态场景与防死锁防竞态控制机制*

| 竞态场景描述 | 潜在异常后果 | 确定性防护机制 |
|---|---|---|
| 同一账号在多台设备几乎同时发起登录或同时点击弹窗上的「重新登录」 | 两台设备同时以为自己持有效会话，或两个并发事务争抢用户行引发状态错乱 | 在 `BEGIN IMMEDIATE` 事务中对目标用户行递增单调会话纪元（`users.session_epoch`，用于唯一标定最新一次有效登录并作废历史会话）并覆盖 `active_session_id`，同时将此前该用户所有活跃会话状态置为 `evicted`；新用户初始维护者引导与起始个人分支创建也在同一事务内原子完成 |
| 被顶掉的旧设备在收到顶号弹窗前，其防抖定时或页面关闭刷盘请求晚一步到达服务端 | 旧设备的过时工作区草稿覆盖新设备已经修改并保存的内容 | 每次写入工作区状态必须在同一写事务内校验当前请求的数据库会话记录编号 `session_id === users.active_session_id`，不匹配直接拒绝并回传 `SESSION_EVICTED`；同时校验客户端携带的 `expectedRevision === user_workspace_states.revision` 工作区乐观锁版本号，前端出站同步采用单飞队列（同一时刻最多一个保存请求执行，期间新改动合并入待发缓冲区等待下轮发送） |
| 60 分钟无操作超时巡检与用户正在进行的 90 秒大模型推理或 SSE 心跳发生时间边界竞争 | 后台 SSE 保活心跳误续期导致永远不超时，或者用户刚点运行推理时后台刚好判超时 | SSE 25 秒保活包与自动拉取 `/api/providers/models` 不刷新用户活跃时间戳 `last_active_at`；只有用户触发的显式交互接口及前端 60 秒节流活动心跳才原子延长 `expires_at`；发起 Stage 1/2 推理前立即刷新一次活跃窗口，且已发出等待响应的推理接口不重复做中途驱逐 |
| 两名主干维护者在同一时间基于同一个旧主干提交分别点击合入各自合并请求 | 后合入请求直接覆盖前一位维护者刚刚合入主干的 Prompt 或 Skill 文档 | 合入 `main` 时要求传入前端或准备阶段记录的 `expectedMainHeadCommitId`，服务端写事务内采用条件更新 `WHERE branch_name = 'main' AND head_commit_id = ?`；若影响行数为 0 说明主干已被他人推进，回滚事务并返回 HTTP 409 `BRANCH_HEAD_CONFLICT` 引导基于最新主干重新做三方对比 |
| 管理员撤销某用户主干权限的同时，该用户恰好并发提交主干合并请求；或管理员误撤最后一名主干维护者 | 已被降级用户侥幸把改动合入主干，或整个平台失去所有主干维护者无法再审批提权 | 任何涉及修改 `main` 的请求都在写事务内部即时重查 `users.role`，不信任事务开启前的快照或前端缓存角色；执行撤销主干权限或拒绝升级前，事务内校验当前 `role = 'main_maintainer'` 成员数量必须大于 1，否则拒绝并返回 HTTP 409 `LAST_MAINTAINER_PROTECTED` |
| 主干刚刚完成合并推送的瞬间，某在线用户正好刷新页面或切换手机移动网络导致漏收推送 | 在线通知既没弹出来，重连后服务端又误以为其在线已读从而漏掉离线弹窗 | 引入单调递增通知序列号 `notifications.seq` 与双游标 `user_notification_cursors`（弹窗确认游标 `last_popup_ack_seq` 与通知栏已读游标 `last_seen_seq`）；在线端必须实际完成提示渲染后再回调 `POST /api/notifications/ack-live` 推进弹窗游标，未能回调的用户下次登录或重连时必定收到显式汇总弹窗 |
| 同一活跃会话打开多个浏览器标签页或移动端频繁切网导致 SSE 句柄无限堆积 | 服务端文件描述符或内存事件监听器持续泄漏，广播时阻塞事件循环 | SSE 连接中心以 `sessionId` 为索引维护连接集合，限制单会话最多同时保持 `MAX_SSE_CONNECTIONS_PER_SESSION = 4` 条连接，超出时主动关闭该会话最早建立的旧连接；同时监听 `request.signal` 的 `abort` 事件及流写入异常回调，即时注销连接并释放定时器 |
| 多名用户在各自开发分支同时修改同名 `.md` Skill 文档造成共享磁盘文件互相踩踏 | 后保存用户的分支文件覆盖磁盘 `data/skills/充电规划域.md`，导致其他分支推理加载错误规则 | 将所有分支与个人未提交草稿中的 Skill 文档统一转由数据库 `vcs_blobs` 与 `user_branch_drafts` 托管，Stage 2 自动匹配改为按当前用户的当前分支与草稿叠加视图解析；若开启可选 `SYNC_MAIN_SKILLS_TO_DISK` 主干镜像开关，仅在 `main` 更新提交后由单写者串行队列以「写临时文件 + 原子 `rename`」刷新 `data/skills/*.md` |
| 协作编辑同一条非 `main` 公共分支时，一名成员在另一名成员提交后才推送自己的分支草稿 | 后提交者直接覆盖先提交者的分支历史，或卡在冲突状态无从对齐新提交 | 非 `main` 分支采用条件指针更新并支持 `sync-head` 拉取合入：提交时校验草稿 `base_commit_id === vcs_branches.head_commit_id`，不匹配返回 HTTP 409 `BRANCH_HEAD_CONFLICT`；界面提供「同步分支最新提交」按 `(base = draft.base_commit_id, ours = 本地草稿, theirs = 分支最新提交)` 执行三方合并并刷新草稿基线，也可选择一键切出新分支保存 |

---

## 5. 五大业务域核心契约与状态机

### 5.1 身份会话与单设备互斥顶号域（`identity-session`）

- **极简用户名登录规则**：用户输入用户名后，服务端去除首尾空白校验长度（2–32 个字符，允许中文、英文字母、数字、`_`、`-`、`.`）。以全小写形式生成 `username_key` 作为全局唯一键查找或自动创建账号，同时保留用户输入的原始大小写 `display_name` 用于界面展示。
- **HttpOnly 会话令牌机制**：登录成功后，服务端生成 32 字节密码学随机不透明令牌，通过 `HttpOnly`、`SameSite=Lax`（可按 `COOKIE_SECURE` 配置安全标志）Cookie `studio_session` 下发给浏览器；服务端数据库 `user_sessions.token_hash` 仅持久化该令牌的 SHA-256 摘要，不存明文凭证。
- **单设备互斥顶号与双通道即时中断**：新设备登录同一用户名时，旧设备处于活跃状态的会话在数据库内立即被原子置为 `evicted`。正在使用网站的旧设备通过 SSE `session_evicted` 事件在毫秒级弹出阻塞式互斥弹窗；即便旧设备短暂断网未收到 SSE，下次任何 HTTP 操作（包括自动保存、运行推理、切换分支）经过 `resolveRequestContext` 校验时也会立即收到 HTTP 401 `SESSION_EVICTED` 并触发同一弹窗。弹窗禁用空白处点击和 `Esc` 键关闭，仅提供「登出（清除本地状态返回登录页）」与「重新登录（以当前用户名重新建立会话并反顶另一台设备）」两个按钮（*图 2*）。
- **60 分钟无操作滑动过期**：每次有效用户交互请求或前端 60 秒节流活动上报（监听鼠标点击、键盘输入、滚动和编辑器输入）均在短写事务内通过条件更新（`WHERE id = ? AND status = 'active' AND expires_at > ?`）原子校验未超时，并将 `user_sessions.expires_at` 顺延 `SESSION_IDLE_TIMEOUT_SECONDS`（默认 3600 秒）。服务端每 60 秒扫描一次已超时会话并标记为 `expired`，随后通过 `EventBus` 向在线端推送 `session_expired` 通知；前端同步维护本地无操作计时器作为兜底，触发过期后直接展示超时提示并退回登录页（*图 3*）。

*图 2：同账号异端登录顶号原子切换与双通道通知时序*

```mermaid
sequenceDiagram
  actor DevA as 旧设备 A（已登录）
  actor DevB as 新设备 B（准备登录）
  participant Api as Next.js 服务端接口
  participant DB as SQLite WAL 事务库
  participant Hub as SSE 事件总线中心

  DevA->>Hub: 保持 GET /api/events/stream 长连接（会话记录 S1）
  DevB->>Api: POST /api/auth/login（用户名 alice）
  Api->>DB: BEGIN IMMEDIATE 写事务
  DB->>DB: 递增 users.session_epoch 至 E2
  DB->>DB: 将旧会话记录 S1 状态置为 evicted
  DB->>DB: 插入新会话记录 S2 并更新 users.active_session_id = S2
  DB->>DB: 写入 domain_events 顶号记录并 COMMIT
  Api->>Hub: 事务提交后发布 SessionEvictedEvent（targetSession = S1）
  Api-->>DevB: 下发 Cookie studio_session（对应会话 S2）及工作区上下文
  Hub-->>DevA: 推送 SSE 事件 session_evicted
  DevA->>DevA: 立即暂停自动保存并弹出阻塞式顶号弹窗（登出 / 重新登录）
  DevA->>Api: 点击「重新登录」POST /api/auth/relogin（用户名 alice）
  Api->>DB: 原子切换活跃会话至 S3 并将会话 S2 置为 evicted
  Hub-->>DevB: 反向推送 SSE 事件 session_evicted 触发设备 B 弹窗
```

*图 3：用户会话生命周期与工作台自动保存状态流转*

```mermaid
stateDiagram-v2
  [*] --> LoggedOut: 首次访问无有效 Cookie studio_session

  LoggedOut --> ActiveIdleSync: 输入用户名登录成功，拉取个人工作区与最近未读主干更新

  state "活跃登录会话（单设备独占）" as ACTIVE {
    ActiveIdleSync --> EditingDebounced: 修改编辑器输入或参数，待发计数加一
    EditingDebounced --> SavingInFlight: 防抖满 600ms 或触发切换分支/切后台/登出前刷盘
    SavingInFlight --> ActiveIdleSync: 服务端校验 session_id 与 revision 成功，更新最新版本号
    SavingInFlight --> EditingDebounced: 发送期间产生新修改，合并缓冲后立即续发下一轮
  }

  ACTIVE --> EvictedModal: 收到 SSE session_evicted 或接口返回 HTTP 401 SESSION_EVICTED
  ACTIVE --> IdleExpired: 连续 60 分钟无交互触发服务端或本地超时扫描
  ACTIVE --> LoggedOut: 用户点击右上角「登出」并完成最终状态刷盘

  EvictedModal --> LoggedOut: 点击弹窗「登出」清除本地会话并返回登录页
  EvictedModal --> ActiveIdleSync: 点击弹窗「重新登录」生成新会话并反顶另一端
  IdleExpired --> LoggedOut: 展示自动登出提示并返回登录页
```

### 5.2 工作区实时同步与个人加密凭据域（`workspace-sync`）

- **全量工作区状态模型拆分（全局配置 + 按分支隔离运行态）**：为兼顾跨设备无缝接续与多分支互不串味，个人状态拆分为两部分持久存储，登录或跨端打开页面时由引导接口一次合并返回：
  - **账号全局态（`user_workspace_states`，由工作区乐观锁 `revision` 保护）**：包含当前活跃分支 `activeBranch`、Stage 1/2 选定模型与采样温度（`stage1Target`、`stage1Temp`、`stage2ParallelMode`、`stage2SingleTarget`、`stage2MultiTargets`、`stage2Temp`）、对比区选定对比组与过滤视角 `comparisonUi`（`mine` / `branch` / `team`），以及全局界面偏好 `uiPreferences`（深浅主题 `light`/`dark`/`system`、四档字号 `sm`/`md`/`lg`/`xl`、面板折叠态）。
  - **分支绑定运行态（随 `user_branch_drafts` 按 `(user_id, branch_name)` 独立存储）**：包含该分支上尚未提交的资产草稿与基线提交编号 `base_commit_id`，以及与当前分支 Prompt/Skill 强耦合的测试运行态——Stage 1 最新结果 `stage1Result` 与报错 `stage1Error`、Stage 2 入参锁定开关 `stage2Locked`（若已锁定则冻结该分支内锁定瞬间的 Stage 2 运行输入快照）、围栏/快照同步开关（`syncFence` / `syncSnapshot`）、Skill 匹配策略状态（`matched` / `missing` / `fallback` / `bare`）、`stage2Runs` 最新结果数组以及 `justSavedGroup` 标记。用户从分支 A 切到分支 B 时，分支 A 的锁定态与测试结果原地封存，分支 B 独立加载分支 B 的资产与运行态，切回分支 A 时完整接续。
  - **状态体积上限与缓存截断规则**：单次同步负载限制在 `MAX_WORKSPACE_STATE_BYTES = 4_194_304`（4 MB）以内；针对尚未保存为正式对比记录的 `stage2Runs` 临时缓存，超过 `LIVE_RAW_RESPONSE_CACHE_CHARS = 65_536` 的超长模型原始报文仅截断保留前 64 KB 用于工作区跨端恢复预览，一旦点击「保存到对比集」则全量写入 `experiment_runs` 表持久化。
- **个人 6 渠道 API Key 服务端加密托管**：
  - 为满足 UC-5「PC 端填写 Key、手机端登录后直接接续」的要求，原本仅存浏览器 `localStorage` 的 `car_rec_provider_overrides_v1` 升级为个人云端加密配置表 `user_provider_secrets`。
  - 写入时通过 `SecretCipher` 使用 `AES-256-GCM` 对 API Key 加密生成带密钥版本前缀的密文（格式 `v1:<iv>:<authTag>:<ciphertext>`）；返回给浏览器的接口仅下发 `hasUserKey` 布尔值与掩码预览（如 `sk-****a9f2`），前端不再持有或缓存个人 Key 原文，避免异端查看或 XSS 读取明文。
  - 发起 Stage 1/2 推理或模型发现时，服务端 `resolveProviderCredentials` 按当前 `ctx.userId` 自动从 `user_provider_secrets` 解密个人 Key 与自定义 Base URL；同时严格延续既有安全边界——只要用户配置了自定义 Base URL，就必须同时具备对应的个人 Key，绝不回落借用 `.env` 中的服务端默认密钥。
  - **既有本地配置平滑导入**：原单机用户升级后首次登录时，若浏览器 `localStorage` 中仍残留 `car_rec_provider_overrides_v1` 且服务端该用户尚未配置任何个人 Key，前端弹出一次轻提示询问是否将本地个人 Key 与自定义模型同步至当前云端账号，确认上传后立即清理本地明文缓存。
- **分节奏实时保存与登出前刷盘契约**：
  - **文本防抖自动保存**：编辑 Prompt、JSON 上下文、知识库或 `.md` Skill 草稿时，客户端合并变动并启动 600 ms 防抖计时器，到点后连同最新工作区状态增量提交至 `PUT /api/workspace/state` 与 `PUT /api/vcs/branches/:name/draft`。
  - **离散动作即时保存**：切换模型、调整温度、点击锁定或同步开关、完成 Stage 1/2 推理、切换分支或切换主题/字号时，跳过防抖立即入队刷盘。
  - **页面隐藏与登出前强保底**：监听浏览器 `visibilitychange`（切至后台，重点保障手机切 App 不丢状态）与 `pagehide`，使用 `fetch(..., { keepalive: true })` 发出最终同步；用户点击「登出」按钮时，按钮进入「正在保存状态…」短暂禁用态，等待前端出站队列清空（设置 `LOGOUT_FLUSH_TIMEOUT_MS = 3000` 超时保护）后再调用 `POST /api/auth/logout`。
- **对比实验记录多用户隔离与团队视角**：
  - 既有 `comparison_groups` 原来直接以 `input_hash` 作主键，会导致不同用户运行同一默认样例时互相覆盖记录。本次升级为独立代理主键 `id`，唯一索引调整为 `(tenant_id, owner_user_id, branch_name, input_hash)`；对比区默认展示当前用户与当前分支记录，并提供下拉切换查看团队其他成员在任意分支保存的对比组，同时支持在发起合并请求时关联对比组作为调优效果实测证据。

### 5.3 类 Git 版本控制与结构化合并域（`version-control`）

- **内容寻址不可变快照（`WorkspaceAssetSnapshot`）**：内容寻址是指以规范化资产 JSON 的 SHA-256 哈希作为主键存储不可变快照，相同内容自动去重复用。快照严格覆盖已确认纳管范围：Stage 1 全部 7 项输入、Stage 2 的 `systemPrompt`/`userPrompt`/`outputSchema`，以及按文件名升序排列的 `.md` Skill 文档内容映射。系统复用 `prompt-engine.ts` 中的 `sha256Hex` 生成 `blob_hash` 写入 `vcs_blobs`；每次分支提交 `vcs_commits` 记录 `parent_commit_ids`（常规提交 1 个父节点，主干合并固定为 2 个父节点）、`author_user_id`、`message`、`created_at` 与 `blob_hash`。
- **新用户起始分支与受保护主干规则**：
  - 首次登录的新用户由登录事务自动基于当前 `main` 头提交创建个人工作分支 `work/<username>` 并直接进入该分支可编辑态，确保首次使用即可畅通修改与实时保存。
  - `main` 分支对所有用户（包括 `main_maintainer`）开启写保护，任何用户均不得直接在 `main` 上提交新版本。当用户主动切换至 `main` 时，所有受版本纳管的编辑器自动进入只读浏览态，顶部提示条提供「基于 main 新建工作分支」一键入口；若用户在查看主干时触发编辑意图弹窗确认，系统自动基于当前 `main` 头提交切出新分支并承接编辑。
  - 未提交改动按 `(user_id, branch_name)` 独立缓存在 `user_branch_drafts`（携带对应 `base_commit_id`）。用户从分支 A 切换到分支 B 时，分支 A 上尚未提交的改动原样保留在分支 A 草稿中不会丢失，切回分支 A 后继续无缝编辑；在「当前改动」面板中支持针对任意单项字段或单个 Skill 执行一键还原，或整体放弃未提交改动。
- **纯 UI Git 分支权限与操作闭环**：
  - **分支新建、切换与删除守卫（设计补全决策）**：任何 `branch_editor` 均可基于 `main` 或他人分支拉取新分支，并可切换至团队任意分支浏览、运行或协作提交；为防止误删他人正在使用的工作现场，删除分支仅允许分支创建者本人（`created_by_user_id`）或 `main_maintainer` 执行，且写事务内校验该分支非受保护分支、当前无任何用户停留在 `active_branch` 上、无任何其他用户的未提交草稿，且不存在 `open` 状态合并请求。
  - **同分支并发提交冲突恢复（`sync-head`）**：当两人在同一非 `main` 分支先后编辑并出现 `BRANCH_HEAD_CONFLICT` 时，后提交方在弹窗中选择「同步分支最新提交」（调用 `POST /api/vcs/branches/[name]/sync-head`，以 `(base = draft.base_commit_id, ours = 本地草稿, theirs = 分支最新头提交)` 执行三方合并并更新草稿基线，若有冲突即打开三方冲突解决器），或选择「将当前草稿切出为新分支」保留全部改动。
  - **可视化结构化 Diff 与历史回溯**：先按 10 个固定资产字段和 Skill 文件列表（`added` / `modified` / `deleted` / `unchanged`）列出变动摘要，再使用纯 TypeScript 实现的 Myers 行级 Diff 算法展开左右对照或统一红绿行差视图；支持在历史时间线对比任意两次提交、基于历史提交新建分支或针对错误提交一键生成反向 `Revert` 提交。
- **基于最近公共祖先（LCA）的结构化三方合并、脏草稿处理与合并请求策略**：
  - **同源三方自动合并与冲突检测**：当用户触发「从 main 同步到当前分支（`sync-main`）」或向 `main` 合入时，系统沿提交树父指针图执行广度优先搜索，定位来源分支头提交与目标分支头提交的最近公共祖先（`base`）。随后对 10 项固定字段与所有涉及的 Skill 文件名逐一对比 `(base, ours, theirs)`：仅单方相对 `base` 修改（或双方修改一致）时自动采纳；双方做出不同修改（含一方编辑 Skill、另一方删除同名 Skill 的改删冲突）则标记为 `conflict`。
  - **存在未提交草稿时的同步与创建 MR 策略（设计补全决策）**：为保证分支提交图始终由干净的不可变提交构成，若当前分支存在未提交改动时点击横幅/弹窗的「同步 main」或「发起合并请求」，服务端返回提示态（`DIRTY_DRAFT_REQUIRES_COMMIT`），前端弹窗提供一键「自动/填写说明提交当前草稿并继续」（直接串联先提交再同步或创建 MR，用户仍只需一次确认），或选「先丢弃未提交草稿后继续」。
  - **落后主干校验、MR 跟踪与主干维护者一键直合（设计补全决策）**：分支落后于 `main` 但与 `main` **不存在三方内容冲突**时，允许直接创建 MR 并在合入 `main` 时通过 LCA 三方合并自动合入；仅当存在实际内容冲突时，创建或合并接口才返回 `MERGE_CONFLICT` 阻断，要求作者先在开发分支执行 `sync-main` 解决全部冲突并提交后再合入。`open` 状态的合并请求动态跟踪 `source_branch` 最新头提交，界面实时展示最新对比预览；当 `main_maintainer` 在界面对已就绪且无冲突的分支点击「直接合入主干」时，统一经由原子合并用例创建并即刻标记一条已合并 MR 审计记录并执行**非快进合并**（即无论分支是否相对主干存在分叉，合入 `main` 时均显式创建带两个父节点的合并提交，以保留来源分支、合入人与关联对比组实测证据），同时生成面向全员通知的结构化变更摘要。

*图 4：分支协作、主干同步冲突处理与合并请求状态流转*

```mermaid
stateDiagram-v2
  [*] --> ViewingMainReadOnly: 主动切回受保护 main 分支浏览基线

  ViewingMainReadOnly --> BranchActive: 点击基于 main 新建分支或切入个人起始分支

  state "分支活跃开发期" as BRANCH_WORK {
    BranchActive --> DirtyDraft: 修改 Prompt/上下文/Skill，防抖存入分支草稿
    DirtyDraft --> BranchCommitted: 提交当前改动生成分支提交，或同步前一键提交草稿
    BranchCommitted --> DirtyDraft: 继续基于最新头提交迭代，或通过 sync-head 拉取同分支新提交
    BranchCommitted --> SyncingMain: 触发从 main 同步回当前分支（含从更新横幅一键触发）
    SyncingMain --> ConflictResolving: 存在三方内容冲突，进入可视化三方冲突解决弹窗
    ConflictResolving --> BranchCommitted: 逐项解决全部冲突并生成同步提交
    SyncingMain --> BranchCommitted: 无冲突自动合并生成同步提交
  }

  BRANCH_WORK --> MergeRequestOpen: 发起合并请求（无三方冲突即可发起，可附对比实验组）
  MergeRequestOpen --> MergedIntoMain: 主干维护者审批合入（或对无冲突分支一键直合）执行非快进合并
  MergeRequestOpen --> MergeBlocked: 主干新推进产生内容冲突或指针 CAS 失败
  MergeBlocked --> SyncingMain: 退回开发分支先同步最新 main 并解决冲突
  MergedIntoMain --> ViewingMainReadOnly: 主干指针推进完成，写入持久化通知并推送在线提醒
```

### 5.4 分级权限治理与审计域（`governance`）

系统严格定义两个层级角色：`branch_editor`（分支编辑者）与 `main_maintainer`（主干维护者），在代码中以能力集合检验确保主干权限人群严格为分支编辑人群的子集（*表 5*）。

*表 5：分支编辑者与主干维护者权限矩阵*

| 功能操作项 | 分支编辑者（`branch_editor`） | 主干维护者（`main_maintainer`） | 关键权限守卫说明 |
|---|---|---|---|
| 查看 `main` 只读基线与历史提交 | 允许 | 允许 | 任何登录用户均可浏览团队正式基线与 Diff |
| 新建/切换分支、编辑草稿、提交分支版本 | 允许 | 允许 | 提交动作必须在非 `main` 分支执行 |
| 编辑本人个人 API Key 与模型偏好 | 允许 | 允许 | 个人密钥按账号隔离，互不可见 |
| 发起主干权限升级申请 | 允许 | 不需要 | 同一用户仅允许保留 1 条 `pending` 状态申请 |
| 向 `main` 发起或撤回本人合并请求（MR） | 允许 | 允许 | 支持关联本人对比实验组作为效果验证材料 |
| 审批或直接合入任意已就绪分支/MR 到 `main` | 禁止 | 允许 | 写事务内重查 `users.role` 并校验 `expectedMainHeadCommitId` |
| 回滚或基于主干历史修复后合入 `main` | 禁止 | 允许 | 遵循分支提交后再合入 `main` 的受保护规则 |
| 审批成员升级申请、直接授予或撤销他人主干权限 | 禁止 | 允许 | 撤销动作受末位主干维护者不变量保护，不可撤空 |

- **初始主干维护者引导机制**：服务端通过环境变量 `INITIAL_MAIN_MAINTAINERS` 读取逗号分隔的初始维护者用户名列表（忽略大小写匹配 `username_key`）。当配置名单中的用户登录时自动确保其拥有 `main_maintainer` 角色；如果 `.env` 未配置该名单，则系统将全库第一位成功登录的用户在登录写事务内原子授予初始 `main_maintainer` 角色，防止系统陷入无人可审批的死锁局面。
- **申请审批与实时权限生效**：普通用户可通过右上角身份区或协作抽屉点击「申请主干权限」并填写简短理由；主干维护者在「成员与权限」抽屉查看待处理申请与全员角色列表，一键批准、拒绝、直接提权或降权。所有权限变动全部落入 `governance_audit_logs` 并广播 `RoleChangedEvent`，对方前端无需刷新页面即可实时解锁或收回「合入主干 / 审批」按钮。

### 5.5 实时推送与主干更新通知域（`realtime-notification`）

- **SSE 单流推送契约（`GET /api/events/stream`）**：
  - 浏览器登录后建立一条 `EventSource` 长连接，响应头显式声明 `Content-Type: text/event-stream; charset=utf-8`、`Cache-Control: no-cache, no-transform`、`Connection: keep-alive` 与 `X-Accel-Buffering: no`（防止反向代理缓存阻塞）。
  - 服务端每 `SSE_HEARTBEAT_INTERVAL_MS = 25_000` 发送一次注释保活帧 `: ping\n\n`；连接建立与断线重连时支持读取 `Last-Event-ID`（对应持久化 `notifications.seq`），自动补推断线窗口内的关键通知。
  - 推送事件集合固定为 6 类：`connected`、`session_evicted`、`session_expired`、`main_updated`、`role_changed`、`mr_updated`。
- **在线提示、通知栏未读与离线下次登录显式弹窗协同设计**：
  - 每当有新改动合入 `main`，事务内写入一条包含操作人、来源分支、合并提交 ID、变更文件/字段摘要与递增序号 `seq` 的通知记录到 `notifications`。
  - **在线成员体验**：通过 SSE 收到 `main_updated` 后，页面顶部立即滑出轻量非阻塞提示横幅（展示谁合并了什么改动，提供「查看差异并同步」「忽略」快捷按钮），同时顶栏通知铃铛红点计数实时加一，更新记录留存在通知栏中。前端确认横幅已呈现给用户后，自动上报 `POST /api/notifications/ack-live` 将该用户的 `last_popup_ack_seq` 推进至最新序号（但**不推进** `last_seen_seq`，确保即使用户当时忙于调参关掉了横幅，通知栏里仍能找到未读红点）。
  - **离线成员体验**：用户在他人合并主干时尚未登录（或当时断网未完成横幅渲染并上报 `ack-live`），其 `user_notification_cursors.last_popup_ack_seq` 始终停留在旧序号。该用户下次在任意设备登录或恢复上线拉取引导数据时，服务端返回 `pendingMainUpdates`（条件为 `seq > last_popup_ack_seq` 且触发人非本人）；前端立即弹出显式的**「主干分支有新变动」汇总弹窗**，按时间倒序列出错过的所有主干更新条目与受影响资产清单，提供「去对比并同步当前分支」「只看主干基线」「知道了（保留在通知栏）」三项按钮；用户关闭或点选任意操作后同步推进 `last_popup_ack_seq` 并在后续进入不再重复弹窗。

---

## 6. 数据模型、接口契约与配置定义

### 6.1 数据库表结构与既有数据平滑迁移

系统继续使用本地单文件 `data/studio.db`，通过内置 `schema_migrations` 版本表执行幂等 DDL 升级，共维护 15 张持久化表（*表 6*）。所有既有 `comparison_groups` 与 `experiment_runs` 数据保留不丢失，并为缺失的新字段填充兼容默认值；首次启动检测到 `vcs_branches` 中不存在 `main` 时，自动读取 `data/skills/*.md`（如为空则先触发既有默认 4 份 Skill 初始化）与 `presets.ts` 中的默认预设，生成初始基线提交 `C0` 作为 `main` 起点。

*表 6：核心持久化数据表结构与关键不变量*

| 表名 | 所属业务域 | 主键与核心唯一约束 | 核心字段职责 | 关键并发与数据不变量 |
|---|---|---|---|---|
| `schema_migrations` | 基础设施 | 主键 `version` | 记录已执行的数据库结构迁移版本号与时间 | 进程启动时按版本顺序幂等执行，禁止跳过 |
| `users` | `identity-session` | 主键 `id`；唯一键 `username_key` | 保存 `display_name`、`role`、`active_session_id`、`session_epoch` 与创建时间 | `session_epoch` 单调递增；`role` 仅允许 `branch_editor` 或 `main_maintainer` |
| `user_sessions` | `identity-session` | 主键 `id`；唯一键 `token_hash` | 保存 `user_id`、`epoch`、`status`（`active`/`evicted`/`expired`/`logged_out`）、`device_label`、`last_active_at`、`expires_at` | `status='active'` 的记录在任意时刻须与 `users.active_session_id` 一致 |
| `user_workspace_states` | `workspace-sync` | 主键 `user_id` | 保存账号全局的 `active_branch`、工作区乐观锁 `revision`、选定模型与温度、对比视角及界面偏好 JSON | 每次更新必须在写事务内校验 `revision` 单调递增并原子加 1 |
| `user_provider_secrets` | `workspace-sync` | 复合主键 `(user_id, provider_id)` | 保存 AES-256-GCM 加密后的 `api_key_ciphertext`、掩码 `key_mask`、`base_url` 与 `custom_models_json` | 严禁明文存储密钥，读取接口永不下发密文解密后的原文 |
| `comparison_groups` | `workspace-sync` | 主键 `id`；唯一索引 `(tenant_id, owner_user_id, branch_name, input_hash)` | 保存对比组标题、`branch_name`、`base_commit_id`、`lifecycle_status` 及二阶段锁定入参快照 | 既有单机历史行默认归属 `legacy` 并可被所有登录成员只读浏览 |
| `experiment_runs` | `workspace-sync` | 主键 `id`；外键 `group_id` 级联删除 | 保存单模型推理结果、实发 Prompt 快照、原始模型响应、耗时与 Token 构成统计 | 从属于具体 `comparison_groups.id`，删除末条记录时联动清理空组 |
| `vcs_blobs` | `version-control` | 主键 `blob_hash` | 保存规范化 `WorkspaceAssetSnapshot` 完整 JSON 字符串及内容摘要 | 写入即不可变，按 SHA-256 去重复用 |
| `vcs_commits` | `version-control` | 主键 `id` | 保存 `blob_hash`、`parent_commit_ids_json`、`branch_hint`、`author_user_id`、`message` 与变更摘要 JSON | 提交记录永久不可修改，合并提交固定包含两个父提交 ID |
| `vcs_branches` | `version-control` | 主键 `name` | 保存 `head_commit_id`、`is_protected`（`main` 为 `1`）、`created_by_user_id` 与更新时间 | 更新 `head_commit_id` 必须携带原头提交 ID 做条件匹配 CAS |
| `user_branch_drafts` | `version-control` | 复合主键 `(user_id, branch_name)` | 保存个人在指定分支未提交的 `snapshot_json`、依赖基线 `base_commit_id`、该分支专属 Stage 1/2 运行态（含 `stage2Locked` 与运行结果）及更新时间戳 | 切换分支时按分支隔离保留，不覆盖他人或本人其他分支草稿及运行现场 |
| `vcs_merge_requests` | `version-control` | 主键 `id` | 保存 `source_branch`、`target_branch`（`main`）、`author_user_id`、`status`、`title`、`evidence_group_ids_json`、`merged_commit_id` 与审查批注 | 同一 `source_branch` 最多存在 1 条 `open` 状态合并请求 |
| `role_upgrade_requests` | `governance` | 主键 `id` | 保存申请人 `user_id`、申请理由、`status`（`pending`/`approved`/`rejected`）、审批人与审批意见 | 部分唯一索引限制同一用户仅能保留 1 条 `pending` 申请 |
| `governance_audit_logs` | `governance` | 主键 `id` | 保存 `actor_user_id`、`target_user_id`、`action`、变更前后角色与发生时间 | 只追加不删改，完整记录权限申请与授权变更链路 |
| `notifications` / `user_notification_cursors` / `domain_events` | `realtime-notification` | `notifications.seq` 自增主键；游标主键 `user_id`；`domain_events.id` 自增主键 | 持久化主干更新通知流水、每位用户的 `last_popup_ack_seq` 与 `last_seen_seq`，以及供断线补推的事件日志 | `seq` 全局严格递增；未确认弹窗游标的用户下次登录必见汇总弹窗 |

### 6.2 服务端 API 契约与上下文守卫

`resolveRequestContext` 升级为所有受保护业务路由的前置守卫：解析 HTTP Cookie `studio_session` 后查询当前会话状态与关联用户。若无 Cookie 或令牌无效返回 HTTP 401 `AUTH_REQUIRED`；若会话已被其他设备顶替返回 HTTP 401 `SESSION_EVICTED`；若距 `last_active_at` 超过 60 分钟返回 HTTP 401 `SESSION_EXPIRED`。校验通过后返回扩展后的 `RequestContext`（保留原有 `tenantId`、`workspaceId`、`actorId`、`roles` 以向后兼容仓储接口，并扩展 `userId`、`username`、`sessionId`、`role`）。涉及主干合入、角色审批与权限管理等高敏路由，除前置校验外还在写事务内部再次核实 `users.role === "main_maintainer"`，非维护者统一拦截为 HTTP 403 `FORBIDDEN_MAIN_ROLE`（*表 7*）。

*表 7：新增与升级服务端 API 接口契约*

| 接口路径 | HTTP 方法 | 最低角色要求 | 核心请求与响应职责 | 关键错误码 |
|---|---|---|---|---|
| `/api/auth/login` | `POST` | 公开 | 校验用户名、递增 `session_epoch` 互斥顶号、写入 Cookie `studio_session` 并引导初始管理员 | `INVALID_USERNAME` |
| `/api/auth/relogin` | `POST` | 公开 | 由被顶旧端发起，带用户名重新激活当前设备会话并反向顶替对端 | `INVALID_USERNAME` |
| `/api/auth/logout` | `POST` | 已登录（容忍已过期） | 销毁当前活跃会话并清理 Cookie，返回登出成功标记 | 无 |
| `/api/auth/session` | `GET` | 已登录 | 返回当前用户信息、权限角色、会话到期时间与待弹窗主干更新列表 | `AUTH_REQUIRED`、`SESSION_EVICTED`、`SESSION_EXPIRED` |
| `/api/auth/heartbeat` | `POST` | 已登录 | 接收客户端 60 秒节流活动信号，原子延长会话空闲有效期 | `SESSION_EVICTED`、`SESSION_EXPIRED` |
| `/api/workspace/bootstrap` | `GET` | 已登录 | 一次下发个人工作区状态、脱敏渠道配置、分支列表、当前分支生效资产与未读通知计数 | `SESSION_EVICTED`、`SESSION_EXPIRED` |
| `/api/workspace/state` | `PUT` | 已登录 | 携带 `expectedRevision` 保存全量工作区运行态，成功返回新 `revision` | `WORKSPACE_REVISION_CONFLICT`、`PAYLOAD_TOO_LARGE` |
| `/api/providers` | `GET` / `PUT` | 已登录 | 查询渠道就绪状态与掩码；保存个人加密 API Key、自定义 Base URL 与自定义模型 | `CUSTOM_BASE_URL_REQUIRES_KEY`、`CIPHER_UNAVAILABLE` |
| `/api/vcs/branches` | `GET` / `POST` / `DELETE` | `branch_editor` | 列举分组分支、基于指定起点创建分支；仅创建者或 `main_maintainer` 可删除未被占用且无未合入保护的分支 | `BRANCH_EXISTS`、`PROTECTED_BRANCH`、`BRANCH_IN_USE` |
| `/api/vcs/branches/[name]/draft` | `PUT` / `DELETE` | `branch_editor` | 防抖保存或放弃个人在指定分支的未提交资产草稿与分支专属运行态（`main` 拒写） | `PROTECTED_BRANCH`、`BRANCH_NOT_FOUND` |
| `/api/vcs/branches/[name]/commit` | `POST` | `branch_editor` | 将当前分支草稿打包生成不可变内容寻址提交并推进分支指针 | `PROTECTED_BRANCH`、`NOTHING_TO_COMMIT`、`BRANCH_HEAD_CONFLICT` |
| `/api/vcs/branches/[name]/sync-head` | `POST` | `branch_editor` | 遭遇 `BRANCH_HEAD_CONFLICT` 时将同分支最新提交三方合并进个人草稿并刷新基线 | `MERGE_CONFLICT`、`BRANCH_NOT_FOUND` |
| `/api/vcs/branches/[name]/sync-main` | `POST` | `branch_editor` | 以 LCA 三方合并将 `main` 同步回当前分支（有脏草稿先引导提交或丢弃）；有冲突返回冲突清单 | `DIRTY_DRAFT_REQUIRES_COMMIT`、`MERGE_CONFLICT`、`BRANCH_HEAD_CONFLICT` |
| `/api/vcs/branches/[name]/merge-to-main` | `POST` | `main_maintainer` | 供主干维护者一键直合无冲突分支到 `main`，内部自动归档一条 MR 审计记录并执行非快进合并 | `FORBIDDEN_MAIN_ROLE`、`DIRTY_DRAFT_REQUIRES_COMMIT`、`MERGE_CONFLICT`、`BRANCH_HEAD_CONFLICT` |
| `/api/vcs/diff` | `GET` | 已登录 | 查询工作区未提交改动、任意两提交间或分支与 `main` 间的结构化与行级 Diff | `COMMIT_NOT_FOUND` |
| `/api/vcs/commits` | `GET` | 已登录 | 分页查询指定分支或全局提交历史及变更摘要 | `BRANCH_NOT_FOUND` |
| `/api/vcs/merge-requests` | `GET` / `POST` | `branch_editor` | 列举 MR 列表；发起合并请求（有脏草稿先引导提交，无三方冲突即可发起） | `DIRTY_DRAFT_REQUIRES_COMMIT`、`MR_ALREADY_OPEN`、`MERGE_CONFLICT` |
| `/api/vcs/merge-requests/[id]/merge` | `POST` | `main_maintainer` | 写事务重查角色与主干/来源双指针 CAS，非快进合入 `main` 并发布通知 | `FORBIDDEN_MAIN_ROLE`、`BRANCH_HEAD_CONFLICT`、`MERGE_CONFLICT` |
| `/api/governance/members` | `GET` | 已登录 | 查看成员列表与角色、待审批升级申请（维护者可见完整队列）与自身申请状态 | `SESSION_EVICTED` |
| `/api/governance/upgrade-requests` | `POST` | `branch_editor` | 提交主干权限升级申请（含申请说明） | `PENDING_REQUEST_EXISTS`、`ALREADY_MAIN_MAINTAINER` |
| `/api/governance/upgrade-requests/[id]` | `PATCH` | `main_maintainer` | 批准或拒绝主干权限升级申请并记录审计日志 | `FORBIDDEN_MAIN_ROLE`、`REQUEST_ALREADY_HANDLED` |
| `/api/governance/members/[userId]/role` | `PATCH` | `main_maintainer` | 直接授予或撤销指定成员主干权限（受末位维护者人数检查保护） | `FORBIDDEN_MAIN_ROLE`、`LAST_MAINTAINER_PROTECTED` |
| `/api/notifications` | `GET` | 已登录 | 分页拉取主干更新通知列表与自身双游标位置 | `SESSION_EVICTED` |
| `/api/notifications/ack-live` / `ack-popup` / `ack-seen` | `POST` | 已登录 | 分别推进在线横幅弹窗确认游标、离线汇总弹窗游标与通知栏全量已读游标 | `SESSION_EVICTED` |
| `/api/events/stream` | `GET` | 已登录 | 建立 SSE 实时事件流，支持 `Last-Event-ID` 断线补推 | `AUTH_REQUIRED`、`SESSION_EVICTED` |
| `/api/skills*` 与 `/api/experiments*` | 既有方法 | 已登录（写 Skill 需 `branch_editor` 非 `main`） | Skill 读写与同名匹配切换至「当前分支提交 + 个人草稿」视图；对比组按创建人与分支隔离并支持团队筛选 | `PROTECTED_BRANCH`、`RUN_NOT_FOUND` |

### 6.3 环境变量与内部固定常量

除既有 `src/lib/constants.ts` 与 `.env.example` 中的 6 厂商模型配置外，协作系统新增 5 项环境配置项（*表 8*）与 9 项不可随意绕过的内部固定常量（*表 9*）。构造期注入的服务对象实例（如数据库连接或事件总线）不属于配置项，不列入下表。

*表 8：新增环境变量配置与默认值*

| 环境变量键 | 适用范围 | 默认值 / 缺省回落行为 | 作用与安全边界说明 |
|---|---|---|---|
| `APP_SECRET_KEY` | 服务端主加密密钥 | 未配置且为本地开发时自动生成并持久化至 `data/.secret.key`（权限 `0600`）；生产环境未配则加密接口报错拒写 | 派生 AES-256-GCM 加密密钥用于托管个人 6 渠道 API Key；严禁提交至代码库 |
| `INITIAL_MAIN_MAINTAINERS` | 初始主干管理员名单 | 空字符串（缺省时由系统首位登录用户在登录事务内自动晋升为主干维护者） | 逗号分隔的用户名列表（不区分大小写），对应成员登录后自动赋予 `main_maintainer` 角色 |
| `SESSION_IDLE_TIMEOUT_SECONDS` | 会话空闲超时时长 | `3600`（60 分钟） | 控制连续无用户主动交互后的会话失效窗口，测试环境可调小验证超时逻辑 |
| `COOKIE_SECURE` | 会话 Cookie 安全标志 | `false`（内网 HTTP 默认可用；公网部署可设 `true`） | 控制响应 `Set-Cookie: studio_session` 是否附加 `Secure` 属性 |
| `SYNC_MAIN_SKILLS_TO_DISK` | 主干 Skill 磁盘镜像开关 | `false`（关闭，仅从版本库读写） | 开启后每次 `main` 更新提交由单写者队列原子刷新 `data/skills/*.md` 便于外部工具只读查看 |

*表 9：服务端与前端协作内部固定常量*

| 内部常量名 | 代码默认值 | 所在模块 | 工程用途说明 |
|---|---|---|---|
| `WORKSPACE_AUTOSAVE_DEBOUNCE_MS` | `600` | 客户端同步队列 | 文本或代码编辑器连续输入停止后触发云端防抖落库的等待毫秒数 |
| `ACTIVITY_HEARTBEAT_INTERVAL_MS` | `60_000` | 客户端会话守卫 | 用户存在页面交互时向服务端节流上报续期心跳的最短间隔 |
| `SESSION_SWEEP_INTERVAL_MS` | `60_000` | 服务端巡检任务 | 后台定时扫描超时会话并触发 `session_expired` 推送的巡检周期 |
| `SSE_HEARTBEAT_INTERVAL_MS` | `25_000` | 服务端 SSE 流管理器 | 保持反向代理长连接不断开、及时探测客户端异常断开的注释帧周期 |
| `MAX_SSE_CONNECTIONS_PER_SESSION` | `4` | 服务端 SSE 流管理器 | 单个活跃会话允许并存的最大浏览器标签页 SSE 连接数上限，超出淘汰最旧连接 |
| `MAX_WORKSPACE_STATE_BYTES` | `4_194_304` | 工作区状态接口 | 单次上报 `UserWorkspaceState` JSON 载荷体积上限（4 MB） |
| `LIVE_RAW_RESPONSE_CACHE_CHARS` | `65_536` | 工作区状态序列化器 | 尚未保存为对比组的单条运行原始报文在工作区状态缓存中的最大截断保留字符数 |
| `LOGOUT_FLUSH_TIMEOUT_MS` | `3_000` | 客户端登出守卫 | 点击登出按钮后等待出站保存队列完成刷盘的最大阻塞超时毫秒数 |
| `SQLITE_BUSY_TIMEOUT_MS` | `5_000` | SQLite 数据库初始化 | `PRAGMA busy_timeout` 锁等待上限，配合短事务吸收瞬时写争用 |

---

## 7. UI/UX 交互布局与核心流程草图

界面延续「界面自解释、克制装饰、深浅双主题与四档全局字号联动」标准，确保 1280px 桌面端与手机端接续使用时均有完整、可触达、无文本溢出的布局。

### 7.1 登录页、阻塞式顶号弹窗与离线更新汇总弹窗

- **独立登录界面**：当会话未登录时，不渲染工作台卡片，居中展示简洁品牌登录卡片，包含「用户名」输入框（自动聚焦，回车直登）与一句内联规则提示（仅提示用户名规则与当前内网账号行为，不放冗长引导卡片），提交后立即加载个人完整工作台并接续上次断点状态。
- **异端顶号阻塞弹窗**：采用 `AlertDialog` 受控阻塞模式（不渲染右上角叉号、禁用遮罩点击与 `Esc` 关闭），标题为「当前账号已在其他设备登录」，正文说明当前连接已下线且未丢弃历史已保存进度，左下提供次按钮「登出」，右下提供主按钮「重新登录（接管并下线另一台设备）」。
- **离线主干更新汇总弹窗**：用户登录后若存在未弹窗确认的非本人主干更新记录，自动弹出受控 `Dialog`，逐条展示合并提交编号、合入人、合入时间、关联分支与资产变动摘要（例如修改了哪些 Prompt 字段或 Skill 文件），提供「对比并同步当前分支」「浏览主干基线」「稍后处理」三个清晰动作。

### 7.2 升级后顶部工具栏与三段式工作区布局

顶部工具栏高度维持 `56px`（`h-14`），在桌面端分为左、中、右三组紧凑控件（移动端自动将次要工具收入更多菜单，优先保障分支切换器、通知铃铛、用户名与登出按钮一屏可见）：

```text
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ 🚗 车载推荐 Prompt Studio | [🌿 分支: feat/rain-soc (●3改动 ▾)] | [🔔 2] [载入默认]     │
│   [📚 Skill库] [🔑 模型与Key] [A 字号] [🌓] | [🛡️主干权限 / 分支编辑] alice [登出]      │
├────────────────────────────────────────────────────────────────────────────────────────┤
│  (仅在主干分支时显示) 🔒 当前正在浏览受保护 main 基线（只读）     [基于 main 新建分支] │
│  (在线主干更新横幅)   ✨ bob 刚刚将 feat/charging-v2 合入 main    [查看差异并同步] [×] │
├────────────────────────────────────────────────────────────────────────────────────────┤
│  ① Stage 1 · 场景与决策域识别                     [模型检索选择 ▾] [▶ 运行 S1]          │
│  ② Stage 2 · 策略生成与多模型对比    [🔒 锁定入参] [单/多模型检索 ▾] [▶ 运行 S2]        │
│  ③ 多模型横向对比区 [我的/当前分支/全部团队 ▾]     [表格/并排卡片] [导出 CSV/JSON]      │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

- **分支状态胶囊（顶栏左中段）**：直接通过颜色与数字徽标传达当前 Git 状态——分支名后附带琥珀色「`N` 项未提交」指示点与蓝色「落后主干 `M` 笔」微章，点击即展开类 Git 协作侧滑抽屉，无需额外文字教程。
- **右上角用户身份与登出区**：固定位于工具栏最右端，依次呈现角色徽标（主干维护者呈翠绿盾徽、分支编辑者为可点击申请升级的浅灰药丸）、当前用户 `display_name`，以及紧邻用户名右侧的独立「登出」按钮（符合 UC-2 视觉位置约定）。

### 7.3 四大协作抽屉与弹窗交互设计

- **Git 版本协作抽屉（右侧宽屏 `Sheet`）**：包含 4 个功能页签：
  1. **分支管理**：新建分支、按分组切换分支、删除已合并废弃分支、一键「从 `main` 同步到当前分支」。
  2. **当前改动（Diff 与提交）**：列出相对当前分支头提交发生变动的资产清单，点击单项右侧展示 CodeMirror 级或双栏红绿行差对比与单字段还原按钮，顶部输入提交说明即可一键提交。
  3. **提交历史**：纵向时间轴展示每笔提交作者、时间、摘要与变更标签，支持选中任意两笔历史提交做对比、基于指定提交拉出新分支或一键生成 `Revert` 提交。
  4. **合并请求（MR）**：分支编辑者可在此创建或查看自己向 `main` 提交的 MR（支持多选已保存对比组作为调优效果实测附件）；主干维护者在此查看待合入 MR、预览与当前 `main` 的完整 Diff、检测是否存在并发冲突，并点击「合入主干」。
- **三方冲突解决弹窗**：当分支同步 `main` 遇到冲突字段或冲突 Skill 时，左侧展示「`1/N` 冲突资产列表」，右侧并排展示 `共同祖先（Base）`、`当前分支（Ours）`、`主干最新（Theirs）` 与底部可编辑融合结果区，顶部一键「采用我的」「采用主干」或手动微调确认，全部标绿后方可点击「生成合并提交」。
- **成员与主干权限抽屉**：展示平台全部已登录过成员的角色列表、申请升级入口（普通用户填写理由提交申请）与管理员审批队列（维护者一键批准/拒绝/直接授予/撤销，遇到最后一位维护者时按钮自动置灰并内联提示原因）。
- **主干更新通知栏弹窗**：点击顶栏铃铛弹出，按未读置顶展示全部主干更新事件、直达对应主干提交 Diff 视图，并提供「全部标为已读」操作。

---

## 8. 异常场景与失败降级策略

服务端接口统一返回 `{ ok: false, errorCode, message, detail? }` 标准结构，按恢复路径合并为 6 类故障处理策略（*表 10*）。

*表 10：异常场景与失败降级恢复策略*

| 异常分类 | 典型触发条件 | 服务端行为与前端降级恢复策略 |
|---|---|---|
| 会话失效、异端顶号或空闲超时 | 无有效 Cookie、被另一台设备登录顶号，或连续 60 分钟无操作触发过期 | 所有业务与同步路由返回 HTTP 401（`AUTH_REQUIRED` / `SESSION_EVICTED` / `SESSION_EXPIRED`）；前端立即暂停防抖同步队列防止覆写，顶号场景弹出不可误关弹窗提供「登出 / 重新登录」，超时或未登录场景退回登录页 |
| SSE 实时连接断开或代理中断 | 内网网络抖动、移动端切入后台挂起或反向代理连接回收 | 浏览器 `EventSource` 自动按指数退避携带 `Last-Event-ID` 重连；重连成功后服务端自动补推窗口内遗漏的 `main_updated`、`role_changed` 与 `session_evicted`，同时前端拉取一次通知摘要确保状态完整 |
| 工作区自动保存版本冲突或短暂断网 | 同端多标签页并发写入、网络闪断或载荷超出 4 MB 上限 | 服务端校验 `revision` 不匹配时返回 HTTP 409 `WORKSPACE_REVISION_CONFLICT` 并附带当前最新 `revision`；前端先以本地未发变动为主体与最新服务端状态对齐后重试一次，持续断网则在顶栏显示「本地有未同步改动」待网络恢复后自动补传 |
| 分支头指针并发冲突或三方合并内容冲突 | 多名用户同改一条分支导致指针变化，或分支与 `main` 修改了同一段 Prompt/Skill | 分支提交与合入条件更新失败返回 HTTP 409 `BRANCH_HEAD_CONFLICT`；三方合并冲突返回 `MERGE_CONFLICT` 与冲突清单；前端自动拉取最新分支头提示重新计算差异并拉起可视化冲突解决弹窗，不写入残缺合并结果 |
| 权限不足、实时被降权或误撤最后一位维护者 | 普通用户尝试调用合入/审批接口、维护者操作瞬间被他人撤销权限，或尝试移除唯一维护者 | 写事务内重查角色不满足返回 HTTP 403 `FORBIDDEN_MAIN_ROLE`，触发前端同步刷新权限状态；撤销唯一维护者返回 HTTP 409 `LAST_MAINTAINER_PROTECTED`，禁用误删并提示先指定新维护者 |
| 个人密钥解密失败、主密钥未配置或写锁忙 | 变更服务主机丢失 `APP_SECRET_KEY`、`data/.secret.key` 被删，或高并发瞬时写锁等待超时 | 解密失败不泄露密文详情，返回受控错误 `CIPHER_UNAVAILABLE` 并引导用户在配置抽屉重新录入个人 Key 覆盖；SQLite 写锁等待超过 5 秒返回 HTTP 503 `DB_BUSY_RETRY`，前端对只读与幂等保存提供一键重试提示 |

---

## 9. 设计取舍与已知限制

1. **极简用户名无密码登录的安全互信边界**：需求明确仅输入用户名即可登录，结合跨端接续与异端顶号特性，任何知晓他人用户名的内网同事都可以登录对方账号、顶掉对方会话并复用其托管的渠道 API Key 发起推理（尽管无法通过界面读出 Key 原文）。工程上只能通过 `AuthProvider` 端口把鉴权入口隔离出来，待系统走出内网或需要强身份隔离时再替换为公司 SSO/OIDC。
2. **个人 API Key 由浏览器迁往服务端加密托管的密钥保管责任**：为支持 PC 与手机跨设备接续已填 API Key，放弃了原版“个人 Key 绝不落服务端存储”的约束。代价是部署运维必须妥善保留环境变量 `APP_SECRET_KEY` 或自动生成的 `data/.secret.key`；一旦丢失主密钥，已加密存储的个人 Key 将无法解密，只能由用户重新填写覆盖。
3. **单进程 SQLite WAL 与进程内事件总线的并发和扩容边界**：选定单文件 SQLite 配合 `BEGIN IMMEDIATE` 固定序短事务，可在数人至数十人的内网团队下以零外部数据库运维稳定运行。代价是所有写操作在数据库层串行排队，且内存 `EventBus` 仅覆盖单一 Node.js 实例；当团队扩大到需要多副本负载均衡高可用时，需按第 3.2 节端口契约切换为 PostgreSQL 与 Redis Pub/Sub 适配器。
4. **内容寻址数据库版本引擎与原生 `.git` 工具链的取舍**：将分支、提交与 Diff 状态存入结构化数据库从结构上规避了高并发修改文件时的 `.git/index.lock` 竞争与文本冲突标记污染，但也意味着无法直接在宿主机对 `data/skills` 执行原生 `git log` 或 `git push`；若需把审批后的版本同步回生产 GitOps 仓库，需启用可选主干磁盘镜像或通过既有 `PromptPublisher` 接口编写推送适配器。
5. **未保存对比组的巨型原始响应缓存截断**：为防止多次运行长思考模型（`rawResponse` 动辄数百 KB）拖垮自动保存带宽与 4 MB 载荷上限，未显式保存到对比集的最新运行原始响应在工作区跨端缓存中按 64 KB 截断；完整无损报文仅在用户点击「保存到对比集」后持久化至 `experiment_runs` 表。
6. **单分支不提供多人毫秒级协同光标编辑**：协作模型要求成员尽量使用独立个人分支开发并合并回 `main`；若两名用户手动切入同一个公共分支同时编辑，仅支持提交时通过 `BRANCH_HEAD_CONFLICT` 提醒后改先同步再提交，不提供实时协同输入锁。

---

## 10. 验证策略与实现阶段边界

### 10.1 自动化测试覆盖重点（Vitest）

在既有单测套件基础上，实现阶段须补充以下针对多用户并发与版本一致性的自动化测试：

- **身份互斥与空闲超时测试**：模拟同账号并发登录与并发重登，验证仅存在唯一 `active` 会话且 `session_epoch` 单调递增；模拟时间推进 60 分钟验证自动过期，并验证 SSE 保活与被动拉取不会错误续期。
- **跨端同步与防旧端覆写测试**：验证旧 `sessionId` 的延迟保存请求被事务强拒绝；验证乱序 `revision` 触发 `WORKSPACE_REVISION_CONFLICT`；验证 `Aes256GcmCipher` 加解密往返及列表接口绝不回传明文 Key。
- **版本引擎、LCA 三方合并与防并发覆写测试**：验证内容寻址去重、受保护 `main` 拒绝直接提交、分支草稿跨切换保留、单向修改自动合并与双改/改删冲突精确检出，以及模拟双维护者并发合入 `main` 时仅首次成功、次发准确抛出 `BRANCH_HEAD_CONFLICT`。
- **权限矩阵、末位维护者保护与双游标通知测试**：验证普通用户无法越权合并主干或审批；验证仅剩 1 位维护者时禁止自我或他人撤销；验证在线回调 `ack-live` 与离线未回调用户在重新登录时准确触发汇总弹窗。
- **SQLite WAL 并发写入压力测试**：使用 `Promise.all` 模拟数十个并发写入（登录、工作区保存、分支提交、权限变更交叉执行），验证零 `SQLITE_BUSY` 死锁与全部不变量成立。

### 10.2 留给实现阶段自主决定的细节

以下非架构契约细节由实现计划与编码阶段根据实际代码手感自主选型：

- 结构化 Diff 与行级 Diff 的具体纯 TS 算法库或自研 Myers 实现细节。
- 前端多状态容器划分（Context 拆分粒度与自定义 Sync Hook 组织方式）。
- 移动端窄屏下顶栏工具按钮折叠收纳与抽屉动画微调细节。
