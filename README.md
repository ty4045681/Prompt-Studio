# 车载推荐 Prompt Studio

面向新能源智能座舱「主动推荐服务」的二阶段 Prompt 调优、多模型并行评测与团队版本协作工作台。

## 核心能力

- **两阶段调优流水线**：Stage 1 综合电子围栏、车况数据快照、官方标准知识库与决策域候选集完成场景与决策域识别；Stage 2 自动承接结果并按决策域匹配同名 Skill 规范文档（`.md`），生成车机中控卡片、操作按钮与语音播报，支持实时模拟预览与最多 `4` 个模型并发运行。
- **多模型横向对比与导出**：按 7 项 Stage 2 入参的 SHA-256 指纹自动归组保存结果，支持「我的对比 / 当前分支 / 全部团队」三视角与表格/并排卡片视图切换，并支持导出 CSV（含推理 Token 拆分）与结构化 JSON 实验包。
- **团队版本协作与权限治理**：内置受保护 `main` 主干基线、个人开发分支（`work/<用户名>`）、600ms 草稿自动云端保存、Myers 逐行 Diff、三方合并冲突解决、MR 合并请求与 SSE 主干更新实时通知，支持 `branch_editor` 与 `main_maintainer` 分级治理。
- **个人密钥安全托管**：支持 OpenRouter、OpenAI、DeepSeek、通义千问（百炼）、豆包（火山方舟）、Google Gemini 共 6 家 OpenAI 兼容服务商，个人 API Key 使用 AES-256-GCM 加密托管与掩码只写保护。
- **使用手册与站内微帮助**：仓库内置单一事实源手册 [docs/user-manual.md](docs/user-manual.md)，并在站内提供免登录阅读页 [`/guide`](/guide)（支持目录追踪、关键词实时检索、章节锚点复制、4 档字号与主题同步以及打印导出 PDF）。

## 运行环境要求

- **Node.js**：`>= 24`（服务端持久化依赖 Node.js 内置 `node:sqlite` 模块）
- **包管理器**：`pnpm`

## 本地开发与启动

### 1. 安装依赖

```bash
pnpm install
```

### 2. 配置环境变量

复制 `.env.example` 为 `.env`，按需配置以下变量（本地开发也可先留空 Key，启动后直接在界面右上角「模型与 Key」中填写个人 API Key）：

```bash
cp .env.example .env
```

常用配置项（完整清单见 [`.env.example`](.env.example)）：

| 变量名 | 说明 | 默认值 |
|---|---|---|
| `APP_SECRET_KEY` | 个人 API Key 服务端 AES-256-GCM 加密主密钥（至少 16 位） | 本地开发未配置时自动生成至 `data/.secret.key` |
| `INITIAL_MAIN_MAINTAINERS` | 初始主干维护者用户名列表（逗号分隔，忽略大小写） | 留空时首位登录用户自动成为主干维护者 |
| `SESSION_IDLE_TIMEOUT_SECONDS` | 无操作自动登出时长（秒） | `3600`（60 分钟） |
| `COOKIE_SECURE` | 是否要求 HTTPS Cookie（公网 HTTPS 部署请设 `true`） | `false` |
| `SYNC_MAIN_SKILLS_TO_DISK` | 每次 `main` 更新后是否同步镜像 Skill 至 `data/skills/` | `false` |
| `*_API_KEY` / `*_BASE_URL` | OpenRouter / OpenAI / DeepSeek / 通义千问 / 豆包 / Gemini 服务端默认渠道配置 | 见 `.env.example` |

### 3. 启动与校验命令

```bash
# 启动本地开发服务器（默认 http://localhost:3000）
pnpm dev

# TypeScript 静态类型检查
pnpm typecheck

# 运行 Vitest 单元测试套件
pnpm test

# 执行生产构建并启动生产服务
pnpm build
pnpm start
```

## 使用手册与文档

- **手册单一源文件**：[docs/user-manual.md](docs/user-manual.md)
- **站内免登录手册页**：启动服务后访问 `/guide`（常见问题直达 `/guide#faq`）
