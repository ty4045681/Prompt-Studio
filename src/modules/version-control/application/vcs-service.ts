import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { MAX_SKILL_FILE_BYTES } from "@/lib/constants";
import {
  DEFAULT_SKILLS,
  DEFAULT_STAGE1_INPUTS,
  DEFAULT_STAGE2_PROMPT,
  LEGACY_STAGE1_OUTPUT_SCHEMA,
  LEGACY_STAGE2_OUTPUT_SCHEMA,
} from "@/lib/presets";
import { SkillValidationError, normalizeSkillFileName } from "@/lib/server/skill-repository";
import {
  applyConflictResolutions,
  canonicalizeAssetSnapshot,
  computeAssetBlobHash,
  createDefaultBranchRuntimeState,
  diffAssetSnapshots,
  findLowestCommonAncestor,
  snapshotsEqual,
  threeWayMergeSnapshots,
} from "@/modules/version-control/domain/diff-merge";
import {
  normalizeAssetSnapshot,
  normalizeConflictResolutions,
} from "@/modules/version-control/domain/snapshot-normalizer";
import {
  SNAPSHOT_FIELD_DEFS,
  validateBranchName,
  type BranchRuntimeState,
  type ConflictResolutionChoice,
  type MergeConflictItem,
  type SnapshotDiff,
  type SnapshotFieldKey,
  type VcsBranch,
  type VcsBranchSummary,
  type VcsCommit,
  type VcsMergeRequest,
  type WorkspaceAssetSnapshot,
} from "@/modules/version-control/domain/models";
import { MainSkillDiskMirror } from "@/modules/version-control/infrastructure/main-skill-disk-mirror";
import type { SqliteVcsRepository } from "@/modules/version-control/infrastructure/sqlite-vcs-repository";
import { AppError } from "@/shared/errors";
import type { DomainEvent, EventBus } from "@/shared/event-bus";
import type { UnitOfWork } from "@/shared/sqlite-db";
import type { SkillDocument, SkillMatchResult, SkillMeta } from "@/types/studio";

export interface VcsServiceOptions {
  defaultSkillsDir?: string;
  syncMainSkillsToDisk?: boolean;
}

export interface EffectiveBranchView {
  branch: VcsBranch;
  headCommit: VcsCommit;
  baseCommitId: string;
  snapshot: WorkspaceAssetSnapshot;
  runtimeState: BranchRuntimeState;
  isDirty: boolean;
  diffFromHead: SnapshotDiff;
  aheadCount: number;
  behindCount: number;
}

export interface SyncMergeOutcome {
  status: "merged" | "already_up_to_date" | "conflict";
  commit?: VcsCommit;
  conflicts?: MergeConflictItem[];
  baseSnapshot?: WorkspaceAssetSnapshot;
  oursSnapshot?: WorkspaceAssetSnapshot;
  theirsSnapshot?: WorkspaceAssetSnapshot;
  draftBaseCommitId?: string;
}

type TxAttemptResult<T> = { retry: true } | { retry: false; value: T };

