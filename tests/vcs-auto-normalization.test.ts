import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_STAGE1_INPUTS,
  DEFAULT_STAGE2_PROMPT,
  LEGACY_STAGE1_OUTPUT_SCHEMA,
  LEGACY_STAGE2_OUTPUT_SCHEMA,
} from "@/lib/presets";
import { VcsService } from "@/modules/version-control/application/vcs-service";
import {
  computeAssetBlobHash,
  createDefaultBranchRuntimeState,
} from "@/modules/version-control/domain/diff-merge";
import {
  SNAPSHOT_FIELD_DEFS,
  type VcsCommit,
  type WorkspaceAssetSnapshot,
} from "@/modules/version-control/domain/models";
import { clearSnapshotNormalizationCache } from "@/modules/version-control/domain/snapshot-normalizer";
import { SqliteVcsRepository } from "@/modules/version-control/infrastructure/sqlite-vcs-repository";
import { createAppContainer } from "@/shared/app-container";
import { AppError } from "@/shared/errors";
import { InMemoryEventBus } from "@/shared/event-bus";
import { SqliteDatabaseManager, openSqliteDatabase, runMigrations } from "@/shared/sqlite-db";

function seedUsers(db: ReturnType<typeof openSqliteDatabase>) {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (id, username_key, display_name, role, active_session_id, session_epoch, created_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, 1, ?, ?)`,
  ).run("u-alice", "alice", "Alice", "main_maintainer", now, now);
  db.prepare(
    `INSERT INTO users (id, username_key, display_name, role, active_session_id, session_epoch, created_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, 1, ?, ?)`,
  ).run("u-bob", "bob", "Bob", "branch_editor", now, now);
}

function makeLegacyUnformattedSnapshot(): WorkspaceAssetSnapshot {
  return {
    stage1SystemPrompt:
      "你是新能源智能座舱「主动推荐服务」Stage 1 决策中枢。\n\n执行原则：\n1. 安全优先。\n2. 严格按照「输出格式规范」输出合法 JSON 对象，不要包含额外 Markdown 说明文字。",
    stage1UserPrompt: "### 围栏数据\n{{fence_data}}\n### 真实数据快照\n{{data_snapshot}}",
    stage1FenceData: '{"active_fences":[{"id":"F1"}]}',
    stage1DataSnapshot: '{"soc_percent":14}',
    stage1KnowledgeBase: "1. 规则一\n2. 规则二",
    stage1CandidateDomains: "- 充电规划域\n- 座舱舒适域",
    stage1OutputSchema: LEGACY_STAGE1_OUTPUT_SCHEMA,
    stage2SystemPrompt: "Stage 2 执行原则：\n1. 严格遵守 Skill。",
    stage2UserPrompt: "### Stage 1\n{{stage1_result}}\n### Skill\n{{skill_doc}}",
    stage2OutputSchema: LEGACY_STAGE2_OUTPUT_SCHEMA,
    skills: {
      "充电规划域.md": "# 充电规划域 Skill 规范\n## 1. 适用边界\n- 规则 A\n\n## 2. 判定矩阵\n| 条件 | 结果 |\n|---|---|\n| SOC ≤ 10% | 紧急 |",
      "座舱舒适域.md": "# 座舱舒适域 Skill 规范\n## 1. 适用边界\n- 规则 B",
    },
  };
}

function seedLegacyRootMain(
  db: ReturnType<typeof openSqliteDatabase>,
  snapshot: WorkspaceAssetSnapshot,
): string {
  const repo = new SqliteVcsRepository(db);
  const blobHash = computeAssetBlobHash(snapshot);
  const nowIso = "2026-12-01T12:00:00.000Z";
  const commitId = "c-legacy01";
  repo.insertBlobIfMissing(blobHash, snapshot, nowIso);
  const commit: VcsCommit = {
    id: commitId,
    blobHash,
    parentCommitIds: [],
    branchHint: "main",
    authorUserId: "system",
    authorUsername: "System",
    message: "初始化主干基线（默认车况样例与 Skill 文档库）",
    changeSummary: {
      changedFields: SNAPSHOT_FIELD_DEFS.map((d) => d.key),
      addedSkills: Object.keys(snapshot.skills),
      modifiedSkills: [],
      deletedSkills: [],
      text: "初始化主干基线",
    },
    createdAt: nowIso,
  };
  repo.insertCommit(commit);
  repo.insertBranch({
    name: "main",
    headCommitId: commitId,
    isProtected: true,
    createdByUserId: "system",
    createdAt: nowIso,
    updatedAt: nowIso,
  });
  return commitId;
}

describe("vcs-auto-normalization", () => {
  let tmpDir: string;
  let dbPath: string;
  let skillsDir: string;

  beforeEach(() => {
    clearSnapshotNormalizationCache();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vcs-norm-"));
    dbPath = path.join(tmpDir, "studio.db");
    skillsDir = path.join(tmpDir, "skills");
    fs.mkdirSync(skillsDir, { recursive: true });
    fs.writeFileSync(path.join(skillsDir, "充电规划域.md"), "# 初始充电\n- 规则", "utf8");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("upgrades legacy unformatted main + legacy outputSchema idempotently and formats custom schemas without overwriting", async () => {
    const db = openSqliteDatabase(dbPath);
    try {
      runMigrations(db);
      seedUsers(db);
      const legacyMainSnap = makeLegacyUnformattedSnapshot();
      const rootId = seedLegacyRootMain(db, legacyMainSnap);

      const uow = new SqliteDatabaseManager(db);
      const repo = new SqliteVcsRepository(db);
      const bus = new InMemoryEventBus();
      const vcs = new VcsService(repo, uow, bus, { defaultSkillsDir: skillsDir });

      const upgradeCommit = await vcs.ensureMainNormalized();
      expect(upgradeCommit).not.toBeNull();
      expect(upgradeCommit?.parentCommitIds).toEqual([rootId]);
      expect(upgradeCommit?.authorUsername).toBe("System");

      // Should not insert a notifications row for system format migration
      const notifCnt = (
        db.prepare("SELECT COUNT(*) AS cnt FROM notifications").get() as { cnt: number }
      ).cnt;
      expect(notifCnt).toBe(0);

      const mainView = vcs.getEffectiveBranchView("u-alice", "main");
      expect(mainView.snapshot.stage1OutputSchema).toBe(DEFAULT_STAGE1_INPUTS.outputSchema);
      expect(mainView.snapshot.stage2OutputSchema).toBe(DEFAULT_STAGE2_PROMPT.outputSchema);
      expect(mainView.snapshot.stage1FenceData).toBe(
        '{\n  "active_fences": [\n    {\n      "id": "F1"\n    }\n  ]\n}',
      );
      expect(mainView.snapshot.skills["充电规划域.md"]).toContain("## 1. 适用边界\n\n- 规则 A");
      expect(mainView.snapshot.skills["充电规划域.md"]).toContain("| 条件      | 结果 |");

      // Second call is strictly idempotent
      const secondRun = await vcs.ensureMainNormalized();
      expect(secondRun).toBeNull();
      expect(vcs.listCommits("main")).toHaveLength(2);
    } finally {
      db.close();
    }

    // Custom non-legacy outputSchema should only be formatted, NOT overwritten by default preset
    const customDbPath = path.join(tmpDir, "custom.db");
    const dbCustom = openSqliteDatabase(customDbPath);
    try {
      runMigrations(dbCustom);
      seedUsers(dbCustom);
      const customSnap = makeLegacyUnformattedSnapshot();
      customSnap.stage1OutputSchema = "## 自定义格式\n请输出自定义 JSON";
      seedLegacyRootMain(dbCustom, customSnap);

      const container = createAppContainer({
        dbPath: customDbPath,
        defaultSkillsDir: skillsDir,
        appSecretKey: "norm-test-secret-key-1234567890",
        enableIdleSweepTimer: false,
        autoNormalizeMain: true,
      });
      try {
        await container.ensureReady();
        const customView = container.vcs.getEffectiveBranchView("u-alice", "main");
        expect(customView.snapshot.stage1OutputSchema).toBe("## 自定义格式\n\n请输出自定义 JSON\n");
        expect(customView.snapshot.stage2OutputSchema).toBe(DEFAULT_STAGE2_PROMPT.outputSchema);
      } finally {
        container.close();
      }
    } finally {
      dbCustom.close();
    }
  });

  it("eliminates formatting noise and false conflicts when diffing or merging a legacy unformatted branch against normalized main", async () => {
    const db = openSqliteDatabase(dbPath);
    try {
      runMigrations(db);
      seedUsers(db);
      const legacyMainSnap = makeLegacyUnformattedSnapshot();
      const rootId = seedLegacyRootMain(db, legacyMainSnap);

      const uow = new SqliteDatabaseManager(db);
      const repo = new SqliteVcsRepository(db);
      const bus = new InMemoryEventBus();
      const vcs = new VcsService(repo, uow, bus, { defaultSkillsDir: skillsDir });

      // Legacy user branch created before formatting upgrade with 1 semantic line edit on stage1SystemPrompt
      const repoDirect = repo;
      const legacyUserSnap: WorkspaceAssetSnapshot = {
        ...legacyMainSnap,
        stage1SystemPrompt:
          "你是新能源智能座舱「主动推荐服务」Stage 1 决策中枢。\n\n执行原则：\n1. 安全优先。\n2. 严格按照「输出格式规范」输出合法 JSON 对象。",
      };
      const userBlobHash = computeAssetBlobHash(legacyUserSnap);
      repoDirect.insertBlobIfMissing(userBlobHash, legacyUserSnap, "2026-12-02T03:00:00.000Z");
      repoDirect.insertCommit({
        id: "c-xumin01",
        blobHash: userBlobHash,
        parentCommitIds: [rootId],
        branchHint: "work/徐敏",
        authorUserId: "u-bob",
        authorUsername: "Bob",
        message: "精简 Stage 1 System Prompt",
        changeSummary: {
          changedFields: ["stage1SystemPrompt"],
          addedSkills: [],
          modifiedSkills: [],
          deletedSkills: [],
          text: "更新 Stage 1 System Prompt",
        },
        createdAt: "2026-12-02T03:00:00.000Z",
      });
      repoDirect.insertBranch({
        name: "work/徐敏",
        headCommitId: "c-xumin01",
        isProtected: false,
        createdByUserId: "u-bob",
        createdAt: "2026-12-02T03:00:00.000Z",
        updatedAt: "2026-12-02T03:00:00.000Z",
      });

      // Upgrade main baseline to normalized + fenced outputSchema
      await vcs.ensureMainNormalized();

      // 1) branch-vs-main diff should ONLY show stage1SystemPrompt changed — zero noise on outputSchema/JSON/skills!
      const branchVsMain = await vcs.diffCommitsOrWorking({
        userId: "u-bob",
        mode: "branch-vs-main",
        branchName: "work/徐敏",
      });
      expect(branchVsMain.hasChanges).toBe(true);
      expect(branchVsMain.summary.changedFields).toEqual(["stage1SystemPrompt"]);
      expect(branchVsMain.summary.modifiedSkills).toEqual([]);
      expect(branchVsMain.fields.find((f) => f.key === "stage1OutputSchema")?.status).toBe("unchanged");
      expect(branchVsMain.fields.find((f) => f.key === "stage1FenceData")?.status).toBe("unchanged");
      expect(branchVsMain.skills.every((s) => s.status === "unchanged")).toBe(true);

      // 2) syncMainIntoBranch should cleanly merge with 0 conflicts
      const syncOutcome = await vcs.syncMainIntoBranch({
        userId: "u-bob",
        username: "Bob",
        branchName: "work/徐敏",
      });
      expect(syncOutcome.status).toBe("merged");

      // 3) MR & mergeIntoMain succeed with 0 conflicts, preserving fenced outputSchema, normalized skills, and Bob's semantic edit
      const mr = await vcs.createMergeRequest({
        userId: "u-bob",
        username: "Bob",
        sourceBranch: "work/徐敏",
        title: "合入精简后的 Stage 1 原则",
      });
      const merged = await vcs.mergeIntoMain({
        actorUserId: "u-alice",
        actorUsername: "Alice",
        mergeRequestId: mr.id,
      });
      expect(merged.commit.changeSummary.changedFields).toEqual(["stage1SystemPrompt"]);

      const finalMain = vcs.getEffectiveBranchView("u-alice", "main");
      expect(finalMain.snapshot.stage1OutputSchema).toBe(DEFAULT_STAGE1_INPUTS.outputSchema);
      expect(finalMain.snapshot.stage2OutputSchema).toBe(DEFAULT_STAGE2_PROMPT.outputSchema);
      expect(finalMain.snapshot.stage1SystemPrompt).not.toContain("不要包含额外 Markdown 说明文字");
      expect(finalMain.snapshot.stage1SystemPrompt).toContain("## 执行原则：".replace("## ", ""));
      expect(finalMain.snapshot.skills["充电规划域.md"]).toContain("| 条件      | 结果 |");
    } finally {
      db.close();
    }
  });

  it("keeps working draft literal, normalizes on commit, clears pure-formatting drafts on autoCommitMessage, and falls back safely on invalid JSON", async () => {
    const db = openSqliteDatabase(dbPath);
    try {
      runMigrations(db);
      seedUsers(db);
      const uow = new SqliteDatabaseManager(db);
      const repo = new SqliteVcsRepository(db);
      const bus = new InMemoryEventBus();
      const vcs = new VcsService(repo, uow, bus, { defaultSkillsDir: skillsDir });
      vcs.ensureMainInitialized();
      await vcs.ensureMainNormalized();

      vcs.createBranch({ userId: "u-bob", name: "feat/norm-commit", fromRef: "main" });
      const baseView = vcs.getEffectiveBranchView("u-bob", "feat/norm-commit");

      // Save unformatted Markdown + compact JSON draft
      vcs.saveBranchDraft({
        userId: "u-bob",
        branchName: "feat/norm-commit",
        snapshot: {
          ...baseView.snapshot,
          stage1SystemPrompt: "## 新标题\n第一行 {{fence_data}}",
          stage1FenceData: '{"z":1,"a":2}',
        },
        runtimeState: createDefaultBranchRuntimeState(baseView.snapshot),
      });

      // Working view stays strictly literal before commit
      const workingView = vcs.getEffectiveBranchView("u-bob", "feat/norm-commit");
      expect(workingView.isDirty).toBe(true);
      expect(workingView.snapshot.stage1SystemPrompt).toBe("## 新标题\n第一行 {{fence_data}}");
      expect(workingView.snapshot.stage1FenceData).toBe('{"z":1,"a":2}');
      const workingDiff = await vcs.diffCommitsOrWorking({
        userId: "u-bob",
        mode: "working",
        branchName: "feat/norm-commit",
      });
      expect(workingDiff.hasChanges).toBe(true);

      // Commit auto-normalizes
      const committed = await vcs.commitBranchDraft({
        userId: "u-bob",
        username: "Bob",
        branchName: "feat/norm-commit",
        message: "规范化提交测试",
      });
      expect(committed.changeSummary.changedFields.sort()).toEqual([
        "stage1FenceData",
        "stage1SystemPrompt",
      ]);
      const postCommitView = vcs.getEffectiveBranchView("u-bob", "feat/norm-commit");
      expect(postCommitView.isDirty).toBe(false);
      expect(postCommitView.snapshot.stage1SystemPrompt).toBe("## 新标题\n\n第一行 {{fence_data}}\n");
      expect(postCommitView.snapshot.stage1FenceData).toBe('{\n  "z": 1,\n  "a": 2\n}');

      // Pure formatting draft on already-normalized branch is literal in working, rejected on direct commit, and auto-cleared on autoCommitMessage
      const compactOnly = '{"z":1,"a":2}';
      vcs.saveBranchDraft({
        userId: "u-bob",
        branchName: "feat/norm-commit",
        snapshot: {
          ...postCommitView.snapshot,
          stage1FenceData: compactOnly,
          stage1SystemPrompt: "## 新标题\n第一行 {{fence_data}}",
        },
      });
      expect(vcs.getEffectiveBranchView("u-bob", "feat/norm-commit").isDirty).toBe(true);

      await expect(
        vcs.commitBranchDraft({
          userId: "u-bob",
          username: "Bob",
          branchName: "feat/norm-commit",
          message: "纯排版改动",
        }),
      ).rejects.toThrowError(AppError);

      // Advance main slightly so syncMainIntoBranch exercises autoCommitMessage clearing formatting-only draft cleanly
      vcs.createBranch({ userId: "u-alice", name: "feat/main-adv", fromRef: "main" });
      const advView = vcs.getEffectiveBranchView("u-alice", "feat/main-adv");
      vcs.saveBranchDraft({
        userId: "u-alice",
        branchName: "feat/main-adv",
        snapshot: { ...advView.snapshot, stage1KnowledgeBase: "## 知识库\n1. 更新" },
      });
      await vcs.commitBranchDraft({
        userId: "u-alice",
        username: "Alice",
        branchName: "feat/main-adv",
        message: "main adv",
      });
      await vcs.mergeIntoMain({
        actorUserId: "u-alice",
        actorUsername: "Alice",
        sourceBranch: "feat/main-adv",
      });

      const syncAutoClean = await vcs.syncMainIntoBranch({
        userId: "u-bob",
        username: "Bob",
        branchName: "feat/norm-commit",
        autoCommitMessage: "自动清理或提交",
      });
      expect(syncAutoClean.status).toBe("merged");
      expect(vcs.getEffectiveBranchView("u-bob", "feat/norm-commit").isDirty).toBe(false);

      // Invalid JSON draft commits safely via fallback without blocking
      const syncedView = vcs.getEffectiveBranchView("u-bob", "feat/norm-commit");
      vcs.saveBranchDraft({
        userId: "u-bob",
        branchName: "feat/norm-commit",
        snapshot: {
          ...syncedView.snapshot,
          stage1DataSnapshot: '{"broken": ',
        },
      });
      const invalidJsonCommit = await vcs.commitBranchDraft({
        userId: "u-bob",
        username: "Bob",
        branchName: "feat/norm-commit",
        message: "保留未完成 JSON",
      });
      expect(invalidJsonCommit.id).toBeTruthy();
      expect(
        vcs.getEffectiveBranchView("u-bob", "feat/norm-commit").snapshot.stage1DataSnapshot,
      ).toBe('{"broken": ');
    } finally {
      db.close();
    }
  });

  it("ignores formatting-only diffs between commits/branches and normalizes custom conflict resolutions", async () => {
    const db = openSqliteDatabase(dbPath);
    try {
      runMigrations(db);
      seedUsers(db);
      const legacyMainSnap = makeLegacyUnformattedSnapshot();
      const rootId = seedLegacyRootMain(db, legacyMainSnap);

      const uow = new SqliteDatabaseManager(db);
      const repo = new SqliteVcsRepository(db);
      const bus = new InMemoryEventBus();
      const vcs = new VcsService(repo, uow, bus, { defaultSkillsDir: skillsDir });

      // Branch from legacy root with pure formatting changes only
      repo.insertBranch({
        name: "feat/format-only",
        headCommitId: rootId,
        isProtected: false,
        createdByUserId: "u-bob",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      // Upgrade main
      const upgradeCommit = await vcs.ensureMainNormalized();
      expect(upgradeCommit?.changeSummary.text).toBeTruthy();

      // Compare normalized System commit vs a formatting-only commit on main-shaped content
      const mainHeadSnap = vcs.getEffectiveBranchView("u-alice", "main").snapshot;
      // Manually insert formatting-only commit on feat/format-only whose only delta from normalized main is whitespace/compact JSON
      const mainCopyCompact: WorkspaceAssetSnapshot = {
        ...mainHeadSnap,
        stage1FenceData: JSON.stringify(JSON.parse(mainHeadSnap.stage1FenceData)),
        skills: {
          ...mainHeadSnap.skills,
          "座舱舒适域.md": "# 座舱舒适域 Skill 规范\n## 1. 适用边界\n- 规则 B",
        },
      };
      const compactHash = computeAssetBlobHash(mainCopyCompact);
      repo.insertBlobIfMissing(compactHash, mainCopyCompact, new Date().toISOString());
      repo.insertCommit({
        id: "c-fmtonly",
        blobHash: compactHash,
        parentCommitIds: [rootId],
        branchHint: "feat/format-only",
        authorUserId: "u-bob",
        authorUsername: "Bob",
        message: "仅格式调整",
        changeSummary: {
          changedFields: ["stage1FenceData"],
          addedSkills: [],
          modifiedSkills: ["座舱舒适域.md"],
          deletedSkills: [],
          text: "仅格式调整",
        },
        createdAt: new Date().toISOString(),
      });
      repo.updateBranchHeadCas({
        branchName: "feat/format-only",
        expectedHeadCommitId: rootId,
        newHeadCommitId: "c-fmtonly",
        updatedAt: new Date().toISOString(),
      });

      const commitsDiff = await vcs.diffCommitsOrWorking({
        userId: "u-bob",
        mode: "commits",
        fromCommitId: upgradeCommit!.id,
        toCommitId: "c-fmtonly",
      });
      expect(commitsDiff.hasChanges).toBe(false);

      const branchVsMain = await vcs.diffCommitsOrWorking({
        userId: "u-bob",
        mode: "branch-vs-main",
        branchName: "feat/format-only",
      });
      expect(branchVsMain.hasChanges).toBe(false);

      await expect(
        vcs.createMergeRequest({
          userId: "u-bob",
          username: "Bob",
          sourceBranch: "feat/format-only",
          title: "空格式合并",
        }),
      ).rejects.toThrowError(AppError);

      await expect(
        vcs.mergeIntoMain({
          actorUserId: "u-alice",
          actorUsername: "Alice",
          sourceBranch: "feat/format-only",
        }),
      ).rejects.toThrowError(AppError);

      // Test pure-formatting upgrade commit on a pre-upgrade unformatted branch -> changeSummary.text === "规范化文档格式"
      vcs.createBranch({ userId: "u-bob", name: "feat/pure-fmt-upgrade", fromRef: rootId });
      const rawOldView = vcs.getEffectiveBranchView("u-bob", "feat/pure-fmt-upgrade");
      vcs.saveBranchDraft({
        userId: "u-bob",
        branchName: "feat/pure-fmt-upgrade",
        snapshot: {
          ...rawOldView.snapshot,
          stage1FenceData: '{\n  "active_fences": [\n    {\n      "id": "F1"\n    }\n  ]\n}',
        },
      });
      const pureFmtCommit = await vcs.commitBranchDraft({
        userId: "u-bob",
        username: "Bob",
        branchName: "feat/pure-fmt-upgrade",
        message: "格式化旧分支文档",
      });
      expect(pureFmtCommit.changeSummary.text).toBe("规范化文档格式");

      // Now test custom conflict resolution normalization + changeSummary accuracy on unformatted branch commit
      vcs.createBranch({ userId: "u-alice", name: "feat/conflict-main", fromRef: "main" });
      const mView = vcs.getEffectiveBranchView("u-alice", "feat/conflict-main");
      vcs.saveBranchDraft({
        userId: "u-alice",
        branchName: "feat/conflict-main",
        snapshot: {
          ...mView.snapshot,
          stage1SystemPrompt: "## Main 版标题\n主干规则",
          stage1FenceData: '{"side":"main"}',
        },
      });
      await vcs.commitBranchDraft({
        userId: "u-alice",
        username: "Alice",
        branchName: "feat/conflict-main",
        message: "main conflict side",
      });
      await vcs.mergeIntoMain({
        actorUserId: "u-alice",
        actorUsername: "Alice",
        sourceBranch: "feat/conflict-main",
      });

      // Bob branches from old root (pre-upgrade, unformatted), edits only stage1SystemPrompt + stage1FenceData
      vcs.createBranch({ userId: "u-bob", name: "feat/conflict-bob", fromRef: rootId });
      const bOld = vcs.getEffectiveBranchView("u-bob", "feat/conflict-bob");
      vcs.saveBranchDraft({
        userId: "u-bob",
        branchName: "feat/conflict-bob",
        snapshot: {
          ...bOld.snapshot,
          stage1SystemPrompt: "## Bob 版标题\n分支规则",
          stage1FenceData: '{"side":"bob"}',
        },
      });
      const bobOldCommit = await vcs.commitBranchDraft({
        userId: "u-bob",
        username: "Bob",
        branchName: "feat/conflict-bob",
        message: "Bob semantic edit on unformatted base",
      });
      // Untouched legacy skills whose whitespace got normalized must NOT bloat changeSummary!
      expect(bobOldCommit.changeSummary.modifiedSkills).toEqual([]);
      expect(bobOldCommit.changeSummary.changedFields.sort()).toEqual([
        "stage1FenceData",
        "stage1SystemPrompt",
      ]);

      const conflictRes = await vcs.syncMainIntoBranch({
        userId: "u-bob",
        username: "Bob",
        branchName: "feat/conflict-bob",
      });
      expect(conflictRes.status).toBe("conflict");
      expect(conflictRes.conflicts?.map((c) => c.id).sort()).toEqual([
        "field:stage1FenceData",
        "field:stage1SystemPrompt",
      ]);

      const resolved = await vcs.syncMainIntoBranch({
        userId: "u-bob",
        username: "Bob",
        branchName: "feat/conflict-bob",
        resolutions: {
          "field:stage1SystemPrompt": {
            choice: "custom",
            customValue: "## 融合标题\n最终规则",
          },
          "field:stage1FenceData": {
            choice: "custom",
            customValue: '{"merged":true,"count":2}',
          },
        },
      });
      expect(resolved.status).toBe("merged");

      const afterResolve = vcs.getEffectiveBranchView("u-bob", "feat/conflict-bob");
      expect(afterResolve.snapshot.stage1SystemPrompt).toBe("## 融合标题\n\n最终规则\n");
      expect(afterResolve.snapshot.stage1FenceData).toBe('{\n  "merged": true,\n  "count": 2\n}');
    } finally {
      db.close();
    }
  });
});
