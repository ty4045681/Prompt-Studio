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

  it("handles BRANCH_HEAD_CONFLICT via sync-head, enforces dirty draft guard, merges into main with 2-parent commit & notification", async () => {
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
      const cAlice = await vcs.commitBranchDraft({
        userId: "u-alice",
        username: "Alice",
        branchName: "feat/shared",
        message: "Alice update S1",
        expectedHeadCommitId: mainHead.id,
      });

      // Bob tries committing with stale head -> BRANCH_HEAD_CONFLICT
      try {
        await vcs.commitBranchDraft({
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
      const syncedDraft = await vcs.syncBranchHead({
        userId: "u-bob",
        branchName: "feat/shared",
      });
      expect(syncedDraft.hasConflicts).toBe(false);
      expect(syncedDraft.baseCommitId).toBe(cAlice.id);

      const cBob = await vcs.commitBranchDraft({
        userId: "u-bob",
        username: "Bob",
        branchName: "feat/shared",
        message: "Bob update S2",
        expectedHeadCommitId: cAlice.id,
      });

      // Merge request & merge into main
      const mr = await vcs.createMergeRequest({
        userId: "u-bob",
        username: "Bob",
        sourceBranch: "feat/shared",
        title: "Merge feat/shared",
      });

      // Bob (branch_editor) cannot merge into main
      try {
        await vcs.mergeIntoMain({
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
      const mergeRes = await vcs.mergeIntoMain({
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
      const c1 = await vcs.commitBranchDraft({
        userId: "u-bob",
        username: "Bob",
        branchName: "work/close-test",
        message: "Update S1 system prompt",
      });

      const branchVsMainDiff = await vcs.diffCommitsOrWorking({
        userId: "u-bob",
        mode: "branch-vs-main",
        branchName: "work/close-test",
      });
      expect(branchVsMainDiff.hasChanges).toBe(true);

      const openedMr = await vcs.createMergeRequest({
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

      const revertedCommit = await vcs.revertCommitOnBranch({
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

  it("preserves prior teammate notifications on self-merge (C1), preserves baseCommitId (C2), guards active branch deletion (I4), guards revert & empty merges (I9), avoids false reversions in branch-vs-main diff (I10), and writes MergeRequestUpdatedEvent to domain_events (I12)", async () => {
    const db = openSqliteDatabase(dbPath);
    try {
      runMigrations(db);
      seedUsers(db);
      const uow = new SqliteDatabaseManager(db);
      const repo = new SqliteVcsRepository(db);
      const bus = new InMemoryEventBus();
      const vcs = new VcsService(repo, uow, bus, { defaultSkillsDir: skillsDir });
      vcs.ensureMainInitialized();

      const now = new Date().toISOString();
      db.prepare("UPDATE users SET role = 'main_maintainer' WHERE id = 'u-bob'").run();
      // C1: Bob merges first (seq=1), then Alice merges her own branch (seq=2) -> Alice still has seq=1 unread & popup
      vcs.createBranch({ userId: "u-bob", name: "work/bob-c1", fromRef: "main" });
      const bobView = vcs.getEffectiveBranchView("u-bob", "work/bob-c1");
      vcs.saveBranchDraft({
        userId: "u-bob",
        branchName: "work/bob-c1",
        snapshot: { ...bobView.snapshot, stage1UserPrompt: "Bob change for C1" },
      });
      await vcs.commitBranchDraft({
        userId: "u-bob",
        username: "Bob",
        branchName: "work/bob-c1",
        message: "Bob commit C1",
      });
      await vcs.mergeIntoMain({
        actorUserId: "u-bob",
        actorUsername: "Bob",
        sourceBranch: "work/bob-c1",
        title: "Bob MR 1",
      });

      vcs.createBranch({ userId: "u-alice", name: "work/alice-c1", fromRef: "main" });
      const aliceView = vcs.getEffectiveBranchView("u-alice", "work/alice-c1");
      vcs.saveBranchDraft({
        userId: "u-alice",
        branchName: "work/alice-c1",
        snapshot: { ...aliceView.snapshot, stage2UserPrompt: "Alice change for C1" },
      });
      await vcs.commitBranchDraft({
        userId: "u-alice",
        username: "Alice",
        branchName: "work/alice-c1",
        message: "Alice commit C1",
      });
      await vcs.mergeIntoMain({
        actorUserId: "u-alice",
        actorUsername: "Alice",
        sourceBranch: "work/alice-c1",
        title: "Alice self merge",
      });

      const aliceCursor = db
        .prepare("SELECT last_popup_ack_seq, last_seen_seq FROM user_notification_cursors WHERE user_id = 'u-alice'")
        .get() as { last_popup_ack_seq: number; last_seen_seq: number } | undefined;
      expect(aliceCursor?.last_popup_ack_seq ?? 0).toBe(0);
      expect(aliceCursor?.last_seen_seq ?? 0).toBe(0);

      // C2: Shared branch baseCommitId preserved across concurrent commit before first draft save
      vcs.createBranch({ userId: "u-alice", name: "feat/c2-shared", fromRef: "main" });
      const sharedStart = vcs.getEffectiveBranchView("u-alice", "feat/c2-shared");
      const baseHeadId = sharedStart.headCommit.id;

      // Bob edits stage1SystemPrompt and commits C2
      vcs.saveBranchDraft({
        userId: "u-bob",
        branchName: "feat/c2-shared",
        baseCommitId: baseHeadId,
        snapshot: { ...sharedStart.snapshot, stage1SystemPrompt: "Bob committed S1" },
      });
      await vcs.commitBranchDraft({
        userId: "u-bob",
        username: "Bob",
        branchName: "feat/c2-shared",
        message: "Bob C2",
      });

      // Alice opened at baseHeadId and saves first draft changing only stage2SystemPrompt
      vcs.saveBranchDraft({
        userId: "u-alice",
        branchName: "feat/c2-shared",
        baseCommitId: baseHeadId,
        snapshot: { ...sharedStart.snapshot, stage2SystemPrompt: "Alice draft S2" },
      });
      const synced = await vcs.syncBranchHead({ userId: "u-alice", branchName: "feat/c2-shared" });
      expect(synced.hasConflicts).toBe(false);
      const afterSync = vcs.getEffectiveBranchView("u-alice", "feat/c2-shared");
      expect(afterSync.snapshot.stage1SystemPrompt).toBe("Bob committed S1\n");
      expect(afterSync.snapshot.stage2SystemPrompt).toBe("Alice draft S2\n");

      // I10: Branch created before another merge to main, modified on unrelated field, should NOT report reversion of main's new field
      vcs.createBranch({ userId: "u-bob", name: "feat/i10-behind", fromRef: "main" });
      const behindStart = vcs.getEffectiveBranchView("u-bob", "feat/i10-behind");
      // Advance main with stage1CandidateDomains
      vcs.createBranch({ userId: "u-alice", name: "feat/i10-main-adv", fromRef: "main" });
      const advView = vcs.getEffectiveBranchView("u-alice", "feat/i10-main-adv");
      vcs.saveBranchDraft({
        userId: "u-alice",
        branchName: "feat/i10-main-adv",
        snapshot: { ...advView.snapshot, stage1CandidateDomains: "Main New Domains" },
      });
      await vcs.commitBranchDraft({ userId: "u-alice", username: "Alice", branchName: "feat/i10-main-adv", message: "adv" });
      await vcs.mergeIntoMain({ actorUserId: "u-alice", actorUsername: "Alice", sourceBranch: "feat/i10-main-adv" });

      vcs.saveBranchDraft({
        userId: "u-bob",
        branchName: "feat/i10-behind",
        snapshot: { ...behindStart.snapshot, stage2OutputSchema: "Bob New Schema" },
      });
      await vcs.commitBranchDraft({ userId: "u-bob", username: "Bob", branchName: "feat/i10-behind", message: "bob change" });
      const mrDiff = await vcs.diffCommitsOrWorking({
        userId: "u-bob",
        mode: "branch-vs-main",
        branchName: "feat/i10-behind",
      });
      expect(mrDiff.fields.find((f) => f.key === "stage1CandidateDomains")?.status).toBe("unchanged");
      expect(mrDiff.fields.find((f) => f.key === "stage2OutputSchema")?.status).toBe("modified");

      // I12: MergeRequestUpdatedEvent written to domain_events
      const i10Mr = await vcs.createMergeRequest({
        userId: "u-bob",
        username: "Bob",
        sourceBranch: "feat/i10-behind",
        title: "MR i10",
      });
      const mrEventsCount = (
        db.prepare("SELECT COUNT(*) AS cnt FROM domain_events WHERE event_type = 'MergeRequestUpdatedEvent'").get() as { cnt: number }
      ).cnt;
      expect(mrEventsCount).toBeGreaterThanOrEqual(1);
      vcs.closeMergeRequest({ userId: "u-bob", mergeRequestId: i10Mr.id });

      // I9: No-op branch (no diff vs main) rejected by createMergeRequest / mergeIntoMain with NOTHING_TO_COMMIT
      vcs.createBranch({ userId: "u-alice", name: "feat/empty-noop", fromRef: "main" });
      try {
        await vcs.createMergeRequest({
          userId: "u-alice",
          username: "Alice",
          sourceBranch: "feat/empty-noop",
          title: "empty MR",
        });
        expect.unreachable("should throw NOTHING_TO_COMMIT");
      } catch (err) {
        expect((err as AppError).code).toBe("NOTHING_TO_COMMIT");
      }

      // I9: revertCommitOnBranch blocks when dirty draft exists
      vcs.saveBranchDraft({
        userId: "u-bob",
        branchName: "feat/i10-behind",
        snapshot: { ...behindStart.snapshot, stage1UserPrompt: "dirty unsaved prompt" },
      });
      const bobCommitId = vcs.listCommits("feat/i10-behind")[0].id;
      try {
        await vcs.revertCommitOnBranch({
          userId: "u-bob",
          username: "Bob",
          branchName: "feat/i10-behind",
          commitId: bobCommitId,
        });
        expect.unreachable("should throw DIRTY_DRAFT_REQUIRES_COMMIT");
      } catch (err) {
        expect((err as AppError).code).toBe("DIRTY_DRAFT_REQUIRES_COMMIT");
      }

      // I4: deleteBranch rejects deleting caller's own active_branch
      db.prepare(
        `INSERT INTO user_workspace_states (user_id, active_branch, revision, state_json, updated_at)
         VALUES ('u-alice', 'feat/empty-noop', 1, '{}', ?)`,
      ).run(now);
      try {
        vcs.deleteBranch({ userId: "u-alice", branchName: "feat/empty-noop" });
        expect.unreachable("should throw BRANCH_IN_USE");
      } catch (err) {
        expect((err as AppError).code).toBe("BRANCH_IN_USE");
      }
    } finally {
      db.close();
    }
  });

  it("handles multi-merge DAG LCA (C1), dual commit head checks (C2), sync-main dirty/conflict states (C4), and clean/partial-discard baseCommitId (C5)", async () => {
    const db = openSqliteDatabase(dbPath);
    try {
      runMigrations(db);
      seedUsers(db);
      db.prepare("UPDATE users SET role = 'main_maintainer' WHERE id = 'u-bob'").run();
      const uow = new SqliteDatabaseManager(db);
      const repo = new SqliteVcsRepository(db);
      const bus = new InMemoryEventBus();
      const vcs = new VcsService(repo, uow, bus, { defaultSkillsDir: skillsDir });
      vcs.ensureMainInitialized();

      const c0View = vcs.getEffectiveBranchView("u-alice", "main");
      const v0Prompt = c0View.snapshot.stage1SystemPrompt;

      // C1: Alice creates branch at C0; Bob merges M1 updating stage1SystemPrompt to V1
      vcs.createBranch({ userId: "u-alice", name: "work/alice-lca", fromRef: "main" });
      vcs.createBranch({ userId: "u-bob", name: "work/bob-m1", fromRef: "main" });
      vcs.saveBranchDraft({
        userId: "u-bob",
        branchName: "work/bob-m1",
        snapshot: { ...c0View.snapshot, stage1SystemPrompt: "V1 prompt" },
      });
      await vcs.commitBranchDraft({ userId: "u-bob", username: "Bob", branchName: "work/bob-m1", message: "V1" });
      await vcs.mergeIntoMain({ actorUserId: "u-bob", actorUsername: "Bob", sourceBranch: "work/bob-m1" });

      // Alice syncs main (creating S1 with parents [C0, M1]) and commits A1 on unrelated stage1UserPrompt
      const sync1 = await vcs.syncMainIntoBranch({
        userId: "u-alice",
        username: "Alice",
        branchName: "work/alice-lca",
      });
      expect(sync1.status).toBe("merged");
      const s1View = vcs.getEffectiveBranchView("u-alice", "work/alice-lca");
      vcs.saveBranchDraft({
        userId: "u-alice",
        branchName: "work/alice-lca",
        snapshot: { ...s1View.snapshot, stage1UserPrompt: "Alice unrelated change" },
      });
      await vcs.commitBranchDraft({ userId: "u-alice", username: "Alice", branchName: "work/alice-lca", message: "A1" });

      // Bob merges M2 reverting stage1SystemPrompt back from V1 -> V0 on main
      vcs.createBranch({ userId: "u-bob", name: "work/bob-m2", fromRef: "main" });
      const m1View = vcs.getEffectiveBranchView("u-bob", "main");
      vcs.saveBranchDraft({
        userId: "u-bob",
        branchName: "work/bob-m2",
        snapshot: { ...m1View.snapshot, stage1SystemPrompt: v0Prompt },
      });
      await vcs.commitBranchDraft({ userId: "u-bob", username: "Bob", branchName: "work/bob-m2", message: "Revert S1 to V0" });
      await vcs.mergeIntoMain({ actorUserId: "u-bob", actorUsername: "Bob", sourceBranch: "work/bob-m2" });

      // Alice merges work/alice-lca -> LCA must be M1 (not C0), preserving V0 on main!
      const mergedAlice = await vcs.mergeIntoMain({
        actorUserId: "u-alice",
        actorUsername: "Alice",
        sourceBranch: "work/alice-lca",
      });
      expect(mergedAlice.commit.id).toBeTruthy();
      const finalMain = vcs.getEffectiveBranchView("u-alice", "main");
      expect(finalMain.snapshot.stage1SystemPrompt).toBe(v0Prompt);
      expect(finalMain.snapshot.stage1UserPrompt).toBe("Alice unrelated change\n");

      // C2 & C5: Clean runtime-only draft & single-field discard baseCommitId + commitBranchDraft
      vcs.createBranch({ userId: "u-bob", name: "feat/c2-c5", fromRef: "main" });
      const startView = vcs.getEffectiveBranchView("u-bob", "feat/c2-c5");
      const cStart = startView.headCommit.id;

      // Clean runtime-only draft row created at cStart
      vcs.saveBranchDraft({
        userId: "u-bob",
        branchName: "feat/c2-c5",
        runtimeState: { ...startView.runtimeState, justSavedGroup: true },
      });

      // Alice commits C_alice on feat/c2-c5 changing stage1FenceData
      vcs.saveBranchDraft({
        userId: "u-alice",
        branchName: "feat/c2-c5",
        baseCommitId: cStart,
        snapshot: { ...startView.snapshot, stage1FenceData: '{"fence":"alice"}' },
      });
      const cAlice = await vcs.commitBranchDraft({
        userId: "u-alice",
        username: "Alice",
        branchName: "feat/c2-c5",
        message: "Alice fence",
      });

      // C5a: Bob reloads -> clean runtime-only draft must report baseCommitId = cAlice.id (not cStart)
      const bobReload = vcs.getEffectiveBranchView("u-bob", "feat/c2-c5");
      expect(bobReload.baseCommitId).toBe(cAlice.id);

      // Now Bob opens at cAlice.id and modifies stage1KnowledgeBase & stage1UserPrompt
      vcs.saveBranchDraft({
        userId: "u-bob",
        branchName: "feat/c2-c5",
        baseCommitId: cAlice.id,
        snapshot: {
          ...bobReload.snapshot,
          stage1KnowledgeBase: "KB bob",
          stage1UserPrompt: "User bob",
        },
      });
      // Alice advances feat/c2-c5 again to cAlice2
      const aliceView2 = vcs.getEffectiveBranchView("u-alice", "feat/c2-c5");
      vcs.saveBranchDraft({
        userId: "u-alice",
        branchName: "feat/c2-c5",
        baseCommitId: cAlice.id,
        snapshot: { ...aliceView2.snapshot, stage1DataSnapshot: '{"snap":"alice2"}' },
      });
      const cAlice2 = await vcs.commitBranchDraft({
        userId: "u-alice",
        username: "Alice",
        branchName: "feat/c2-c5",
        message: "Alice snap 2",
      });

      // C5b: Bob discards only stage1KnowledgeBase; remaining draft STILL has baseCommitId === cAlice.id (not cAlice2.id!)
      const afterPartialDiscard = vcs.discardBranchDraft({
        userId: "u-bob",
        branchName: "feat/c2-c5",
        fieldKey: "stage1KnowledgeBase",
      });
      expect(afterPartialDiscard.baseCommitId).toBe(cAlice.id);

      // C2: Even if UI passes expectedHeadCommitId: cAlice2.id, commitBranchDraft MUST reject because draft.baseCommitId === cAlice.id !== cAlice2.id!
      await expect(
        vcs.commitBranchDraft({
          userId: "u-bob",
          username: "Bob",
          branchName: "feat/c2-c5",
          message: "Should fail BRANCH_HEAD_CONFLICT",
          expectedHeadCommitId: cAlice2.id,
        }),
      ).rejects.toThrowError(AppError);

      // C4: syncMainIntoBranch discardDraft+conflict & autoCommitMessage+behindCount===0
      vcs.createBranch({ userId: "u-alice", name: "feat/c4-main-adv", fromRef: "main" });
      const advM = vcs.getEffectiveBranchView("u-alice", "feat/c4-main-adv");
      vcs.saveBranchDraft({
        userId: "u-alice",
        branchName: "feat/c4-main-adv",
        snapshot: { ...advM.snapshot, stage2SystemPrompt: "Main conflict S2" },
      });
      await vcs.commitBranchDraft({ userId: "u-alice", username: "Alice", branchName: "feat/c4-main-adv", message: "main s2" });

      vcs.createBranch({ userId: "u-bob", name: "feat/c4-branch", fromRef: "main" });
      const b4 = vcs.getEffectiveBranchView("u-bob", "feat/c4-branch");
      vcs.saveBranchDraft({
        userId: "u-bob",
        branchName: "feat/c4-branch",
        snapshot: { ...b4.snapshot, stage2SystemPrompt: "Branch head S2" },
      });
      await vcs.commitBranchDraft({ userId: "u-bob", username: "Bob", branchName: "feat/c4-branch", message: "branch s2" });

      await vcs.mergeIntoMain({ actorUserId: "u-alice", actorUsername: "Alice", sourceBranch: "feat/c4-main-adv" });

      // Bob makes dirty draft then runs syncMainIntoBranch({ discardDraft: true }) -> conflict, then { resolutions } MUST succeed!
      const b4After = vcs.getEffectiveBranchView("u-bob", "feat/c4-branch");
      vcs.saveBranchDraft({
        userId: "u-bob",
        branchName: "feat/c4-branch",
        snapshot: { ...b4After.snapshot, stage1CandidateDomains: "Bob dirty throwaway" },
      });
      const c4DiscardRes = await vcs.syncMainIntoBranch({
        userId: "u-bob",
        username: "Bob",
        branchName: "feat/c4-branch",
        discardDraft: true,
      });
      expect(c4DiscardRes.status).toBe("conflict");
      const c4Resolved = await vcs.syncMainIntoBranch({
        userId: "u-bob",
        username: "Bob",
        branchName: "feat/c4-branch",
        resolutions: {
          "field:stage2SystemPrompt": { choice: "ours" },
        },
      });
      expect(c4Resolved.status).toBe("merged");

      // C4c: autoCommitMessage + behindCount === 0 rebases draft baseCommitId to new committed head
      const b4Synced = vcs.getEffectiveBranchView("u-bob", "feat/c4-branch");
      vcs.saveBranchDraft({
        userId: "u-bob",
        branchName: "feat/c4-branch",
        snapshot: { ...b4Synced.snapshot, stage1CandidateDomains: "Auto committed on up-to-date branch" },
      });
      const upToDateRes = await vcs.syncMainIntoBranch({
        userId: "u-bob",
        username: "Bob",
        branchName: "feat/c4-branch",
        autoCommitMessage: "Auto commit",
      });
      expect(upToDateRes.status).toBe("already_up_to_date");
      const b4AfterAuto = vcs.getEffectiveBranchView("u-bob", "feat/c4-branch");
      expect(b4AfterAuto.baseCommitId).toBe(b4AfterAuto.headCommit.id);
      expect(b4AfterAuto.isDirty).toBe(false);
    } finally {
      db.close();
    }
  });
});
