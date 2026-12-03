import {
  ONBOARDING_TOUR_VERSION,
  createDefaultOnboardingTourState,
  normalizeOnboardingTourState,
  type OnboardingTourState,
  type OnboardingTourStatus,
} from "@/modules/workspace-sync/domain/models";

export {
  ONBOARDING_TOUR_VERSION,
  createDefaultOnboardingTourState,
  normalizeOnboardingTourState,
  type OnboardingTourState,
  type OnboardingTourStatus,
};

export type TourChapterId = "welcome" | "setup" | "pipeline" | "collab";
export type TourPlacement = "center" | "top" | "bottom" | "left" | "right";

export interface TourRuntimeContext {
  readyProviderCount: number;
  totalProviderCount: number;
  isMainBranch: boolean;
  activeBranch: string;
  skillCount: number;
  hasStage1Result: boolean;
}

export interface TourContextTip {
  tone: "info" | "warning" | "success";
  text: string;
}

export interface TourStepDefinition {
  id: string;
  chapter: TourChapterId;
  title: string;
  summary: string;
  highlights: string[];
  targetTourId: string | null;
  preferredPlacement: TourPlacement;
  isStickyHeaderTarget?: boolean;
  expandPanel?: "stage1" | "stage2";
  getContextualTip?: (ctx: TourRuntimeContext) => TourContextTip | null;
}

export interface TourChapterInfo {
  id: TourChapterId;
  label: string;
}

export const TOUR_CHAPTERS: TourChapterInfo[] = [
  { id: "welcome", label: "快速认识" },
  { id: "setup", label: "前置准备" },
  { id: "pipeline", label: "三步调优" },
  { id: "collab", label: "协作与设置" },
];