function slugifyUsernameForBranch(usernameKey: string): string {
  const cleaned = usernameKey
    .trim()
    .replace(/[^a-zA-Z0-9\p{L}_-]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "user";
}

export class VcsService {
  private readonly defaultSkillsDir: string;
  private readonly syncMainSkillsToDisk: boolean;
  private readonly diskMirror: MainSkillDiskMirror;

  constructor(
    private readonly repo: SqliteVcsRepository,
    private readonly uow: UnitOfWork,
    private readonly eventBus: EventBus,
    options?: VcsServiceOptions,
  ) {
    this.defaultSkillsDir =
      options?.defaultSkillsDir ?? path.join(process.cwd(), "data", "skills");
    this.syncMainSkillsToDisk = options?.syncMainSkillsToDisk ?? false;
    this.diskMirror = new MainSkillDiskMirror(this.defaultSkillsDir);
  }

  private async runWithTxRetry<T>(
    attemptFn: () => Promise<{ retry: true } | { retry: false; value: T }>,
    conflictMessage = "并发状态已变化，请刷新后重试",
  ): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const outcome = await attemptFn();
      if (!outcome.retry) {
        return outcome.value;
      }
    }
    throw new AppError("BRANCH_HEAD_CONFLICT", conflictMessage, 409);
  }

  private assertActiveSessionInTx(userId: string, sessionId?: string): void {
    if (!sessionId) return;
    const activeSessionId = this.repo.getUserActiveSessionId(userId);
    if (!activeSessionId || activeSessionId !== sessionId) {
      throw new AppError(
        "SESSION_EVICTED",
        "当前设备会话已失效，已阻止继续修改",
        401,
      );
    }
  }

  private loadInitialSkillsFromDiskOrPreset(): Record<string, string> {
    const skills: Record<string, string> = {};
    if (fs.existsSync(this.defaultSkillsDir)) {
      for (const entry of fs.readdirSync(this.defaultSkillsDir, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
          skills[entry.name] = fs.readFileSync(path.join(this.defaultSkillsDir, entry.name), "utf8");
        }
      }
    }
    if (Object.keys(skills).length === 0) {
      for (const preset of DEFAULT_SKILLS) {
        const { fileName } = normalizeSkillFileName(preset.name);
        skills[fileName] = preset.content;
      }
    }
    return skills;
  }

  ensureMainInitialized(): VcsCommit {
    const existing = this.repo.getBranch("main");
    if (existing) {
      return this.repo.getCommit(existing.headCommitId)!;
    }

    // Read seed skills from disk BEFORE opening the SQLite write transaction
    const seedSkills = this.loadInitialSkillsFromDiskOrPreset();
    const initialSnapshot = canonicalizeAssetSnapshot({
      stage1SystemPrompt: DEFAULT_STAGE1_INPUTS.systemPrompt,
      stage1UserPrompt: DEFAULT_STAGE1_INPUTS.userPrompt,
      stage1FenceData: DEFAULT_STAGE1_INPUTS.fenceData,
      stage1DataSnapshot: DEFAULT_STAGE1_INPUTS.dataSnapshot,
      stage1KnowledgeBase: DEFAULT_STAGE1_INPUTS.knowledgeBase,
      stage1CandidateDomains: DEFAULT_STAGE1_INPUTS.candidateDomains,
      stage1OutputSchema: DEFAULT_STAGE1_INPUTS.outputSchema,
      stage2SystemPrompt: DEFAULT_STAGE2_PROMPT.systemPrompt,
      stage2UserPrompt: DEFAULT_STAGE2_PROMPT.userPrompt,
      stage2OutputSchema: DEFAULT_STAGE2_PROMPT.outputSchema,
      skills: seedSkills,
    });
    const blobHash = computeAssetBlobHash(initialSnapshot);
    const nowIso = new Date().toISOString();

    return this.uow.runInWriteTransaction(() => {
      const again = this.repo.getBranch("main");
      if (again) {
        return this.repo.getCommit(again.headCommitId)!;
      }
      this.repo.insertBlobIfMissing(blobHash, initialSnapshot, nowIso);
      const commit: VcsCommit = {
        id: `c-${crypto.randomUUID().slice(0, 8)}`,
        blobHash,
        parentCommitIds: [],
        branchHint: "main",
        authorUserId: "system",
        authorUsername: "System",
        message: "初始化主干基线（默认车况样例与 Skill 文档库）",
        changeSummary: {
          changedFields: SNAPSHOT_FIELD_DEFS.map((d) => d.key),
          addedSkills: Object.keys(initialSnapshot.skills),
          modifiedSkills: [],
          deletedSkills: [],
          text: `初始化主干基线与 ${Object.keys(initialSnapshot.skills).length} 份 Skill`,
        },
        createdAt: nowIso,
      };
      this.repo.insertCommit(commit);
      this.repo.insertBranch({
        name: "main",
        headCommitId: commit.id,
        isProtected: true,
        createdByUserId: "system",
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      return commit;
    });
  }

  async ensureMainNormalized(): Promise<VcsCommit | null> {
    let normalizedSkillsForMirror: Record<string, string> | null = null;

    const createdCommit = await this.runWithTxRetry<VcsCommit | null>(async () => {
      const existing = this.repo.getBranch("main");
      const observedMainHeadId = existing?.headCommitId ?? this.ensureMainInitialized().id;
      const headSnap = this.getSnapshotForCommit(observedMainHeadId);

      const candidateSnap: WorkspaceAssetSnapshot = {
        ...headSnap,
        skills: { ...headSnap.skills },
      };
      if (candidateSnap.stage1OutputSchema === LEGACY_STAGE1_OUTPUT_SCHEMA) {
        candidateSnap.stage1OutputSchema = DEFAULT_STAGE1_INPUTS.outputSchema;
      }
      if (candidateSnap.stage2OutputSchema === LEGACY_STAGE2_OUTPUT_SCHEMA) {
        candidateSnap.stage2OutputSchema = DEFAULT_STAGE2_PROMPT.outputSchema;
      }

      const normalizedSnap = await normalizeAssetSnapshot(candidateSnap);
      if (snapshotsEqual(headSnap, normalizedSnap)) {
        return { retry: false, value: null };
      }

      const diff = diffAssetSnapshots(headSnap, normalizedSnap);
      const summary = diff.hasChanges
        ? diff.summary
        : { ...diff.summary, text: "规范化文档格式" };
      const blobHash = computeAssetBlobHash(normalizedSnap);

      return this.uow.runInWriteTransaction(() => {
        const currentMain = this.repo.getBranch("main");
        if (!currentMain || currentMain.headCommitId !== observedMainHeadId) {
          return { retry: true };
        }

        const nowIso = new Date().toISOString();
        this.repo.insertBlobIfMissing(blobHash, normalizedSnap, nowIso);
        const commit: VcsCommit = {
          id: `c-${crypto.randomUUID().slice(0, 8)}`,
          blobHash,
          parentCommitIds: [observedMainHeadId],
          branchHint: "main",
          authorUserId: "system",
          authorUsername: "System",
          message: "规范化主干基线格式（Markdown 与 JSON 自动格式化）",
          changeSummary: summary,
          createdAt: nowIso,
        };
        this.repo.insertCommit(commit);

        const casOk = this.repo.updateBranchHeadCas({
          branchName: "main",
          expectedHeadCommitId: observedMainHeadId,
          newHeadCommitId: commit.id,
          updatedAt: nowIso,
        });
        if (!casOk) {
          return { retry: true };
        }

        normalizedSkillsForMirror = normalizedSnap.skills;
        return { retry: false, value: commit };
      });
    }, "主干分支 main 并发更新冲突，请重试");

    if (createdCommit && this.syncMainSkillsToDisk && normalizedSkillsForMirror) {
      void this.diskMirror.enqueueSync(normalizedSkillsForMirror);
    }

    return createdCommit;
  }

  ensurePersonalStarterBranchInTx(user: {
    id: string;
    usernameKey: string;
    displayName: string;
  }): VcsBranch {
    const main = this.repo.getBranch("main");
    if (!main) {
      throw new AppError("BRANCH_NOT_FOUND", "主干分支 main 尚未初始化", 500);
    }

    const baseName = `work/${slugifyUsernameForBranch(user.usernameKey)}`;
    let candidate = baseName;
    let suffix = 2;
    while (this.repo.getBranch(candidate)) {
      candidate = `${baseName}-${suffix}`;
      suffix++;
    }

    const nowIso = new Date().toISOString();
    const branch: VcsBranch = {
      name: candidate,
      headCommitId: main.headCommitId,
      isProtected: false,
      createdByUserId: user.id,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.repo.insertBranch(branch);
    return branch;
  }

  private getSnapshotForCommit(commitId: string): WorkspaceAssetSnapshot {
    const commit = this.repo.getCommit(commitId);
    if (!commit) {
      throw new AppError("COMMIT_NOT_FOUND", `未找到提交记录：${commitId}`, 404);
    }
    const blob = this.repo.getBlob(commit.blobHash);
    if (!blob) {
      throw new AppError("COMMIT_NOT_FOUND", `提交快照内容缺失：${commit.blobHash}`, 500);
    }
    return canonicalizeAssetSnapshot(blob);
  }

  private collectReachableCommits(headCommitId: string): Set<string> {
    const visited = new Set<string>();
    const queue = [headCommitId];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (visited.has(curr)) continue;
      visited.add(curr);
      const commit = this.repo.getCommit(curr);
      if (commit) {
        for (const p of commit.parentCommitIds) {
          if (!visited.has(p)) queue.push(p);
        }
      }
    }
    return visited;
  }

  computeAheadBehind(branchHeadId: string, mainHeadId: string): {
    aheadCount: number;
    behindCount: number;
  } {
    if (branchHeadId === mainHeadId) {
      return { aheadCount: 0, behindCount: 0 };
    }
    const branchAncestors = this.collectReachableCommits(branchHeadId);
    const mainAncestors = this.collectReachableCommits(mainHeadId);
    let aheadCount = 0;
    for (const id of branchAncestors) {
      if (!mainAncestors.has(id)) aheadCount++;
    }
    let behindCount = 0;
    for (const id of mainAncestors) {
      if (!branchAncestors.has(id)) behindCount++;
    }
    return { aheadCount, behindCount };
  }

  listBranches(currentUserId: string): VcsBranchSummary[] {
    const main = this.repo.getBranch("main");
    const branches = this.repo.listBranches();
    const userDrafts = new Map(
      this.repo.listDraftsForUser(currentUserId).map((d) => [d.branchName, d]),
    );
    const openMrs = new Map(
      this.repo
        .listMergeRequests()
        .filter((m) => m.status === "open")
        .map((m) => [m.sourceBranch, m.id]),
    );

    return branches.map((b) => {
      const { aheadCount, behindCount } = main
        ? this.computeAheadBehind(b.headCommitId, main.headCommitId)
        : { aheadCount: 0, behindCount: 0 };
      const draft = userDrafts.get(b.name);
      const headSnap = this.getSnapshotForCommit(b.headCommitId);
      const isDirtyForCurrentUser = Boolean(
        draft?.snapshot && !snapshotsEqual(headSnap, draft.snapshot),
      );
      const creatorName =
        b.createdByUserId === "system"
          ? "System"
          : (this.repo.getUserDisplayName(b.createdByUserId) ?? b.createdByUserId);

      return {
        ...b,
        aheadCount,
        behindCount,
        isDirtyForCurrentUser,
        openMergeRequestId: openMrs.get(b.name) ?? null,
        createdByUsername: creatorName,
      };
    });
  }

  createBranch(params: {
    userId: string;
    sessionId?: string;
    name: string;
    fromRef?: string;
  }): VcsBranch {
    const branchName = validateBranchName(params.name);
    if (branchName === "main") {
      throw new AppError("PROTECTED_BRANCH", "main 为受保护主干分支，不能新建同名分支", 400);
    }

    return this.uow.runInWriteTransaction(() => {
      this.assertActiveSessionInTx(params.userId, params.sessionId);
      if (this.repo.getBranch(branchName)) {
        throw new AppError("BRANCH_EXISTS", `分支 ${branchName} 已存在`, 409);
      }

      const ref = (params.fromRef ?? "main").trim() || "main";
      let startCommitId: string;
      const fromBranch = this.repo.getBranch(ref);
      if (fromBranch) {
        startCommitId = fromBranch.headCommitId;
      } else {
        const fromCommit = this.repo.getCommit(ref);
        if (!fromCommit) {
          throw new AppError("BRANCH_NOT_FOUND", `未找到基准分支或提交：${ref}`, 404);
        }
        startCommitId = fromCommit.id;
      }

      const nowIso = new Date().toISOString();
      const created: VcsBranch = {
        name: branchName,
        headCommitId: startCommitId,
        isProtected: false,
        createdByUserId: params.userId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.repo.insertBranch(created);
      return created;
    });
  }

  deleteBranch(params: { userId: string; sessionId?: string; branchName: string }): void {
    const name = params.branchName.trim();
    if (name === "main") {
      throw new AppError("PROTECTED_BRANCH", "受保护主干分支 main 不允许删除", 403);
    }

    this.uow.runInWriteTransaction(() => {
      this.assertActiveSessionInTx(params.userId, params.sessionId);
      const branch = this.repo.getBranch(name);
      if (!branch) {
        throw new AppError("BRANCH_NOT_FOUND", `分支 ${name} 不存在`, 404);
      }
      const role = this.repo.getUserRole(params.userId);
      if (branch.createdByUserId !== params.userId && role !== "main_maintainer") {
        throw new AppError(
          "FORBIDDEN_BRANCH_DELETE",
          "仅分支创建者或主干维护者可以删除该分支",
          403,
        );
      }
      if (this.repo.findOpenMergeRequestBySource(name)) {
        throw new AppError(
          "BRANCH_IN_USE",
          `分支 ${name} 尚有待处理合并请求，请先处理或关闭后再删除`,
          409,
        );
      }
      if (this.repo.countUsersWithActiveBranch(name) > 0) {
        throw new AppError(
          "BRANCH_IN_USE",
          `仍有成员当前停留在分支 ${name}，请先切换分支后再删除`,
          409,
        );
      }
      if (this.repo.listOtherUsersDraftsOnBranch(name, params.userId).length > 0) {
        throw new AppError(
          "BRANCH_IN_USE",
          `其他成员在分支 ${name} 上仍有未提交草稿，无法删除`,
          409,
        );
      }
      this.repo.deleteBranch(name);
    });
  }

  getEffectiveBranchView(userId: string, branchName: string): EffectiveBranchView {
    const branch = this.repo.getBranch(branchName);
    if (!branch) {
      throw new AppError("BRANCH_NOT_FOUND", `分支 ${branchName} 不存在`, 404);
    }
    const headCommit = this.repo.getCommit(branch.headCommitId)!;
    const headSnapshot = this.getSnapshotForCommit(branch.headCommitId);
    const draft = this.repo.getDraft(userId, branchName);

    const effectiveSnapshot =
      !branch.isProtected && draft?.snapshot
        ? canonicalizeAssetSnapshot(draft.snapshot)
        : headSnapshot;
    const isDirty = !branch.isProtected && !snapshotsEqual(headSnapshot, effectiveSnapshot);
    const diffFromHead = diffAssetSnapshots(headSnapshot, effectiveSnapshot);
    const runtimeState = draft?.runtimeState ?? createDefaultBranchRuntimeState(effectiveSnapshot);

    const main = this.repo.getBranch("main");
    const { aheadCount, behindCount } = main
      ? this.computeAheadBehind(branch.headCommitId, main.headCommitId)
      : { aheadCount: 0, behindCount: 0 };

    return {
      branch,
      headCommit,
      baseCommitId: !branch.isProtected && draft?.snapshot ? draft.baseCommitId : branch.headCommitId,
      snapshot: effectiveSnapshot,
      runtimeState,
      isDirty,
      diffFromHead,
      aheadCount,
      behindCount,
    };
  }

  hasBranch(branchName: string): boolean {
    return this.repo.hasBranch(branchName);
  }

  saveBranchDraftInTx(params: {
    userId: string;
    sessionId?: string;
    branchName: string;
    baseCommitId?: string;
    snapshot?: WorkspaceAssetSnapshot | null;
    runtimeState?: BranchRuntimeState | null;
  }): void {
    if (params.sessionId) {
      const activeSessionId = this.repo.getUserActiveSessionId(params.userId);
      if (!activeSessionId || activeSessionId !== params.sessionId) {
        throw new AppError(
          "SESSION_EVICTED",
          "当前设备会话已失效，已阻止写入分支草稿",
          401,
        );
      }
    }

    const branch = this.repo.getBranch(params.branchName);
    if (!branch) {
      throw new AppError("BRANCH_NOT_FOUND", `分支 ${params.branchName} 不存在`, 404);
    }
    if (branch.isProtected && params.snapshot !== undefined && params.snapshot !== null) {
      const headSnap = this.getSnapshotForCommit(branch.headCommitId);
      if (!snapshotsEqual(headSnap, params.snapshot)) {
        throw new AppError(
          "PROTECTED_BRANCH",
          "受保护主干分支 main 禁止直接修改，请先基于 main 新建开发分支",
          403,
        );
      }
    }

    const existing = this.repo.getDraft(params.userId, params.branchName);
    const headSnap = this.getSnapshotForCommit(branch.headCommitId);
    const nextSnapshot = branch.isProtected
      ? null
      : params.snapshot !== undefined
        ? params.snapshot && !snapshotsEqual(headSnap, params.snapshot)
          ? canonicalizeAssetSnapshot(params.snapshot)
          : null
        : (existing?.snapshot ?? null);

    const nextRuntime =
      params.runtimeState !== undefined
        ? params.runtimeState
        : (existing?.runtimeState ??
          createDefaultBranchRuntimeState(nextSnapshot ?? headSnap));

    const nextBaseCommitId =
      nextSnapshot === null
        ? branch.headCommitId
        : existing?.snapshot
          ? existing.baseCommitId
          : (params.baseCommitId ?? branch.headCommitId);

    this.repo.upsertDraft({
      userId: params.userId,
      branchName: params.branchName,
      baseCommitId: nextBaseCommitId,
      snapshot: nextSnapshot,
      runtimeState: nextRuntime,
      updatedAt: new Date().toISOString(),
    });
  }

  saveBranchDraft(params: {
    userId: string;
    sessionId?: string;
    branchName: string;
    baseCommitId?: string;
    snapshot?: WorkspaceAssetSnapshot | null;
    runtimeState?: BranchRuntimeState | null;
  }): EffectiveBranchView {
    this.uow.runInWriteTransaction(() => {
      this.saveBranchDraftInTx(params);
    });

    return this.getEffectiveBranchView(params.userId, params.branchName);
  }

  discardBranchDraft(params: {
    userId: string;
    sessionId?: string;
    branchName: string;
    fieldKey?: SnapshotFieldKey;
    skillName?: string;
  }): EffectiveBranchView {
    this.uow.runInWriteTransaction(() => {
      this.assertActiveSessionInTx(params.userId, params.sessionId);
      const branch = this.repo.getBranch(params.branchName);
      if (!branch) {
        throw new AppError("BRANCH_NOT_FOUND", `分支 ${params.branchName} 不存在`, 404);
      }
      const headSnap = this.getSnapshotForCommit(branch.headCommitId);
      const existing = this.repo.getDraft(params.userId, params.branchName);
      if (!existing || !existing.snapshot) return;

      const nowIso = new Date().toISOString();
      if (!params.fieldKey && !params.skillName) {
        this.repo.clearDraftSnapshot(params.userId, params.branchName, branch.headCommitId, nowIso);
        return;
      }

      const baseSnap = this.getSnapshotForCommit(existing.baseCommitId);
      const updated: WorkspaceAssetSnapshot = {
        ...existing.snapshot,
        skills: { ...existing.snapshot.skills },
      };
      if (params.fieldKey) {
        updated[params.fieldKey] = baseSnap[params.fieldKey];
      }
      if (params.skillName) {
        if (params.skillName in baseSnap.skills) {
          updated.skills[params.skillName] = baseSnap.skills[params.skillName];
        } else {
          delete updated.skills[params.skillName];
        }
      }

      const stillHasLocalEdits =
        !snapshotsEqual(baseSnap, updated) && !snapshotsEqual(headSnap, updated);
      const nextSnapshot = stillHasLocalEdits ? updated : null;

      this.repo.upsertDraft({
        userId: params.userId,
        branchName: params.branchName,
        baseCommitId: nextSnapshot === null ? branch.headCommitId : existing.baseCommitId,
        snapshot: nextSnapshot,
        runtimeState: existing.runtimeState,
        updatedAt: nowIso,
      });
    });

    return this.getEffectiveBranchView(params.userId, params.branchName);
  }

  async commitBranchDraft(params: {
    userId: string;
    sessionId?: string;
    username: string;
    branchName: string;
    message: string;
    expectedHeadCommitId?: string;
  }): Promise<VcsCommit> {
    const trimmedMsg = params.message.trim();
    if (!trimmedMsg) {
      throw new AppError("VALIDATION_ERROR", "提交说明不能为空", 400);
    }

    return this.runWithTxRetry<VcsCommit>(async () => {
      const preBranch = this.repo.getBranch(params.branchName);
      const preDraft = preBranch ? this.repo.getDraft(params.userId, params.branchName) : null;
      const observedHeadId = preBranch?.headCommitId ?? null;
      const rawDraftHash = preDraft?.snapshot ? computeAssetBlobHash(preDraft.snapshot) : null;

      let normalizedDraft: WorkspaceAssetSnapshot | null = null;
      let normalizedHeadSnap: WorkspaceAssetSnapshot | null = null;
      if (preBranch && !preBranch.isProtected && preDraft?.snapshot) {
        const preHeadSnap = this.getSnapshotForCommit(preBranch.headCommitId);
        [normalizedDraft, normalizedHeadSnap] = await Promise.all([
          normalizeAssetSnapshot(preDraft.snapshot),
          normalizeAssetSnapshot(preHeadSnap),
        ]);
      }

      return this.uow.runInWriteTransaction<TxAttemptResult<VcsCommit>>(() => {
        this.assertActiveSessionInTx(params.userId, params.sessionId);
        const branch = this.repo.getBranch(params.branchName);
        if (!branch) {
          throw new AppError("BRANCH_NOT_FOUND", `分支 ${params.branchName} 不存在`, 404);
        }
        if (branch.isProtected) {
          throw new AppError(
            "PROTECTED_BRANCH",
            "受保护主干分支 main 不允许直接提交，请通过开发分支发起合并",
            403,
          );
        }

        const draft = this.repo.getDraft(params.userId, params.branchName);
        if (draft?.snapshot && draft.baseCommitId !== branch.headCommitId) {
          throw new AppError(
            "BRANCH_HEAD_CONFLICT",
            "当前草稿基于较旧提交，分支已被其他成员推进新提交，请先同步最新分支提交后再提交",
            409,
            {
              data: {
                currentHeadCommitId: branch.headCommitId,
                draftBaseCommitId: draft.baseCommitId,
              },
            },
          );
        }
        if (params.expectedHeadCommitId && branch.headCommitId !== params.expectedHeadCommitId) {
          throw new AppError(
            "BRANCH_HEAD_CONFLICT",
            "该分支已被其他成员推进新提交，请先同步最新分支提交后再提交",
            409,
            { data: { currentHeadCommitId: branch.headCommitId } },
          );
        }

        const headSnap = this.getSnapshotForCommit(branch.headCommitId);
        if (!draft?.snapshot || snapshotsEqual(headSnap, draft.snapshot)) {
          throw new AppError("NOTHING_TO_COMMIT", "当前分支没有需要提交的新改动", 400);
        }

        if (
          branch.headCommitId !== observedHeadId ||
          computeAssetBlobHash(draft.snapshot) !== rawDraftHash ||
          !normalizedDraft ||
          !normalizedHeadSnap
        ) {
          return { retry: true };
        }

        if (snapshotsEqual(headSnap, normalizedDraft)) {
          throw new AppError(
            "NOTHING_TO_COMMIT",
            "规范化后与当前分支最新提交无实质内容差异，无需提交；可点击「还原改动」清理空白排版差异",
            400,
          );
        }

        return {
          retry: false,
          value: this.commitSnapshotInTx({
            branch,
            newSnapshot: normalizedDraft,
            parentCommitIds: [branch.headCommitId],
            userId: params.userId,
            username: params.username,
            message: trimmedMsg,
            clearDraftForUserId: params.userId,
            normalizedParentBaseSnap: normalizedHeadSnap,
          }),
        };
      });
    });
  }

  private commitSnapshotInTx(params: {
    branch: VcsBranch;
    newSnapshot: WorkspaceAssetSnapshot;
    parentCommitIds: string[];
    userId: string;
    username: string;
    message: string;
    clearDraftForUserId?: string;
    normalizedParentBaseSnap?: WorkspaceAssetSnapshot;
  }): VcsCommit {
    const canonical = canonicalizeAssetSnapshot(params.newSnapshot);
    const parentBaseSnap = this.getSnapshotForCommit(params.branch.headCommitId);
    const diff = diffAssetSnapshots(params.normalizedParentBaseSnap ?? parentBaseSnap, canonical);
    const changeSummary = diff.hasChanges
      ? diff.summary
      : { ...diff.summary, text: "规范化文档格式" };
    const blobHash = computeAssetBlobHash(canonical);
    const nowIso = new Date().toISOString();

    this.repo.insertBlobIfMissing(blobHash, canonical, nowIso);
    const commit: VcsCommit = {
      id: `c-${crypto.randomUUID().slice(0, 8)}`,
      blobHash,
      parentCommitIds: params.parentCommitIds,
      branchHint: params.branch.name,
      authorUserId: params.userId,
      authorUsername: params.username,
      message: params.message,
      changeSummary,
      createdAt: nowIso,
    };
    this.repo.insertCommit(commit);

    const updated = this.repo.updateBranchHeadCas({
      branchName: params.branch.name,
      expectedHeadCommitId: params.branch.headCommitId,
      newHeadCommitId: commit.id,
      updatedAt: nowIso,
    });
    if (!updated) {
      throw new AppError(
        "BRANCH_HEAD_CONFLICT",
        "并发提交冲突：分支头指针已变化，请重试",
        409,
      );
    }

    if (params.clearDraftForUserId) {
      this.repo.clearDraftSnapshot(
        params.clearDraftForUserId,
        params.branch.name,
        commit.id,
        nowIso,
      );
    }
    return commit;
  }

  async syncBranchHead(params: {
    userId: string;
    sessionId?: string;
    branchName: string;
    resolutions?: Record<string, ConflictResolutionChoice>;
  }): Promise<{ hasConflicts: boolean; baseCommitId: string; conflicts: MergeConflictItem[]; baseSnapshot?: WorkspaceAssetSnapshot; oursSnapshot?: WorkspaceAssetSnapshot; theirsSnapshot?: WorkspaceAssetSnapshot }> {
    type SyncHeadResult = {
      hasConflicts: boolean;
      baseCommitId: string;
      conflicts: MergeConflictItem[];
      baseSnapshot?: WorkspaceAssetSnapshot;
      oursSnapshot?: WorkspaceAssetSnapshot;
      theirsSnapshot?: WorkspaceAssetSnapshot;
    };
    return this.runWithTxRetry<SyncHeadResult>(async () => {
      const preBranch = this.repo.getBranch(params.branchName);
      const preDraft = preBranch ? this.repo.getDraft(params.userId, params.branchName) : null;
      const observedHeadId = preBranch?.headCommitId ?? null;
      const observedBaseCommitId = preDraft?.baseCommitId ?? null;
      const rawDraftHash = preDraft?.snapshot ? computeAssetBlobHash(preDraft.snapshot) : null;

      let normBase: WorkspaceAssetSnapshot | null = null;
      let normOurs: WorkspaceAssetSnapshot | null = null;
      let normTheirs: WorkspaceAssetSnapshot | null = null;
      let normResolutions: Record<string, ConflictResolutionChoice> | undefined;

      if (preBranch && preDraft?.snapshot) {
        const preBaseSnap = this.getSnapshotForCommit(preDraft.baseCommitId);
        const preTheirsSnap = this.getSnapshotForCommit(preBranch.headCommitId);
        [normBase, normOurs, normTheirs, normResolutions] = await Promise.all([
          normalizeAssetSnapshot(preBaseSnap),
          normalizeAssetSnapshot(preDraft.snapshot),
          normalizeAssetSnapshot(preTheirsSnap),
          normalizeConflictResolutions(params.resolutions),
        ]);
      }

      return this.uow.runInWriteTransaction<TxAttemptResult<SyncHeadResult>>(() => {
        this.assertActiveSessionInTx(params.userId, params.sessionId);
        const branch = this.repo.getBranch(params.branchName);
        if (!branch) {
          throw new AppError("BRANCH_NOT_FOUND", `分支 ${params.branchName} 不存在`, 404);
        }
        const draft = this.repo.getDraft(params.userId, params.branchName);
        if (!draft || !draft.snapshot) {
          return {
            retry: false,
            value: { hasConflicts: false, baseCommitId: branch.headCommitId, conflicts: [] },
          };
        }

        if (
          branch.headCommitId !== observedHeadId ||
          draft.baseCommitId !== observedBaseCommitId ||
          computeAssetBlobHash(draft.snapshot) !== rawDraftHash ||
          !normBase ||
          !normOurs ||
          !normTheirs
        ) {
          return { retry: true };
        }

        const mergeRes = threeWayMergeSnapshots(normBase, normOurs, normTheirs);
        if (mergeRes.hasConflicts && !params.resolutions) {
          return {
            retry: false,
            value: {
              hasConflicts: true,
              baseCommitId: branch.headCommitId,
              conflicts: mergeRes.conflicts,
              baseSnapshot: normBase,
              oursSnapshot: normOurs,
              theirsSnapshot: normTheirs,
            },
          };
        }

        const resolvedSnap = mergeRes.hasConflicts
          ? applyConflictResolutions(mergeRes, normResolutions!)
          : mergeRes.mergedSnapshot;

        const rawTheirsSnap = this.getSnapshotForCommit(branch.headCommitId);
        const isClean = snapshotsEqual(rawTheirsSnap, resolvedSnap);
        this.repo.upsertDraft({
          userId: params.userId,
          branchName: params.branchName,
          baseCommitId: branch.headCommitId,
          snapshot: isClean ? null : resolvedSnap,
          runtimeState: draft.runtimeState,
          updatedAt: new Date().toISOString(),
        });

        return {
          retry: false,
          value: {
            hasConflicts: false,
            baseCommitId: branch.headCommitId,
            conflicts: [],
          },
        };
      });
    });
  }

  async syncMainIntoBranch(params: {
    userId: string;
    sessionId?: string;
    username: string;
    branchName: string;
    autoCommitMessage?: string;
    discardDraft?: boolean;
    resolutions?: Record<string, ConflictResolutionChoice>;
  }): Promise<SyncMergeOutcome> {
    return this.runWithTxRetry<SyncMergeOutcome>(async () => {
      const preBranch = this.repo.getBranch(params.branchName);
      const preMain = this.repo.getBranch("main");
      const preDraft = preBranch ? this.repo.getDraft(params.userId, params.branchName) : null;
      const observedBranchHeadId = preBranch?.headCommitId ?? null;
      const observedMainHeadId = preMain?.headCommitId ?? null;
      const rawDraftHash = preDraft?.snapshot ? computeAssetBlobHash(preDraft.snapshot) : null;
      const observedDraftBaseId = preDraft?.baseCommitId ?? null;

      let normBranchHead: WorkspaceAssetSnapshot | null = null;
      let normMain: WorkspaceAssetSnapshot | null = null;
      let normBase: WorkspaceAssetSnapshot | null = null;
      let normDraft: WorkspaceAssetSnapshot | null = null;
      let normResolutions: Record<string, ConflictResolutionChoice> | undefined;

      if (preBranch && preMain && !preBranch.isProtected) {
        const preBranchHeadSnap = this.getSnapshotForCommit(preBranch.headCommitId);
        const preMainSnap = this.getSnapshotForCommit(preMain.headCommitId);
        const lcaId = findLowestCommonAncestor({
          commitA: preBranch.headCommitId,
          commitB: preMain.headCommitId,
          getParents: (cid) => this.repo.getCommit(cid)?.parentCommitIds ?? [],
        });
        const preBaseSnap = this.getSnapshotForCommit(lcaId);

        [normBranchHead, normMain, normBase, normResolutions, normDraft] = await Promise.all([
          normalizeAssetSnapshot(preBranchHeadSnap),
          normalizeAssetSnapshot(preMainSnap),
          normalizeAssetSnapshot(preBaseSnap),
          normalizeConflictResolutions(params.resolutions),
          preDraft?.snapshot && params.autoCommitMessage?.trim()
            ? normalizeAssetSnapshot(preDraft.snapshot)
            : Promise.resolve(null),
        ]);
      }

      return this.uow.runInWriteTransaction<TxAttemptResult<SyncMergeOutcome>>(() => {
        this.assertActiveSessionInTx(params.userId, params.sessionId);
        const branch = this.repo.getBranch(params.branchName);
        const main = this.repo.getBranch("main");
        if (!branch || !main) {
          throw new AppError("BRANCH_NOT_FOUND", "目标分支或主干分支不存在", 404);
        }
        if (branch.isProtected) {
          throw new AppError("PROTECTED_BRANCH", "当前已在 main 分支，无需自我同步", 400);
        }

        const draft = this.repo.getDraft(params.userId, params.branchName);
        const currentRawDraftHash = draft?.snapshot ? computeAssetBlobHash(draft.snapshot) : null;
        if (
          branch.headCommitId !== observedBranchHeadId ||
          main.headCommitId !== observedMainHeadId ||
          currentRawDraftHash !== rawDraftHash ||
          (draft?.baseCommitId ?? null) !== observedDraftBaseId ||
          !normBranchHead ||
          !normMain ||
          !normBase
        ) {
          return { retry: true };
        }

        const branchHeadSnap = this.getSnapshotForCommit(branch.headCommitId);
        let workingBranchHeadId = branch.headCommitId;
        let effectiveNormBranchHead = normBranchHead;

        if (draft?.snapshot && !snapshotsEqual(branchHeadSnap, draft.snapshot)) {
          if (params.discardDraft) {
            this.repo.clearDraftSnapshot(
              params.userId,
              params.branchName,
              branch.headCommitId,
              new Date().toISOString(),
            );
          } else if (params.autoCommitMessage?.trim()) {
            if (draft.baseCommitId !== branch.headCommitId) {
              throw new AppError(
                "BRANCH_HEAD_CONFLICT",
                "分支已有其他成员提交的新版本，请先同步分支最新提交",
                409,
              );
            }
            if (!normDraft) {
              return { retry: true };
            }
            if (snapshotsEqual(branchHeadSnap, normDraft)) {
              this.repo.clearDraftSnapshot(
                params.userId,
                params.branchName,
                branch.headCommitId,
                new Date().toISOString(),
              );
            } else {
              const committed = this.commitSnapshotInTx({
                branch,
                newSnapshot: normDraft,
                parentCommitIds: [branch.headCommitId],
                userId: params.userId,
                username: params.username,
                message: params.autoCommitMessage.trim(),
                clearDraftForUserId: params.userId,
                normalizedParentBaseSnap: normBranchHead,
              });
              workingBranchHeadId = committed.id;
              effectiveNormBranchHead = normDraft;
            }
          } else {
            throw new AppError(
              "DIRTY_DRAFT_REQUIRES_COMMIT",
              "当前分支存在未提交改动，请先提交或丢弃草稿后再同步 main",
              409,
            );
          }
        }

        const { behindCount } = this.computeAheadBehind(workingBranchHeadId, main.headCommitId);
        if (behindCount === 0) {
          return { retry: false, value: { status: "already_up_to_date" } };
        }

        const mergeRes = threeWayMergeSnapshots(normBase, effectiveNormBranchHead, normMain);

        if (mergeRes.hasConflicts && !params.resolutions) {
          return {
            retry: false,
            value: {
              status: "conflict",
              conflicts: mergeRes.conflicts,
              baseSnapshot: normBase,
              oursSnapshot: effectiveNormBranchHead,
              theirsSnapshot: normMain,
            },
          };
        }

        const finalSnap = mergeRes.hasConflicts
          ? applyConflictResolutions(mergeRes, normResolutions!)
          : mergeRes.mergedSnapshot;

        const updatedBranch = this.repo.getBranch(params.branchName)!;
        const syncCommit = this.commitSnapshotInTx({
          branch: updatedBranch,
          newSnapshot: finalSnap,
          parentCommitIds: [workingBranchHeadId, main.headCommitId],
          userId: params.userId,
          username: params.username,
          message: `从 main 同步最新基线到 ${params.branchName}`,
          clearDraftForUserId: params.userId,
          normalizedParentBaseSnap: effectiveNormBranchHead,
        });

        return { retry: false, value: { status: "merged", commit: syncCommit } };
      });
    });
  }

  async diffCommitsOrWorking(params: {
    userId: string;
    mode: "working" | "commits" | "branch-vs-main";
    branchName?: string;
    fromCommitId?: string;
    toCommitId?: string;
  }): Promise<SnapshotDiff> {
    if (params.mode === "commits") {
      if (!params.fromCommitId || !params.toCommitId) {
        throw new AppError("VALIDATION_ERROR", "请提供需要对比的两个提交 ID", 400);
      }
      const fromSnap = this.getSnapshotForCommit(params.fromCommitId);
      const toSnap = this.getSnapshotForCommit(params.toCommitId);
      const [normFrom, normTo] = await Promise.all([
        normalizeAssetSnapshot(fromSnap),
        normalizeAssetSnapshot(toSnap),
      ]);
      return diffAssetSnapshots(normFrom, normTo);
    }

    if (params.mode === "branch-vs-main") {
      const branch = this.repo.getBranch(params.branchName ?? "");
      const main = this.repo.getBranch("main");
      if (!branch || !main) {
        throw new AppError("BRANCH_NOT_FOUND", "指定分支或主干不存在", 404);
      }
      const mainSnap = this.getSnapshotForCommit(main.headCommitId);
      const branchSnap = this.getSnapshotForCommit(branch.headCommitId);
      const lcaId = findLowestCommonAncestor({
        commitA: main.headCommitId,
        commitB: branch.headCommitId,
        getParents: (cid) => this.repo.getCommit(cid)?.parentCommitIds ?? [],
      });
      const baseSnap = this.getSnapshotForCommit(lcaId);
      const [normMain, normBranch, normBase] = await Promise.all([
        normalizeAssetSnapshot(mainSnap),
        normalizeAssetSnapshot(branchSnap),
        normalizeAssetSnapshot(baseSnap),
      ]);
      const mergePreview = threeWayMergeSnapshots(normBase, normMain, normBranch);
      return diffAssetSnapshots(normMain, mergePreview.mergedSnapshot);
    }

    const view = this.getEffectiveBranchView(params.userId, params.branchName ?? "main");
    return view.diffFromHead;
  }

  listCommits(branchName?: string, limit = 80): VcsCommit[] {
    if (!branchName) {
      return this.repo.listCommits(limit);
    }
    const branch = this.repo.getBranch(branchName);
    if (!branch) {
      throw new AppError("BRANCH_NOT_FOUND", `分支 ${branchName} 不存在`, 404);
    }
    const commits: VcsCommit[] = [];
    const seen = new Set<string>();
    const queue = [branch.headCommitId];
    while (queue.length > 0 && commits.length < limit) {
      const id = queue.shift()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const c = this.repo.getCommit(id);
      if (!c) continue;
      commits.push(c);
      for (const p of c.parentCommitIds) {
        if (!seen.has(p)) queue.push(p);
      }
    }
    return commits.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  listMergeRequests(): VcsMergeRequest[] {
    return this.repo.listMergeRequests();
  }

  async createMergeRequest(params: {
    userId: string;
    sessionId?: string;
    username: string;
    sourceBranch: string;
    title: string;
    description?: string;
    evidenceGroupIds?: string[];
    autoCommitMessage?: string;
    discardDraft?: boolean;
  }): Promise<VcsMergeRequest> {
    const title = params.title.trim();
    if (!title) {
      throw new AppError("VALIDATION_ERROR", "合并请求标题不能为空", 400);
    }

    const created = await this.runWithTxRetry<VcsMergeRequest>(async () => {
      const preSource = this.repo.getBranch(params.sourceBranch);
      const preMain = this.repo.getBranch("main");
      const preDraft = preSource ? this.repo.getDraft(params.userId, params.sourceBranch) : null;
      const observedSourceHeadId = preSource?.headCommitId ?? null;
      const observedMainHeadId = preMain?.headCommitId ?? null;
      const rawDraftHash = preDraft?.snapshot ? computeAssetBlobHash(preDraft.snapshot) : null;
      const observedDraftBaseId = preDraft?.baseCommitId ?? null;

      let normSource: WorkspaceAssetSnapshot | null = null;
      let normMain: WorkspaceAssetSnapshot | null = null;
      let normBase: WorkspaceAssetSnapshot | null = null;
      let normDraft: WorkspaceAssetSnapshot | null = null;

      if (preSource && preMain && !preSource.isProtected) {
        const preSourceSnap = this.getSnapshotForCommit(preSource.headCommitId);
        const preMainSnap = this.getSnapshotForCommit(preMain.headCommitId);
        const lcaId = findLowestCommonAncestor({
          commitA: preSource.headCommitId,
          commitB: preMain.headCommitId,
          getParents: (cid) => this.repo.getCommit(cid)?.parentCommitIds ?? [],
        });
        const preBaseSnap = this.getSnapshotForCommit(lcaId);

        [normSource, normMain, normBase, normDraft] = await Promise.all([
          normalizeAssetSnapshot(preSourceSnap),
          normalizeAssetSnapshot(preMainSnap),
          normalizeAssetSnapshot(preBaseSnap),
          preDraft?.snapshot && params.autoCommitMessage?.trim()
            ? normalizeAssetSnapshot(preDraft.snapshot)
            : Promise.resolve(null),
        ]);
      }

      return this.uow.runInWriteTransaction<TxAttemptResult<VcsMergeRequest>>(() => {
        this.assertActiveSessionInTx(params.userId, params.sessionId);
        const source = this.repo.getBranch(params.sourceBranch);
        const main = this.repo.getBranch("main");
        if (!source || !main) {
          throw new AppError("BRANCH_NOT_FOUND", `分支 ${params.sourceBranch} 不存在`, 404);
        }
        if (source.isProtected) {
          throw new AppError("PROTECTED_BRANCH", "不能从 main 向 main 发起合并请求", 400);
        }
        if (this.repo.findOpenMergeRequestBySource(params.sourceBranch)) {
          throw new AppError(
            "MR_ALREADY_OPEN",
            `分支 ${params.sourceBranch} 已存在待合入的合并请求`,
            409,
          );
        }

        const draft = this.repo.getDraft(params.userId, params.sourceBranch);
        const currentRawDraftHash = draft?.snapshot ? computeAssetBlobHash(draft.snapshot) : null;
        if (
          source.headCommitId !== observedSourceHeadId ||
          main.headCommitId !== observedMainHeadId ||
          currentRawDraftHash !== rawDraftHash ||
          (draft?.baseCommitId ?? null) !== observedDraftBaseId ||
          !normSource ||
          !normMain ||
          !normBase
        ) {
          return { retry: true };
        }

        const sourceSnap = this.getSnapshotForCommit(source.headCommitId);
        let sourceHeadId = source.headCommitId;
        let effectiveNormSource = normSource;

        if (draft?.snapshot && !snapshotsEqual(sourceSnap, draft.snapshot)) {
          if (params.discardDraft) {
            this.repo.clearDraftSnapshot(
              params.userId,
              params.sourceBranch,
              source.headCommitId,
              new Date().toISOString(),
            );
          } else if (params.autoCommitMessage?.trim()) {
            if (draft.baseCommitId !== source.headCommitId) {
              throw new AppError("BRANCH_HEAD_CONFLICT", "分支已有新提交，请先同步分支最新提交", 409);
            }
            if (!normDraft) {
              return { retry: true };
            }
            if (snapshotsEqual(sourceSnap, normDraft)) {
              this.repo.clearDraftSnapshot(
                params.userId,
                params.sourceBranch,
                source.headCommitId,
                new Date().toISOString(),
              );
            } else {
              const committed = this.commitSnapshotInTx({
                branch: source,
                newSnapshot: normDraft,
                parentCommitIds: [source.headCommitId],
                userId: params.userId,
                username: params.username,
                message: params.autoCommitMessage.trim(),
                clearDraftForUserId: params.userId,
                normalizedParentBaseSnap: normSource,
              });
              sourceHeadId = committed.id;
              effectiveNormSource = normDraft;
            }
          } else {
            throw new AppError(
              "DIRTY_DRAFT_REQUIRES_COMMIT",
              "当前分支存在未提交改动，请先提交草稿后再发起合并请求",
              409,
            );
          }
        }

        const { aheadCount } = this.computeAheadBehind(sourceHeadId, main.headCommitId);
        if (aheadCount === 0) {
          throw new AppError("NOTHING_TO_COMMIT", "当前分支相对 main 暂无可合入的新提交", 400);
        }

        // Check 3-way mergeability against current main using normalized snapshots
        const mergeCheck = threeWayMergeSnapshots(normBase, normMain, effectiveNormSource);
        if (mergeCheck.hasConflicts) {
          throw new AppError(
            "MERGE_CONFLICT",
            "当前分支与主干 main 存在内容冲突，请先执行「从 main 同步」解决冲突后再发起合并请求",
            409,
            { data: { conflicts: mergeCheck.conflicts } },
          );
        }
        if (!diffAssetSnapshots(normMain, mergeCheck.mergedSnapshot).hasChanges) {
          throw new AppError(
            "NOTHING_TO_COMMIT",
            "当前分支与 main 相比无实际资产改动，无需创建合并请求",
            400,
          );
        }

        const nowIso = new Date().toISOString();
        const mr: VcsMergeRequest = {
          id: `mr-${crypto.randomUUID().slice(0, 8)}`,
          sourceBranch: params.sourceBranch,
          targetBranch: "main",
          authorUserId: params.userId,
          authorUsername: params.username,
          status: "open",
          title,
          description: params.description?.trim() ?? "",
          evidenceGroupIds: params.evidenceGroupIds ?? [],
          mergedCommitId: null,
          reviewerUserId: null,
          reviewNote: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        this.repo.insertMergeRequest(mr);
        this.repo.insertDomainEvent({
          eventType: "MergeRequestUpdatedEvent",
          targetUserId: null,
          targetSessionId: null,
          payloadJson: JSON.stringify({
            mergeRequestId: mr.id,
            sourceBranch: mr.sourceBranch,
            status: mr.status,
            actorUserId: params.userId,
            actorUsername: params.username,
          }),
          createdAt: nowIso,
        });
        return { retry: false, value: mr };
      });
    });

    try {
      this.eventBus.publish({
        type: "MergeRequestUpdatedEvent",
        occurredAt: created.createdAt,
        payload: {
          mergeRequestId: created.id,
          sourceBranch: created.sourceBranch,
          status: created.status,
          actorUserId: params.userId,
          actorUsername: params.username,
        },
      });
    } catch (err) {
      console.error("[VcsService] Failed publishing MergeRequestUpdatedEvent:", err);
    }

    return created;
  }

  closeMergeRequest(params: {
    userId: string;
    sessionId?: string;
    mergeRequestId: string;
    reviewNote?: string;
  }): VcsMergeRequest {
    const actorName = this.repo.getUserDisplayName(params.userId) ?? params.userId;
    const updated = this.uow.runInWriteTransaction(() => {
      this.assertActiveSessionInTx(params.userId, params.sessionId);
      const mr = this.repo.getMergeRequest(params.mergeRequestId);
      if (!mr) {
        throw new AppError("MR_NOT_FOUND", "未找到对应的合并请求", 404);
      }
      if (mr.status !== "open") {
        throw new AppError("MR_NOT_OPEN", "该合并请求已结束，无法关闭", 409);
      }
      const role = this.repo.getUserRole(params.userId);
      if (mr.authorUserId !== params.userId && role !== "main_maintainer") {
        throw new AppError("FORBIDDEN_MAIN_ROLE", "无权关闭他人发起的合并请求", 403);
      }
      const nowIso = new Date().toISOString();
      this.repo.updateMergeRequestStatus({
        id: mr.id,
        status: "closed",
        reviewerUserId: params.userId,
        reviewNote: params.reviewNote?.trim() ?? null,
        updatedAt: nowIso,
      });
      const latest = this.repo.getMergeRequest(mr.id)!;
      this.repo.insertDomainEvent({
        eventType: "MergeRequestUpdatedEvent",
        targetUserId: null,
        targetSessionId: null,
        payloadJson: JSON.stringify({
          mergeRequestId: latest.id,
          sourceBranch: latest.sourceBranch,
          status: latest.status,
          actorUserId: params.userId,
          actorUsername: actorName,
        }),
        createdAt: nowIso,
      });
      return latest;
    });

    try {
      this.eventBus.publish({
        type: "MergeRequestUpdatedEvent",
        occurredAt: updated.updatedAt,
        payload: {
          mergeRequestId: updated.id,
          sourceBranch: updated.sourceBranch,
          status: updated.status,
          actorUserId: params.userId,
          actorUsername: actorName,
        },
      });
    } catch (err) {
      console.error("[VcsService] Failed publishing MergeRequestUpdatedEvent:", err);
    }
    return updated;
  }

  async mergeIntoMain(params: {
    actorUserId: string;
    sessionId?: string;
    actorUsername: string;
    mergeRequestId?: string;
    sourceBranch?: string;
    title?: string;
    reviewNote?: string;
    expectedMainHeadCommitId?: string;
    expectedSourceCommitId?: string;
    autoCommitMessage?: string;
    discardDraft?: boolean;
  }): Promise<{ commit: VcsCommit; mergeRequest: VcsMergeRequest; notificationSeq: number }> {
    const events: DomainEvent[] = [];
    let mergedSnapshotForMirror: WorkspaceAssetSnapshot | null = null;

    type MergeMainOutcome = { commit: VcsCommit; mergeRequest: VcsMergeRequest; notificationSeq: number };
    const result = await this.runWithTxRetry<MergeMainOutcome>(async () => {
      const preMr = params.mergeRequestId ? this.repo.getMergeRequest(params.mergeRequestId) : null;
      const preSourceBranchName =
        preMr && preMr.status === "open" ? preMr.sourceBranch : (params.sourceBranch ?? "");
      const preMain = this.repo.getBranch("main");
      const preSource = preSourceBranchName ? this.repo.getBranch(preSourceBranchName) : null;
      const preDraft = preSource ? this.repo.getDraft(params.actorUserId, preSource.name) : null;
      const observedMainHeadId = preMain?.headCommitId ?? null;
      const observedSourceHeadId = preSource?.headCommitId ?? null;
      const rawDraftHash = preDraft?.snapshot ? computeAssetBlobHash(preDraft.snapshot) : null;
      const observedDraftBaseId = preDraft?.baseCommitId ?? null;

      let normMain: WorkspaceAssetSnapshot | null = null;
      let normSource: WorkspaceAssetSnapshot | null = null;
      let normBase: WorkspaceAssetSnapshot | null = null;
      let normDraft: WorkspaceAssetSnapshot | null = null;

      if (preMain && preSource && !preSource.isProtected) {
        const preMainSnap = this.getSnapshotForCommit(preMain.headCommitId);
        const preSourceSnap = this.getSnapshotForCommit(preSource.headCommitId);
        const lcaId = findLowestCommonAncestor({
          commitA: preMain.headCommitId,
          commitB: preSource.headCommitId,
          getParents: (cid) => this.repo.getCommit(cid)?.parentCommitIds ?? [],
        });
        const preBaseSnap = this.getSnapshotForCommit(lcaId);

        [normMain, normSource, normBase, normDraft] = await Promise.all([
          normalizeAssetSnapshot(preMainSnap),
          normalizeAssetSnapshot(preSourceSnap),
          normalizeAssetSnapshot(preBaseSnap),
          !params.mergeRequestId && preDraft?.snapshot && params.autoCommitMessage?.trim()
            ? normalizeAssetSnapshot(preDraft.snapshot)
            : Promise.resolve(null),
        ]);
      }

      return this.uow.runInWriteTransaction<TxAttemptResult<MergeMainOutcome>>(() => {
        this.assertActiveSessionInTx(params.actorUserId, params.sessionId);
        // TOCTOU guard: re-verify main_maintainer inside write transaction
        const role = this.repo.getUserRole(params.actorUserId);
        if (role !== "main_maintainer") {
          throw new AppError(
            "FORBIDDEN_MAIN_ROLE",
            "仅主干维护者可以合入 main，请先申请主干权限",
            403,
          );
        }

        const main = this.repo.getBranch("main");
        if (!main) {
          throw new AppError("BRANCH_NOT_FOUND", "主干分支 main 不存在", 500);
        }
        if (
          params.expectedMainHeadCommitId &&
          main.headCommitId !== params.expectedMainHeadCommitId
        ) {
          throw new AppError(
            "BRANCH_HEAD_CONFLICT",
            "主干分支 main 已被其他维护者推进，请刷新最新差异后重试",
            409,
            { data: { currentMainHeadCommitId: main.headCommitId } },
          );
        }

        let mr: VcsMergeRequest | null = null;
        let sourceBranchName = params.sourceBranch ?? "";

        if (params.mergeRequestId) {
          mr = this.repo.getMergeRequest(params.mergeRequestId);
          if (!mr) {
            throw new AppError("MR_NOT_FOUND", "未找到对应的合并请求", 404);
          }
          if (mr.status !== "open") {
            throw new AppError("MR_NOT_OPEN", "该合并请求已处理", 409);
          }
          sourceBranchName = mr.sourceBranch;
        }

        const source = this.repo.getBranch(sourceBranchName);
        if (!source || source.isProtected) {
          throw new AppError("BRANCH_NOT_FOUND", `来源分支 ${sourceBranchName} 不存在`, 404);
        }

        if (
          params.expectedSourceCommitId &&
          source.headCommitId !== params.expectedSourceCommitId
        ) {
          throw new AppError(
            "BRANCH_HEAD_CONFLICT",
            "来源分支已有新提交，请刷新预览后确认合入",
            409,
            { data: { currentSourceCommitId: source.headCommitId } },
          );
        }

        const draft = this.repo.getDraft(params.actorUserId, source.name);
        const currentRawDraftHash = draft?.snapshot ? computeAssetBlobHash(draft.snapshot) : null;
        if (
          main.headCommitId !== observedMainHeadId ||
          source.headCommitId !== observedSourceHeadId ||
          currentRawDraftHash !== rawDraftHash ||
          (draft?.baseCommitId ?? null) !== observedDraftBaseId ||
          !normMain ||
          !normSource ||
          !normBase
        ) {
          return { retry: true };
        }

        let sourceHeadId = source.headCommitId;
        const sourceSnap = this.getSnapshotForCommit(source.headCommitId);
        let effectiveNormSource = normSource;

        if (!mr && draft?.snapshot && !snapshotsEqual(sourceSnap, draft.snapshot)) {
          if (params.discardDraft) {
            this.repo.clearDraftSnapshot(
              params.actorUserId,
              source.name,
              source.headCommitId,
              new Date().toISOString(),
            );
          } else if (params.autoCommitMessage?.trim()) {
            if (draft.baseCommitId !== source.headCommitId) {
              throw new AppError("BRANCH_HEAD_CONFLICT", "分支已有新提交，请先同步", 409);
            }
            if (!normDraft) {
              return { retry: true };
            }
            if (snapshotsEqual(sourceSnap, normDraft)) {
              this.repo.clearDraftSnapshot(
                params.actorUserId,
                source.name,
                source.headCommitId,
                new Date().toISOString(),
              );
            } else {
              const committed = this.commitSnapshotInTx({
                branch: source,
                newSnapshot: normDraft,
                parentCommitIds: [source.headCommitId],
                userId: params.actorUserId,
                username: params.actorUsername,
                message: params.autoCommitMessage.trim(),
                clearDraftForUserId: params.actorUserId,
                normalizedParentBaseSnap: normSource,
              });
              sourceHeadId = committed.id;
              effectiveNormSource = normDraft;
            }
          } else {
            throw new AppError(
              "DIRTY_DRAFT_REQUIRES_COMMIT",
              "当前分支存在未提交改动，请先提交草稿后再合入 main",
              409,
            );
          }
        }

        const { aheadCount } = this.computeAheadBehind(sourceHeadId, main.headCommitId);
        if (aheadCount === 0) {
          throw new AppError("NOTHING_TO_COMMIT", "当前分支相对 main 暂无可合入的新提交", 400);
        }

        // ours = main, theirs = source (all normalized)
        const mergeRes = threeWayMergeSnapshots(normBase, normMain, effectiveNormSource);
        if (mergeRes.hasConflicts) {
          throw new AppError(
            "MERGE_CONFLICT",
            "来源分支与最新 main 存在内容冲突，请先在来源分支同步 main 解决冲突后再合入",
            409,
            { data: { conflicts: mergeRes.conflicts } },
          );
        }

        const diffFromMain = diffAssetSnapshots(normMain, mergeRes.mergedSnapshot);
        if (!diffFromMain.hasChanges) {
          throw new AppError("NOTHING_TO_COMMIT", "来源分支与 main 相比无实际资产改动，无需重复合入", 400);
        }

        const nowIso = new Date().toISOString();
        if (!mr) {
          mr = this.repo.findOpenMergeRequestBySource(source.name);
        }
        const mrTitle =
          mr?.title ??
          params.title?.trim() ??
          `合入分支 ${source.name} 到 main`;

        // Strict table write order (Spec 4.1): vcs_blobs -> vcs_commits -> vcs_branches -> vcs_merge_requests -> user_branch_drafts -> notifications -> domain_events
        mergedSnapshotForMirror = mergeRes.mergedSnapshot;
        const blobHash = computeAssetBlobHash(mergeRes.mergedSnapshot);
        this.repo.insertBlobIfMissing(blobHash, mergeRes.mergedSnapshot, nowIso);

        // Non-fast-forward 2-parent merge commit on main
        const mergeCommit: VcsCommit = {
          id: `c-${crypto.randomUUID().slice(0, 8)}`,
          blobHash,
          parentCommitIds: [main.headCommitId, sourceHeadId],
          branchHint: "main",
          authorUserId: params.actorUserId,
          authorUsername: params.actorUsername,
          message: `合入 ${source.name}：${mrTitle}`,
          changeSummary: diffFromMain.summary,
          createdAt: nowIso,
        };
        this.repo.insertCommit(mergeCommit);

        const casOk = this.repo.updateBranchHeadCas({
          branchName: "main",
          expectedHeadCommitId: main.headCommitId,
          newHeadCommitId: mergeCommit.id,
          updatedAt: nowIso,
        });
        if (!casOk) {
          throw new AppError(
            "BRANCH_HEAD_CONFLICT",
            "主干分支 main 并发推进冲突，请重试",
            409,
          );
        }

        if (!mr) {
          mr = {
            id: `mr-${crypto.randomUUID().slice(0, 8)}`,
            sourceBranch: source.name,
            targetBranch: "main",
            authorUserId: params.actorUserId,
            authorUsername: params.actorUsername,
            status: "merged",
            title: mrTitle,
            description: "",
            evidenceGroupIds: [],
            mergedCommitId: mergeCommit.id,
            reviewerUserId: params.actorUserId,
            reviewNote: params.reviewNote?.trim() ?? null,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          this.repo.insertMergeRequest(mr);
        } else {
          this.repo.updateMergeRequestStatus({
            id: mr.id,
            status: "merged",
            mergedCommitId: mergeCommit.id,
            reviewerUserId: params.actorUserId,
            reviewNote: params.reviewNote?.trim() ?? null,
            updatedAt: nowIso,
          });
        }

        const notificationSeq = this.repo.insertMainNotification({
          commitId: mergeCommit.id,
          sourceBranch: source.name,
          actorUserId: params.actorUserId,
          actorUsername: params.actorUsername,
          title: mr.title,
          summaryJson: JSON.stringify(diffFromMain.summary),
          createdAt: nowIso,
        });

        const mainPayload = {
          seq: notificationSeq,
          commitId: mergeCommit.id,
          sourceBranch: source.name,
          actorUserId: params.actorUserId,
          actorUsername: params.actorUsername,
          summary: diffFromMain.summary.text,
          mergeRequestId: mr.id,
        };

        const mrPayload = {
          mergeRequestId: mr.id,
          sourceBranch: source.name,
          status: "merged" as const,
          actorUserId: params.actorUserId,
          actorUsername: params.actorUsername,
        };

        this.repo.insertDomainEvent({
          eventType: "MainBranchUpdatedEvent",
          targetUserId: null,
          targetSessionId: null,
          payloadJson: JSON.stringify(mainPayload),
          createdAt: nowIso,
        });

        this.repo.insertDomainEvent({
          eventType: "MergeRequestUpdatedEvent",
          targetUserId: null,
          targetSessionId: null,
          payloadJson: JSON.stringify(mrPayload),
          createdAt: nowIso,
        });

        events.push({
          type: "MainBranchUpdatedEvent",
          occurredAt: nowIso,
          payload: mainPayload,
        });
        events.push({
          type: "MergeRequestUpdatedEvent",
          occurredAt: nowIso,
          payload: mrPayload,
        });

        return {
          retry: false,
          value: {
            commit: mergeCommit,
            mergeRequest: this.repo.getMergeRequest(mr.id)!,
            notificationSeq,
          },
        };
      });
    });

    for (const ev of events) {
      try {
        this.eventBus.publish(ev);
      } catch (err) {
        console.error("[VcsService] Failed publishing domain event:", err);
      }
    }

    if (this.syncMainSkillsToDisk && mergedSnapshotForMirror) {
      void this.diskMirror.enqueueSync(
        (mergedSnapshotForMirror as WorkspaceAssetSnapshot).skills,
      );
    }

    return result;
  }

  async revertCommitOnBranch(params: {
    userId: string;
    sessionId?: string;
    username: string;
    branchName: string;
    commitId: string;
    message?: string;
  }): Promise<VcsCommit> {
    return this.runWithTxRetry<VcsCommit>(async () => {
      const preBranch = this.repo.getBranch(params.branchName);
      const preTargetCommit = this.repo.getCommit(params.commitId);
      const observedBranchHeadId = preBranch?.headCommitId ?? null;

      let normTarget: WorkspaceAssetSnapshot | null = null;
      let normParent: WorkspaceAssetSnapshot | null = null;
      let normCurrent: WorkspaceAssetSnapshot | null = null;

      if (
        preBranch &&
        !preBranch.isProtected &&
        preTargetCommit &&
        preTargetCommit.parentCommitIds.length > 0
      ) {
        const targetSnap = this.getSnapshotForCommit(preTargetCommit.id);
        const parentSnap = this.getSnapshotForCommit(preTargetCommit.parentCommitIds[0]);
        const currentSnap = this.getSnapshotForCommit(preBranch.headCommitId);
        [normTarget, normParent, normCurrent] = await Promise.all([
          normalizeAssetSnapshot(targetSnap),
          normalizeAssetSnapshot(parentSnap),
          normalizeAssetSnapshot(currentSnap),
        ]);
      }

      return this.uow.runInWriteTransaction<TxAttemptResult<VcsCommit>>(() => {
        this.assertActiveSessionInTx(params.userId, params.sessionId);
        const branch = this.repo.getBranch(params.branchName);
        if (!branch) {
          throw new AppError("BRANCH_NOT_FOUND", `分支 ${params.branchName} 不存在`, 404);
        }
        if (branch.isProtected) {
          throw new AppError(
            "PROTECTED_BRANCH",
            "禁止直接在 main 分支执行回滚，请切到开发分支回滚后再合入 main",
            403,
          );
        }
        const targetCommit = this.repo.getCommit(params.commitId);
        if (!targetCommit) {
          throw new AppError("COMMIT_NOT_FOUND", `提交 ${params.commitId} 不存在`, 404);
        }
        if (targetCommit.parentCommitIds.length === 0) {
          throw new AppError("VALIDATION_ERROR", "初始根提交无法再反向回滚", 400);
        }

        if (branch.headCommitId !== observedBranchHeadId || !normTarget || !normParent || !normCurrent) {
          return { retry: true };
        }

        const currentSnap = this.getSnapshotForCommit(branch.headCommitId);
        const existingDraft = this.repo.getDraft(params.userId, params.branchName);
        if (existingDraft?.snapshot && !snapshotsEqual(currentSnap, existingDraft.snapshot)) {
          throw new AppError(
            "DIRTY_DRAFT_REQUIRES_COMMIT",
            "当前分支存在未提交改动，请先提交或还原草稿后再回滚历史提交",
            409,
          );
        }

        // 3-way merge where base = targetCommit, ours = currentHead, theirs = targetCommit's parent
        const revertMerge = threeWayMergeSnapshots(normTarget, normCurrent, normParent);
        if (revertMerge.hasConflicts) {
          throw new AppError(
            "MERGE_CONFLICT",
            "反向回滚与后续修改存在冲突，请手动修改后提交",
            409,
            { data: { conflicts: revertMerge.conflicts } },
          );
        }

        return {
          retry: false,
          value: this.commitSnapshotInTx({
            branch,
            newSnapshot: revertMerge.mergedSnapshot,
            parentCommitIds: [branch.headCommitId],
            userId: params.userId,
            username: params.username,
            message: params.message?.trim() || `回滚提交 ${targetCommit.id}：${targetCommit.message}`,
            clearDraftForUserId: params.userId,
            normalizedParentBaseSnap: normCurrent,
          }),
        };
      });
    });
  }

  // --- Branch-scoped Skill Helpers (replaces direct disk mutation during multi-user collab) ---

  listSkillsForBranch(userId: string, branchName: string): SkillMeta[] {
    const view = this.getEffectiveBranchView(userId, branchName);
    const updatedAt = view.runtimeState ? view.headCommit.createdAt : new Date().toISOString();
    return Object.entries(view.snapshot.skills)
      .map(([fileName, content]) => ({
        name: fileName.slice(0, -3),
        fileName,
        sizeBytes: Buffer.byteLength(content, "utf8"),
        updatedAt,
      }))
      .sort((a, b) => a.fileName.localeCompare(b.fileName, "zh-CN"));
  }

  getSkillForBranch(
    userId: string,
    branchName: string,
    fileNameOrName: string,
  ): SkillDocument | null {
    const { name, fileName } = normalizeSkillFileName(fileNameOrName);
    const view = this.getEffectiveBranchView(userId, branchName);
    if (!(fileName in view.snapshot.skills)) return null;
    const content = view.snapshot.skills[fileName];
    return {
      name,
      fileName,
      sizeBytes: Buffer.byteLength(content, "utf8"),
      updatedAt: view.headCommit.createdAt,
      content,
    };
  }

  saveSkillForBranch(
    userId: string,
    branchName: string,
    fileNameOrName: string,
    content: string,
    sessionId?: string,
  ): SkillDocument {
    const { name, fileName } = normalizeSkillFileName(fileNameOrName);
    const byteLength = Buffer.byteLength(content, "utf8");
    if (byteLength > MAX_SKILL_FILE_BYTES) {
      throw new SkillValidationError(
        "SKILL_TOO_LARGE",
        `Skill 文档体积超过上限（最大 ${MAX_SKILL_FILE_BYTES / 1024} KB）`,
      );
    }

    this.uow.runInWriteTransaction(() => {
      this.assertActiveSessionInTx(userId, sessionId);
      const branch = this.repo.getBranch(branchName);
      if (!branch) {
        throw new AppError("BRANCH_NOT_FOUND", `分支 ${branchName} 不存在`, 404);
      }
      if (branch.isProtected) {
        throw new AppError(
          "PROTECTED_BRANCH",
          "受保护主干分支 main 禁止直接修改 Skill，请先切出开发分支",
          403,
        );
      }
      const headSnap = this.getSnapshotForCommit(branch.headCommitId);
      const existingDraft = this.repo.getDraft(userId, branchName);
      const currentSnap = existingDraft?.snapshot ?? headSnap;
      const nextSnapshot: WorkspaceAssetSnapshot = {
        ...currentSnap,
        skills: {
          ...currentSnap.skills,
          [fileName]: content,
        },
      };
      this.saveBranchDraftInTx({
        userId,
        branchName,
        snapshot: nextSnapshot,
      });
    });

    const updated = this.getEffectiveBranchView(userId, branchName);
    return {
      name,
      fileName,
      sizeBytes: byteLength,
      updatedAt: updated.headCommit.createdAt,
      content,
    };
  }

  deleteSkillForBranch(
    userId: string,
    branchName: string,
    fileNameOrName: string,
    sessionId?: string,
  ): boolean {
    const { fileName } = normalizeSkillFileName(fileNameOrName);
    return this.uow.runInWriteTransaction(() => {
      this.assertActiveSessionInTx(userId, sessionId);
      const branch = this.repo.getBranch(branchName);
      if (!branch) {
        throw new AppError("BRANCH_NOT_FOUND", `分支 ${branchName} 不存在`, 404);
      }
      if (branch.isProtected) {
        throw new AppError(
          "PROTECTED_BRANCH",
          "受保护主干分支 main 禁止直接删除 Skill，请先切出开发分支",
          403,
        );
      }
      const headSnap = this.getSnapshotForCommit(branch.headCommitId);
      const existingDraft = this.repo.getDraft(userId, branchName);
      const currentSnap = existingDraft?.snapshot ?? headSnap;
      if (!(fileName in currentSnap.skills)) {
        return false;
      }

      const nextSkills = { ...currentSnap.skills };
      delete nextSkills[fileName];
      this.saveBranchDraftInTx({
        userId,
        branchName,
        snapshot: { ...currentSnap, skills: nextSkills },
      });
      return true;
    });
  }

  matchSkillForBranch(
    userId: string,
    branchName: string,
    domain: string,
  ): SkillMatchResult {
    const trimmed = domain.trim();
    const normalizedName = trimmed.toLowerCase().endsWith(".md")
      ? trimmed.slice(0, -3).trim()
      : trimmed;

    if (!normalizedName) {
      return { domain, normalizedName: "", matched: false, skill: null };
    }

    const skills = this.listSkillsForBranch(userId, branchName);
    const exact = skills.find((s) => s.name === normalizedName);
    const chosen =
      exact ??
      skills.find((s) => s.name.toLowerCase() === normalizedName.toLowerCase());

    if (!chosen) {
      return { domain, normalizedName, matched: false, skill: null };
    }

    const doc = this.getSkillForBranch(userId, branchName, chosen.fileName);
    return {
      domain,
      normalizedName,
      matched: Boolean(doc),
      skill: doc,
    };
  }
}
