import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_STAGE1_INPUTS, DEFAULT_STAGE2_PROMPT } from "@/lib/presets";
import { VcsService } from "@/modules/version-control/application/vcs-service";
import {
  applyConflictResolutions,
  computeAssetBlobHash,
  computeLineDiff,
  diffAssetSnapshots,
  threeWayMergeSnapshots,
} from "@/modules/version-control/domain/diff-merge";
import type { WorkspaceAssetSnapshot } from "@/modules/version-control/domain/models";
import { SqliteVcsRepository } from "@/modules/version-control/infrastructure/sqlite-vcs-repository";
import { AppError } from "@/shared/errors";
import { InMemoryEventBus, type DomainEvent } from "@/shared/event-bus";
import { SqliteDatabaseManager, openSqliteDatabase, runMigrations } from "@/shared/sqlite-db";

function makeBaseSnapshot(): WorkspaceAssetSnapshot {
  return {
    stage1SystemPrompt: "S1 sys",
    stage1UserPrompt: "S1 usr",
    stage1FenceData: "{}",
    stage1DataSnapshot: "{}",
    stage1KnowledgeBase: "# KB",
    stage1CandidateDomains: "充电规划域",
    stage1OutputSchema: "{}",
    stage2SystemPrompt: "S2 sys",
    stage2UserPrompt: "S2 usr",
    stage2OutputSchema: "{}",
    skills: {
      "充电规划域.md": "# 充电规划\nline1\nline2",
      "座舱舒适域.md": "# 座舱舒适\nline1",
    },
  };
}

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

