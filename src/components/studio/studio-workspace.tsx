"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import { GitBranch, GitMerge, Lock, X } from "lucide-react";
import { useFontSize, type FontSizeLevel } from "@/components/font-size-provider";
import { ComparisonPanel } from "@/components/studio/comparison-panel";
import {
  ConflictResolverDialog,
  type ConflictContextPayload,
} from "@/components/studio/conflict-resolver-dialog";
import {
  GitCollabSheet,
  type GitSheetTab,
} from "@/components/studio/git-collab-sheet";
import { GovernanceSheet } from "@/components/studio/governance-sheet";
import { LoginScreen } from "@/components/studio/login-screen";
import {
  MainUpdatePopupDialog,
  type MainUpdateItem,
} from "@/components/studio/main-update-popup-dialog";
import { OnboardingTourOverlay } from "@/components/studio/onboarding-tour-overlay";
import { ProviderConfigSheet } from "@/components/studio/provider-config-sheet";
import { SessionEvictedDialog } from "@/components/studio/session-evicted-dialog";
import { SkillLibrarySheet } from "@/components/studio/skill-library-sheet";
import { Stage1Panel } from "@/components/studio/stage1-panel";
import { Stage2Panel } from "@/components/studio/stage2-panel";
import { TopBar } from "@/components/studio/top-bar";
import {
  OVERRIDES_STORAGE_KEY,
  getProviderModels,
  isProviderReady,
  loadProviderOverrides,
  type RemoteModelsMap,
  type Stage1RunView,
  type Stage2RunItemView,
} from "@/components/studio/types";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { hasLegacyLocalOverrides } from "@/lib/collab-ui-helpers";
import {
  ACTIVITY_HEARTBEAT_INTERVAL_MS,
  DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS,
  LOGOUT_FLUSH_TIMEOUT_MS,
} from "@/lib/constants";
import {
  DEFAULT_MODEL_PARAMS,
  generateSlotId,
  mergeStage2RetryRunsBySlotId,
  sanitizeModelParams,
} from "@/lib/model-params";
import { DEFAULT_STAGE1_INPUTS, DEFAULT_STAGE2_PROMPT } from "@/lib/presets";
import {
  ONBOARDING_TOUR_VERSION,
  createDefaultOnboardingTourState,
  isTourStateAhead,
  mergeTourStates,
  normalizeOnboardingTourState,
  readLocalTourState,
  resolveNextTourStatus,
  resolveTourReturnFocusTarget,
  shouldAutoStartOnboardingTour,
  writeLocalTourState,
  type OnboardingTourState,
  type TourStepDefinition,
} from "@/lib/onboarding-tour";
import { renderStage2Prompt } from "@/lib/prompt-engine";
import { SyncOutbox, type SyncOutboxStatus } from "@/lib/sync-outbox";
import type { UserRole } from "@/modules/identity-session/domain/models";
import type {
  BranchRuntimeState,
  ConflictResolutionChoice,
  SnapshotDiff,
  VcsBranchSummary,
  VcsMergeRequest,
  WorkspaceAssetSnapshot,
} from "@/modules/version-control/domain/models";
import type { EffectiveBranchView } from "@/modules/version-control/application/vcs-service";
import type {
  GlobalWorkspaceStatePayload,
  ProviderSecretUpdateInput,
} from "@/modules/workspace-sync/domain/models";
import type {
  ComparisonGroup,
  ModelCallParams,
  ModelTarget,
  ProviderId,
  ProviderPublicInfo,
  ProviderUserOverridesMap,
  RenderedPrompt,
  SkillMeta,
  Stage1Inputs,
  Stage2Inputs,
  Stage2RunSlot,
} from "@/types/studio";

interface AuthUserView {
  id: string;
  displayName: string;
  role: UserRole;
  sessionEpoch: number;
}

interface OutboxSyncPayload {
  baseCommitId?: string;
  state: GlobalWorkspaceStatePayload;
  branchSnapshot?: WorkspaceAssetSnapshot | null;
  branchRuntimeState?: BranchRuntimeState | null;
}

const EMPTY_DIFF: SnapshotDiff = {
  hasChanges: false,
  fields: [],
  skills: [],
  summary: {
    changedFields: [],
    addedSkills: [],
    modifiedSkills: [],
    deletedSkills: [],
    text: "无资产内容改动",
  },
};

function overridesFromServerProviders(
  providers: ProviderPublicInfo[],
): ProviderUserOverridesMap {
  const out: ProviderUserOverridesMap = {};
  for (const p of providers) {
    if (p.customBaseUrl || (p.customModels && p.customModels.length > 0)) {
      out[p.id] = {
        baseUrl: p.customBaseUrl || undefined,
        customModels: p.customModels ?? [],
      };
    }
  }
  return out;
}

function buildSkillsMapFromBranchView(view: EffectiveBranchView): Record<string, string> {
  return { ...(view.snapshot.skills ?? {}) };
}

function listAvailableWhitelistTargets(
  providers: ProviderPublicInfo[],
  overrides: ProviderUserOverridesMap,
): ModelTarget[] {
  const ordered = [
    ...providers.filter((p) => isProviderReady(p, overrides)),
    ...providers.filter((p) => !isProviderReady(p, overrides)),
  ];
  const targets: ModelTarget[] = [];
  for (const p of ordered) {
    for (const modelId of getProviderModels(p, overrides)) {
      targets.push({ providerId: p.id, modelId });
    }
  }
  return targets;
}