export const ONBOARDING_TOUR_STEPS: TourStepDefinition[] = [
  {
    id: "welcome",
    chapter: "welcome",
    title: "欢迎来到车载推荐 Prompt Studio",
    summary:
      "这是一个专门帮你在车机推荐场景下调试提示词、对比多模型效果的协作工作台。哪怕是第一次使用，跟着这份约 2 分钟的引导也能立刻上手。",
    highlights: [
      "系统已经贴心为你建好了个人草稿分支，在这里随便改参数、跑样例都不会影响团队正式基线。",
      "核心链路非常清晰：先用 Stage 1 判断场景，再用 Stage 2 生成车机推荐卡片，最后做横向对比。",
      "你可以随时按 Esc 或点击「跳过引导」，以后也能在右上角随时重看。",
    ],
    targetTourId: null,
    preferredPlacement: "center",
    getContextualTip: (ctx) =>
      ctx.isMainBranch
        ? {
            tone: "warning",
            text: "提示：你当前正在浏览只读的 main 基线，稍后可一键切出个人开发分支再动手修改。",
          }
        : {
            tone: "info",
            text: `你当前位于个人分支 ${ctx.activeBranch}，所有改动都会自动云端保存。`,
          },
  },
  {
    id: "providers",
    chapter: "setup",
    title: "第 1 步准备：模型与 Key 配置",
    summary:
      "在让 AI 跑起来之前，需要先确认至少一个模型服务商已就绪（填写个人 API Key 或使用团队默认服务），并将想用的模型加入白名单。个人 Key 与已选模型都会加密或云端同步到自己账号下。",
    highlights: [
      "点这里打开抽屉，支持填写 API Key、自定义网关地址（Base URL），拉取服务端模型后点选、筛选 ≤30 个批量添加或手动新增模型 ID。",
      "主页下拉严格只显示你在抽屉里已添加的白名单模型；按钮上的数字徽标（如 1/6）代表当前已就绪的服务商数量。",
    ],
    targetTourId: "topbar-providers",
    preferredPlacement: "bottom",
    isStickyHeaderTarget: true,
    getContextualTip: (ctx) =>
      ctx.readyProviderCount === 0
        ? {
            tone: "warning",
            text: "当前检测到 0 个可用模型服务商，引导结束后点击此处配好 Key 即可开始跑实验。",
          }
        : {
            tone: "success",
            text: `太好了！当前已有 ${ctx.readyProviderCount}/${ctx.totalProviderCount} 个服务商就绪，可以直接运行实验。`,
          },
  },
  {
    id: "skills",
    chapter: "setup",
    title: "第 2 步准备：认识「Skill 库」",
    summary:
      "可以把 Skill 理解成「不同用车场景的专属话术与规则手册」（`.md` Markdown 文档）。Stage 2 生成推荐语时，会自动读取对应场景的 Skill 来保证风格和规则一致。",
    highlights: [
      "点击「Skill 库」可以浏览、在线编辑、新建、上传或导出这些 `.md` 规则文档。",
      "工作台已内置常用样例 Skill，新手前期完全可以先直接试用，不必从零编写。",
    ],
    targetTourId: "topbar-skills",
    preferredPlacement: "bottom",
    isStickyHeaderTarget: true,
    getContextualTip: (ctx) => ({
      tone: "info",
      text: `当前分支共有 ${ctx.skillCount} 份 Skill 文档可供 Stage 2 自动匹配。`,
    }),
  },
  {
    id: "reset-default",
    chapter: "setup",
    title: "安全兜底：一键「载入默认」样例",
    summary:
      "如果不小心把编辑器里的样例改乱了，别慌——点一下「载入默认」，就能把 Stage 1 和 Stage 2 的输入框一键恢复成内置的「新能源晚高峰」标准样例。",
    highlights: [
      "它只重置当前分支的 Prompt 与样例输入，绝不会删掉你上传的 Skill 或已保存的对比记录。",
      "处于只读的 main 主干分支时，该按钮会自动锁定以防误操作。",
    ],
    targetTourId: "topbar-reset",
    preferredPlacement: "bottom",
    isStickyHeaderTarget: true,
    getContextualTip: (ctx) =>
      ctx.isMainBranch
        ? {
            tone: "info",
            text: "当前在受保护的 main 分支，此按钮已置灰保护；切回个人分支即可正常使用。",
          }
        : null,
  },
  {
    id: "stage1-inputs",
    chapter: "pipeline",
    title: "Stage 1 输入区：给 AI 准备场景上下文",
    summary:
      "Stage 1 的任务是「看懂当前车内外发生了什么，决定该推哪类服务」。左边写提示词模板，右边放车辆与环境数据，AI 会综合两边做出判断。",
    highlights: [
      "左侧编辑 System / User Prompt，支持点选 `{{变量}}` 胶囊一键插入数据占位符。",
      "右侧标签页分别存放围栏数据、真实数据快照、官方标准知识库和决策域候选集，底部还能按需展开「输出格式规范」。",
    ],
    targetTourId: "stage1-inputs",
    preferredPlacement: "top",
    expandPanel: "stage1",
  },
  {
    id: "stage1-run",
    chapter: "pipeline",
    title: "运行 Stage 1：选模型、调参数并预览",
    summary:
      "从白名单选好模型后即可运行 Stage 1。运行结果会给出思考过程、推荐场景以及最关键的「推荐决策域」，用来驱动下一阶段。",
    highlights: [
      "点击参数按钮（如 T=0.2）可配置 Temperature（0–2，支持留空）、推理强度，以及折叠区内的 Top P、Max Tokens、惩罚项与 Seed 共 7 项参数。",
      "发送前推荐点「完整 Prompt」检查变量替换后的最终文本，确认无误再点「运行 Stage 1」。",
    ],
    targetTourId: "stage1-actions",
    preferredPlacement: "bottom",
  },
  {
    id: "stage2-bridge",
    chapter: "pipeline",
    title: "Stage 2 自动承接与同名 Skill 匹配",
    summary:
      "Stage 1 跑完后，结果会自动流转到这里，系统还会按「推荐决策域」的名字去 Skill 库里找同名的 `.md` 文档并自动挂载。",
    highlights: [
      "绿色徽标表示已精准匹配同名 Skill，点击徽标就能直接查看或微调该文档。",
      "若缺少对应文档，也可以当场快速上传、选一份兜底文档，或点「无 Skill 运行」先做裸跑测试。",
    ],
    targetTourId: "stage2-bridge",
    preferredPlacement: "bottom",
    expandPanel: "stage2",
    getContextualTip: (ctx) =>
      ctx.hasStage1Result
        ? {
            tone: "success",
            text: "当前已有 Stage 1 承接结果，可以直接检查挂载的 Skill 状态并运行 Stage 2。",
          }
        : {
            tone: "info",
            text: "小技巧：先在上方运行一次 Stage 1，这里就会立刻亮起识别到的场景与匹配的 Skill。",
          },
  },
  {
    id: "stage2-run",
    chapter: "pipeline",
    title: "Stage 2 调优：锁定入参 & 多模型并行",
    summary:
      "Stage 2 负责生成真正呈现在车机屏幕上的推荐标题、话术与按钮文案。你可以一边调 Prompt，一边配置多组模型与参数并行作答。",
    highlights: [
      "想公平对比不同模型或参数时，打开「锁定入参」开关——它会把上下文冻住，防止误改变量影响评测。",
      "切换到「多模型并行」可配置 1–4 个独立槽位（每槽位自选模型与 7 项参数，支持复制槽位、同步参数到全部与移除），并发运行后可实时预览车机卡片并「保存到对比集」。",
    ],
    targetTourId: "stage2-header",
    preferredPlacement: "bottom",
  },
  {
    id: "comparison",
    chapter: "pipeline",
    title: "多模型横向对比：沉淀评测结论",
    summary:
      "每次点「保存到对比集」，系统会自动把「同一套输入」下跑出的不同模型结果归到同一组里，方便你横向打分、筛选和导出汇报。",
    highlights: [
      "支持按「我的对比 / 当前分支 / 全部团队」切换视角，也能随时重命名对比组标题。",
      "提供「表格对照」和「并排卡片」两种视图，还支持一键导出 CSV 或 JSON 文件。",
    ],
    targetTourId: "comparison-panel",
    preferredPlacement: "top",
  },
  {
    id: "git-branch",
    chapter: "collab",
    title: "分支协作：你的个人专属草稿本",
    summary:
      "顶部这里把团队的版本管理变成了安全的「个人草稿本」：你在自己分支里的每次修改都会自动保存到云端，不会把别人或线上基线改坏。",
    highlights: [
      "点击分支按钮可查看当前未提交的逐行差异、提交版本快照，或者一键新建/切换分支。",
      "调试满意后，可向主干发起合并请求（MR）；如果主干有他人新更新，也能在这里一键对比并同步。",
    ],
    targetTourId: "topbar-branch",
    preferredPlacement: "bottom",
    isStickyHeaderTarget: true,
    getContextualTip: (ctx) =>
      ctx.isMainBranch
        ? {
            tone: "warning",
            text: "你当前在受保护的 main 分支（只读）。点击这里可以切换回你的个人分支或新建开发分支。",
          }
        : null,
  },
  {
    id: "notifications",
    chapter: "collab",
    title: "主干更新通知：团队动态不错过",
    summary:
      "当队友把新的优化合并进主干 main 时，这个铃铛会立刻亮起红点提醒；如果你离线错过了更新，下次登录还会自动弹出汇总卡片。",
    highlights: [
      "点开通知列表可以直接查看那次提交改了什么，或一键跳转到差异对比与同步面板。",
      "支持一键「全部已读」，只看自己尚未确认的团队新进展。",
    ],
    targetTourId: "topbar-notifications",
    preferredPlacement: "bottom",
    isStickyHeaderTarget: true,
  },
  {
    id: "prefs-governance",
    chapter: "collab",
    title: "阅读舒适度与团队权限管理",
    summary:
      "这里集中了你的个人界面偏好和团队角色权限，让不同屏幕、不同角色的成员都能舒适高效地协作。",
    highlights: [
      "支持 4 档字号（紧凑 / 标准 / 舒适 / 大号）与浅色 / 深色 / 跟随系统主题切换，偏好会自动跟随账号同步。",
      "盾牌按钮展示当前角色（「分支编辑」或「主干维护」），需要合入主干权限时可在里面一键提交申请。",
    ],
    targetTourId: "topbar-prefs-governance",
    preferredPlacement: "bottom",
    isStickyHeaderTarget: true,
  },
  {
    id: "complete",
    chapter: "collab",
    title: "全部核心功能已解锁，准备开始吧！",
    summary:
      "恭喜你完成全工作台导览！以后任何时候想再看一遍，或者想直接跳到某一节复习，都可以随时点击右上角的「帮助」按钮。",
    highlights: [
      "下方为你整理了实时的「上手前 3 步检查清单」，缺哪步可直接一键跳转处理。",
      "建议先用内置样例完整跑通一次 Stage 1 → Stage 2 → 保存到对比集，体验最直观。",
    ],
    targetTourId: "topbar-tour",
    preferredPlacement: "bottom",
    isStickyHeaderTarget: true,
  },
];

