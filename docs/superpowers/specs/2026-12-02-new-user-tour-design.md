# 新用户引导（New User Tour）设计说明

## 目标与定位
为 `车载推荐 Prompt Studio` 增加一套零外部依赖、面向新上手用户的交互式 Spotlight 引导（Tour），在约 2 分钟内用通俗易懂的语言带用户走通全工作台核心功能，并支持随时跳过、目录跳转以及从顶部工具栏一键重开。

## 引导结构（4 个章节 · 13 个步骤）

1. **第一章：快速认识（`welcome`）**
   - `welcome`（居中卡片）：说明工作台用途、三段式流程（Stage 1 场景识别 → Stage 2 策略生成 → 横向对比 & 分支协作），以及「个人草稿分支安全试错」机制。
2. **第二章：前置准备（`setup`）**
   - `providers`（`[data-tour="topbar-providers"]`）：`模型与Key` 配置（加密同步个人账号，无可用模型时给出实时提醒）。
   - `skills`（`[data-tour="topbar-skills"]`）：`Skill库` 概念说明（各用车场景的专属话术与规则 `.md` 文档）。
   - `reset-default`（`[data-tour="topbar-reset"]`）：`载入默认` 安全兜底（恢复内置新能源晚高峰样例，保留已上传 Skill 与对比记录）。
3. **第三章：三步核心调优（`pipeline`）**
   - `stage1-inputs`（`[data-tour="stage1-inputs"]`，自动展开折叠面板）：左侧 Prompt 模板与 `{{变量}}` 插入，右侧围栏/快照/知识库/候选集与输出格式规范。
   - `stage1-run`（`[data-tour="stage1-actions"]`）：模型选择、`T=` 温度参数通俗解释、`完整 Prompt` 预览与 `运行 Stage 1`。
   - `stage2-bridge`（`[data-tour="stage2-bridge"]`，自动展开折叠面板）：Stage 1 自动承接与同名 Skill 自动匹配 / 兜底 / 裸跑。
   - `stage2-run`（`[data-tour="stage2-header"]`）：`锁定入参`、`单模型 / 多模型并行`、`运行 Stage 2`、车机卡片预览与 `保存对比`。
   - `comparison`（`[data-tour="comparison-panel"]`）：按输入自动分组、范围筛选（我的/当前分支/全部团队）、表格/卡片视图、重命名与 CSV/JSON 导出。
4. **第四章：团队协作与设置（`collab`）**
   - `git-branch`（`[data-tour="topbar-branch"]`）：用「个人专属草稿本」类比解释个人分支、云端自动保存、差异查看、提交快照、同步 `main` 与 MR。
   - `notifications`（`[data-tour="topbar-notifications"]`）：主干更新实时红点提醒与离线变动汇总。
   - `prefs-governance`（`[data-tour="topbar-prefs-governance"]`）：字号（4 档）、明暗主题（云端同步）与成员权限盾牌。
   - `complete`（`[data-tour="topbar-tour"]`）：指向顶部「新手引导」重开按钮，并展示实时「上手前 3 步检查清单」（就绪模型数、当前分支状态与一键跳转 CTA）。

## 持久化与防冲突策略
- 在 `GlobalWorkspaceStatePayload` 顶层新增 `onboardingTour?: OnboardingTourState`（`{ version, status, updatedAt }`），通过现有 `SyncOutbox` 与 `PUT /api/workspace/state` 存入 SQLite `workspace_states.state_json`，**不改动** `uiPreferences` 结构。
- 客户端同步镜像至 `localStorage`（`car_rec_onboarding_tour_v1:${userId}`）作即时兜底，加载时按版本号与完成状态合并（`completed > dismissed > pending`）。
- 仅在 `status === "pending"`（或版本升级）且无高优先级阻断弹窗（会话被顶、离线主干更新弹窗、冲突解决弹窗、各侧边抽屉）时自动弹出。
- 已完成版本下点击「跳过/关闭」或按 `Esc` 重看退出时，不降级 `completed` 状态。

## 交互与无障碍规范
- 全屏 SVG Mask 遮罩（`z-[60]`）+ 对话框卡片（`z-[61]`，`role="dialog"`、`aria-modal="true"`）。
- 始终提供 `跳过引导` / `×` / `Esc` 退出，支持 `ArrowLeft` / `ArrowRight` 切换步骤、`Tab` / `Shift+Tab` 焦点陷阱、关闭后焦点回退到触发按钮，以及 `aria-live="polite"` 步骤播报。
- 适配明暗主题、`prefers-reduced-motion: reduce` 与 4 档字号，卡片采用弹性高度布局确保底部操作按钮永不被裁剪。

## 验收标准
- `pnpm test`、`pnpm typecheck`、`pnpm build` 全部通过且无回归。
- 真实浏览器全流程走查 13 步引导、目录跳转、明暗主题切换、重开、`Esc` 退出及刷新不重复自动弹出，无控制台报错与遮挡错位。