describe("version-control", () => {
  let tmpDir: string;
  let dbPath: string;
  let skillsDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vcs-"));
    dbPath = path.join(tmpDir, "studio.db");
    skillsDir = path.join(tmpDir, "skills");
    fs.mkdirSync(skillsDir, { recursive: true });
    fs.writeFileSync(path.join(skillsDir, "充电规划域.md"), "# 初始充电", "utf8");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("computes deterministic hashes, line diffs, and 3-way merges including modify-delete conflicts", () => {
    const base = makeBaseSnapshot();
    const sameOrderSwapped: WorkspaceAssetSnapshot = {
      ...base,
      skills: {
        "座舱舒适域.md": base.skills["座舱舒适域.md"],
        "充电规划域.md": base.skills["充电规划域.md"],
      },
    };
    expect(computeAssetBlobHash(base)).toBe(computeAssetBlobHash(sameOrderSwapped));

    const ours: WorkspaceAssetSnapshot = {
      ...base,
      stage1SystemPrompt: "S1 sys updated by ours",
      skills: {
        ...base.skills,
        "充电规划域.md": "# 充电规划\nline1\nline2-ours",
        "新增域.md": "# 新增",
      },
    };

    const theirs: WorkspaceAssetSnapshot = {
      ...base,
      stage2UserPrompt: "S2 usr updated by theirs",
      skills: {
        "座舱舒适域.md": "# 座舱舒适\nline1",
        // Deleted 充电规划域.md while ours modified it -> modify-delete conflict!
      },
    };

    const lineDiff = computeLineDiff("a\nb\nc", "a\nb2\nc\nd");
    expect(lineDiff.some((l) => l.type === "removed" && l.line === "b")).toBe(true);
    expect(lineDiff.some((l) => l.type === "added" && l.line === "b2")).toBe(true);
    expect(lineDiff.some((l) => l.type === "added" && l.line === "d")).toBe(true);

    const diffSummary = diffAssetSnapshots(base, ours);
    expect(diffSummary.fields.find((f) => f.key === "stage1SystemPrompt")?.status).toBe("modified");
    expect(diffSummary.skills.find((s) => s.fileName === "新增域.md")?.status).toBe("added");

    const merge = threeWayMergeSnapshots(base, ours, theirs);
    expect(merge.hasConflicts).toBe(true);
    expect(merge.mergedSnapshot.stage1SystemPrompt).toBe("S1 sys updated by ours");
    expect(merge.mergedSnapshot.stage2UserPrompt).toBe("S2 usr updated by theirs");
    expect(merge.mergedSnapshot.skills["新增域.md"]).toBe("# 新增");

    const skillConflict = merge.conflicts.find(
      (c) => c.kind === "skill" && c.key === "充电规划域.md",
    );
    expect(skillConflict).toBeDefined();
    expect(skillConflict?.conflictType).toBe("modify-delete");

    const resolvedKeepOurs = applyConflictResolutions(merge, {
      "skill:充电规划域.md": { choice: "ours" },
    });
    expect(resolvedKeepOurs.skills["充电规划域.md"]).toBe("# 充电规划\nline1\nline2-ours");

    const resolvedDelete = applyConflictResolutions(merge, {
      "skill:充电规划域.md": { choice: "theirs" },
    });
    expect(resolvedDelete.skills["充电规划域.md"]).toBeUndefined();
  });

  it("initializes main from skills dir, isolates per-branch drafts, and protects main from direct commits", () => {
    const db = openSqliteDatabase(dbPath);
    try {
      runMigrations(db);
      seedUsers(db);
      const uow = new SqliteDatabaseManager(db);
      const repo = new SqliteVcsRepository(db);
      const bus = new InMemoryEventBus();
      const vcs = new VcsService(repo, uow, bus, { defaultSkillsDir: skillsDir });

      const mainCommit = vcs.ensureMainInitialized();
      expect(mainCommit.id).toBeTruthy();

      const viewMain = vcs.getEffectiveBranchView("u-bob", "main");
      expect(viewMain.branch.isProtected).toBe(true);
      expect(viewMain.snapshot.skills["充电规划域.md"]).toBe("# 初始充电");
      expect(viewMain.snapshot.stage1SystemPrompt).toBe(DEFAULT_STAGE1_INPUTS.systemPrompt);
      expect(viewMain.snapshot.stage2OutputSchema).toBe(DEFAULT_STAGE2_PROMPT.outputSchema);

      // Personal starter branch collision auto-suffix
      const branch1 = vcs.createBranch({
        userId: "u-alice",
        name: "work/bob",
        fromRef: "main",
      });
      expect(branch1.name).toBe("work/bob");

      const allocated = uow.runInWriteTransaction(() =>
        vcs.ensurePersonalStarterBranchInTx({ id: "u-bob", usernameKey: "bob", displayName: "Bob" }),
      );
      expect(allocated.name).toBe("work/bob-2");

      // Protected main rejects asset draft writes & commits
      expect(() =>
        vcs.saveBranchDraft({
          userId: "u-alice",
          branchName: "main",
          snapshot: { ...viewMain.snapshot, stage1SystemPrompt: "illegal" },
        }),
      ).toThrowError(AppError);

      // Drafts stay isolated per branch
      vcs.saveBranchDraft({
        userId: "u-bob",
        branchName: "work/bob-2",
        snapshot: { ...viewMain.snapshot, stage1SystemPrompt: "bob draft on bob-2" },
      });
      const dirtyBob2 = vcs.getEffectiveBranchView("u-bob", "work/bob-2");
      expect(dirtyBob2.isDirty).toBe(true);
      expect(dirtyBob2.snapshot.stage1SystemPrompt).toBe("bob draft on bob-2");

      const cleanMain = vcs.getEffectiveBranchView("u-bob", "main");
      expect(cleanMain.isDirty).toBe(false);
    } finally {
      db.close();
    }
  });

  it("handles BRANCH_HEAD_CONFLICT via sync-head, enforces dirty draft guard, merges into main with 2-parent commit & notification", () => {
    const db = openSqliteDatabase(dbPath);
    try {
      runMigrations(db);
      seedUsers(db);
      const uow = new SqliteDatabaseManager(db);
      const repo = new SqliteVcsRepository(db);
      const bus = new InMemoryEventBus();
      const mainEvents: DomainEvent[] = [];
      bus.subscribe("MainBranchUpdatedEvent", (e) => mainEvents.push(e));

      const vcs = new VcsService(repo, uow, bus, { defaultSkillsDir: skillsDir });
      const mainHead = vcs.ensureMainInitialized();

      vcs.createBranch({ userId: "u-alice", name: "feat/shared", fromRef: "main" });
      const baseSnap = vcs.getEffectiveBranchView("u-alice", "feat/shared").snapshot;

      // Both Alice and Bob save drafts based on C0
      vcs.saveBranchDraft({
        userId: "u-alice",
        branchName: "feat/shared",
        snapshot: { ...baseSnap, stage1SystemPrompt: "Alice S1 sys" },
      });
      vcs.saveBranchDraft({
        userId: "u-bob",
        branchName: "feat/shared",
        snapshot: { ...baseSnap, stage2UserPrompt: "Bob S2 usr" },
      });

      // Alice commits first
      const cAlice = vcs.commitBranchDraft({
        userId: "u-alice",
        username: "Alice",
        branchName: "feat/shared",
        message: "Alice update S1",
        expectedHeadCommitId: mainHead.id,
      });

      // Bob tries committing with stale head -> BRANCH_HEAD_CONFLICT
      try {
        vcs.commitBranchDraft({
          userId: "u-bob",
          username: "Bob",
          branchName: "feat/shared",
          message: "Bob update S2",
          expectedHeadCommitId: mainHead.id,
        });
        expect.unreachable("should throw BRANCH_HEAD_CONFLICT");
      } catch (err) {
        expect((err as AppError).code).toBe("BRANCH_HEAD_CONFLICT");
      }

      // Bob runs syncBranchHead to merge Alice's commit into Bob's draft
      const syncedDraft = vcs.syncBranchHead({
        userId: "u-bob",
        branchName: "feat/shared",
      });
      expect(syncedDraft.hasConflicts).toBe(false);
      expect(syncedDraft.baseCommitId).toBe(cAlice.id);

      const cBob = vcs.commitBranchDraft({
        userId: "u-bob",
        username: "Bob",
        branchName: "feat/shared",
        message: "Bob update S2",
        expectedHeadCommitId: cAlice.id,
      });

      // Merge request & merge into main
      const mr = vcs.createMergeRequest({
        userId: "u-bob",
        username: "Bob",
        sourceBranch: "feat/shared",
        title: "Merge feat/shared",
      });

      // Bob (branch_editor) cannot merge into main
      try {
        vcs.mergeIntoMain({
          actorUserId: "u-bob",
          actorUsername: "Bob",
          mergeRequestId: mr.id,
          expectedMainHeadCommitId: mainHead.id,
        });
        expect.unreachable("should throw FORBIDDEN_MAIN_ROLE");
      } catch (err) {
        expect((err as AppError).code).toBe("FORBIDDEN_MAIN_ROLE");
      }

      // Alice (main_maintainer) merges into main -> 2-parent commit + notification + MainBranchUpdatedEvent
      const mergeRes = vcs.mergeIntoMain({
        actorUserId: "u-alice",
        actorUsername: "Alice",
        mergeRequestId: mr.id,
        expectedMainHeadCommitId: mainHead.id,
      });

      expect(mergeRes.commit.parentCommitIds).toEqual([mainHead.id, cBob.id]);
      expect(mergeRes.notificationSeq).toBeGreaterThan(0);
      expect(mainEvents).toHaveLength(1);

      // Cannot delete branch with open MR or active user; after MR merged, non-creator Bob cannot delete Alice's branch
      expect(() =>
        vcs.deleteBranch({ userId: "u-bob", branchName: "feat/shared" }),
      ).toThrowError(AppError);

      vcs.deleteBranch({ userId: "u-alice", branchName: "feat/shared" });
      expect(vcs.listBranches("u-alice").some((b) => b.name === "feat/shared")).toBe(false);

      // Branch-vs-main diff, revertCommitOnBranch, and closeMergeRequest coverage (Review Minor #8)
      vcs.createBranch({ userId: "u-bob", name: "work/close-test", fromRef: "main" });
      const closeView = vcs.getEffectiveBranchView("u-bob", "work/close-test");
      vcs.saveBranchDraft({
        userId: "u-bob",
        branchName: "work/close-test",
        snapshot: {
          ...closeView.snapshot,
          stage1SystemPrompt: "Draft line A",
        },
      });
      const c1 = vcs.commitBranchDraft({
        userId: "u-bob",
        username: "Bob",
        branchName: "work/close-test",
        message: "Update S1 system prompt",
      });

      const branchVsMainDiff = vcs.diffCommitsOrWorking({
        userId: "u-bob",
        mode: "branch-vs-main",
        branchName: "work/close-test",
      });
      expect(branchVsMainDiff.hasChanges).toBe(true);

      const openedMr = vcs.createMergeRequest({
        userId: "u-bob",
        username: "Bob",
        sourceBranch: "work/close-test",
        title: "MR to close",
      });
      const closedMr = vcs.closeMergeRequest({
        userId: "u-bob",
        mergeRequestId: openedMr.id,
      });
      expect(closedMr.status).toBe("closed");

      const revertedCommit = vcs.revertCommitOnBranch({
        userId: "u-bob",
        username: "Bob",
        branchName: "work/close-test",
        commitId: c1.id,
      });
      expect(revertedCommit.message).toContain(c1.id);
      const afterRevert = vcs.getEffectiveBranchView("u-bob", "work/close-test");
      expect(afterRevert.snapshot.stage1SystemPrompt).toBe(closeView.snapshot.stage1SystemPrompt);
    } finally {
      db.close();
    }
  });
});