export function getTourStorageKey(userId: string): string {
  return `car_rec_onboarding_tour_v1:${userId}`;
}

export function readLocalTourState(userId: string): OnboardingTourState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(getTourStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OnboardingTourState>;
    return normalizeOnboardingTourState(parsed);
  } catch {
    return null;
  }
}

export function writeLocalTourState(userId: string, state: OnboardingTourState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(getTourStorageKey(userId), JSON.stringify(state));
  } catch {
    // Ignore storage quota or private browsing write failures
  }
}

const STATUS_RANK: Record<OnboardingTourStatus, number> = {
  pending: 0,
  dismissed: 1,
  completed: 2,
};

export function mergeTourStates(
  serverState: OnboardingTourState,
  localState: OnboardingTourState | null,
): OnboardingTourState {
  const normalizedServer = normalizeOnboardingTourState(serverState);
  if (!localState) return normalizedServer;
  const normalizedLocal = normalizeOnboardingTourState(localState);

  if (normalizedLocal.version !== normalizedServer.version) {
    return normalizedLocal.version > normalizedServer.version
      ? normalizedLocal
      : normalizedServer;
  }

  const serverRank = STATUS_RANK[normalizedServer.status];
  const localRank = STATUS_RANK[normalizedLocal.status];
  if (localRank !== serverRank) {
    return localRank > serverRank ? normalizedLocal : normalizedServer;
  }

  if (normalizedLocal.updatedAt && normalizedServer.updatedAt) {
    return normalizedLocal.updatedAt > normalizedServer.updatedAt
      ? normalizedLocal
      : normalizedServer;
  }

  return normalizedLocal.updatedAt ? normalizedLocal : normalizedServer;
}

