import {
  LIVE_RAW_RESPONSE_CACHE_CHARS,
  MAX_WORKSPACE_STATE_BYTES,
  PROVIDER_REGISTRY,
} from "@/lib/constants";
import { listPublicProviders } from "@/lib/server/llm-gateway";
import type { VcsService, EffectiveBranchView } from "@/modules/version-control/application/vcs-service";
import type {
  BranchRuntimeState,
  VcsBranchSummary,
  WorkspaceAssetSnapshot,
} from "@/modules/version-control/domain/models";
import {
  createDefaultGlobalWorkspaceState,
  normalizeOnboardingTourState,
  type GlobalWorkspaceStatePayload,
  type ProviderSecretUpdateInput,
} from "@/modules/workspace-sync/domain/models";
import type { SqliteWorkspaceRepository } from "@/modules/workspace-sync/infrastructure/sqlite-workspace-repository";
import { AppError } from "@/shared/errors";
import type { SecretCipher } from "@/shared/secret-cipher";
import type { UnitOfWork } from "@/shared/sqlite-db";
import { PROVIDER_IDS, type ProviderId, type ProviderPublicInfo } from "@/types/studio";

export interface BootstrapPayload {
  workspaceState: GlobalWorkspaceStatePayload;
  branchView: EffectiveBranchView;
  branches: VcsBranchSummary[];
  providers: ProviderPublicInfo[];
}

function truncateLiveRuntimeState(runtime: BranchRuntimeState): BranchRuntimeState {
  return {
    ...runtime,
    stage1Result: runtime.stage1Result
      ? {
          ...runtime.stage1Result,
          rawResponse: runtime.stage1Result.rawResponse.slice(
            0,
            LIVE_RAW_RESPONSE_CACHE_CHARS,
          ),
        }
      : null,
    stage1Error: runtime.stage1Error
      ? {
          ...runtime.stage1Error,
          rawContent: runtime.stage1Error.rawContent?.slice(
            0,
            LIVE_RAW_RESPONSE_CACHE_CHARS,
          ),
        }
      : null,
    stage2Runs: runtime.stage2Runs.map((run) =>
      run.ok
        ? {
            ...run,
            rawResponse: run.rawResponse.slice(0, LIVE_RAW_RESPONSE_CACHE_CHARS),
          }
        : {
            ...run,
            rawContent: run.rawContent?.slice(0, LIVE_RAW_RESPONSE_CACHE_CHARS),
          },
    ),
  };
}

export class WorkspaceService {
  constructor(
    private readonly repo: SqliteWorkspaceRepository,
    private readonly vcs: VcsService,
    private readonly uow: UnitOfWork,
    private readonly cipher: SecretCipher,
  ) {}

  ensureWorkspaceStateInTx(params: {
    userId: string;
    starterBranchName: string;
    nowIso: string;
  }): void {
    const existing = this.repo.getWorkspaceStateRow(params.userId);
    if (existing) return;
    const defaults = createDefaultGlobalWorkspaceState(params.starterBranchName);
    this.repo.insertWorkspaceStateIfMissing({
      userId: params.userId,
      activeBranch: params.starterBranchName,
      stateJson: JSON.stringify(defaults),
      updatedAt: params.nowIso,
    });
  }

  getActiveBranch(userId: string): string {
    const row = this.repo.getWorkspaceStateRow(userId);
    const activeBranch = row?.activeBranch ?? "main";
    return this.vcs.hasBranch(activeBranch) ? activeBranch : "main";
  }

  getBootstrapPayload(userId: string): BootstrapPayload {
    const row = this.repo.getWorkspaceStateRow(userId);
    const branches = this.vcs.listBranches(userId);
    let activeBranch = row?.activeBranch ?? "main";
    if (!branches.some((b) => b.name === activeBranch)) {
      activeBranch = "main";
    }

    const parsed: Partial<GlobalWorkspaceStatePayload> = row
      ? (JSON.parse(row.stateJson) as Partial<GlobalWorkspaceStatePayload>)
      : {};
    const workspaceState: GlobalWorkspaceStatePayload = {
      ...createDefaultGlobalWorkspaceState(activeBranch),
      ...parsed,
      activeBranch,
      revision: row?.revision ?? 1,
      onboardingTour: normalizeOnboardingTourState(parsed.onboardingTour),
    };

    const branchView = this.vcs.getEffectiveBranchView(userId, activeBranch);
    const providers = this.listUserProviderConfigs(userId);

    return {
      workspaceState,
      branchView,
      branches,
      providers,
    };
  }

