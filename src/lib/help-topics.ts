export const GUIDE_ROUTE_PATH = "/guide" as const;

export const TOPBAR_FAQ_ANCHOR_ID = "faq" as const;

export type HelpTopicId =
  | "stage1-variables"
  | "stage1-params"
  | "stage2-skill-matching"
  | "stage2-controls"
  | "comparison-overview"
  | "providers-config"
  | "skills-library"
  | "git-collab-overview"
  | "git-conflicts-resolve"
  | "governance-roles";

export interface HelpTopicDefinition {
  id: HelpTopicId;
  title: string;
  summary: string;
  bullets: string[];
  anchorId: string;
}

const HELP_TOPIC_ORDER: readonly HelpTopicId[] = [
  "stage1-variables",
  "stage1-params",
  "stage2-skill-matching",
  "stage2-controls",
  "comparison-overview",
  "providers-config",
  "skills-library",
  "git-collab-overview",
  "git-conflicts-resolve",
  "governance-roles",
];

export const HELP_TOPICS: Record<HelpTopicId, HelpTopicDefinition> = {
  "stage1-variables": {
    id: "stage1-variables",
    title: "Stage 1 变量与上下文输入",
    summary:
      "左侧写 System / User Prompt 模板，右侧准备围栏、车况、知识库和候选域；AI 会结合两边判断当前最需要触发的场景与决策域。",
    bullets: [
      "支持 5 个占位符：{{fence_data}}、{{data_snapshot}}、{{knowledge_base}}、{{candidate_domains}} 与 {{output_schema}}。",
      "点击上方变量胶囊，可将占位符直接插入到当前光标所在的 System 或 User Prompt 编辑器中。",
      "没写进模板但右侧内容非空的字段会标记「自动附带」，发送时自动按标题追加到 User Message 末尾。",
    ],
    anchorId: "stage1-variables",
  },
  "stage1-params": {
    id: "stage1-params",
    title: "模型选型、调用参数与完整 Prompt",
    summary:
      "Stage 1 推荐选择响应快、JSON 遵循稳定的单模型；运行前建议点「完整 Prompt」核对变量替换是否符合预期。",
    bullets: [
      "支持 Temperature（0–2，默认 0.2）、推理强度以及高级区 Top P、Max Tokens、Presence/Frequency Penalty、Seed 共 7 项参数；留空即不发送，跟随模型默认。",
      "模型下拉仅列出在右上角「模型与 Key」中已加入白名单的模型；点击「完整 Prompt」可提前核对替换后的 System / User 全文。",
      "运行后点击结果中的 Token 构成条，可展开查看输入、推理（含隐含推理）、输出与缓存命中明细。",
    ],
    anchorId: "stage1-params",
  },
  "stage2-skill-matching": {
    id: "stage2-skill-matching",
    title: "Stage 1 承接与同名 Skill 匹配",
    summary:
      "Stage 1 完成后会自动把推荐场景与决策域带入 Stage 2，并按决策域名称在当前分支 Skill 库中匹配同名 .md 文档。",
    bullets: [
      "亮起绿色徽标表示已精准命中同名 Skill，点击徽标即可打开 Skill 库查看或调整规则。",
      "若缺少同名文档，可在状态条旁直接上传 .md、选择一份兜底文档，或点「无 Skill 运行」做裸跑对比。",
      "在下方「Stage 1 结果」页签中也可以临时微调承接的场景、决策域和思考过程（未锁定时生效）。",
    ],
    anchorId: "skills-matching",
  },
  "stage2-controls": {
    id: "stage2-controls",
    title: "锁定入参、同步开关与并行对比",
    summary:
      "Stage 2 负责生成车机推荐卡片、操作按钮与语音播报，支持多模型同题并行作答和车机效果实时预览。",
    bullets: [
      "打开「锁定入参」可冻住 Stage 1 结论、Skill、围栏、快照和 Stage 2 模板，防止对比多槽位模型或参数时误改变量。",
      "围栏数据与真实数据快照默认开启「同步 Stage 1」；关闭开关后可单独在 Stage 2 修改局部数据。",
      "切换「多模型并行」可配置最多 4 个独立槽位，支持不同模型或同模型多组参数并发对比（单次超时 90 秒），支持复制槽位、同步参数到全部与按槽位重试。",
    ],
    anchorId: "stage2",
  },
  "comparison-overview": {
    id: "comparison-overview",
    title: "多模型横向对比与数据导出",
    summary:
      "在 Stage 2 点击「保存到对比集」后，系统会对 7 项 Stage 2 入参计算 SHA-256 指纹，把同题模型结果自动归入同一组。",
    bullets: [
      "支持在「我的对比 / 当前分支 / 全部团队」三种视角和「表格对照 / 并排卡片」两种视图间切换。",
      "只有对比组创建者本人或主干维护者（main_maintainer）可以重命名对比组或删除单条运行记录。",
      "支持导出含推理 Token 在内的 CSV 报表，以及包含完整 Prompt 与运行记录的 JSON 实验包。",
    ],
    anchorId: "comparison",
  },
  "providers-config": {
    id: "providers-config",
    title: "模型服务商与密钥安全托管",
    summary:
      "按顺序支持 OpenRouter、OpenAI、DeepSeek、通义千问（百炼）、豆包（火山方舟）与 Google Gemini 共 6 家 OpenAI 兼容渠道。",
    bullets: [
      "个人 API Key 在服务端采用 AES-256-GCM 加密托管并脱敏掩码显示（只写不回传明文），换设备登录自动同步。",
      "填写自定义 Base URL 时必须同时填写或保留个人 API Key，禁止借用服务端 .env 默认密钥。",
      "拉取 /models（15 秒超时）仅作为候选池，需点选、「添加筛选结果」（≤30 个）或手动加入已选白名单才会在主页下拉中显示；支持「清空已选」与导入旧版单机 Key。",
    ],
    anchorId: "providers",
  },
  "skills-library": {
    id: "skills-library",
    title: "Skill 文档库与分支资产隔离",
    summary:
      "Skill 文档是面向具体决策域的 .md 规范手册，用来约束 Stage 2 的可选工具、卡片字数、播报口吻和提醒等级矩阵。",
    bullets: [
      "仅支持 .md 格式，单文件上限 512 KB；支持批量拖拽上传、同名覆盖确认、在线编辑、新建与下载。",
      "所有 Skill 的新建、修改与删除仅保存在当前工作分支草稿中，不同分支互不干扰。",
      "切换到只读的 main 主干分支时仅可浏览与下载，需切出个人开发分支才能编辑。",
    ],
    anchorId: "skills",
  },
  "git-collab-overview": {
    id: "git-collab-overview",
    title: "分支管理、草稿保存与合并请求",
    summary:
      "个人分支中的编辑会在停止输入 600ms 后自动云端保存为草稿；满意后可查看 Myers 逐行 Diff 并正式提交或向 main 发起 MR。",
    bullets: [
      "受保护的 main 主干只读不可直接修改；每位新成员登录会自动获得 work/<用户名> 个人开发分支。",
      "若队友在同分支提交了新版本，可点击「同步分支最新提交」拉取或将当前草稿切出为新分支。",
      "在「合并请求」页签可关联对比实验组作为效果验证证据，由主干维护者审阅差异并审批合入 main。",
    ],
    anchorId: "git-collab",
  },
  "git-conflicts-resolve": {
    id: "git-conflicts-resolve",
    title: "三方合并冲突解决步骤",
    summary:
      "执行「从 main 同步最新」或「拉取分支最新提交」时，若同一字段或 Skill 双方均有改动，会弹出三方对比工作台逐项处理。",
    bullets: [
      "左侧列出全部冲突项，中间依次对照「共同祖先（Base）」「当前分支（Ours）」与「目标版本（Theirs）」。",
      "逐项选择「采用当前分支」「采用目标版本」，或点「手动融合」在编辑器内改好，全部标绿后才可提交。",
      "若确认时遇到分支头被抢先更新的并发冲突，可刷新重同步或在「当前改动」将草稿切出救援分支。",
    ],
    anchorId: "git-conflicts",
  },
  "governance-roles": {
    id: "governance-roles",
    title: "主干通知与角色权限治理",
    summary:
      "主干 main 有新合入时，在线成员通过右上角铃铛实时获知，离线成员重登时会收到更新汇总弹窗。",
    bullets: [
      "团队角色分为「分支编辑（branch_editor）」和「主干维护（main_maintainer）」，仅后者可合入或审批 main。",
      "分支编辑者可填写 2–240 字符理由提交升级申请，由主干维护者在抽屉内批准或直接授权。",
      "系统启用末位维护者保护：至少保留 1 名主干维护者，仅剩 1 人时不可自行降级。",
    ],
    anchorId: "notifications-governance",
  },
};

/**
 * Builds an in-app `/guide` URL, optionally targeting a normalized manual section anchor.
 */
export function getGuideHref(anchorId?: string): string {
  const normalized = (anchorId ?? "").trim().replace(/^#+/, "");
  if (!normalized) {
    return GUIDE_ROUTE_PATH;
  }
  return `${GUIDE_ROUTE_PATH}#${normalized}`;
}

/**
 * Looks up a contextual help topic definition by its strongly typed `HelpTopicId`.
 */
export function getHelpTopic(topicId: HelpTopicId): HelpTopicDefinition {
  return HELP_TOPICS[topicId];
}

/**
 * Lists all 10 contextual help topic definitions in canonical UI order.
 */
export function listHelpTopics(): HelpTopicDefinition[] {
  return HELP_TOPIC_ORDER.map((id) => HELP_TOPICS[id]);
}
