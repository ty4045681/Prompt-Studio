# Changelog

所有对 **车载推荐 Prompt Studio** 的重要改动均记录在此文件。

## [0.2.0] - 2026-11-30

### 新增
- **服务端可用模型自动发现**：
  - 新增 `POST /api/providers/models` 接口与 `fetchProviderModels` 网关能力，调用各渠道 OpenAI 兼容 `/models` 端点拉取可用模型列表，并严格复用自定义 Base URL 密钥隔离边界与脱敏错误处理。
  - 页面初始化时为已就绪渠道后台自动拉取模型列表；在「模型与 API Key 配置」抽屉修改并离开凭据输入框时自动刷新，同时提供单渠道「获取模型」与顶部「全部刷新」按钮。
- **Token 构成可视化与公式展示**：
  - 扩展 `TokenUsage` 统计解析（`prompt_tokens`、`reasoning_tokens`、`output_tokens`、`cached_tokens`、`total_tokens`），兼容推理 Token 内含于 `completion_tokens` 与独立计数两种上游返回口径。
  - 新增 `TokenUsageDisplay` 组件：行内展示总量、比例分段条与色点微公式；点击弹出可视化公式卡片（`输入 + 推理 + 输出 = 总计`）、比例条、分项占比明细与口径推导说明。
  - 对比集 CSV 导出新增 `输入Tokens`、`推理Tokens`、`输出Tokens`、`总Tokens` 四列明细。
- **全局界面与编辑器字号调节**：
  - 顶部工具栏新增字号调节器（`紧凑 13px` / `标准 14px` / `舒适 16px` / `大号 18px` 四档及 `A-` / `A+` 步进），持久化至 `localStorage`（含首屏防闪烁脚本），并与 CodeMirror 6 行号及编辑器字号联动重测。

### 优化
- **模型与 API 配置及选型体验**：
  - 将 `OpenRouter` 调整至渠道列表与配置抽屉第一位，并更新 `.env.example` 与默认选中模型。
  - 清理过度解释文案（如去掉「（如火山方舟 ep-xxx 或 OpenRouter 模型）」「（修改即时重新匹配同名 Skill）」等补充说明）。
  - 将 Stage 1 / Stage 2 单模型与多模型选择器升级为支持关键字检索与默认 16 项折叠展开的下拉面板，避免接入海量服务端模型后难以定位；配置抽屉内增加可筛选、可折叠的「服务端可用模型」区域，并支持直接点击模型胶囊一键添加或移除（`+` / `✓`）到本地已选模型列表。
- **Stage 1 / Stage 2 输入输出阅读分区**：
  - 为 Stage 1 与 Stage 2 增加明确的「输入」顶栏、双栏编辑器桌面端竖向分隔线，以及通栏带色边界的「输出区」浅底分区（`border-t-2` + 方向标识 + 状态徽标），一眼区分输入与输出。
- **快照、原始响应与完整 Prompt 弹窗滚动体验**：
  - 重构 `RawResponseDialog` 与 `PromptPreviewDialog` 为视口限高（`max-h-[88vh]`）的纵向弹性布局，顶部标题与 Tab 操作栏固定，正文区域支持顺畅上下滑动查看完整 JSON 响应与完整 System/User Prompt，并补充字符数、行数统计及分区域复制按钮。

### 修复
- 修复 `ScrollArea` 在 `max-h-*` 容器下内部 `Viewport` 无法正确触发纵向滚动的问题（补充 `max-h-[inherit]`）。
- 修复 `CodeEditor`（CodeMirror 6）未显式传入 `theme` 导致深色模式下被 `@uiw/react-codemirror` 默认浅色主题（`#fff`）和 `defaultHighlightStyle` 覆盖的问题，完善深浅双色语法高亮、光标、匹配括号、占位符与搜索面板样式，确保跟随页面「浅色 / 深色 / 跟随系统」实时切换。

### 移除
- 移除全部 6 家模型渠道中已过时且不可删除的代码写死默认模型配置（`presetModels` 及初始硬编码模型 ID），模型列表完全由服务端 `/api/providers/models` 自动获取与用户可删除的自定义模型构成。

---

## [0.1.0] - 2026-11-30

### 新增
- 初始化车载推荐服务二阶段 Prompt 调优工作台，支持 Stage 1 场景与决策域识别、同名 `.md` Skill 文档自动匹配与管理、Stage 2 入参锁定与多模型并行对比、SQLite 本地实验持久化及 CSV / PromptBundle JSON 导出。