  saveWorkspaceState(params: {
    userId: string;
    sessionId: string;
    expectedRevision: number;
    baseCommitId?: string;
    state: GlobalWorkspaceStatePayload;
    branchSnapshot?: WorkspaceAssetSnapshot | null;
    branchRuntimeState?: BranchRuntimeState | null;
  }): { workspaceState: GlobalWorkspaceStatePayload; branchView: EffectiveBranchView } {
    const sanitizedRuntime = params.branchRuntimeState
      ? truncateLiveRuntimeState(params.branchRuntimeState)
      : undefined;

    const payloadSize = Buffer.byteLength(
      JSON.stringify({
        state: params.state,
        branchSnapshot: params.branchSnapshot,
        branchRuntimeState: sanitizedRuntime,
      }),
      "utf8",
    );
    if (payloadSize > MAX_WORKSPACE_STATE_BYTES) {
      throw new AppError(
        "PAYLOAD_TOO_LARGE",
        `工作区同步数据超出 ${MAX_WORKSPACE_STATE_BYTES / 1024 / 1024} MB 上限`,
        413,
      );
    }

    const updatedGlobal = this.uow.runInWriteTransaction(() => {
      const currentActiveSessionId = this.repo.getUserActiveSessionId(params.userId);
      if (!currentActiveSessionId || currentActiveSessionId !== params.sessionId) {
        throw new AppError(
          "SESSION_EVICTED",
          "当前设备会话已失效，已阻止覆盖最新工作区状态",
          401,
        );
      }

      const existing = this.repo.getWorkspaceStateRow(params.userId);
      if (!existing) {
        throw new AppError("USER_NOT_FOUND", "用户工作区尚未初始化", 404);
      }
      if (existing.revision !== params.expectedRevision) {
        throw new AppError(
          "WORKSPACE_REVISION_CONFLICT",
          "工作区状态已被新设备更新，请对齐最新版本后重试",
          409,
          { data: { currentRevision: existing.revision } },
        );
      }

      const targetBranch = params.state.activeBranch || existing.activeBranch;
      if (!this.vcs.hasBranch(targetBranch)) {
        throw new AppError("BRANCH_NOT_FOUND", `目标分支 ${targetBranch} 不存在`, 404);
      }
      if (params.branchSnapshot !== undefined || sanitizedRuntime !== undefined) {
        this.vcs.saveBranchDraftInTx({
          userId: params.userId,
          branchName: targetBranch,
          baseCommitId: params.baseCommitId,
          snapshot: params.branchSnapshot,
          runtimeState: sanitizedRuntime,
        });
      }

      const nextGlobal: GlobalWorkspaceStatePayload = {
        ...params.state,
        activeBranch: targetBranch,
        revision: existing.revision + 1,
        onboardingTour: normalizeOnboardingTourState(params.state.onboardingTour),
      };
      const ok = this.repo.updateWorkspaceStateCas({
        userId: params.userId,
        expectedRevision: params.expectedRevision,
        activeBranch: targetBranch,
        stateJson: JSON.stringify(nextGlobal),
        updatedAt: new Date().toISOString(),
      });
      if (!ok) {
        throw new AppError(
          "WORKSPACE_REVISION_CONFLICT",
          "工作区状态已被新设备更新，请对齐最新版本后重试",
          409,
          { data: { currentRevision: existing.revision } },
        );
      }
      return nextGlobal;
    });

    const branchView = this.vcs.getEffectiveBranchView(
      params.userId,
      updatedGlobal.activeBranch,
    );

    return {
      workspaceState: updatedGlobal,
      branchView,
    };
  }

  switchBranch(
    userId: string,
    branchName: string,
    sessionId?: string,
  ): BootstrapPayload {
    const view = this.vcs.getEffectiveBranchView(userId, branchName);
    this.uow.runInWriteTransaction(() => {
      if (sessionId) {
        const activeSessionId = this.repo.getUserActiveSessionId(userId);
        if (!activeSessionId || activeSessionId !== sessionId) {
          throw new AppError(
            "SESSION_EVICTED",
            "当前设备会话已失效，已阻止切换分支",
            401,
          );
        }
      }
      const existing = this.repo.getWorkspaceStateRow(userId);
      if (!existing) {
        throw new AppError("USER_NOT_FOUND", "用户工作区尚未初始化", 404);
      }
      const parsedState = JSON.parse(
        existing.stateJson,
      ) as GlobalWorkspaceStatePayload;
      const nextGlobal: GlobalWorkspaceStatePayload = {
        ...parsedState,
        activeBranch: view.branch.name,
        revision: existing.revision + 1,
      };
      this.repo.updateActiveBranchOnly(
        userId,
        view.branch.name,
        JSON.stringify(nextGlobal),
        new Date().toISOString(),
      );
    });
    return this.getBootstrapPayload(userId);
  }