export function isTourStateAhead(
  candidate: OnboardingTourState,
  baseline: OnboardingTourState,
): boolean {
  const cand = normalizeOnboardingTourState(candidate);
  const base = normalizeOnboardingTourState(baseline);

  if (cand.version !== base.version) {
    return cand.version > base.version;
  }

  const candRank = STATUS_RANK[cand.status];
  const baseRank = STATUS_RANK[base.status];
  if (candRank !== baseRank) {
    return candRank > baseRank;
  }

  if (cand.updatedAt && !base.updatedAt) {
    return true;
  }
  if (cand.updatedAt && base.updatedAt) {
    return cand.updatedAt > base.updatedAt;
  }
  return false;
}

export function shouldAutoStartOnboardingTour(params: {
  tourState: OnboardingTourState;
  currentVersion?: number;
  hasBlockingModal: boolean;
  alreadyAutoTriggered: boolean;
}): boolean {
  if (params.hasBlockingModal || params.alreadyAutoTriggered) {
    return false;
  }
  const targetVersion = params.currentVersion ?? ONBOARDING_TOUR_VERSION;
  if (params.tourState.version < targetVersion) {
    return true;
  }
  return params.tourState.status === "pending";
}

export function resolveNextTourStatus(
  current: OnboardingTourState,
  action: "complete" | "dismiss",
  nowIso: string,
): OnboardingTourState {
  if (action === "complete") {
    return {
      version: ONBOARDING_TOUR_VERSION,
      status: "completed",
      updatedAt: nowIso,
    };
  }
  if (
    current.status === "completed" &&
    current.version >= ONBOARDING_TOUR_VERSION
  ) {
    return current;
  }
  return {
    version: ONBOARDING_TOUR_VERSION,
    status: "dismissed",
    updatedAt: nowIso,
  };
}

export interface TourChapterProgressItem {
  id: TourChapterId;
  label: string;
  totalSteps: number;
  completedSteps: number;
  isActive: boolean;
  isDone: boolean;
  firstStepIndex: number;
}

export function getTourChapterProgress(
  stepIndex: number,
): TourChapterProgressItem[] {
  const clampedIndex = Math.max(
    0,
    Math.min(stepIndex, ONBOARDING_TOUR_STEPS.length - 1),
  );
  const currentStep = ONBOARDING_TOUR_STEPS[clampedIndex];

  return TOUR_CHAPTERS.map((chapter) => {
    const indices: number[] = [];
    ONBOARDING_TOUR_STEPS.forEach((step, idx) => {
      if (step.chapter === chapter.id) {
        indices.push(idx);
      }
    });
    const firstStepIndex = indices[0] ?? 0;
    const lastStepIndex = indices[indices.length - 1] ?? 0;
    const totalSteps = indices.length;

    let completedSteps = 0;
    if (clampedIndex > lastStepIndex) {
      completedSteps = totalSteps;
    } else if (clampedIndex >= firstStepIndex) {
      completedSteps = clampedIndex - firstStepIndex + 1;
    }

    return {
      id: chapter.id,
      label: chapter.label,
      totalSteps,
      completedSteps,
      isActive: currentStep?.chapter === chapter.id,
      isDone: clampedIndex > lastStepIndex,
      firstStepIndex,
    };
  });
}

export function resolveTourReturnFocusTarget(
  activeElement: Element | null,
  doc: Pick<Document, "querySelector"> | null,
): HTMLElement | null {
  if (!activeElement) return null;
  if (activeElement.closest?.('[role="menu"]')) {
    return (
      (doc?.querySelector('[data-tour="topbar-tour"]') as HTMLElement | null) ??
      null
    );
  }
  return typeof (activeElement as Partial<HTMLElement>).focus === "function"
    ? (activeElement as HTMLElement)
    : null;
}