export function StudioWorkspace() {
  const { theme, setTheme } = useTheme();
  const { fontSize, setFontSize } = useFontSize();

  const [booting, setBooting] = React.useState(true);
  const [authUser, setAuthUser] = React.useState<AuthUserView | null>(null);
  const [loginNotice, setLoginNotice] = React.useState<string | null>(null);
  const [loggingOut, setLoggingOut] = React.useState(false);

  // Eviction modal
  const [evictionState, setEvictionState] = React.useState<{
    open: boolean;
    username: string;
    evictedByDevice?: string;
  }>({ open: false, username: "" });

  // Providers & models
  const [providers, setProviders] = React.useState<ProviderPublicInfo[]>([]);
  const [overrides, setOverrides] = React.useState<ProviderUserOverridesMap>({});
  const [remoteModels, setRemoteModels] = React.useState<RemoteModelsMap>({});
  const [legacyLocalOverrides, setLegacyLocalOverrides] =
    React.useState<ProviderUserOverridesMap>({});

  // VCS & Collaboration
  const [activeBranch, setActiveBranch] = React.useState<string>("main");
  const [isMainBranch, setIsMainBranch] = React.useState<boolean>(true);
  const [headCommitId, setHeadCommitId] = React.useState<string>("");
  const [branchBaseCommitId, setBranchBaseCommitId] = React.useState<string>("");
  const [isDirtyBranch, setIsDirtyBranch] = React.useState<boolean>(false);
  const [behindCount, setBehindCount] = React.useState<number>(0);
  const [aheadCount, setAheadCount] = React.useState<number>(0);
  const [diffFromHead, setDiffFromHead] = React.useState<SnapshotDiff>(EMPTY_DIFF);
  const [branches, setBranches] = React.useState<VcsBranchSummary[]>([]);
  const [mergeRequests, setMergeRequests] = React.useState<VcsMergeRequest[]>([]);
  const [skillsMap, setSkillsMap] = React.useState<Record<string, string>>({});
  const [skills, setSkills] = React.useState<SkillMeta[]>([]);

  // Notifications
  const [notifications, setNotifications] = React.useState<MainUpdateItem[]>([]);
  const [unreadCount, setUnreadCount] = React.useState(0);
  const [lastSeenSeq, setLastSeenSeq] = React.useState(0);
  const [pendingPopupUpdates, setPendingPopupUpdates] = React.useState<MainUpdateItem[]>([]);
  const [liveMainBanner, setLiveMainBanner] = React.useState<MainUpdateItem | null>(null);

  // Drawers & Modals
  const [skillsSheetOpen, setSkillsSheetOpen] = React.useState(false);
  const [skillFocusName, setSkillFocusName] = React.useState<string | null>(null);
  const [providersSheetOpen, setProvidersSheetOpen] = React.useState(false);
  const [gitSheetOpen, setGitSheetOpen] = React.useState(false);
  const [gitSheetTab, setGitSheetTab] = React.useState<GitSheetTab>("branches");
  const [gitFocusCommitId, setGitFocusCommitId] = React.useState<string | null>(null);
  const [governanceSheetOpen, setGovernanceSheetOpen] = React.useState(false);
  const [conflictContext, setConflictContext] =
    React.useState<ConflictContextPayload | null>(null);
  const [resolvingConflict, setResolvingConflict] = React.useState(false);
  const [conflictError, setConflictError] = React.useState<string | null>(null);

  // Stage 1 state
  const [stage1Inputs, setStage1Inputs] =
    React.useState<Stage1Inputs>(DEFAULT_STAGE1_INPUTS);
  const [stage1Target, setStage1Target] = React.useState<ModelTarget | null>(null);
  const [stage1Params, setStage1Params] = React.useState<ModelCallParams>(() => ({
    ...DEFAULT_MODEL_PARAMS,
  }));
  const [stage1Collapsed, setStage1Collapsed] = React.useState(false);
  const [stage1Running, setStage1Running] = React.useState(false);
  const [stage1Elapsed, setStage1Elapsed] = React.useState(0);
  const [stage1Result, setStage1Result] = React.useState<Stage1RunView | null>(
    null,
  );
  const [stage1Error, setStage1Error] = React.useState<{
    errorCode: string;
    message: string;
    detail?: string;
    rawContent?: string;
  } | null>(null);

  // Stage 2 state
  const [stage2Inputs, setStage2Inputs] = React.useState<Stage2Inputs>({
    stage1Result: {
      thinking_process: "",
      recommended_scene: "",
      recommended_domain: "",
    },
    systemPrompt: DEFAULT_STAGE2_PROMPT.systemPrompt,
    userPrompt: DEFAULT_STAGE2_PROMPT.userPrompt,
    skillName: null,
    skillContent: "",
    fenceData: DEFAULT_STAGE1_INPUTS.fenceData,
    dataSnapshot: DEFAULT_STAGE1_INPUTS.dataSnapshot,
    outputSchema: DEFAULT_STAGE2_PROMPT.outputSchema,
  });
  const [stage2Locked, setStage2Locked] = React.useState(false);
  const [stage2LockedInputs, setStage2LockedInputs] =
    React.useState<Stage2Inputs | null>(null);
  const [branchStage2Templates, setBranchStage2Templates] = React.useState({
    systemPrompt: DEFAULT_STAGE2_PROMPT.systemPrompt,
    userPrompt: DEFAULT_STAGE2_PROMPT.userPrompt,
    outputSchema: DEFAULT_STAGE2_PROMPT.outputSchema,
  });
  const [syncFence, setSyncFence] = React.useState(true);
  const [syncSnapshot, setSyncSnapshot] = React.useState(true);
  const [skillMatchStatus, setSkillMatchStatus] = React.useState<
    "matched" | "missing" | "fallback" | "bare"
  >("missing");
  const [stage2ParallelMode, setStage2ParallelMode] = React.useState(false);
  const [stage2SingleTarget, setStage2SingleTarget] =
    React.useState<ModelTarget | null>(null);
  const [stage2ParallelSlots, setStage2ParallelSlots] = React.useState<
    Stage2RunSlot[]
  >([]);
  const [stage2SingleParams, setStage2SingleParams] =
    React.useState<ModelCallParams>(() => ({ ...DEFAULT_MODEL_PARAMS }));
  const [stage2Collapsed, setStage2Collapsed] = React.useState(false);
  const [stage2Running, setStage2Running] = React.useState(false);
  const [stage2Elapsed, setStage2Elapsed] = React.useState(0);
  const [stage2Runs, setStage2Runs] = React.useState<Stage2RunItemView[]>([]);
  const [stage2LastPrompt, setStage2LastPrompt] =
    React.useState<RenderedPrompt | null>(null);
  const [savingComparison, setSavingComparison] = React.useState(false);
  const [justSavedGroup, setJustSavedGroup] = React.useState(false);

  // Comparisons
  const [groups, setGroups] = React.useState<ComparisonGroup[]>([]);
  const [selectedGroupId, setSelectedGroupId] = React.useState<string | null>(null);
  const [comparisonScope, setComparisonScope] = React.useState<
    "mine" | "branch" | "team"
  >("mine");
  const [comparisonViewMode, setComparisonViewMode] = React.useState<
    "table" | "cards"
  >("table");

  // Sync status
  const [syncStatus, setSyncStatus] = React.useState<SyncOutboxStatus>({
    revision: 1,
    inFlight: false,
    hasPending: false,
    frozen: false,
    lastError: null,
    lastSavedAt: null,
  });

  // Onboarding tour
  const [onboardingTourState, setOnboardingTourState] =
    React.useState<OnboardingTourState>(createDefaultOnboardingTourState);
  const [tourOpen, setTourOpen] = React.useState(false);
  const [tourStepIndex, setTourStepIndex] = React.useState(0);
  const tourAutoTriggeredRef = React.useRef(false);
  const tourReturnFocusRef = React.useRef<HTMLElement | null>(null);
  const pendingTourBackfillRef = React.useRef<OnboardingTourState | null>(null);

  const applyingHydrationRef = React.useRef(false);
  const stage2ParallelModeRef = React.useRef(stage2ParallelMode);
  stage2ParallelModeRef.current = stage2ParallelMode;
  const stage2SingleTargetRef = React.useRef(stage2SingleTarget);
  stage2SingleTargetRef.current = stage2SingleTarget;
  const overridesRef = React.useRef(overrides);
  overridesRef.current = overrides;
  const authUserRef = React.useRef(authUser);
  authUserRef.current = authUser;
  const activeBranchRef = React.useRef(activeBranch);
  activeBranchRef.current = activeBranch;
  const sessionExpiresAtRef = React.useRef<string | null>(null);
  const idleTimeoutSecondsRef = React.useRef<number>(DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS);
  const notificationsRef = React.useRef(notifications);
  notificationsRef.current = notifications;
  const latestPayloadRef = React.useRef<OutboxSyncPayload | null>(null);
  const outboxRef = React.useRef<SyncOutbox<OutboxSyncPayload> | null>(null);
  const bootstrapSeqRef = React.useRef(0);
  const groupsSeqRef = React.useRef(0);
  const skillMatchSeqRef = React.useRef(0);
  const stage1RunSeqRef = React.useRef(0);
  const stage2RunSeqRef = React.useRef(0);

  const resetClientWorkspaceState = React.useCallback(() => {
    sessionExpiresAtRef.current = null;
    bootstrapSeqRef.current += 1;
    groupsSeqRef.current += 1;
    skillMatchSeqRef.current += 1;
    stage1RunSeqRef.current += 1;
    stage2RunSeqRef.current += 1;
    setBooting(false);
    setStage1Running(false);
    setStage2Running(false);
    setActiveBranch("main");
    setIsMainBranch(true);
    setHeadCommitId("");
    setBranchBaseCommitId("");
    setIsDirtyBranch(false);
    setBehindCount(0);
    setAheadCount(0);
    setDiffFromHead(EMPTY_DIFF);
    setBranches([]);
    setMergeRequests([]);
    setSkillsMap({});
    setSkills([]);
    setProviders([]);
    setOverrides({});
    setRemoteModels({});
    setLegacyLocalOverrides({});
    setNotifications([]);
    setUnreadCount(0);
    setLastSeenSeq(0);
    setPendingPopupUpdates([]);
    setLiveMainBanner(null);
    setSkillsSheetOpen(false);
    setSkillFocusName(null);
    setProvidersSheetOpen(false);
    setGitSheetOpen(false);
    setGovernanceSheetOpen(false);
    setConflictContext(null);
    setConflictError(null);
    setStage1Inputs(DEFAULT_STAGE1_INPUTS);
    setStage1Target(null);
    setStage1Params({ ...DEFAULT_MODEL_PARAMS });
    setStage1Collapsed(false);
    setStage1Result(null);
    setStage1Error(null);
    setStage2Locked(false);
    setStage2LockedInputs(null);
    setBranchStage2Templates({
      systemPrompt: DEFAULT_STAGE2_PROMPT.systemPrompt,
      userPrompt: DEFAULT_STAGE2_PROMPT.userPrompt,
      outputSchema: DEFAULT_STAGE2_PROMPT.outputSchema,
    });
    setSyncFence(true);
    setSyncSnapshot(true);
    setSkillMatchStatus("missing");
    setStage2ParallelMode(false);
    setStage2SingleTarget(null);
    setStage2ParallelSlots([]);
    setStage2SingleParams({ ...DEFAULT_MODEL_PARAMS });
    setStage2Collapsed(false);
    setStage2Runs([]);
    setStage2LastPrompt(null);
    setJustSavedGroup(false);
    setStage2Inputs({
      stage1Result: {
        thinking_process: "",
        recommended_scene: "",
        recommended_domain: "",
      },
      systemPrompt: DEFAULT_STAGE2_PROMPT.systemPrompt,
      userPrompt: DEFAULT_STAGE2_PROMPT.userPrompt,
      skillName: null,
      skillContent: "",
      fenceData: DEFAULT_STAGE1_INPUTS.fenceData,
      dataSnapshot: DEFAULT_STAGE1_INPUTS.dataSnapshot,
      outputSchema: DEFAULT_STAGE2_PROMPT.outputSchema,
    });
    setGroups([]);
    setSelectedGroupId(null);
    setComparisonScope("mine");
    setComparisonViewMode("table");
    setOnboardingTourState(createDefaultOnboardingTourState());
    setTourOpen(false);
    setTourStepIndex(0);
    tourAutoTriggeredRef.current = false;
    tourReturnFocusRef.current = null;
    pendingTourBackfillRef.current = null;
  }, []);

  const handleAuthInvalidated = React.useCallback(
    (
      errorCode: "AUTH_REQUIRED" | "SESSION_EVICTED" | "SESSION_EXPIRED",
      _message: string,
      detail?: Record<string, unknown>,
    ) => {
      outboxRef.current?.freeze();
      if (errorCode === "SESSION_EVICTED") {
        setEvictionState({
          open: true,
          username:
            (detail?.username as string | undefined) ??
            authUserRef.current?.displayName ??
            "",
          evictedByDevice: detail?.evictedByDevice as string | undefined,
        });
      } else {
        resetClientWorkspaceState();
        setAuthUser(null);
        setLoginNotice(
          errorCode === "SESSION_EXPIRED"
            ? "超过 1 小时无操作，系统已自动登出，请重新登录以恢复工作区。"
            : null,
        );
      }
    },
    [resetClientWorkspaceState],
  );

  const handleIf401 = React.useCallback(
    (res: Response, data: Record<string, unknown>): boolean => {
      if (res.status === 401) {
        handleAuthInvalidated(
          (data.errorCode as "AUTH_REQUIRED" | "SESSION_EVICTED" | "SESSION_EXPIRED") ??
            "AUTH_REQUIRED",
          (data.message as string) ?? "",
          data.data as Record<string, unknown> | undefined,
        );
        return true;
      }
      return false;
    },
    [handleAuthInvalidated],
  );

  const ensureOutbox = React.useCallback(
    (initialRevision: number) => {
      if (!outboxRef.current) {
        outboxRef.current = new SyncOutbox<OutboxSyncPayload>({
          initialRevision,
          sender: async ({ expectedRevision, payload, signal }) => {
            const res = await fetch("/api/workspace/state", {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                expectedRevision,
                ...payload,
              }),
              signal,
            });
            if (signal?.aborted) {
              return { ok: false, errorCode: "ABORTED", message: "请求已取消" };
            }
            const data = await res.json();
            if (signal?.aborted) {
              return { ok: false, errorCode: "ABORTED", message: "请求已取消" };
            }
            if (!res.ok || !data.ok) {
              return {
                ok: false,
                errorCode: data.errorCode ?? "ERROR",
                message: data.message ?? "保存工作区失败",
                currentRevision: data.data?.currentRevision,
                detail: data.data,
              };
            }
            if (data.branchView) {
              setIsDirtyBranch(Boolean(data.branchView.isDirty));
              setDiffFromHead(data.branchView.diffFromHead ?? EMPTY_DIFF);
              setHeadCommitId(data.branchView.headCommit?.id ?? "");
              if (data.branchView.baseCommitId) {
                setBranchBaseCommitId(data.branchView.baseCommitId);
              }
            }
            return { ok: true, revision: data.workspaceState.revision as number };
          },
          onStatusChange: setSyncStatus,
          onAuthInvalidated: handleAuthInvalidated,
        });
      } else {
        outboxRef.current.resetRevision(initialRevision);
      }
      return outboxRef.current;
    },
    [handleAuthInvalidated],
  );

  const fetchModelsForProvider = React.useCallback(
    async (
      providerId: ProviderId,
      overridesSnapshot?: ProviderUserOverridesMap,
    ) => {
      const effectiveOverrides = overridesSnapshot ?? overridesRef.current;
      setRemoteModels((prev) => ({
        ...prev,
        [providerId]: {
          models: prev[providerId]?.models ?? [],
          loading: true,
          error: null,
          fetchedAt: prev[providerId]?.fetchedAt ?? null,
        },
      }));

      try {
        const userCredentials: Record<string, { apiKey?: string; baseUrl?: string }> = {};
        for (const [pid, cfg] of Object.entries(effectiveOverrides)) {
          if (!cfg) continue;
          if (cfg.apiKey?.trim() || cfg.baseUrl?.trim()) {
            userCredentials[pid] = {
              ...(cfg.apiKey?.trim() ? { apiKey: cfg.apiKey.trim() } : {}),
              ...(cfg.baseUrl?.trim() ? { baseUrl: cfg.baseUrl.trim() } : {}),
            };
          }
        }
        const res = await fetch("/api/providers/models", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ providerId, userCredentials }),
        });
        const data = await res.json();
        if (res.status === 401) {
          handleAuthInvalidated(data.errorCode ?? "AUTH_REQUIRED", data.message, data.data);
          return;
        }
        if (!data.ok || !Array.isArray(data.models)) {
          setRemoteModels((prev) => ({
            ...prev,
            [providerId]: {
              models: prev[providerId]?.models ?? [],
              loading: false,
              error: data.message ?? "获取模型失败",
              fetchedAt: prev[providerId]?.fetchedAt ?? null,
            },
          }));
          return;
        }
        setRemoteModels((prev) => ({
          ...prev,
          [providerId]: {
            models: data.models as string[],
            loading: false,
            error: null,
            fetchedAt: Date.now(),
          },
        }));
      } catch (err) {
        setRemoteModels((prev) => ({
          ...prev,
          [providerId]: {
            models: prev[providerId]?.models ?? [],
            loading: false,
            error: err instanceof Error ? err.message : "网络请求失败",
            fetchedAt: prev[providerId]?.fetchedAt ?? null,
          },
        }));
      }
    },
    [handleAuthInvalidated],
  );

  const fetchAllReadyModels = React.useCallback(
    (
      providerList: ProviderPublicInfo[],
      overridesSnapshot?: ProviderUserOverridesMap,
    ) => {
      const effectiveOverrides = overridesSnapshot ?? overridesRef.current;
      const readyList = providerList.filter((p) =>
        isProviderReady(p, effectiveOverrides),
      );
      for (const p of readyList) {
        void fetchModelsForProvider(p.id, effectiveOverrides);
      }
    },
    [fetchModelsForProvider],
  );

  const applyBootstrapData = React.useCallback(
    (data: {
      user?: AuthUserView;
      session?: { id?: string; expiresAt?: string };
      idleTimeoutSeconds?: number;
      workspaceState: GlobalWorkspaceStatePayload;
      branchView: EffectiveBranchView;
      branches: VcsBranchSummary[];
      providers: ProviderPublicInfo[];
      pendingMainUpdates?: MainUpdateItem[];
      notifications?: MainUpdateItem[];
      unreadCount?: number;
      notificationCursor?: { lastSeenSeq: number };
      mergeRequests?: VcsMergeRequest[];
      groups?: ComparisonGroup[];
    }) => {
      applyingHydrationRef.current = true;
      stage1RunSeqRef.current += 1;
      stage2RunSeqRef.current += 1;
      skillMatchSeqRef.current += 1;
      setStage1Running(false);
      setStage2Running(false);

      if (data.user) {
        setAuthUser(data.user);
      }
      if (data.session?.expiresAt) {
        sessionExpiresAtRef.current = data.session.expiresAt;
      }
      if (typeof data.idleTimeoutSeconds === "number" && data.idleTimeoutSeconds > 0) {
        idleTimeoutSecondsRef.current = data.idleTimeoutSeconds;
      }

      const ws = data.workspaceState;
      const bv = data.branchView;
      ensureOutbox(ws.revision);

      setActiveBranch(bv.branch.name);
      setIsMainBranch(bv.branch.isProtected);
      setHeadCommitId(bv.headCommit.id);
      setBranchBaseCommitId(bv.baseCommitId || bv.headCommit.id);
      setIsDirtyBranch(bv.isDirty);
      setBehindCount(bv.behindCount);
      setAheadCount(bv.aheadCount);
      setDiffFromHead(bv.diffFromHead);
      setBranches(data.branches);
      if (data.mergeRequests) setMergeRequests(data.mergeRequests);

      const nextSkillsMap = buildSkillsMapFromBranchView(bv);
      setSkillsMap(nextSkillsMap);
      setSkills(
        Object.entries(nextSkillsMap)
          .map(([fileName, content]) => ({
            name: fileName.slice(0, -3),
            fileName,
            sizeBytes: new Blob([content]).size,
            updatedAt: bv.headCommit.createdAt,
          }))
          .sort((a, b) => a.fileName.localeCompare(b.fileName, "zh-CN")),
      );

      const snap = bv.snapshot;
      setStage1Inputs({
        systemPrompt: snap.stage1SystemPrompt,
        userPrompt: snap.stage1UserPrompt,
        fenceData: snap.stage1FenceData,
        dataSnapshot: snap.stage1DataSnapshot,
        knowledgeBase: snap.stage1KnowledgeBase,
        candidateDomains: snap.stage1CandidateDomains,
        outputSchema: snap.stage1OutputSchema,
      });

      const rt = bv.runtimeState;
      setStage1Target(ws.stage1Target);
      setStage1Params(sanitizeModelParams(ws.stage1Params));
      setStage1Collapsed(Boolean(ws.stage1Collapsed));
      setStage1Result(
        rt.stage1Result
          ? {
              ...(rt.stage1Result as Stage1RunView),
              params: sanitizeModelParams((rt.stage1Result as Stage1RunView).params),
            }
          : null,
      );
      setStage1Error(rt.stage1Error ?? null);

      setStage2ParallelMode(ws.stage2ParallelMode);
      setStage2SingleTarget(ws.stage2SingleTarget);
      setStage2ParallelSlots(
        (ws.stage2ParallelSlots ?? []).map((slot) => ({
          ...slot,
          slotId: slot.slotId || generateSlotId(),
          params: sanitizeModelParams(slot.params),
        })),
      );
      setStage2SingleParams(sanitizeModelParams(ws.stage2SingleParams));
      setStage2Collapsed(Boolean(ws.stage2Collapsed));

      setStage2Locked(rt.stage2Locked);
      setStage2LockedInputs(rt.stage2LockedInputs);
      setBranchStage2Templates({
        systemPrompt: snap.stage2SystemPrompt,
        userPrompt: snap.stage2UserPrompt,
        outputSchema: snap.stage2OutputSchema,
      });
      setSyncFence(rt.syncFence);
      setSyncSnapshot(rt.syncSnapshot);
      setSkillMatchStatus(rt.skillMatchStatus);
      setStage2Runs(
        ((rt.stage2Runs as Stage2RunItemView[]) ?? []).map((r, idx) => ({
          ...r,
          slotId: r.slotId || `cached_${idx}`,
          params: sanitizeModelParams(r.params),
        })),
      );
      setStage2LastPrompt(rt.stage2LastPrompt ?? null);
      setJustSavedGroup(rt.justSavedGroup);

      if (rt.stage2Locked && rt.stage2LockedInputs) {
        setStage2Inputs(rt.stage2LockedInputs);
      } else {
        setStage2Inputs({
          stage1Result: rt.stage2Stage1Result,
          systemPrompt: snap.stage2SystemPrompt,
          userPrompt: snap.stage2UserPrompt,
          skillName: rt.stage2SkillName,
          skillContent: rt.stage2SkillContent,
          fenceData: rt.syncFence ? snap.stage1FenceData : rt.stage2FenceData,
          dataSnapshot: rt.syncSnapshot
            ? snap.stage1DataSnapshot
            : rt.stage2DataSnapshot,
          outputSchema: snap.stage2OutputSchema,
        });
      }

      setProviders(data.providers);
      const serverOverrides = overridesFromServerProviders(data.providers);
      setOverrides(serverOverrides);
      setLegacyLocalOverrides(loadProviderOverrides());
      fetchAllReadyModels(data.providers, serverOverrides);

      setComparisonScope(ws.comparisonUi.scope);
      setComparisonViewMode(ws.comparisonUi.viewMode);
      setSelectedGroupId(ws.comparisonUi.selectedGroupId);
      if (data.groups) {
        setGroups(data.groups);
        if (!ws.comparisonUi.selectedGroupId && data.groups[0]) {
          setSelectedGroupId(data.groups[0].id);
        }
      }

      if (data.notifications) setNotifications(data.notifications);
      if (typeof data.unreadCount === "number") setUnreadCount(data.unreadCount);
      if (data.notificationCursor) setLastSeenSeq(data.notificationCursor.lastSeenSeq);
      if (data.pendingMainUpdates && data.pendingMainUpdates.length > 0) {
        setPendingPopupUpdates(data.pendingMainUpdates);
      }

      if (ws.uiPreferences.theme && ws.uiPreferences.theme !== theme) {
        setTheme(ws.uiPreferences.theme);
      }
      if (ws.uiPreferences.fontSize && ws.uiPreferences.fontSize !== fontSize) {
        setFontSize(ws.uiPreferences.fontSize as FontSizeLevel);
      }

      const effectiveUserId = data.user?.id ?? authUserRef.current?.id ?? null;
      const serverTour = normalizeOnboardingTourState(ws.onboardingTour);
      const localTour = effectiveUserId ? readLocalTourState(effectiveUserId) : null;
      const mergedTour = mergeTourStates(serverTour, localTour);
      setOnboardingTourState(mergedTour);
      if (effectiveUserId && (!localTour || isTourStateAhead(mergedTour, localTour))) {
        writeLocalTourState(effectiveUserId, mergedTour);
      }
      pendingTourBackfillRef.current = isTourStateAhead(mergedTour, serverTour)
        ? mergedTour
        : null;
    },
    [ensureOutbox, fetchAllReadyModels, fontSize, setFontSize, setTheme, theme],
  );

  const loadBootstrap = React.useCallback(async () => {
    const seq = ++bootstrapSeqRef.current;
    try {
      const res = await fetch("/api/workspace/bootstrap");
      if (seq !== bootstrapSeqRef.current) return false;
      if (res.status === 401) {
        const data = await res.json();
        if (seq !== bootstrapSeqRef.current) return false;
        resetClientWorkspaceState();
        setAuthUser(null);
        if (data.errorCode === "SESSION_EXPIRED") {
          setLoginNotice("超过 1 小时无操作，系统已自动登出，请重新登录。");
        } else if (data.errorCode === "SESSION_EVICTED") {
          setEvictionState({
            open: true,
            username: (data.data?.username as string | undefined) ?? "",
            evictedByDevice: data.data?.evictedByDevice as string | undefined,
          });
        }
        return false;
      }
      const data = await res.json();
      if (seq !== bootstrapSeqRef.current) return false;
      if (data.ok) {
        applyBootstrapData(data);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      if (seq === bootstrapSeqRef.current) {
        setBooting(false);
      }
    }
  }, [applyBootstrapData, resetClientWorkspaceState]);

  React.useEffect(() => {
    void loadBootstrap();
  }, []);

  const refreshGroups = React.useCallback(
    async (scope = comparisonScope, branch = activeBranch) => {
      const seq = ++groupsSeqRef.current;
      const res = await fetch(
        `/api/experiments?scope=${encodeURIComponent(scope)}&branch=${encodeURIComponent(branch)}`,
      );
      const data = await res.json();
      if (seq !== groupsSeqRef.current) return;
      if (handleIf401(res, data)) return;
      if (data.ok && Array.isArray(data.groups)) {
        setGroups(data.groups);
      }
    },
    [comparisonScope, activeBranch, handleIf401],
  );

  // Build current sync payload snapshot
  const buildCurrentSyncPayload = React.useCallback((): OutboxSyncPayload => {
    const resolvedTheme =
      theme === "dark" || theme === "system" ? theme : "light";
    const globalState: GlobalWorkspaceStatePayload = {
      activeBranch,
      revision: outboxRef.current?.getStatus().revision ?? 1,
      stage1Target,
      stage1Params,
      stage1Collapsed,
      stage2ParallelMode,
      stage2SingleTarget,
      stage2ParallelSlots,
      stage2SingleParams,
      stage2Collapsed,
      comparisonUi: {
        selectedGroupId,
        scope: comparisonScope,
        viewMode: comparisonViewMode,
      },
      uiPreferences: {
        theme: resolvedTheme,
        fontSize,
      },
      onboardingTour: onboardingTourState,
    };

    const branchSnapshot: WorkspaceAssetSnapshot = {
      stage1SystemPrompt: stage1Inputs.systemPrompt,
      stage1UserPrompt: stage1Inputs.userPrompt,
      stage1FenceData: stage1Inputs.fenceData,
      stage1DataSnapshot: stage1Inputs.dataSnapshot,
      stage1KnowledgeBase: stage1Inputs.knowledgeBase,
      stage1CandidateDomains: stage1Inputs.candidateDomains,
      stage1OutputSchema: stage1Inputs.outputSchema,
      stage2SystemPrompt: branchStage2Templates.systemPrompt,
      stage2UserPrompt: branchStage2Templates.userPrompt,
      stage2OutputSchema: branchStage2Templates.outputSchema,
      skills: skillsMap,
    };

    const branchRuntimeState: BranchRuntimeState = {
      stage1Result,
      stage1Error,
      stage2Stage1Result: stage2Inputs.stage1Result,
      stage2FenceData: stage2Inputs.fenceData,
      stage2DataSnapshot: stage2Inputs.dataSnapshot,
      stage2SkillName: stage2Inputs.skillName,
      stage2SkillContent: stage2Inputs.skillContent,
      stage2Locked,
      stage2LockedInputs,
      syncFence,
      syncSnapshot,
      skillMatchStatus,
      stage2Runs,
      stage2LastPrompt,
      justSavedGroup,
    };

    return {
      baseCommitId: branchBaseCommitId || headCommitId || undefined,
      state: globalState,
      branchSnapshot: isMainBranch ? undefined : branchSnapshot,
      branchRuntimeState,
    };
  }, [
    activeBranch,
    branchBaseCommitId,
    branchStage2Templates,
    comparisonScope,
    comparisonViewMode,
    fontSize,
    headCommitId,
    isMainBranch,
    justSavedGroup,
    onboardingTourState,
    selectedGroupId,
    skillMatchStatus,
    skillsMap,
    stage1Collapsed,
    stage1Error,
    stage1Inputs,
    stage1Params,
    stage1Result,
    stage1Target,
    stage2Collapsed,
    stage2Inputs,
    stage2LastPrompt,
    stage2Locked,
    stage2LockedInputs,
    stage2ParallelMode,
    stage2ParallelSlots,
    stage2Runs,
    stage2SingleParams,
    stage2SingleTarget,
    syncFence,
    syncSnapshot,
    theme,
  ]);

  React.useEffect(() => {
    if (!authUser) return;
    latestPayloadRef.current = buildCurrentSyncPayload();
  }, [authUser, buildCurrentSyncPayload]);

  // Debounced autosave when text/prompt/inputs change
  React.useEffect(() => {
    if (!authUser || booting || applyingHydrationRef.current || evictionState.open) return;
    outboxRef.current?.scheduleDebounced(buildCurrentSyncPayload());
  }, [stage1Inputs, stage2Inputs, skillsMap]);

  // Immediate flush on discrete control/runtime changes
  React.useEffect(() => {
    if (!authUser || booting || applyingHydrationRef.current || evictionState.open) return;
    void outboxRef.current?.flushNow(buildCurrentSyncPayload());
  }, [
    stage1Target,
    stage1Params,
    stage1Collapsed,
    stage1Result,
    stage1Error,
    stage2ParallelMode,
    stage2SingleTarget,
    stage2ParallelSlots,
    stage2SingleParams,
    stage2Collapsed,
    stage2Locked,
    syncFence,
    syncSnapshot,
    skillMatchStatus,
    stage2Runs,
    justSavedGroup,
    comparisonScope,
    comparisonViewMode,
    selectedGroupId,
    theme,
    fontSize,
    onboardingTourState,
  ]);

  // Clear hydration guard after all autosave effects in the hydrated commit finish
  React.useEffect(() => {
    if (applyingHydrationRef.current && !booting && authUser) {
      applyingHydrationRef.current = false;
      const backfill = pendingTourBackfillRef.current;
      if (backfill && !evictionState.open) {
        pendingTourBackfillRef.current = null;
        void outboxRef.current?.flushNow(buildCurrentSyncPayload());
      }
    }
  });

  // Auto-retry retained SyncOutbox edits when connectivity restores
  React.useEffect(() => {
    if (!authUser || evictionState.open) return;
    const handleOnline = () => {
      const status = outboxRef.current?.getStatus();
      if (status && status.hasPending && !status.frozen) {
        void outboxRef.current?.flushNow();
      }
    };
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [authUser, evictionState.open]);

  // SSE stream connection
  const authUserId = authUser?.id ?? null;
  const authSessionEpoch = authUser?.sessionEpoch ?? 0;

  React.useEffect(() => {
    if (!authUserId || evictionState.open) return;
    let closed = false;
    let hasConnectedOnce = false;
    let lastErrorProbeAt = 0;
    const es = new EventSource("/api/events/stream");

    const syncLiveMetadataAfterReconnect = () => {
      void fetch("/api/notifications")
        .then((r) => r.json())
        .then((d) => {
          if (d.ok) {
            if (Array.isArray(d.notifications)) setNotifications(d.notifications);
            if (typeof d.unreadCount === "number") setUnreadCount(d.unreadCount);
            if (d.cursor) setLastSeenSeq(d.cursor.lastSeenSeq);
          }
        })
        .catch(() => {});

      void fetch("/api/vcs/merge-requests")
        .then((r) => r.json())
        .then((d) => {
          if (d.ok && Array.isArray(d.mergeRequests)) {
            setMergeRequests(d.mergeRequests);
          }
        })
        .catch(() => {});

      void fetch("/api/vcs/branches")
        .then((r) => r.json())
        .then((d) => {
          if (d.ok && Array.isArray(d.branches)) {
            setBranches(d.branches);
            const cur = (d.branches as VcsBranchSummary[]).find(
              (b) => b.name === activeBranchRef.current,
            );
            if (cur) {
              setBehindCount(cur.behindCount);
              setAheadCount(cur.aheadCount);
            }
          }
        })
        .catch(() => {});

      if (activeBranchRef.current === "main") {
        void loadBootstrap();
      }
    };

    es.addEventListener("connected", () => {
      if (!hasConnectedOnce) {
        hasConnectedOnce = true;
        return;
      }
      void fetch("/api/auth/session")
        .then(async (res) => {
          const data = await res.json().catch(() => ({}));
          if (handleIf401(res, data)) {
            closed = true;
            es.close();
            return;
          }
          if (data.ok) {
            if (data.user) setAuthUser(data.user);
            if (data.session?.expiresAt) {
              sessionExpiresAtRef.current = data.session.expiresAt as string;
            }
            if (Array.isArray(data.pendingMainUpdates) && data.pendingMainUpdates.length > 0) {
              setPendingPopupUpdates(data.pendingMainUpdates);
            }
            syncLiveMetadataAfterReconnect();
          }
        })
        .catch(() => {});
    });

    es.addEventListener("session_evicted", (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data) as {
          username?: string;
          replacedByDevice?: string;
        };
        outboxRef.current?.freeze();
        closed = true;
        es.close();
        setEvictionState({
          open: true,
          username: data.username ?? authUserRef.current?.displayName ?? "",
          evictedByDevice: data.replacedByDevice,
        });
      } catch {
        // ignore parse error
      }
    });

    es.addEventListener("session_expired", () => {
      outboxRef.current?.freeze();
      closed = true;
      es.close();
      resetClientWorkspaceState();
      setAuthUser(null);
      setLoginNotice("超过 1 小时无操作，系统已自动登出，请重新登录。");
    });

    es.addEventListener("main_updated", (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as {
          seq: number;
          commitId: string;
          sourceBranch: string;
          actorUserId: string;
          actorUsername: string;
          summary: string;
        };
        if (payload.actorUserId === authUserId) return;
        const alreadyKnown = notificationsRef.current.some(
          (n) => n.seq === payload.seq,
        );
        const item: MainUpdateItem = {
          seq: payload.seq,
          commitId: payload.commitId,
          sourceBranch: payload.sourceBranch,
          actorUserId: payload.actorUserId,
          actorUsername: payload.actorUsername,
          title: `主干 main 更新（来自 ${payload.sourceBranch}）`,
          summary: { text: payload.summary },
          createdAt: new Date().toISOString(),
        };
        setLiveMainBanner(item);
        setNotifications((prev) => [item, ...prev.filter((n) => n.seq !== item.seq)]);
        if (!alreadyKnown) {
          setUnreadCount((c) => c + 1);
        }
        void fetch("/api/notifications/ack-live", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ seq: payload.seq }),
        });
        void fetch("/api/vcs/branches")
          .then((r) => r.json())
          .then((d) => {
            if (d.ok && Array.isArray(d.branches)) {
              setBranches(d.branches);
              const cur = (d.branches as VcsBranchSummary[]).find(
                (b) => b.name === activeBranchRef.current,
              );
              if (cur) {
                setBehindCount(cur.behindCount);
                setAheadCount(cur.aheadCount);
              }
            }
          });
        if (activeBranchRef.current === "main") {
          void loadBootstrap();
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener("role_changed", (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as {
          newRole: UserRole;
        };
        setAuthUser((prev) => (prev ? { ...prev, role: payload.newRole } : prev));
      } catch {
        // ignore
      }
    });

    es.addEventListener("mr_updated", () => {
      void fetch("/api/vcs/merge-requests")
        .then((r) => r.json())
        .then((d) => {
          if (d.ok && Array.isArray(d.mergeRequests)) {
            setMergeRequests(d.mergeRequests);
          }
        });
    });

    es.onerror = () => {
      if (closed) return;
      const now = Date.now();
      if (now - lastErrorProbeAt < 3000) return;
      lastErrorProbeAt = now;
      void fetch("/api/auth/session")
        .then(async (res) => {
          const data = await res.json().catch(() => ({}));
          if (handleIf401(res, data)) {
            closed = true;
            es.close();
          } else if (data.ok) {
            if (data.user) setAuthUser(data.user);
            if (Array.isArray(data.pendingMainUpdates) && data.pendingMainUpdates.length > 0) {
              setPendingPopupUpdates(data.pendingMainUpdates);
            }
            syncLiveMetadataAfterReconnect();
          }
        })
        .catch(() => {
          // transient network failure while offline; EventSource will retry
        });
    };

    return () => {
      closed = true;
      es.close();
    };
  }, [authUserId, authSessionEpoch, evictionState.open, handleIf401, loadBootstrap, resetClientWorkspaceState]);

  // 60s throttled activity heartbeat + multi-tab safe passive session expiry probe
  React.useEffect(() => {
    if (!authUserId || evictionState.open) return;

    let lastSentAt = Date.now();
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const scheduleIdleProbe = (delayMs?: number) => {
      if (disposed) return;
      if (idleTimer) clearTimeout(idleTimer);
      const fallbackMs = idleTimeoutSecondsRef.current * 1000;
      let targetMs = delayMs ?? fallbackMs;
      if (delayMs === undefined && sessionExpiresAtRef.current) {
        const parsed = Date.parse(sessionExpiresAtRef.current);
        if (Number.isFinite(parsed)) {
          targetMs = Math.max(1000, parsed - Date.now());
        }
      }
      idleTimer = setTimeout(() => {
        void (async () => {
          try {
            const res = await fetch("/api/auth/session");
            const data = await res.json().catch(() => ({}));
            if (handleIf401(res, data)) return;
            if (data.ok && data.session?.expiresAt) {
              sessionExpiresAtRef.current = data.session.expiresAt as string;
              if (typeof data.idleTimeoutSeconds === "number") {
                idleTimeoutSecondsRef.current = data.idleTimeoutSeconds;
              }
              const nextDelay = Math.max(
                1000,
                Date.parse(data.session.expiresAt as string) - Date.now(),
              );
              scheduleIdleProbe(nextDelay);
              return;
            }
          } catch {
            // retry shortly on transient network error
          }
          scheduleIdleProbe(30_000);
        })();
      }, targetMs);
    };

    const onActivity = () => {
      const nextFallbackMs = idleTimeoutSecondsRef.current * 1000;
      sessionExpiresAtRef.current = new Date(Date.now() + nextFallbackMs).toISOString();
      scheduleIdleProbe(nextFallbackMs);
      const now = Date.now();
      const effectiveHeartbeatMs = Math.min(
        ACTIVITY_HEARTBEAT_INTERVAL_MS,
        Math.max(5_000, Math.floor((idleTimeoutSecondsRef.current * 1000) / 3)),
      );
      if (now - lastSentAt >= effectiveHeartbeatMs) {
        lastSentAt = now;
        void fetch("/api/auth/heartbeat", { method: "POST" }).then(async (res) => {
          const data = await res.json().catch(() => ({}));
          if (handleIf401(res, data)) return;
          if (data.ok && data.expiresAt) {
            sessionExpiresAtRef.current = data.expiresAt as string;
            scheduleIdleProbe(
              Math.max(1000, Date.parse(data.expiresAt as string) - Date.now()),
            );
          }
        });
      }
    };

    scheduleIdleProbe();
    window.addEventListener("pointerdown", onActivity, { passive: true });
    window.addEventListener("keydown", onActivity, { passive: true });
    window.addEventListener("scroll", onActivity, { passive: true });

    return () => {
      disposed = true;
      if (idleTimer) clearTimeout(idleTimer);
      window.removeEventListener("pointerdown", onActivity);
      window.removeEventListener("keydown", onActivity);
      window.removeEventListener("scroll", onActivity);
    };
  }, [authUserId, authSessionEpoch, evictionState.open, handleIf401]);

  // Flush on tab hidden (full fetch) or pagehide (keepalive <= 60KB when not inFlight)
  React.useEffect(() => {
    if (!authUserId || evictionState.open) return;

    const onVisibility = () => {
      if (document.visibilityState !== "hidden") return;
      const payload = latestPayloadRef.current;
      const status = outboxRef.current?.getStatus();
      if (!payload || status?.frozen) return;
      if (status?.hasPending) {
        void outboxRef.current?.flushNow(payload);
      }
    };

    const onPageHide = () => {
      const payload = latestPayloadRef.current;
      const status = outboxRef.current?.getStatus();
      if (!payload || status?.frozen || !status?.hasPending || status?.inFlight) return;
      const body = JSON.stringify({
        expectedRevision: status.revision,
        ...payload,
      });
      const canKeepalive = new Blob([body]).size <= 60_000;
      void fetch("/api/workspace/state", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        ...(canKeepalive ? { keepalive: true } : {}),
        body,
      });
    };

    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [authUserId, evictionState.open]);

  // Auto-select & reconcile models strictly against provider customModels whitelist
  React.useEffect(() => {
    if (providers.length === 0) return;

    const availableTargets = listAvailableWhitelistTargets(providers, overrides);
    const modelsByProvider = new Map<ProviderId, Set<string>>();
    for (const target of availableTargets) {
      let set = modelsByProvider.get(target.providerId);
      if (!set) {
        set = new Set<string>();
        modelsByProvider.set(target.providerId, set);
      }
      set.add(target.modelId);
    }

    const isTargetAvailable = (target: ModelTarget | null): boolean => {
      if (!target) return false;
      return Boolean(modelsByProvider.get(target.providerId)?.has(target.modelId));
    };

    setStage1Target((prev) => {
      if (prev && isTargetAvailable(prev)) return prev;
      return availableTargets[0] ?? null;
    });

    setStage2SingleTarget((prev) => {
      if (prev && isTargetAvailable(prev)) return prev;
      return availableTargets[0] ?? null;
    });

    setStage2ParallelSlots((prev) => {
      const retained = prev.filter((slot) =>
        isTargetAvailable({ providerId: slot.providerId, modelId: slot.modelId }),
      );
      if (retained.length > 0) {
        return retained.length === prev.length ? prev : retained;
      }
      const fallback = availableTargets[0];
      if (!fallback) {
        return prev.length === 0 ? prev : [];
      }
      if (prev.length === 0 && !stage2ParallelModeRef.current) {
        return prev;
      }
      const seedTarget =
        stage2SingleTargetRef.current && isTargetAvailable(stage2SingleTargetRef.current)
          ? stage2SingleTargetRef.current
          : fallback;
      return [
        {
          slotId: generateSlotId(),
          providerId: seedTarget.providerId,
          modelId: seedTarget.modelId,
          params: { ...DEFAULT_MODEL_PARAMS },
        },
      ];
    });
  }, [providers, overrides, stage2ParallelMode]);

  // Inference elapsed timers
  React.useEffect(() => {
    if (!stage1Running) return;
    const start = Date.now();
    const timer = setInterval(() => setStage1Elapsed(Date.now() - start), 100);
    return () => clearInterval(timer);
  }, [stage1Running]);

  React.useEffect(() => {
    if (!stage2Running) return;
    const start = Date.now();
    const timer = setInterval(() => setStage2Elapsed(Date.now() - start), 100);
    return () => clearInterval(timer);
  }, [stage2Running]);

  // Sync Stage 1 fenceData & dataSnapshot to Stage 2
  React.useEffect(() => {
    if (stage2Locked) return;
    setStage2Inputs((prev) => {
      const nextFence = syncFence ? stage1Inputs.fenceData : prev.fenceData;
      const nextSnapshot = syncSnapshot ? stage1Inputs.dataSnapshot : prev.dataSnapshot;
      if (nextFence === prev.fenceData && nextSnapshot === prev.dataSnapshot) {
        return prev;
      }
      return {
        ...prev,
        fenceData: nextFence,
        dataSnapshot: nextSnapshot,
      };
    });
  }, [
    stage1Inputs.fenceData,
    stage1Inputs.dataSnapshot,
    syncFence,
    syncSnapshot,
    stage2Locked,
  ]);

  const skillMatchStatusRef = React.useRef(skillMatchStatus);
  skillMatchStatusRef.current = skillMatchStatus;

  const matchSkillForDomain = React.useCallback(
    async (domain: string, opts?: { preserveManualChoice?: boolean }) => {
      const seq = ++skillMatchSeqRef.current;
      const targetBranch = activeBranchRef.current;
      const trimmed = domain.trim();
      if (!trimmed) {
        if (
          opts?.preserveManualChoice &&
          (skillMatchStatusRef.current === "fallback" ||
            skillMatchStatusRef.current === "bare")
        ) {
          return;
        }
        setSkillMatchStatus("missing");
        setStage2Inputs((prev) => ({ ...prev, skillName: null, skillContent: "" }));
        return;
      }
      try {
        const res = await fetch(
          `/api/skills/match?domain=${encodeURIComponent(trimmed)}&branch=${encodeURIComponent(targetBranch)}`,
        );
        const data = await res.json();
        if (seq !== skillMatchSeqRef.current || activeBranchRef.current !== targetBranch) {
          return;
        }
        if (handleIf401(res, data)) return;
        if (data.ok && data.matched && data.skill) {
          setSkillMatchStatus("matched");
          setStage2Inputs((prev) => ({
            ...prev,
            skillName: data.skill.fileName,
            skillContent: data.skill.content,
          }));
        } else if (
          opts?.preserveManualChoice &&
          (skillMatchStatusRef.current === "fallback" ||
            skillMatchStatusRef.current === "bare")
        ) {
          return;
        } else {
          setSkillMatchStatus("missing");
          setStage2Inputs((prev) => ({
            ...prev,
            skillName: null,
            skillContent: "",
          }));
        }
      } catch {
        if (seq !== skillMatchSeqRef.current || activeBranchRef.current !== targetBranch) {
          return;
        }
        if (!opts?.preserveManualChoice) {
          setSkillMatchStatus("missing");
        }
      }
    },
    [handleIf401],
  );

  const flushOutboxBeforeMutation = React.useCallback(async () => {
    if (!authUserRef.current || evictionState.open) return;
    await outboxRef.current?.flushNow(buildCurrentSyncPayload());
  }, [buildCurrentSyncPayload, evictionState.open]);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await outboxRef.current?.flushBeforeLogout(LOGOUT_FLUSH_TIMEOUT_MS);
      outboxRef.current?.freeze();
      await fetch("/api/auth/logout", { method: "POST" });
      resetClientWorkspaceState();
      setAuthUser(null);
      setEvictionState({ open: false, username: "" });
      setLoginNotice(null);
    } finally {
      setLoggingOut(false);
    }
  };

  const handleEvictedLogout = async () => {
    outboxRef.current?.freeze();
    await fetch("/api/auth/logout", { method: "POST" });
    setEvictionState({ open: false, username: "" });
    resetClientWorkspaceState();
    setAuthUser(null);
  };

  const handleEvictedRelogin = async () => {
    const targetName = evictionState.username || authUser?.displayName || "";
    if (!targetName) return;
    const res = await fetch("/api/auth/relogin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: targetName }),
    });
    const data = await res.json();
    if (data.ok) {
      setEvictionState({ open: false, username: "" });
      await loadBootstrap();
    }
  };

  const handleSwitchBranch = async (branchName: string) => {
    await outboxRef.current?.flushNow(buildCurrentSyncPayload());
    const res = await fetch("/api/workspace/switch-branch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ branchName }),
    });
    const data = await res.json();
    if (handleIf401(res, data)) return;
    if (data.ok) {
      applyBootstrapData(data);
      if (comparisonScope === "branch") {
        void refreshGroups("branch", branchName);
      }
    }
  };

  const handleCreateBranchFromMain = React.useCallback(
    async (options?: { overrideTourState?: OnboardingTourState }): Promise<boolean> => {
      if (authUserRef.current && !evictionState.open) {
        const syncPayload = buildCurrentSyncPayload();
        const finalPayload = options?.overrideTourState
          ? {
              ...syncPayload,
              state: {
                ...syncPayload.state,
                onboardingTour: options.overrideTourState,
              },
            }
          : syncPayload;
        await outboxRef.current?.flushNow(finalPayload);
      }
      const base = `feat/${(authUserRef.current?.displayName ?? "dev").toLowerCase()}-${Date.now().toString(36).slice(-4)}`;
      const res = await fetch("/api/vcs/branches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: base, fromRef: "main", switchToBranch: true }),
      });
      const data = await res.json();
      if (handleIf401(res, data)) return false;
      if (data.ok) {
        await loadBootstrap();
        setGitSheetTab("branches");
        setGitSheetOpen(true);
        return true;
      }
      return false;
    },
    [buildCurrentSyncPayload, evictionState.open, handleIf401, loadBootstrap],
  );

  const handleRescueConflictBranch = async (fromCommitId: string) => {
    const syncPayload = buildCurrentSyncPayload();
    const rescueName = `feat/rescue-${Date.now().toString(36).slice(-4)}`;
    const res = await fetch("/api/vcs/branches", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: rescueName,
        fromRef: fromCommitId,
        switchToBranch: false,
      }),
    });
    const data = await res.json();
    if (handleIf401(res, data) || !data.ok) return;

    await fetch("/api/vcs/branch-draft", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        branchName: rescueName,
        baseCommitId: fromCommitId,
        snapshot: syncPayload.branchSnapshot,
        runtimeState: syncPayload.branchRuntimeState,
      }),
    });

    await handleSwitchBranch(rescueName);
  };

  const handleSaveProviderConfigs = async (
    payload: Partial<Record<ProviderId, ProviderSecretUpdateInput>>,
    _nextOverrides: ProviderUserOverridesMap,
  ): Promise<{ ok: boolean; message?: string }> => {
    const res = await fetch("/api/providers", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ overrides: payload }),
    });
    const data = await res.json();
    if (handleIf401(res, data)) {
      return { ok: false, message: data.message ?? "会话已失效" };
    }
    if (!res.ok || !data.ok) {
      return { ok: false, message: data.message ?? "保存失败" };
    }
    setProviders(data.providers);
    setOverrides(overridesFromServerProviders(data.providers));
    return { ok: true };
  };

  const handleImportLegacyOverrides = async () => {
    const payload: Partial<Record<ProviderId, ProviderSecretUpdateInput>> = {};
    for (const [pid, cfg] of Object.entries(legacyLocalOverrides)) {
      if (!cfg) continue;
      payload[pid as ProviderId] = {
        ...(cfg.apiKey?.trim() ? { apiKey: cfg.apiKey.trim() } : {}),
        ...(cfg.baseUrl?.trim() ? { baseUrl: cfg.baseUrl.trim() } : {}),
        customModels: cfg.customModels ?? [],
      };
    }
    const res = await handleSaveProviderConfigs(payload, {
      ...overrides,
      ...legacyLocalOverrides,
    });
    if (res.ok) {
      try {
        window.localStorage.removeItem(OVERRIDES_STORAGE_KEY);
      } catch {
        // ignore
      }
      setLegacyLocalOverrides({});
      await loadBootstrap();
    }
  };

  const handleResetDefault = async () => {
    if (isMainBranch) return;
    const res = await fetch("/api/presets/default");
    const data = await res.json();
    if (handleIf401(res, data) || !data.ok || !data.preset) return;
    setStage1Inputs(data.preset.stage1);
    setStage1Result(null);
    setStage1Error(null);
    setStage2Locked(false);
    setStage2LockedInputs(null);
    setBranchStage2Templates({
      systemPrompt: data.preset.stage2.systemPrompt,
      userPrompt: data.preset.stage2.userPrompt,
      outputSchema: data.preset.stage2.outputSchema,
    });
    setSyncFence(true);
    setSyncSnapshot(true);
    setStage2Runs([]);
    setJustSavedGroup(false);
    setSkillMatchStatus("missing");
    setStage2Inputs({
      stage1Result: {
        thinking_process: "",
        recommended_scene: "",
        recommended_domain: "",
      },
      systemPrompt: data.preset.stage2.systemPrompt,
      userPrompt: data.preset.stage2.userPrompt,
      outputSchema: data.preset.stage2.outputSchema,
      skillName: null,
      skillContent: "",
      fenceData: data.preset.stage1.fenceData,
      dataSnapshot: data.preset.stage1.dataSnapshot,
    });
    if (Array.isArray(data.skills)) {
      setSkills(data.skills);
    }
  };

  const handleRunStage1 = async () => {
    if (!stage1Target) return;
    const submittedParams = sanitizeModelParams(stage1Params);
    const runSeq = ++stage1RunSeqRef.current;
    const runBranch = activeBranchRef.current;
    const runUserId = authUserRef.current?.id;
    setStage1Running(true);
    setStage1Elapsed(0);
    setStage1Error(null);

    try {
      const res = await fetch("/api/run/stage1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inputs: stage1Inputs,
          target: stage1Target,
          params: submittedParams,
        }),
      });
      const data = await res.json();
      if (
        runSeq !== stage1RunSeqRef.current ||
        activeBranchRef.current !== runBranch ||
        authUserRef.current?.id !== runUserId
      ) {
        return;
      }
      if (res.status === 401) {
        handleAuthInvalidated(data.errorCode ?? "AUTH_REQUIRED", data.message, data.data);
        return;
      }
      if (!data.ok) {
        setStage1Error({
          errorCode: data.errorCode ?? "ERROR",
          message: data.message ?? "Stage 1 执行失败",
          detail: data.detail,
          rawContent: data.rawContent,
        });
        return;
      }

      const runView: Stage1RunView = {
        providerId: data.providerId,
        modelId: data.modelId,
        params: sanitizeModelParams(data.params ?? submittedParams),
        result: data.result,
        renderedPrompt: data.renderedPrompt,
        rawResponse: data.rawResponse,
        latencyMs: data.latencyMs,
        usage: data.usage,
      };
      setStage1Result(runView);

      if (!stage2Locked) {
        setStage2Runs([]);
        setJustSavedGroup(false);
        setStage2Inputs((prev) => ({
          ...prev,
          stage1Result: data.result,
          ...(syncFence ? { fenceData: stage1Inputs.fenceData } : {}),
          ...(syncSnapshot ? { dataSnapshot: stage1Inputs.dataSnapshot } : {}),
        }));
        void matchSkillForDomain(data.result.recommended_domain);
      }
    } catch (err) {
      if (
        runSeq !== stage1RunSeqRef.current ||
        activeBranchRef.current !== runBranch ||
        authUserRef.current?.id !== runUserId
      ) {
        return;
      }
      setStage1Error({
        errorCode: "NETWORK_ERROR",
        message: err instanceof Error ? err.message : "请求失败",
      });
    } finally {
      if (runSeq === stage1RunSeqRef.current) {
        setStage1Running(false);
      }
    }
  };

  const executeStage2Slots = async (
    slots: Stage2RunSlot[],
    mergeWithExisting: boolean,
  ) => {
    if (slots.length === 0) return;
    const normalizedSlots = slots.map((slot) => ({
      ...slot,
      params: sanitizeModelParams(slot.params),
    }));
    const runSeq = ++stage2RunSeqRef.current;
    const runBranch = activeBranchRef.current;
    const runUserId = authUserRef.current?.id;
    setStage2Running(true);
    setStage2Elapsed(0);
    setJustSavedGroup(false);

    const applyRuns = (nextRuns: Stage2RunItemView[]) => {
      if (mergeWithExisting) {
        setStage2Runs((prev) => mergeStage2RetryRunsBySlotId(prev, nextRuns));
      } else {
        setStage2Runs(nextRuns);
      }
    };

    try {
      const res = await fetch("/api/run/stage2", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inputs: stage2Inputs,
          slots: normalizedSlots,
        }),
      });
      const data = await res.json();
      if (
        runSeq !== stage2RunSeqRef.current ||
        activeBranchRef.current !== runBranch ||
        authUserRef.current?.id !== runUserId
      ) {
        return;
      }
      if (res.status === 401) {
        handleAuthInvalidated(data.errorCode ?? "AUTH_REQUIRED", data.message, data.data);
        return;
      }
      if (!data.ok) {
        applyRuns(
          normalizedSlots.map((slot) => ({
            ok: false,
            slotId: slot.slotId,
            providerId: slot.providerId,
            modelId: slot.modelId,
            params: slot.params,
            errorCode: data.errorCode ?? "ERROR",
            message: data.message ?? "Stage 2 执行失败",
            detail: data.detail,
            latencyMs: 0,
          })),
        );
        return;
      }

      setStage2LastPrompt(data.renderedPrompt);
      const nextRuns = (data.runs as Stage2RunItemView[]).map((r) => ({
        ...r,
        params: sanitizeModelParams(r.params),
      }));
      applyRuns(nextRuns);
    } catch (err) {
      if (
        runSeq !== stage2RunSeqRef.current ||
        activeBranchRef.current !== runBranch ||
        authUserRef.current?.id !== runUserId
      ) {
        return;
      }
      applyRuns(
        normalizedSlots.map((slot) => ({
          ok: false,
          slotId: slot.slotId,
          providerId: slot.providerId,
          modelId: slot.modelId,
          params: slot.params,
          errorCode: "NETWORK_ERROR",
          message: err instanceof Error ? err.message : "请求失败",
          latencyMs: 0,
        })),
      );
    } finally {
      if (runSeq === stage2RunSeqRef.current) {
        setStage2Running(false);
      }
    }
  };

  const handleChangeStage2ParallelMode = React.useCallback(
    (nextParallel: boolean) => {
      setStage2ParallelMode(nextParallel);
      if (nextParallel && stage2ParallelSlots.length === 0) {
        const availableTargets = listAvailableWhitelistTargets(providers, overrides);
        const seedTarget = stage2SingleTarget ?? availableTargets[0] ?? null;
        if (seedTarget) {
          setStage2ParallelSlots([
            {
              slotId: generateSlotId(),
              providerId: seedTarget.providerId,
              modelId: seedTarget.modelId,
              params: sanitizeModelParams(stage2SingleParams),
            },
          ]);
        }
      }
    },
    [
      overrides,
      providers,
      stage2ParallelSlots.length,
      stage2SingleParams,
      stage2SingleTarget,
    ],
  );

  const handleRunStage2 = async () => {
    const slots: Stage2RunSlot[] = stage2ParallelMode
      ? stage2ParallelSlots
      : stage2SingleTarget
        ? [
            {
              slotId: "single",
              providerId: stage2SingleTarget.providerId,
              modelId: stage2SingleTarget.modelId,
              params: sanitizeModelParams(stage2SingleParams),
            },
          ]
        : [];
    if (slots.length === 0) return;
    await executeStage2Slots(slots, false);
  };

  const handleRetrySlotStage2 = async (slot: Stage2RunSlot) => {
    await executeStage2Slots([slot], true);
  };

  const handleSaveComparison = async () => {
    const okRuns = stage2Runs.filter((r) => r.ok);
    if (okRuns.length === 0) return;
    setSavingComparison(true);

    const rendered = stage2LastPrompt ?? renderStage2Prompt(stage2Inputs);
    const stage1ModelLabel = stage1Result
      ? `${stage1Result.providerId}:${stage1Result.modelId}`
      : "manual";

    try {
      const res = await fetch("/api/experiments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchName: activeBranch,
          baseCommitId: headCommitId || undefined,
          stage1Inputs,
          stage1Output: stage2Inputs.stage1Result,
          stage2Inputs,
          runs: okRuns.map((r) => ({
            providerId: r.providerId,
            modelId: r.modelId,
            params: sanitizeModelParams(r.params),
            stage1Model: stage1ModelLabel,
            stage2Output: r.result,
            renderedPrompt: rendered,
            rawResponse: r.rawResponse,
            latencyMs: r.latencyMs,
            usage: r.usage,
          })),
        }),
      });
      const data = await res.json();
      if (handleIf401(res, data)) return;
      if (data.ok && Array.isArray(data.groups)) {
        await refreshGroups(comparisonScope, activeBranch);
        if (data.group?.id) {
          setSelectedGroupId(data.group.id);
        }
        setJustSavedGroup(true);
      }
    } finally {
      setSavingComparison(false);
    }
  };

  const handleQuickUploadSkill = async (file: File) => {
    await flushOutboxBeforeMutation();
    const formData = new FormData();
    formData.set("overwrite", "true");
    formData.set("branchName", activeBranch);
    formData.append("files", file);
    const res = await fetch("/api/skills", { method: "POST", body: formData });
    const data = await res.json();
    if (handleIf401(res, data)) return;
    if (data.ok && Array.isArray(data.skills)) {
      setSkills(data.skills);
      if (data.branchView?.snapshot?.skills) {
        setSkillsMap(data.branchView.snapshot.skills);
      }
      if (!stage2Locked && stage2Inputs.stage1Result.recommended_domain) {
        await matchSkillForDomain(stage2Inputs.stage1Result.recommended_domain, {
          preserveManualChoice: true,
        });
      }
    }
  };

  const handleSelectFallbackSkill = async (fileName: string) => {
    const res = await fetch(
      `/api/skills/${encodeURIComponent(fileName)}?branch=${encodeURIComponent(activeBranch)}`,
    );
    const data = await res.json();
    if (handleIf401(res, data)) return;
    if (data.ok && data.skill) {
      setSkillMatchStatus("fallback");
      setStage2Inputs((prev) => ({
        ...prev,
        skillName: data.skill.fileName,
        skillContent: data.skill.content,
      }));
    }
  };

  const handleAllowBareRun = () => {
    setSkillMatchStatus("bare");
    setStage2Inputs((prev) => ({
      ...prev,
      skillName: null,
      skillContent: "",
    }));
  };

  const handleSkillsChanged = async (
    nextSkills: SkillMeta[],
    nextBranchView?: EffectiveBranchView,
  ) => {
    if (nextBranchView && nextBranchView.branch.name === activeBranchRef.current) {
      applyingHydrationRef.current = true;
      const nextSkillsMap = buildSkillsMapFromBranchView(nextBranchView);
      setSkills(nextSkills);
      setSkillsMap(nextSkillsMap);
      setIsDirtyBranch(Boolean(nextBranchView.isDirty));
      setDiffFromHead(nextBranchView.diffFromHead ?? EMPTY_DIFF);
      setHeadCommitId(nextBranchView.headCommit.id);
      if (nextBranchView.baseCommitId) {
        setBranchBaseCommitId(nextBranchView.baseCommitId);
      }
    } else {
      setSkills(nextSkills);
      await loadBootstrap();
    }
    if (!stage2Locked && stage2Inputs.stage1Result.recommended_domain) {
      void matchSkillForDomain(stage2Inputs.stage1Result.recommended_domain, {
        preserveManualChoice: true,
      });
    }
  };

  const handleRenameGroup = async (groupId: string, title: string) => {
    const res = await fetch(
      `/api/experiments/groups/${encodeURIComponent(groupId)}?scope=${encodeURIComponent(comparisonScope)}&branch=${encodeURIComponent(activeBranch)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      },
    );
    const data = await res.json();
    if (handleIf401(res, data)) return;
    if (data.ok && Array.isArray(data.groups)) {
      setGroups(data.groups);
    }
  };

  const handleDeleteRun = async (runId: string) => {
    const res = await fetch(
      `/api/experiments/${encodeURIComponent(runId)}?scope=${encodeURIComponent(comparisonScope)}&branch=${encodeURIComponent(activeBranch)}`,
      { method: "DELETE" },
    );
    const data = await res.json();
    if (handleIf401(res, data)) return;
    if (data.ok && Array.isArray(data.groups)) {
      setGroups(data.groups);
    }
  };

  const handleResolveConflict = async (
    ctx: ConflictContextPayload,
    resolutions: Record<string, ConflictResolutionChoice>,
  ) => {
    setResolvingConflict(true);
    setConflictError(null);
    try {
      const endpoint =
        ctx.mode === "sync-main"
          ? "/api/vcs/branch-sync-main"
          : "/api/vcs/branch-sync-head";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchName: ctx.branchName,
          resolutions,
        }),
      });
      const data = await res.json();
      if (handleIf401(res, data)) {
        setConflictContext(null);
        return;
      }
      if (data.ok) {
        setConflictContext(null);
        setConflictError(null);
        await loadBootstrap();
      } else {
        setConflictError(data.message ?? "冲突解决失败，请重试");
      }
    } catch (err) {
      setConflictError(err instanceof Error ? err.message : "网络请求失败");
    } finally {
      setResolvingConflict(false);
    }
  };

  const handleAckPopup = async (action: "sync" | "main" | "dismiss") => {
    const maxSeq = pendingPopupUpdates.reduce((m, i) => Math.max(m, i.seq), 0);
    setPendingPopupUpdates([]);
    if (action === "sync") {
      setGitSheetTab("branches");
      setGitSheetOpen(true);
    }
    if (maxSeq > 0) {
      const res = await fetch("/api/notifications/ack-popup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seq: maxSeq }),
      });
      const data = await res.json().catch(() => ({}));
      if (handleIf401(res, data)) return;
    }
    if (action === "main") {
      await handleSwitchBranch("main");
    }
  };

  const handleMarkAllNotificationsSeen = async () => {
    const maxSeq = notifications.reduce((m, i) => Math.max(m, i.seq), lastSeenSeq);
    setUnreadCount(0);
    setLastSeenSeq(maxSeq);
    const res = await fetch("/api/notifications/ack-seen", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seq: maxSeq }),
    });
    const data = await res.json().catch(() => ({}));
    handleIf401(res, data);
  };

  const readyProviderCount = React.useMemo(
    () => providers.filter((p) => isProviderReady(p, overrides)).length,
    [providers, overrides],
  );

  const hasStage1Result = Boolean(
    stage1Result || stage2Inputs.stage1Result.recommended_domain.trim(),
  );

  const hasActiveSystemModalForTour =
    evictionState.open ||
    Boolean(conflictContext) ||
    skillsSheetOpen ||
    providersSheetOpen ||
    gitSheetOpen ||
    governanceSheetOpen;

  const hasBlockingModalForTour =
    hasActiveSystemModalForTour || pendingPopupUpdates.length > 0;

  React.useEffect(() => {
    if (booting || !authUser) return;
    if (
      shouldAutoStartOnboardingTour({
        tourState: onboardingTourState,
        currentVersion: ONBOARDING_TOUR_VERSION,
        hasBlockingModal: hasBlockingModalForTour,
        alreadyAutoTriggered: tourAutoTriggeredRef.current,
      })
    ) {
      tourAutoTriggeredRef.current = true;
      setTourStepIndex(0);
      setTourOpen(true);
    }
  }, [booting, authUser, onboardingTourState, hasBlockingModalForTour]);

  React.useEffect(() => {
    if (hasActiveSystemModalForTour && tourOpen) {
      setTourOpen(false);
    }
  }, [hasActiveSystemModalForTour, tourOpen]);

  const restoreTourFocus = React.useCallback(() => {
    const target = tourReturnFocusRef.current;
    tourReturnFocusRef.current = null;
    if (target && typeof window !== "undefined") {
      window.requestAnimationFrame(() => {
        if (target.isConnected && typeof target.focus === "function") {
          target.focus();
        }
      });
    }
  }, []);

  const handleStartTour = React.useCallback(() => {
    if (typeof document !== "undefined") {
      tourReturnFocusRef.current = resolveTourReturnFocusTarget(
        document.activeElement,
        document,
      );
    }
    setSkillsSheetOpen(false);
    setProvidersSheetOpen(false);
    setGitSheetOpen(false);
    setGovernanceSheetOpen(false);
    setTourStepIndex(0);
    setTourOpen(true);
  }, []);

  const handleCompleteTour = React.useCallback(() => {
    const next = resolveNextTourStatus(
      onboardingTourState,
      "complete",
      new Date().toISOString(),
    );
    setTourOpen(false);
    setOnboardingTourState(next);
    if (authUser) {
      writeLocalTourState(authUser.id, next);
    }
    restoreTourFocus();
  }, [onboardingTourState, authUser, restoreTourFocus]);

  const handleDismissTour = React.useCallback(() => {
    const next = resolveNextTourStatus(
      onboardingTourState,
      "dismiss",
      new Date().toISOString(),
    );
    setTourOpen(false);
    if (next !== onboardingTourState) {
      setOnboardingTourState(next);
      if (authUser) {
        writeLocalTourState(authUser.id, next);
      }
    }
    restoreTourFocus();
  }, [onboardingTourState, authUser, restoreTourFocus]);

  const handlePrepareTourStep = React.useCallback(
    (step: TourStepDefinition) => {
      if (step.expandPanel === "stage1" && stage1Collapsed) {
        setStage1Collapsed(false);
      } else if (step.expandPanel === "stage2" && stage2Collapsed) {
        setStage2Collapsed(false);
      }
    },
    [stage1Collapsed, stage2Collapsed],
  );

  const handleQuickOpenProvidersFromTour = React.useCallback(() => {
    const next = resolveNextTourStatus(
      onboardingTourState,
      "complete",
      new Date().toISOString(),
    );
    setTourOpen(false);
    setOnboardingTourState(next);
    if (authUser) {
      writeLocalTourState(authUser.id, next);
    }
    tourReturnFocusRef.current = null;
    setProvidersSheetOpen(true);
  }, [onboardingTourState, authUser]);

  const handleQuickCreateBranchFromTour = React.useCallback(async () => {
    const next = resolveNextTourStatus(
      onboardingTourState,
      "complete",
      new Date().toISOString(),
    );
    setTourOpen(false);
    tourReturnFocusRef.current = null;
    if (authUser) {
      writeLocalTourState(authUser.id, next);
    }
    const branched = await handleCreateBranchFromMain({ overrideTourState: next });
    if (!branched) {
      setOnboardingTourState(next);
    }
  }, [onboardingTourState, authUser, handleCreateBranchFromMain]);

  if (booting) {
    return (
      <div className="mx-auto max-w-[1480px] space-y-6 px-4 py-8 sm:px-6">
        <Skeleton className="h-14 w-full rounded-xl" />
        <Skeleton className="h-[460px] w-full rounded-2xl" />
        <Skeleton className="h-[220px] w-full rounded-2xl" />
      </div>
    );
  }

  if (!authUser) {
    return (
      <LoginScreen
        noticeMessage={loginNotice}
        onLoginSuccess={(payload) => {
          setBooting(true);
          setLoginNotice(null);
          setAuthUser(payload.user);
          if (payload.pendingMainUpdates.length > 0) {
            setPendingPopupUpdates(payload.pendingMainUpdates);
          }
          void loadBootstrap();
        }}
      />
    );
  }

  const syncStatusLabel = syncStatus.inFlight
    ? "同步中…"
    : syncStatus.hasPending
      ? "待保存"
      : syncStatus.lastError
        ? "同步异常"
        : syncStatus.lastSavedAt
          ? "已云端保存"
          : null;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <TopBar
        currentUserId={authUser.id}
        username={authUser.displayName}
        userRole={authUser.role}
        activeBranch={activeBranch}
        isMainBranch={isMainBranch}
        isDirtyBranch={isDirtyBranch}
        behindCount={behindCount}
        aheadCount={aheadCount}
        syncingStatusText={syncStatusLabel}
        loggingOut={loggingOut}
        notifications={notifications}
        unreadCount={unreadCount}
        lastSeenSeq={lastSeenSeq}
        skillCount={skills.length}
        readyProviderCount={readyProviderCount}
        totalProviderCount={providers.length || 6}
        tourPending={
          onboardingTourState.status === "pending" ||
          onboardingTourState.version < ONBOARDING_TOUR_VERSION
        }
        onResetDefault={() => void handleResetDefault()}
        onOpenSkills={() => {
          setSkillFocusName(null);
          setSkillsSheetOpen(true);
        }}
        onOpenProviders={() => setProvidersSheetOpen(true)}
        onOpenGitSheet={() => {
          void flushOutboxBeforeMutation();
          setGitFocusCommitId(null);
          setGitSheetTab("branches");
          setGitSheetOpen(true);
        }}
        onOpenGovernanceSheet={() => setGovernanceSheetOpen(true)}
        onStartTour={handleStartTour}
        onMarkAllNotificationsSeen={() => void handleMarkAllNotificationsSeen()}
        onSyncFromNotification={() => {
          void flushOutboxBeforeMutation();
          setGitSheetTab("branches");
          setGitSheetOpen(true);
        }}
        onInspectCommit={(commitId) => {
          void flushOutboxBeforeMutation();
          setGitFocusCommitId(commitId);
          setGitSheetTab("history");
          setGitSheetOpen(true);
        }}
        onLogout={() => void handleLogout()}
      />

      <main className="mx-auto max-w-[1480px] space-y-5 px-4 py-6 sm:px-6">
        {isMainBranch && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300/80 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
            <div className="flex items-center gap-2">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>
                当前正在浏览受保护主干分支 <strong>main</strong>（Prompt 与 Skill 为只读基线，可正常跑测试验证）
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void handleCreateBranchFromMain()}
              className="h-7 gap-1 bg-card px-2.5 text-xs"
            >
              <GitBranch className="h-3 w-3" />
              基于 main 新建开发分支
            </Button>
          </div>
        )}

        {liveMainBanner && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/40 bg-primary/5 px-4 py-2.5 text-xs">
            <div className="flex items-center gap-2">
              <GitMerge className="h-3.5 w-3.5 text-primary" />
              <span>
                <strong>{liveMainBanner.actorUsername}</strong> 刚刚将{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono">
                  {liveMainBanner.sourceBranch}
                </code>{" "}
                合入 main（{liveMainBanner.summary.text}）
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setLiveMainBanner(null);
                  setGitSheetTab("branches");
                  setGitSheetOpen(true);
                }}
                className="h-7 px-2.5 text-xs"
              >
                查看差异并同步
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setLiveMainBanner(null)}
                className="h-7 w-7 p-0"
                aria-label="关闭提醒"
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}

        <Stage1Panel
          inputs={stage1Inputs}
          onChangeInputs={setStage1Inputs}
          readOnly={isMainBranch}
          providers={providers}
          overrides={overrides}
          target={stage1Target}
          onChangeTarget={setStage1Target}
          params={stage1Params}
          onChangeParams={setStage1Params}
          running={stage1Running}
          elapsedMs={stage1Elapsed}
          collapsed={stage1Collapsed}
          onToggleCollapsed={setStage1Collapsed}
          runResult={stage1Result}
          errorState={stage1Error}
          onRun={() => void handleRunStage1()}
          onOpenProviders={() => setProvidersSheetOpen(true)}
        />

        <Stage2Panel
          hasStage1Result={hasStage1Result}
          inputs={stage2Inputs}
          onChangeInputs={(next) => {
            const domainChanged =
              next.stage1Result.recommended_domain !==
              stage2Inputs.stage1Result.recommended_domain;
            setJustSavedGroup(false);
            setStage2Inputs(next);
            if (!stage2Locked) {
              setBranchStage2Templates({
                systemPrompt: next.systemPrompt,
                userPrompt: next.userPrompt,
                outputSchema: next.outputSchema,
              });
              if (domainChanged) {
                void matchSkillForDomain(next.stage1Result.recommended_domain);
              }
            }
          }}
          readOnlyAssets={isMainBranch}
          locked={stage2Locked}
          onToggleLock={(nextLocked) => {
            setStage2Locked(nextLocked);
            setStage2LockedInputs(nextLocked ? stage2Inputs : null);
          }}
          syncFence={syncFence}
          onToggleSyncFence={setSyncFence}
          syncSnapshot={syncSnapshot}
          onToggleSyncSnapshot={setSyncSnapshot}
          skillMatchStatus={skillMatchStatus}
          skills={skills}
          onQuickUploadSkill={(f) => void handleQuickUploadSkill(f)}
          onSelectFallbackSkill={(name) => void handleSelectFallbackSkill(name)}
          onAllowBareRun={handleAllowBareRun}
          onOpenSkillDoc={(name) => {
            setSkillFocusName(name ?? null);
            setSkillsSheetOpen(true);
          }}
          providers={providers}
          overrides={overrides}
          parallelMode={stage2ParallelMode}
          onChangeParallelMode={handleChangeStage2ParallelMode}
          singleTarget={stage2SingleTarget}
          onChangeSingleTarget={setStage2SingleTarget}
          singleParams={stage2SingleParams}
          onChangeSingleParams={setStage2SingleParams}
          parallelSlots={stage2ParallelSlots}
          onChangeParallelSlots={setStage2ParallelSlots}
          running={stage2Running}
          elapsedMs={stage2Elapsed}
          collapsed={stage2Collapsed}
          onToggleCollapsed={setStage2Collapsed}
          runs={stage2Runs}
          lastRenderedPrompt={stage2LastPrompt}
          savingComparison={savingComparison}
          justSavedGroup={justSavedGroup}
          onRun={() => void handleRunStage2()}
          onRetrySlot={(slot) => void handleRetrySlotStage2(slot)}
          onSaveComparison={() => void handleSaveComparison()}
          onOpenProviders={() => setProvidersSheetOpen(true)}
        />

        <ComparisonPanel
          groups={groups}
          selectedGroupId={selectedGroupId}
          scope={comparisonScope}
          viewMode={comparisonViewMode}
          currentUserId={authUser.id}
          currentRole={authUser.role}
          onChangeScope={(nextScope) => {
            setComparisonScope(nextScope);
            void refreshGroups(nextScope, activeBranch);
          }}
          onChangeViewMode={setComparisonViewMode}
          onSelectGroup={setSelectedGroupId}
          onRenameGroup={handleRenameGroup}
          onDeleteRun={handleDeleteRun}
        />
      </main>

      <SkillLibrarySheet
        open={skillsSheetOpen}
        onOpenChange={(nextOpen) => {
          if (nextOpen) {
            void flushOutboxBeforeMutation();
          }
          setSkillsSheetOpen(nextOpen);
        }}
        skills={skills}
        activeBranch={activeBranch}
        branchVersionKey={`${activeBranch}:${headCommitId}:${skills.length}`}
        onBeforeSkillMutation={flushOutboxBeforeMutation}
        onSkillsChanged={(next, branchView) => void handleSkillsChanged(next, branchView)}
        initialSelectName={skillFocusName}
        readOnlyMain={isMainBranch}
        onRequestNewBranch={() => {
          setSkillsSheetOpen(false);
          setGitSheetTab("branches");
          setGitSheetOpen(true);
        }}
        onAuthInvalidated={handleAuthInvalidated}
      />

      <ProviderConfigSheet
        open={providersSheetOpen}
        onOpenChange={setProvidersSheetOpen}
        providers={providers}
        overrides={overrides}
        remoteModels={remoteModels}
        hasLegacyLocalOverrides={hasLegacyLocalOverrides(
          legacyLocalOverrides,
          providers,
        )}
        onImportLegacyOverrides={handleImportLegacyOverrides}
        onSaveProviderConfigs={handleSaveProviderConfigs}
        onFetchModels={(pid, snap) => void fetchModelsForProvider(pid, snap)}
        onFetchAllReadyModels={() => fetchAllReadyModels(providers)}
      />

      <GitCollabSheet
        open={gitSheetOpen}
        onOpenChange={setGitSheetOpen}
        initialTab={gitSheetTab}
        focusCommitId={gitFocusCommitId}
        currentUserId={authUser.id}
        currentRole={authUser.role}
        activeBranch={activeBranch}
        headCommitId={headCommitId}
        baseCommitId={branchBaseCommitId}
        isDirty={isDirtyBranch}
        diffFromHead={diffFromHead}
        branches={branches}
        mergeRequests={mergeRequests}
        comparisonGroups={groups}
        onSwitchBranch={handleSwitchBranch}
        onRefreshWorkspace={async () => {
          await loadBootstrap();
        }}
        onBeforeVcsMutation={flushOutboxBeforeMutation}
        onCancelPendingSync={() => outboxRef.current?.cancelPending()}
        onRescueConflictBranch={handleRescueConflictBranch}
        onOpenConflictResolver={(ctx) => {
          setConflictError(null);
          setConflictContext(ctx);
        }}
        onAuthInvalidated={handleAuthInvalidated}
      />

      <GovernanceSheet
        open={governanceSheetOpen}
        onOpenChange={setGovernanceSheetOpen}
        currentUserId={authUser.id}
        currentRole={authUser.role}
        onAfterRoleChange={async () => {
          await loadBootstrap();
        }}
        onAuthInvalidated={handleAuthInvalidated}
      />

      <ConflictResolverDialog
        open={Boolean(conflictContext)}
        context={conflictContext}
        submitting={resolvingConflict}
        errorMessage={conflictError}
        onCancel={() => {
          setConflictError(null);
          setConflictContext(null);
        }}
        onResolveSubmit={handleResolveConflict}
      />

      <SessionEvictedDialog
        open={evictionState.open}
        username={evictionState.username}
        evictedByDevice={evictionState.evictedByDevice}
        onLogout={handleEvictedLogout}
        onRelogin={handleEvictedRelogin}
      />

      <MainUpdatePopupDialog
        open={pendingPopupUpdates.length > 0 && !evictionState.open && !tourOpen}
        updates={pendingPopupUpdates}
        onSyncNow={() => void handleAckPopup("sync")}
        onViewMain={() => void handleAckPopup("main")}
        onDismiss={() => void handleAckPopup("dismiss")}
      />

      <OnboardingTourOverlay
        open={tourOpen}
        stepIndex={tourStepIndex}
        context={{
          readyProviderCount,
          totalProviderCount: providers.length || 6,
          isMainBranch,
          activeBranch,
          skillCount: skills.length,
          hasStage1Result,
        }}
        onStepIndexChange={setTourStepIndex}
        onPrepareStep={handlePrepareTourStep}
        onComplete={handleCompleteTour}
        onDismiss={handleDismissTour}
        onQuickOpenProviders={handleQuickOpenProvidersFromTour}
        onQuickCreateBranch={() => void handleQuickCreateBranchFromTour()}
      />
    </div>
  );
}