  listUserProviderConfigs(userId: string): ProviderPublicInfo[] {
    const publicProviders = listPublicProviders();
    const secretsByProvider = new Map(
      this.repo.listProviderSecrets(userId).map((s) => [s.providerId, s]),
    );

    return publicProviders.map((pub) => {
      const secret = secretsByProvider.get(pub.id);
      return {
        ...pub,
        hasUserKey: Boolean(secret?.apiKeyCiphertext),
        keyMask: secret?.keyMask || "",
        customBaseUrl: secret?.baseUrl ?? "",
        customModels: secret?.customModels ?? [],
      };
    });
  }

  saveUserProviderConfig(
    userId: string,
    updates: Partial<Record<ProviderId, ProviderSecretUpdateInput>>,
    sessionId?: string,
  ): ProviderPublicInfo[] {
    this.uow.runInWriteTransaction(() => {
      if (sessionId) {
        const activeSessionId = this.repo.getUserActiveSessionId(userId);
        if (!activeSessionId || activeSessionId !== sessionId) {
          throw new AppError(
            "SESSION_EVICTED",
            "当前设备会话已失效，已阻止保存渠道配置",
            401,
          );
        }
      }
      const nowIso = new Date().toISOString();
      for (const providerId of PROVIDER_IDS) {
        const patch = updates[providerId];
        if (!patch) continue;

        const existing = this.repo.getProviderSecret(userId, providerId);
        let nextCiphertext = existing?.apiKeyCiphertext ?? null;
        let nextMask = existing?.keyMask ?? "";

        if (patch.clearKey) {
          nextCiphertext = null;
          nextMask = "";
        } else if (patch.apiKey !== undefined && patch.apiKey.trim().length > 0) {
          const cleanKey = patch.apiKey.trim();
          nextCiphertext = this.cipher.encrypt(cleanKey);
          nextMask = this.cipher.mask(cleanKey);
        } else if (!patch.keepExistingKey && patch.apiKey !== undefined) {
          // Explicit empty string without keepExistingKey clears the key
          nextCiphertext = null;
          nextMask = "";
        }

        const nextBaseUrl =
          patch.baseUrl !== undefined
            ? patch.baseUrl.trim() || null
            : (existing?.baseUrl ?? null);

        // Enforce security isolation: custom baseUrl requires a personal API key
        if (nextBaseUrl && !nextCiphertext) {
          throw new AppError(
            "CUSTOM_BASE_URL_REQUIRES_KEY",
            `${PROVIDER_REGISTRY[providerId].name} 已填写自定义 Base URL，为保护服务端默认密钥安全，请同时填写个人 API Key`,
            400,
          );
        }

        const nextModels =
          patch.customModels !== undefined
            ? Array.from(
                new Set(patch.customModels.map((m) => m.trim()).filter(Boolean)),
              )
            : (existing?.customModels ?? []);

        this.repo.upsertProviderSecret({
          userId,
          providerId,
          apiKeyCiphertext: nextCiphertext,
          keyMask: nextMask,
          baseUrl: nextBaseUrl,
          customModels: nextModels,
          updatedAt: nowIso,
        });
      }
    });

    return this.listUserProviderConfigs(userId);
  }

  resolveServerUserCredentials(
    userId: string,
    providerIds?: ProviderId[],
  ): Record<string, { apiKey?: string; baseUrl?: string }> {
    const filterSet = providerIds ? new Set<string>(providerIds) : null;
    const secrets = this.repo.listProviderSecrets(userId);
    const out: Record<string, { apiKey?: string; baseUrl?: string }> = {};
    for (const s of secrets) {
      if (filterSet && !filterSet.has(s.providerId)) continue;
      const apiKey = s.apiKeyCiphertext
        ? this.cipher.decrypt(s.apiKeyCiphertext)
        : undefined;
      const baseUrl = s.baseUrl?.trim() || undefined;
      if (apiKey || baseUrl) {
        out[s.providerId] = {
          ...(apiKey ? { apiKey } : {}),
          ...(baseUrl ? { baseUrl } : {}),
        };
      }
    }
    return out;
  }
}
