# 车载推荐 Prompt Studio 多人协作与类 Git 管理实现现状说明

## 1. 文档定位与总体协作链路

本文档基于基线设计方案 [2026-12-01-multi-user-collab-git-design.md](file:///home/ubuntu/car-rec-prompt-studio/docs/superpowers/specs/2026-12-01-multi-user-collab-git-design.md)，说明截至提交 `f0e7a29` 时系统各使用场景（UC-1 至 UC-8）的工程落地形态、接口与事务边界、相对基线方案的实现细化以及当前已验证边界。

系统在单进程 Next.js App Router（Node.js 运行时）内维持“模块化单体 + 六边形端口适配 + SQLite WAL 同步短事务”架构，五大数据业务域通过 [app-container.ts](file:///home/ubuntu/car-rec-prompt-studio/src/shared/app-container.ts) 挂载到进程单例容器，与前端工作台共同承接登录、实时同步、版本控制、权限治理与推送通知闭环。

*图 1：八大使用场景在客户端、服务端适配层与五大业务域间的协作映射*

```mermaid
flowchart LR
  subgraph UI["浏览器工作台组件层"]
    AuthUI["登录页与顶号/离线弹窗"]
    StudioUI["三段式工作台与出站同步队列"]
    GitGovUI["Git 协作抽屉与权限通知面板"]
  end

  subgraph Api["Next.js 接口适配层"]
    Guard["会话守卫与防失效校验"]
    Routes["Auth / Workspace / VCS / Governance / Notifications / SSE"]
  end

  subgraph Core["五大内聚业务域"]
    IdSvc["identity-session：身份与会话生命周期"]
    WsSvc["workspace-sync：工作区漫游与加密凭据"]
    VcsSvc["version-control：内容寻址与三方合并"]
    GovSvc["governance：权限审批与审计流水"]
    NotifySvc["realtime-notification：双游标与 SSE 推流"]
  end

  subgraph Infra["共享基础设施"]
    Sqlite["SQLite WAL 写事务与 15 张表"]
    Cipher["AES-256-GCM 主密钥加解密"]
    Bus["进程内领域事件总线"]
  end

  AuthUI --> Guard
  StudioUI --> Guard
  GitGovUI --> Guard
  Guard --> Routes

  Routes --> IdSvc
  Routes --> WsSvc
  Routes --> VcsSvc
  Routes --> GovSvc
  Routes --> NotifySvc

  IdSvc -. "登录成功建初始分支与游标" .-> WsSvc
  IdSvc -. "发布顶号与超时事件" .-> Bus
  VcsSvc -. "发布主干更新与合并请求事件" .-> Bus
  GovSvc -. "发布角色变更事件" .-> Bus
  Bus --> NotifySvc

  IdSvc --> Sqlite
  WsSvc --> Sqlite
  WsSvc --> Cipher
  VcsSvc --> Sqlite
  GovSvc --> Sqlite
  NotifySvc --> Sqlite
```

---

## 2. 设计文档用例实现总览

UC-1 至 UC-8 均已在前端工作台、Next.js 路由适配层与五大数据业务域完整落地并纳入统一事务与鉴权约束，各用例对应的模块入口与机制边界对照下表。

*表 1：设计文档八大使用场景（UC-1 至 UC-8）实现对应关系*

| 用例编号与名称 | 前端承接组件 | 服务端接口入口 | 核心业务域与实现文件 | 关键落地机制摘要 |
|---|---|---|---|---|
| UC-1 极简用户名登录 | [login-screen.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/login-screen.tsx) | `POST /api/auth/login` | [identity-service.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/identity-session/application/identity-service.ts) | 校验 2–32 位用户名并按小写归一；签发 32 字节令牌写入 `HttpOnly` Cookie `studio_session`；新用户原子建 `work/<slug>` 起始分支并初始化工作区与通知游标 |
| UC-2 顶栏身份展示与手动登出 | [top-bar.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/top-bar.tsx) | `POST /api/auth/logout` | [identity-service.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/identity-session/application/identity-service.ts)、[sse-hub.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/realtime-notification/infrastructure/sse-hub.ts) | 顶栏最右依次渲染角色按钮、用户名与紧邻右侧「登出」按钮；登出前等待队列完成保存（上限 3 秒），随后作废会话并关闭该会话 SSE 连接 |
| UC-3 同账号异端登录互斥与弹窗 | [session-evicted-dialog.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/session-evicted-dialog.tsx) | `POST /api/auth/login`、`POST /api/auth/relogin`、`GET /api/events/stream` | [identity-service.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/identity-session/application/identity-service.ts)、[sse-hub.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/realtime-notification/infrastructure/sse-hub.ts) | 新端在写事务内递增用户会话纪元 `users.session_epoch` 并标记旧会话 `evicted`；旧端通过 SSE 事件或任意接口 401 冻结本地同步并弹出禁用 `Esc` 与遮罩关闭的阻塞弹窗 |
| UC-4 60 分钟无操作自动登出 | [studio-workspace.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/studio-workspace.tsx) | `POST /api/auth/heartbeat`、`GET /api/auth/session` | [identity-service.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/identity-session/application/identity-service.ts)、[request-context.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/server/request-context.ts) | 被动查询与 SSE 心跳不延长期限，用户显式交互与自适应活动心跳原子顺延 `expires_at`；后台每 60 秒巡检或 HTTP 鉴权超时触发后写入 `SessionExpiredEvent` 并提示重新登录 |
| UC-5 全量操作实时保存与跨设备接续 | [studio-workspace.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/studio-workspace.tsx)、[provider-config-sheet.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/provider-config-sheet.tsx) | `GET /api/workspace/bootstrap`、`PUT /api/workspace/state`、`PUT /api/providers`、`POST /api/experiments` | [workspace-service.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/workspace-sync/application/workspace-service.ts)、[sync-outbox.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/sync-outbox.ts)、[secret-cipher.ts](file:///home/ubuntu/car-rec-prompt-studio/src/shared/secret-cipher.ts) | 账号全局态（含面板折叠态）与按分支隔离运行态分开持久化；客户端单飞同步队列支持防抖 600 ms、即时保存、取消过期请求与网络恢复重传；6 渠道 API Key 采用 `AES-256-GCM` 密文托管 |
| UC-6 纯 UI 类 Git 协作 | [git-collab-sheet.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/git-collab-sheet.tsx)、[conflict-resolver-dialog.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/conflict-resolver-dialog.tsx)、[skill-library-sheet.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/skill-library-sheet.tsx) | `/api/vcs/*`（含 `/api/vcs/branches/[name]/*`）、`/api/skills*` | [vcs-service.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/version-control/application/vcs-service.ts)、[diff-merge.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/version-control/domain/diff-merge.ts) | 内容寻址快照纳管 10 项输入字段与全部 `.md` Skill 文档；受保护 `main` 禁直接写；支持非支配 LCA 三方合并、同分支 `sync-head` 追平、脏草稿处理弹窗及双亲非快进合并 |
| UC-7 分级主干权限治理 | [governance-sheet.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/governance-sheet.tsx)、[top-bar.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/top-bar.tsx) | `/api/governance/members*`、`/api/governance/upgrade-requests*` | [governance-service.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/governance/application/governance-service.ts) | 首次登录默认 `branch_editor`（命中名单或首位用户为 `main_maintainer`）；维护者审批与直接升降级在写事务内校验会话与角色并受末位维护者保护；操作审计写入 `governance_audit_logs` |
| UC-8 主干更新全员通知与离线弹窗 | [notification-popover.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/notification-popover.tsx)、[main-update-popup-dialog.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/main-update-popup-dialog.tsx) | `/api/notifications*`、`GET /api/events/stream` | [notification-service.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/realtime-notification/application/notification-service.ts)、[sse-hub.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/realtime-notification/infrastructure/sse-hub.ts) | 合入 `main` 同事务写 `notifications` 与 `domain_events`；在线端接收 `main_updated` 弹横幅并推进弹窗游标，若处于只读 `main` 视图则自动刷新；离线端下次登录或重连弹出缺失汇总窗 |

---

## 3. 分用例实现机制与边界细节

### 3.1 身份认证、单设备顶号与空闲超时控制（UC-1 至 UC-4）

系统在无密码内网互信假设下运行，所有受保护接口统一通过 [request-context.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/server/request-context.ts) 解析 HTTP Cookie `studio_session` 并校验会话状态与超时时间戳：

- **用户名规范与令牌签发（UC-1）**：[models.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/identity-session/domain/models.ts#L32-L56) 在去除首尾空白后要求用户名符合正则 `/^[\p{L}\p{N}_.-]{2,32}$/u`，并拒绝含连续点号 `..`、全点号或以 `.` 开头/结尾的输入；全小写 `username_key` 作为账号唯一键，用户原始输入保留为 `display_name`。登录在写事务内生成 32 字节密码学随机令牌，将 SHA-256 摘要存入数据库 `user_sessions.token_hash`，通过 `HttpOnly; SameSite=Lax` 属性下发 Cookie `studio_session`（`COOKIE_SECURE=true` 时附加 `Secure`）。若为新用户，[app-container.ts](file:///home/ubuntu/car-rec-prompt-studio/src/shared/app-container.ts#L139-L154) 中的 `provisionUserInTx` 会在同一登录事务内原子创建个人开发分支 `work/<slug>`（分支重名自动追加 `-2` 等数字后缀）、初始化全局工作区状态，并将通知双游标对齐到登录时刻的 `notifications` 最大序号。
- **顶栏登出与流连接主动清理（UC-2）**：[top-bar.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/top-bar.tsx#L216-L256) 在顶栏最右侧固定放置角色徽标按钮、用户名与紧邻右侧的「登出」按钮。用户点击登出时，[studio-workspace.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/studio-workspace.tsx) 先调用 `SyncOutbox.flushBeforeLogout` 等待最多 `3000` 毫秒把未落库变更写入服务端，随后冻结出站同步队列再请求 `POST /api/auth/logout`。服务端 [logout/route.ts](file:///home/ubuntu/car-rec-prompt-studio/src/app/api/auth/logout/route.ts) 注销数据库会话后调用 `sseHub.closeSession` 立即关闭该 `user_sessions.id` 对应的全部 SSE 流连接，释放服务端订阅句柄。
- **异端顶号与双通道互斥中断（UC-3）**：新设备登录或旧端点击「重新登录」（`/api/auth/relogin` 复用登录用例）时，服务端在同一写事务内递增 `users.session_epoch`、覆盖 `users.active_session_id`、将原 `active` 会话置为 `evicted` 并写入由 HTTP `User-Agent` 解析的设备名称 `evicted_by_device` 与 `domain_events` 记录。事务提交后，事件总线向被顶掉的 `user_sessions.id` 实时推送 `session_evicted` 事件，旧端立即弹出 [session-evicted-dialog.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/session-evicted-dialog.tsx)（禁止 `Esc` 与点击遮罩关闭）；若旧端网络中断漏收推送，其后任意 HTTP 请求在鉴权或写事务校验中都会收到 `401 SESSION_EVICTED` 并触发同一弹窗。
- **滑动空闲超时与精确触活隔离（UC-4）**：会话到期时间以 `SESSION_IDLE_TIMEOUT_SECONDS`（默认 `3600` 秒）滑动计算。所有被动查询和保活端点（包括 `GET /api/auth/session`、`GET /api/workspace/bootstrap`、`GET /api/events/stream`、SSE `: ping\n\n` 心跳、`POST /api/providers/models`、`POST /api/notifications/ack-live` 及分支/通知/对比列表只读 GET 接口）显式传入 `touchActivity: false`，绝不延长 `expires_at`。客户端 [studio-workspace.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/studio-workspace.tsx#L1120-L1185) 监听指针点击、键盘输入与页面滚动，按自适应周期 `min(60_000, max(5_000, floor(idleTimeoutSeconds * 1000 / 3)))` 节流调用 `POST /api/auth/heartbeat`，并按服务端返回的 `expiresAt` 调度本地超时探测。服务端后台每 `60_000` 毫秒执行一次 `sweepExpiredSessions()`；同时当 HTTP 请求到达 `authenticateToken` 且检测到 `active` 会话已过 `expiresAt` 时，会在写事务内将该会话更新为 `expired` 并补写、广播 `SessionExpiredEvent`。

*图 2：同账号异端登录顶号原子切换、SSE 关闭与 HTTP 鉴权兜底时序*

```mermaid
sequenceDiagram
  actor DevA as 旧设备 A（持会话 S1）
  actor DevB as 新设备 B
  participant Api as Next.js 路由与身份服务
  participant Db as SQLite WAL 写事务
  participant Hub as SseHub 与事件总线

  DevA->>Hub: 维持 GET /api/events/stream 长连接（会话 S1）
  DevB->>Api: POST /api/auth/login（用户名 alice）
  Api->>Db: BEGIN IMMEDIATE 写事务
  Db->>Db: 递增 users.session_epoch 并切换 active_session_id 为 S2
  Db->>Db: 更新 S1 状态为 evicted 且记录 evicted_by_device 与 domain_events
  Db-->>Api: COMMIT 成功
  Api->>Hub: 提交后发布 SessionEvictedEvent（targetSession = S1）
  Api-->>DevB: 设置 Cookie studio_session（会话 S2）并返回工作区上下文
  Hub-->>DevA: 推送 SSE 事件 session_evicted
  DevA->>DevA: 冻结 SyncOutbox 并展示不可误关顶号弹窗
  alt 旧设备 A 延迟请求先于弹窗生效发出
    DevA->>Api: PUT /api/workspace/state（仍持会话 S1）
    Api-->>DevA: 返回 HTTP 401 SESSION_EVICTED
    DevA->>DevA: 触发同一冻结队列与顶号弹窗流程
  end
  alt 用户点击旧设备弹窗「重新登录」
    DevA->>Api: POST /api/auth/relogin（用户名 alice）
    Api->>Db: 原子新建会话 S3 并使 S2 进入 evicted 状态
    Hub-->>DevB: 向新设备 B 推送 session_evicted 触发反向弹窗
  end
```

### 3.2 全量状态分层同步与个人 API Key 托管（UC-5）

工作区数据按归属粒度切分为账号全局共享态与分支隔离运行态两层，登录或跨端切换设备时由 `GET /api/workspace/bootstrap` 一次合并下发并由前端重建界面现场：

- **账号全局工作区状态（`user_workspace_states`）**：受全局工作区乐观锁 `revision` 保护，持久化 `activeBranch`、Stage 1/2 选中模型与温度参数、Stage 1 与 Stage 2 面板折叠状态（`stage1Collapsed` / `stage2Collapsed`，通过受控属性在 [stage1-panel.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/stage1-panel.tsx) 与 [stage2-panel.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/stage2-panel.tsx) 中双向绑定）、对比面板筛选视角与选中组 `comparisonUi`，以及深浅主题和四档字号（`uiPreferences`）。
- **分支隔离运行态（`user_branch_drafts`）**：以 `(user_id, branch_name)` 联合主键随分支草稿同步持久化 Stage 1 结果与报错、Stage 2 入参锁定标记 `stage2Locked` 与锁定快照 `stage2LockedInputs`、围栏与数据快照同步开关、Skill 匹配状态、Stage 2 运行结果数组 `stage2Runs`、实发 Prompt 与保存提示标记。在当前分支触发 `PUT /api/workspace/state` 时，[workspace-service.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/workspace-sync/application/workspace-service.ts#L177-L215) 校验目标分支存在且当前活跃分支未指向受保护 `main` 写入越界修改，单个请求体限制在 `4 MB` 以内，未入对比集的 `stage2Runs` 原始报文在工作区状态中截断至 `65,536` 字符。
- **个人 6 渠道加密托管与安全边界**：[workspace-service.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/workspace-sync/application/workspace-service.ts#L282-L377) 与 [secret-cipher.ts](file:///home/ubuntu/car-rec-prompt-studio/src/shared/secret-cipher.ts) 使用 `AES-256-GCM`（存储格式 `v1:<iv>:<authTag>:<ciphertext>`）托管个人 Key；所有读取与列表接口只返回 `hasUserKey` 与掩码 `keyMask`。任意渠道只要配置了非空自定义 `baseUrl`，写事务强制校验该账号在同一渠道拥有已保存或本次同步写入的个人 API Key，否则拒绝为 `400 CUSTOM_BASE_URL_REQUIRES_KEY`。前端 [provider-config-sheet.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/provider-config-sheet.tsx#L90-L246) 通过单飞串行保存队列对齐多个输入框连续失焦或增删模型操作，并在检测到浏览器遗留旧版单机 Key 时提供一键加密导入及清理本地明文能力。
- **对比实验组多用户与分支隔离**：[experiment-repository.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/server/experiment-repository.ts) 将 `comparison_groups` 主键从早期内容哈希升级为独立代理键 `id`，并在 `(tenant_id, owner_user_id, branch_name, input_hash)` 建立唯一约束，支持 `mine`（当前用户）、`branch`（当前分支全员）和 `team`（团队全部，包含旧单机 `legacy` 记录）三档视角；重命名与删除在统一 `UnitOfWork` 写事务内校验会话有效性与「创建者本人或主干维护者」权限。
- **客户端出站同步队列（`SyncOutbox`）与水合防误写**：[sync-outbox.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/sync-outbox.ts) 同一时刻仅放行一个保存请求，文本编辑合并进入 600 毫秒防抖计时器，模型切换、推理完成、主题字号和折叠态切换等离散动作立即发送，页面切后台或 `pagehide` 时按 `60 KB` 阈值自适应发起 `keepalive` 请求。每当重设版本号 `resetRevision`（如登录引导、切分支）、主动弃稿取消未发队列 `cancelPending` 或账户被顶冻结 `freeze` 时，队列立即递增内部批次序号并调用 `AbortController.abort()` 取消尚未返回的网络请求，防止旧分支响应在 409 冲突重试时倒灌污染新分支；若遇到网络断开或 `503 DB_BUSY_RETRY` 等可重试故障，队列保留未落库草稿待浏览器恢复 `online` 状态或下次触发发送时自动续传。工作台在状态水合阶段通过引用相等性判定与提交后自动清除水合守卫标志的方式，避免加载完服务端状态后产生多余的空写请求。

*图 3：浏览器工作区同步队列与会话状态流转*

```mermaid
stateDiagram-v2
  [*] --> LoggedOut: 无有效 Cookie studio_session

  LoggedOut --> Hydrating: 登录或刷新页面，拉取 bootstrap 快照

  state "活跃已同步工作区" as ACTIVE {
    Hydrating --> CleanIdle: 状态填充完毕并清除水合守卫，不触发多余保存请求
    CleanIdle --> DebounceQueued: 编辑 Prompt、上下文或 Skill，合并入 600 ms 防抖缓冲
    DebounceQueued --> Sending: 计时到期或点击离散控件、运行测试触发立即保存
    CleanIdle --> Sending: 修改模型、温度、折叠态或主题字号立即触发发送
    Sending --> CleanIdle: 服务端校验 session_id 与 revision 成功，返回新 revision
    Sending --> DebounceQueued: 发送期间继续产生新编辑，完成本轮后立即续发最新缓冲
    Sending --> PendingRetry: 遭遇断网或 503 写忙错误，保留待同步快照等待重连恢复
    PendingRetry --> Sending: 浏览器恢复 online 状态或手动触发立即同步
  }

  ACTIVE --> EvictedFrozen: 收到 SSE session_evicted 或接口返回 HTTP 401 SESSION_EVICTED
  ACTIVE --> LoggedOut: 60 分钟超时失效，或等待队列完成后手动登出
  EvictedFrozen --> LoggedOut: 点击弹窗「登出」清除客户端状态
  EvictedFrozen --> Hydrating: 点击弹窗「重新登录」切换会话后重新拉取工作区
```

### 3.3 纯 UI 类 Git 版本引擎、三方合并与 API 路由（UC-6）

[vcs-service.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/version-control/application/vcs-service.ts) 与 [diff-merge.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/version-control/domain/diff-merge.ts) 基于结构化快照 `WorkspaceAssetSnapshot` 实现全部 Git 语义，由 [git-collab-sheet.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/git-collab-sheet.tsx) 与 [conflict-resolver-dialog.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/conflict-resolver-dialog.tsx) 提供全界面交互：

- **纳管资产边界与只读主干保护**：不可变快照 `vcs_blobs` 按规范化 JSON 的 SHA-256 哈希去重存储，严格纳管 Stage 1 七项输入、Stage 2 三项模板输入与整套 `.md` Skill 文档（单文档上限 `524,288` 字节）。当启用环境变量 `SYNC_MAIN_SKILLS_TO_DISK=true` 时，合入 `main` 提交后会触发异步单写者 [main-skill-disk-mirror.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/version-control/infrastructure/main-skill-disk-mirror.ts) 以随机临时文件名加原子 `rename` 刷新 `data/skills/*.md`。`main` 分支对包括 `main_maintainer` 在内的所有角色设为受保护只读状态，Skill 编辑器 [skill-library-sheet.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/skill-library-sheet.tsx) 在保存或删除 Skill 前会先等待 `SyncOutbox` 提交完未发改动，并用服务端返回的 `branchView` 立即更新分支脏标记与差异清单。
- **分支操作守卫与共享分支并发提交**：分支名在 `2–64` 字符间校验并禁止空格、连续点号或异常斜杠；删除分支仅允许分支创建者或 `main_maintainer` 在目标分支非 `main`、无其他用户停留（`users` 当前活跃分支统计为 0）、无他人未提交草稿且无未闭合并请求时执行。多成员共改同一非 `main` 分支时，`commitBranchDraft` 写事务同时要求当前草稿依赖基线 `draft.baseCommitId === branch.headCommitId` 以及客户端期望头提交 `expectedHeadCommitId === branch.headCommitId`，任一落伍均返回 `409 BRANCH_HEAD_CONFLICT`；界面提供「同步分支最新提交」（`sync-head`）按 `(base = draft.baseCommitId, ours = 本地草稿, theirs = 分支最新头提交)` 做三方合并并刷新 `base_commit_id`，或一键切出新分支保留改动。单项字段与单个 Skill 的撤销恢复同样从 `draft.baseCommitId` 快照读取原值，防止他人已合入分支的提交在局部放弃草稿时被回写或覆盖；全量丢弃草稿前界面会先调用 `SyncOutbox.cancelPending()` 终止待发与尚未返回的保存请求。
- **非支配最近公共祖先（LCA）与三方合并策略**：`findLowestCommonAncestor` 先收集来源端全部祖先集合并广度遍历目标端祖先距离表，再通过祖先可达性过滤掉被更近公共祖先支配的早期节点，确保分支多次 `sync-main` 形成双亲合并节点后再次合入 `main` 时不会回溯到过旧祖先。无论通过「同步 main」、「发起合并请求」或「合入 main」，若分支仍有未提交草稿则返回 `409 DIRTY_DRAFT_REQUIRES_COMMIT` 供前端弹窗一键自动提交或丢弃，且提交/清理动作发生在 `behindCount` 或 `MERGE_CONFLICT` 判断之前，避免提示弹窗循环死锁。合入 `main` 统一采用双亲非快进合并提交，并对主干头指针执行条件匹配 CAS 校验。
- **历史对比、回滚与双形式路由接口**：工作区未提交差异、两提交对比与分支相对 `main` 预览复用统一 Myers 行级对比算法；异步历史列表、提交 Diff 与分支预览均带请求批次号过滤过期响应。接口同时支持扁平路由（`/api/vcs/branch-draft`、`branch-commit`、`branch-sync-head`、`branch-sync-main`、`branch-merge`）与动态路径路由（`/api/vcs/branches/[name]/*`），后者经 `decodeBranchParam` 捕获非法编码返回 `400 INVALID_BRANCH_NAME`；关闭合并请求接口 `PATCH /api/vcs/merge-requests/[id]` 用 Zod 同步兼容 `{ action: "close" }` 与 `{ status: "closed" }`。

### 3.4 分级权限治理与实时离线主干通知（UC-7 至 UC-8）

- **初始管理员与最小权限模型（UC-7）**：[governance-service.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/governance/application/governance-service.ts) 维护 `branch_editor` 与 `main_maintainer` 两档角色。若部署配置了 `INITIAL_MAIN_MAINTAINERS`，命中的用户名在登录时自动确认为 `main_maintainer`；若未配置且系统尚无任何用户，第一位登录者自动晋升为初始 `main_maintainer`。普通编辑者可在 [governance-sheet.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/governance-sheet.tsx) 提交 2–240 字符申请理由（部分唯一索引保证同用户至多 1 条 `pending` 申请）；所有审批、角色调整与合并主干接口均在写事务内重新校验操作者的实时 `users.role` 与 `active_session_id`，且撤销主干权限前强制检查全局 `main_maintainer` 数量大于 1（否则返回 `409 LAST_MAINTAINER_PROTECTED`）。变更结果全部落入 `governance_audit_logs` 并推送 `role_changed` 即时生效。
- **单调通知序号、双游标与 SSE 断线补推（UC-8）**：每次合入 `main` 会在同一写事务末尾依次写入 `notifications`（生成全局严格递增序号 `notifications.seq`）与 `domain_events`（生成事件表自增序号 `domain_events.id`），随后在事务外广播 `main_updated`。在线非合入端收到事件后在工作台顶部展示提醒横幅、递增铃铛未读红点并上报 `POST /api/notifications/ack-live` 仅推进弹窗确认游标 `last_popup_ack_seq`（保留通知栏未读游标 `last_seen_seq` 供后续回看）；若用户当前正在只读浏览 `main` 分支，客户端还会立即重新加载工作区以展现最新主干内容。离线用户或在横幅确认前断网的用户下次登录或重连 SSE 时，通过 `pendingMainUpdates`（条件为 `seq > last_popup_ack_seq` 且操作人非本人）弹出 [main-update-popup-dialog.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/main-update-popup-dialog.tsx)。[sse-hub.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/realtime-notification/infrastructure/sse-hub.ts) 建连与断线重连携带 `Last-Event-ID`（对应 `domain_events.id`）时，在 SQL 层直接按 `(target_user_id IS NULL OR target_user_id = ?)` 与 `(target_session_id IS NULL OR target_session_id = ?)` 过滤补推最多 200 条遗漏事件，仅当未触发分页截断时才把首个 `connected` 帧序号推进到快照上限；断线重试恢复或重连成功后，客户端还会主动同步一次会话角色、通知与合并请求清单以兜底。

---

## 4. 跨用例共享的并发控制、事务边界与前端竞态防护

围绕高并发下避免 SQLite 锁死、跨请求状态倒灌与前端异步覆盖问题，前后端统一遵守以下五项工程约束：

1. **数据库 WAL 短事务与写忙降级映射**：[sqlite-db.ts](file:///home/ubuntu/car-rec-prompt-studio/src/shared/sqlite-db.ts) 初始化时设置 `PRAGMA journal_mode = WAL`、`PRAGMA synchronous = NORMAL`、`PRAGMA busy_timeout = 5000` 与 `PRAGMA foreign_keys = ON`。全部业务仓储通过共享 `SqliteDatabaseManager`（实现 `UnitOfWork`）以 `BEGIN IMMEDIATE` 开启纯同步写事务并拒绝嵌套写事务与 `Promise` 返回；发生 `SQLITE_BUSY` 时统一转换为 HTTP 503 `DB_BUSY_RETRY` 供调用方安全重试。`runMigrations` 在 `BEGIN IMMEDIATE` 事务内二次确认迁移状态，旧库升级函数通过 `try/finally` 确保无论成功或异常均恢复外键检查；本地默认开发密钥 `data/.secret.key` 使用 `{ flag: "wx", mode: 0o600 }` 互斥创建并处理并发 `EEXIST` 读取。
2. **写事务多表加锁序与事件总线提交后隔离**：所有跨表写事务按单向表序加锁落盘（`users` → `user_sessions` → 治理与审计表 → VCS 各表 → `user_branch_drafts` / `user_workspace_states` / `user_provider_secrets` → 对比实验表 → `notifications` / `user_notification_cursors` → `domain_events`）；大模型 90 秒推理、模型列表拉取、Myers Diff 计算与磁盘 Skill 镜像写入全部放在事务边界之外。`EventBus.publish` 在事务提交后放在独立 `try/catch` 内调用，广播异常只打告警日志，不破坏已持久化的状态或通知流水。
3. **变更接口先审 Cookie 与事务内复查会话权限**：凡接收 JSON、表单或动态路由参数的变更接口，均统一先以 `assertHasSessionCookie` 拒绝无凭证请求，在 `await` 读取与校验完请求体后才执行 `requireRequestContext`，并把 `ctx.sessionId` 继续传给领域服务写入事务内复查 `users.active_session_id`（以及治理、主干和对比组的实时角色）。`/api/notifications/ack-*` 接口额外校验可选 `seq` 为非负安全整数，避免非法负数或 `NaN` 引起数据库约束异常。
4. **前端大模型推理与分支加载响应过期丢弃**：[studio-workspace.tsx](file:///home/ubuntu/car-rec-prompt-studio/src/components/studio/studio-workspace.tsx) 在触发 Stage 1/2 大模型推理（最长 90 秒）、Skill 自动匹配、工作区加载 `loadBootstrap` 和对比组列表刷新前均绑定本地自增请求批次号并记录初始分支与用户身份；异步响应返回时只要用户已切换分支、重新登录或发起更新一轮请求，立即丢弃过期结果，避免旧分支模型输出写入新分支草稿。
5. **同一会话多标签页 SSE 连接数上限控制**：[sse-hub.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/realtime-notification/infrastructure/sse-hub.ts#L131-L145) 按 `user_sessions.id` 索引活跃流连接，单会话上限 `4` 条，超出时淘汰最早建立的连接并在请求中止或写入异常时释放心跳定时器。

---

## 5. 环境配置、固定常量与设计基线实现差异

系统可配置环境变量全部集中在容器与加密模块入口，内部协作时序与存储边界常量收敛在 [constants.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/constants.ts) 中；构造期注入的数据库连接、加密器与事件总线实例不作为配置项暴露。

*表 2：服务端环境变量配置与缺省行为*

| 环境变量键 | 作用域 | 缺省默认值与回落逻辑 | 工程与安全约束 |
|---|---|---|---|
| `STUDIO_DB_PATH` | 全服务端仓储 | `data/studio.db` | 指定单文件 SQLite 路径，自动化测试与独立环境冒烟通过该变量隔离正式数据 |
| `APP_SECRET_KEY` | 凭据加解密模块 | 非生产环境缺失时以原子排他方式创建并写入 `data/.secret.key`（权限 `0600`） | 至少 16 字符（自动生成时为 64 位十六进制串）；`NODE_ENV=production` 缺失则加解密接口返回 `500 CIPHER_UNAVAILABLE` |
| `INITIAL_MAIN_MAINTAINERS` | 身份引导与权限 | 空字符串（缺省时首位登录用户自动成为初始 `main_maintainer`） | 逗号分隔用户名列表，忽略大小写匹配 `username_key` 自动授权 |
| `SESSION_IDLE_TIMEOUT_SECONDS` | 身份会话模块 | `3600`（60 分钟） | 非正数或未配置时回落默认 `3600`；客户端自动据此调整节流心跳周期 |
| `COOKIE_SECURE` | Cookie 下发守卫 | `false` | 设成 `"true"` 时为 `studio_session` Cookie 附加 `; Secure` 属性 |
| `SYNC_MAIN_SKILLS_TO_DISK` | 主干 Skill 磁盘镜像 | `false` | 仅设为 `"true"` 时在每次合入 `main` 后以异步单写者同步刷新 `data/skills/*.md` |

*表 3：服务端与前端协作内部固定常量*

| 内部常量或参数 | 固定值 | 定义位置 | 作用说明 |
|---|---|---|---|
| `LLM_REQUEST_TIMEOUT_MS` | `90_000` | [constants.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/constants.ts#L3) | 单次 Stage 1/2 大模型外部请求超时上限（90 秒） |
| `WORKSPACE_AUTOSAVE_DEBOUNCE_MS` | `600` | [constants.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/constants.ts#L11) | 文本及配置连续输入停顿后的防抖自动保存延迟 |
| `ACTIVITY_HEARTBEAT_INTERVAL_MS` | `60_000` | [constants.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/constants.ts#L12) | 正常 1 小时窗口下客户端上报活动续期的最长节流间隔（短超时环境向下自适应） |
| `SESSION_SWEEP_INTERVAL_MS` | `60_000` | [constants.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/constants.ts#L13) | 服务端定时扫描并失效过期活跃会话的轮询周期 |
| `SSE_HEARTBEAT_INTERVAL_MS` | `25_000` | [constants.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/constants.ts#L14) | SSE 长连接发送 `: ping\n\n` 注释帧保持代理不断链的周期 |
| `MAX_SSE_CONNECTIONS_PER_SESSION` | `4` | [constants.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/constants.ts#L15) | 同一个会话最多同时保持的浏览器 SSE 连接数 |
| `MAX_WORKSPACE_STATE_BYTES` | `4_194_304` | [constants.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/constants.ts#L16) | `PUT /api/workspace/state` 单次同步载荷 UTF-8 字节上限（4 MB） |
| `LIVE_RAW_RESPONSE_CACHE_CHARS` | `65_536` | [constants.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/constants.ts#L17) | 未保存进对比集的 Stage 2 运行原始报文缓存截断字符数 |
| `LOGOUT_FLUSH_TIMEOUT_MS` | `3_000` | [constants.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/constants.ts#L18) | 手动登出前等待 `SyncOutbox` 清空未发改动的最长毫秒数 |
| `SQLITE_BUSY_TIMEOUT_MS` | `5_000` | [constants.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/constants.ts#L19) | SQLite `busy_timeout` 等待锁超时毫秒数 |
| `MAX_SKILL_FILE_BYTES` | `524_288` | [constants.ts](file:///home/ubuntu/car-rec-prompt-studio/src/lib/constants.ts#L7) | 单个 `.md` Skill 文档上传与编辑体积上限（512 KB） |
| SSE 断线补推上限 | `200` | [sqlite-notification-repository.ts](file:///home/ubuntu/car-rec-prompt-studio/src/modules/realtime-notification/infrastructure/sqlite-notification-repository.ts#L154) | 单次带 `Last-Event-ID` 重连时按用户与会话过滤查询的最大补推事件条数 |

围绕全量事件补推、新用户原子初始化、短超时测试兼容与多段分支名支持，现行实现相对基线设计文档细化了四处契约（*表 4*）。

*表 4：相对基线设计文档（2026-12-01）的实现细化与接口差异*

| 涉及能力 | 基线设计文档描述 | 当前源码实际实现 | 工程原因 |
|---|---|---|---|
| SSE `Last-Event-ID` 语义 | 说明对应通知递增序号 `notifications.seq` | `SseServerEvent.id` 与 `Last-Event-ID` 对应事件日志主键 `domain_events.id` | 断线补推除 `main_updated` 外还需精确覆盖 `session_evicted`、`session_expired`、`role_changed` 与 `mr_updated` 等全量领域事件 |
| 异端事件驱动与用户初始化 | 多模块各自订阅 `UserLoggedInEvent` | `IdentityService.login` 通过注入 `onUserProvisionInTx` 回调在同一写事务内完成初始分支、工作区与游标创建 | 保证首位用户或新用户的起始环境、起始分支与游标在单次 `BEGIN IMMEDIATE` 内全部到位，不拆分成跨事务半状态 |
| `/api/auth/session` 被动检查与客户端自适应心跳 | 客户端按固定 60 秒节流上报心跳 | `/api/auth/session` 与 `/api/workspace/bootstrap` 下发实际 `idleTimeoutSeconds` 与 `expiresAt`，前端动态按三分之一超时上限（下限 5 秒）节流心跳过期时间 | 兼容将 `SESSION_IDLE_TIMEOUT_SECONDS` 调小用于验证的测试环境，防止未满 60 秒即提前过期 |
| VCS 接口形态与合并请求关闭字段 | 仅列出 `/api/vcs/branches/[name]/*` RESTful 路径及基础开关字段 | 同时暴露扁平 `/api/vcs/branch-*` 与动态路径 `/api/vcs/branches/[name]/*`；`PATCH /api/vcs/merge-requests/[id]` 同时兼容 `action: "close"` 与 `status: "closed"` | 避免分支名含多段斜杠时路径转发差异，同时保持外部 RESTful 语义与前端组件调用统一 |

---

## 6. 异常场景与失败降级恢复策略

系统各接口采用 `{ ok: false, errorCode, message, detail?, data? }` 统一错误返回体，前端按可恢复路径归并处理（*表 5*）。

*表 5：典型故障分类与前后端降级恢复策略*

| 故障分类 | 触发条件与典型错误码 | 服务端保护动作 | 前端降级与用户恢复路径 |
|---|---|---|---|
| 会话失效、异端顶号或空闲超时 | 无效 Cookie `401 AUTH_REQUIRED`、被异端顶替 `401 SESSION_EVICTED`、超时 `401 SESSION_EXPIRED` | 拒绝读写与同步修改（包括事务内复查 `active_session_id`），超时场景补写事件并清理 `active_session_id` | 立即冻结 `SyncOutbox` 防止旧端覆写；顶号弹出不可误关弹窗提供「登出 / 重新登录」，失效或超时清理本地现场并退回登录页提示 |
| 网络闪断、写锁繁忙与大载荷阻断 | 网络异常、写入争用超时 `503 DB_BUSY_RETRY`、工作区超限 `413 PAYLOAD_TOO_LARGE`、工作区版本号冲突 `409 WORKSPACE_REVISION_CONFLICT` | 事务未提交回滚保护现场；版本冲突随错下发服务端最新 `currentRevision` | 对 409 自动同步 `currentRevision` 重试一次；对断网、503 或 5xx 保留待发送草稿并在 `online` 恢复后自动续传；非可重试 4xx 错误停止空转并展示顶栏提示 |
| 分支头指针并发冲突与三方内容冲突 | 同分支或主干头提交已前进 `409 BRANCH_HEAD_CONFLICT`、含未提交草稿 `409 DIRTY_DRAFT_REQUIRES_COMMIT`、合并内容冲突 `409 MERGE_CONFLICT` | 拒绝不安全指针前进或残缺写入，返回冲突资产与 `Base`/`Ours`/`Theirs` 三方内容 | 引导在协作抽屉点击「同步分支最新提交」或「切出新分支」；有脏草稿时提供「一键提交并继续」或「丢弃后继续」；存在三方冲突时弹出三栏冲突解决器 |
| 权限越界、末位维护者与受保护主干写入 | 普通编辑者调用合入或审批 `403 FORBIDDEN_MAIN_ROLE`、写 `main` 返回 `403 PROTECTED_BRANCH`、撤销唯一维护者 `409 LAST_MAINTAINER_PROTECTED` | 写事务内重查用户角色与维护者总数，保持原子拒绝并保留合法状态 | 弹出可读提示，并结合 SSE `role_changed` 或下次刷新同步最新角色徽标与操作权限 |
| 接口输入校验失败或个人密钥配置异常 | 非法用户名或分支名 `400 VALIDATION_ERROR`/`INVALID_BRANCH_NAME`、无个人 Key 配自定义 Base URL `400 CUSTOM_BASE_URL_REQUIRES_KEY`、主密钥缺失 `500 CIPHER_UNAVAILABLE` | 在解析阶段或事务前直接拒收，严禁泄漏服务端 `.env` 密钥或密文细节 | 在对应表单内联标红报错，密钥异常引导重新录入个人 API Key 覆盖 |

---

## 7. 设计取舍与已知限制

1. **单机 SQLite 串行写入与进程内事件总线的横向扩展边界**：系统当前将全部 15 张业务与版本表放在单文件 `SQLite`（WAL + `BEGIN IMMEDIATE`），并用同进程内存 `InMemoryEventBus` 推送 SSE，从而实现单命令启动与零外部中间件运维。其代价是所有写事务严格串行排队，且无法直接部署多实例无状态负载均衡；突破几十人并发写瓶颈或横向扩容时，需基于已有端口接口替换 PostgreSQL 与 Redis Pub/Sub 适配器。
2. **Next.js 动态路由层对未双重编码畸形 URI 的前置处理限制**：API 路由处理器内部已使用 `decodeBranchParam` 等异常捕获逻辑将诸如 `%25E0%25A4%25A` 的非法二次解码拦为结构化 JSON `400 INVALID_BRANCH_NAME`。但在实际生产运行环境（`next start`）中，若调用方直接在 URL 路径发送单层非法百分号序列（如 `/api/vcs/branches/%E0%A4%A/commit`），Next.js 框架自身的 HTTP 路由解析器会在进入业务 route 之前先行抛出错误并返回纯文本 `HTTP 500 Internal Server Error`。
3. **无密码用户名互信模式与主密钥托管责任**：依 UC-1 约定仅凭用户名直接登录，且同账号可跨设备接续并复用服务端加密保管的个人 API Key。虽然界面与接口永不回传解密后的 Key 原文，但任何知晓同事用户名的内网成员均可顶号切入其工作区并借其托管 Key 发起模型调用；同时部署方必须妥善备份 `APP_SECRET_KEY`（或本地 `data/.secret.key`），主密钥丢失将导致历史个人 Key 密文全部不可解密。
4. **未保存对比组的长原始报文在跨端缓存中的 64 KB 截断与同分支无实时光标协同**：为保证工作区每次增量保存小于 `4 MB` 载荷上限，未保存到正式对比集的 `stage2Runs[].rawResponse` 在工作区状态同步缓存中最多保留前 `65,536` 字符（完整报文仅在点击「保存到对比集」进入 `experiment_runs` 表时无损留存）。此外，系统遵循一人一开发分支协作模型，同一条公共开发分支不提供毫秒级多人在线协同光标编辑，并发修改仅在提交时触发三方对齐。
5. **两套 VCS 路由形态并存的维护成本**：为兼顾表单友好的扁平 `/api/vcs/branch-*` 与规范 RESTful `/api/vcs/branches/[name]/*` 调用，两套路由同时并存并共用同一组处理函数；`tests/api-collab-routes.test.ts` 当前覆盖核心协同与代表性异常路径，后续新增或调整分支接口边界需在两套入口同步对齐。

---

## 8. 当前自动化测试与运行验证覆盖

截至最新提交 `f0e7a29`，当前代码库在 TypeScript 静态类型检查、Vitest 自动化测试、Next.js 生产构建及独立进程冒烟验证中的实测结果如下：

- **静态类型检查**：执行 `pnpm typecheck`（`tsc --noEmit`）通过，无类型错误。
- **自动化测试套件**：执行 `pnpm test`（`vitest run`）全部通过，共 **17 个测试文件、65 个测试用例**，涵盖：
  - 协同核心域与回归测试：[identity-session.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/identity-session.test.ts)（4 用例，含顶号递增纪元、被动请求不续期、60 分钟过期发事件）、[workspace-sync.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/workspace-sync.test.ts)（5 用例，含全局与分支状态隔离、加密往返与自定义 Base URL 强校验）、[version-control.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/version-control.test.ts)（5 用例，含非支配 LCA 三方合并、共享分支草稿基线/冲突检查、`sync-main` 脏草稿防卡死、单字段基于基线还原）、[governance.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/governance.test.ts)（2 用例，含末位维护者保护与升级审批）、[realtime-notification.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/realtime-notification.test.ts)（2 用例，含双游标与 SQL 层按用户过滤 `domain_events` 断线补推）、[sync-outbox.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/sync-outbox.test.ts)（5 用例，含防抖合并、登出前同步写回、批次失效取消旧请求、网络报错保留未发载荷）。
  - 接口集成与基础设施测试：[api-collab-routes.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/api-collab-routes.test.ts)（2 用例）、[workspace-integration.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/workspace-integration.test.ts)（1 用例）、[shared-infra.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/shared-infra.test.ts)（5 用例，含双连接真实 `SQLITE_BUSY` 映射 `503 DB_BUSY_RETRY`）及 [experiment-repository.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/experiment-repository.test.ts)（3 用例）。
  - 既有 Prompt 引擎与组件纯函数测试：[llm-gateway.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/llm-gateway.test.ts)（10）、[json-parser.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/json-parser.test.ts)（5）、[prompt-engine.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/prompt-engine.test.ts)（4）、[token-usage.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/token-usage.test.ts)（4）、[skill-repository.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/skill-repository.test.ts)（3）、[collab-ui-helpers.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/collab-ui-helpers.test.ts)（3）、[code-editor-theme.test.ts](file:///home/ubuntu/car-rec-prompt-studio/tests/code-editor-theme.test.ts)（2）。
- **生产构建与隔离冒烟测试**：执行 `pnpm build` 成功产出全量页面与路由；使用 `STUDIO_DB_PATH` 隔离库启动 `next start` 完成端到端冒烟，实测登录、工作区加载、`PUT /api/workspace/state` 版本推进、`POST /api/notifications/ack-live` 非法 `seq: -1` 返回 `400`、`POST /api/vcs/branches/%25E0%25A4%25A/commit` 返回 `400 INVALID_BRANCH_NAME`，以及 SSE 建连后调用 `POST /api/auth/logout` 主动关闭 SSE 流均符合预期。
