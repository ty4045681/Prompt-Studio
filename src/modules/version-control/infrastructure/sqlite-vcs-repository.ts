import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import type { UserRole } from "@/modules/identity-session/domain/models";
import type {
  BranchRuntimeState,
  ChangeSummary,
  MergeRequestStatus,
  UserBranchDraft,
  VcsBranch,
  VcsCommit,
  VcsMergeRequest,
  WorkspaceAssetSnapshot,
} from "@/modules/version-control/domain/models";

interface RawCommitRow {
  id: string;
  blob_hash: string;
  parent_commit_ids_json: string;
  branch_hint: string;
  author_user_id: string;
  author_username: string;
  message: string;
  change_summary_json: string;
  created_at: string;
}

interface RawBranchRow {
  name: string;
  head_commit_id: string;
  is_protected: number;
  created_by_user_id: string;
  created_at: string;
  updated_at: string;
}

interface RawDraftRow {
  user_id: string;
  branch_name: string;
  base_commit_id: string;
  snapshot_json: string | null;
  runtime_state_json: string | null;
  updated_at: string;
}

interface RawMergeRequestRow {
  id: string;
  source_branch: string;
  target_branch: string;
  author_user_id: string;
  author_username: string;
  status: MergeRequestStatus;
  title: string;
  description: string;
  evidence_group_ids_json: string;
  merged_commit_id: string | null;
  reviewer_user_id: string | null;
  review_note: string | null;
  created_at: string;
  updated_at: string;
}

function mapCommit(row: RawCommitRow): VcsCommit {
  return {
    id: row.id,
    blobHash: row.blob_hash,
    parentCommitIds: JSON.parse(row.parent_commit_ids_json) as string[],
    branchHint: row.branch_hint,
    authorUserId: row.author_user_id,
    authorUsername: row.author_username,
    message: row.message,
    changeSummary: JSON.parse(row.change_summary_json) as ChangeSummary,
    createdAt: row.created_at,
  };
}

function mapBranch(row: RawBranchRow): VcsBranch {
  return {
    name: row.name,
    headCommitId: row.head_commit_id,
    isProtected: row.is_protected === 1,
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapDraft(row: RawDraftRow): UserBranchDraft {
  return {
    userId: row.user_id,
    branchName: row.branch_name,
    baseCommitId: row.base_commit_id,
    snapshot: row.snapshot_json
      ? (JSON.parse(row.snapshot_json) as WorkspaceAssetSnapshot)
      : null,
    runtimeState: row.runtime_state_json
      ? (JSON.parse(row.runtime_state_json) as BranchRuntimeState)
      : null,
    updatedAt: row.updated_at,
  };
}

function mapMergeRequest(row: RawMergeRequestRow): VcsMergeRequest {
  return {
    id: row.id,
    sourceBranch: row.source_branch,
    targetBranch: row.target_branch,
    authorUserId: row.author_user_id,
    authorUsername: row.author_username,
    status: row.status,
    title: row.title,
    description: row.description,
    evidenceGroupIds: JSON.parse(row.evidence_group_ids_json) as string[],
    mergedCommitId: row.merged_commit_id,
    reviewerUserId: row.reviewer_user_id,
    reviewNote: row.review_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SqliteVcsRepository {
  constructor(private readonly db: DatabaseSyncType) {}

  getUserRole(userId: string): UserRole | null {
    const row = this.db
      .prepare("SELECT role FROM users WHERE id = ?")
      .get(userId) as { role: UserRole } | undefined;
    return row?.role ?? null;
  }

  getUserActiveSessionId(userId: string): string | null {
    const row = this.db
      .prepare("SELECT active_session_id FROM users WHERE id = ?")
      .get(userId) as { active_session_id: string | null } | undefined;
    return row?.active_session_id ?? null;
  }

  hasBranch(name: string): boolean {
    const row = this.db
      .prepare("SELECT 1 FROM vcs_branches WHERE name = ?")
      .get(name);
    return Boolean(row);
  }

  getUserDisplayName(userId: string): string | null {
    const row = this.db
      .prepare("SELECT display_name FROM users WHERE id = ?")
      .get(userId) as { display_name: string } | undefined;
    return row?.display_name ?? null;
  }

  getBlob(blobHash: string): WorkspaceAssetSnapshot | null {
    const row = this.db
      .prepare("SELECT snapshot_json FROM vcs_blobs WHERE blob_hash = ?")
      .get(blobHash) as { snapshot_json: string } | undefined;
    return row ? (JSON.parse(row.snapshot_json) as WorkspaceAssetSnapshot) : null;
  }

  insertBlobIfMissing(blobHash: string, snapshot: WorkspaceAssetSnapshot, createdAt: string): void {
    this.db
      .prepare(
        "INSERT OR IGNORE INTO vcs_blobs (blob_hash, snapshot_json, created_at) VALUES (?, ?, ?)",
      )
      .run(blobHash, JSON.stringify(snapshot), createdAt);
  }

  getCommit(commitId: string): VcsCommit | null {
    const row = this.db
      .prepare("SELECT * FROM vcs_commits WHERE id = ?")
      .get(commitId) as RawCommitRow | undefined;
    return row ? mapCommit(row) : null;
  }

  listCommits(limit = 100): VcsCommit[] {
    const rows = this.db
      .prepare("SELECT * FROM vcs_commits ORDER BY created_at DESC LIMIT ?")
      .all(limit) as unknown as RawCommitRow[];
    return rows.map(mapCommit);
  }

  insertCommit(commit: VcsCommit): void {
    this.db
      .prepare(
        `INSERT INTO vcs_commits (
          id, blob_hash, parent_commit_ids_json, branch_hint,
          author_user_id, author_username, message, change_summary_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        commit.id,
        commit.blobHash,
        JSON.stringify(commit.parentCommitIds),
        commit.branchHint,
        commit.authorUserId,
        commit.authorUsername,
        commit.message,
        JSON.stringify(commit.changeSummary),
        commit.createdAt,
      );
  }

  getBranch(name: string): VcsBranch | null {
    const row = this.db
      .prepare("SELECT * FROM vcs_branches WHERE name = ?")
      .get(name) as RawBranchRow | undefined;
    return row ? mapBranch(row) : null;
  }

  listBranches(): VcsBranch[] {
    const rows = this.db
      .prepare("SELECT * FROM vcs_branches ORDER BY is_protected DESC, updated_at DESC")
      .all() as unknown as RawBranchRow[];
    return rows.map(mapBranch);
  }

  insertBranch(branch: VcsBranch): void {
    this.db
      .prepare(
        `INSERT INTO vcs_branches (
          name, head_commit_id, is_protected, created_by_user_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        branch.name,
        branch.headCommitId,
        branch.isProtected ? 1 : 0,
        branch.createdByUserId,
        branch.createdAt,
        branch.updatedAt,
      );
  }

  updateBranchHeadCas(params: {
    branchName: string;
    expectedHeadCommitId: string;
    newHeadCommitId: string;
    updatedAt: string;
  }): boolean {
    const res = this.db
      .prepare(
        `UPDATE vcs_branches
         SET head_commit_id = ?, updated_at = ?
         WHERE name = ? AND head_commit_id = ?`,
      )
      .run(
        params.newHeadCommitId,
        params.updatedAt,
        params.branchName,
        params.expectedHeadCommitId,
      );
    return Number(res.changes) > 0;
  }

  deleteBranch(branchName: string): boolean {
    const res = this.db
      .prepare("DELETE FROM vcs_branches WHERE name = ? AND is_protected = 0")
      .run(branchName);
    return Number(res.changes) > 0;
  }

  getDraft(userId: string, branchName: string): UserBranchDraft | null {
    const row = this.db
      .prepare("SELECT * FROM user_branch_drafts WHERE user_id = ? AND branch_name = ?")
      .get(userId, branchName) as RawDraftRow | undefined;
    return row ? mapDraft(row) : null;
  }

  listDraftsForUser(userId: string): UserBranchDraft[] {
    const rows = this.db
      .prepare("SELECT * FROM user_branch_drafts WHERE user_id = ?")
      .all(userId) as unknown as RawDraftRow[];
    return rows.map(mapDraft);
  }

  listOtherUsersDraftsOnBranch(branchName: string, excludeUserId: string): UserBranchDraft[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM user_branch_drafts WHERE branch_name = ? AND user_id != ? AND snapshot_json IS NOT NULL",
      )
      .all(branchName, excludeUserId) as unknown as RawDraftRow[];
    return rows.map(mapDraft);
  }

  countUsersWithActiveBranch(branchName: string, excludeUserId?: string): number {
    if (excludeUserId) {
      const row = this.db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM user_workspace_states WHERE active_branch = ? AND user_id != ?",
        )
        .get(branchName, excludeUserId) as { cnt: number };
      return row.cnt;
    }
    const row = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM user_workspace_states WHERE active_branch = ?")
      .get(branchName) as { cnt: number };
    return row.cnt;
  }

  upsertDraft(draft: UserBranchDraft): void {
    this.db
      .prepare(
        `INSERT INTO user_branch_drafts (
          user_id, branch_name, base_commit_id, snapshot_json, runtime_state_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, branch_name) DO UPDATE SET
          base_commit_id = excluded.base_commit_id,
          snapshot_json = excluded.snapshot_json,
          runtime_state_json = excluded.runtime_state_json,
          updated_at = excluded.updated_at`,
      )
      .run(
        draft.userId,
        draft.branchName,
        draft.baseCommitId,
        draft.snapshot ? JSON.stringify(draft.snapshot) : null,
        draft.runtimeState ? JSON.stringify(draft.runtimeState) : null,
        draft.updatedAt,
      );
  }

  clearDraftSnapshot(userId: string, branchName: string, newBaseCommitId: string, updatedAt: string): void {
    this.db
      .prepare(
        `UPDATE user_branch_drafts
         SET base_commit_id = ?, snapshot_json = NULL, updated_at = ?
         WHERE user_id = ? AND branch_name = ?`,
      )
      .run(newBaseCommitId, updatedAt, userId, branchName);
  }

  deleteDraftRow(userId: string, branchName: string): void {
    this.db
      .prepare("DELETE FROM user_branch_drafts WHERE user_id = ? AND branch_name = ?")
      .run(userId, branchName);
  }

  listMergeRequests(): VcsMergeRequest[] {
    const rows = this.db
      .prepare("SELECT * FROM vcs_merge_requests ORDER BY updated_at DESC")
      .all() as unknown as RawMergeRequestRow[];
    return rows.map(mapMergeRequest);
  }

  getMergeRequest(id: string): VcsMergeRequest | null {
    const row = this.db
      .prepare("SELECT * FROM vcs_merge_requests WHERE id = ?")
      .get(id) as RawMergeRequestRow | undefined;
    return row ? mapMergeRequest(row) : null;
  }

  findOpenMergeRequestBySource(sourceBranch: string): VcsMergeRequest | null {
    const row = this.db
      .prepare(
        "SELECT * FROM vcs_merge_requests WHERE source_branch = ? AND target_branch = 'main' AND status = 'open'",
      )
      .get(sourceBranch) as RawMergeRequestRow | undefined;
    return row ? mapMergeRequest(row) : null;
  }

  insertMergeRequest(mr: VcsMergeRequest): void {
    this.db
      .prepare(
        `INSERT INTO vcs_merge_requests (
          id, source_branch, target_branch, author_user_id, author_username,
          status, title, description, evidence_group_ids_json, merged_commit_id,
          reviewer_user_id, review_note, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        mr.id,
        mr.sourceBranch,
        mr.targetBranch,
        mr.authorUserId,
        mr.authorUsername,
        mr.status,
        mr.title,
        mr.description,
        JSON.stringify(mr.evidenceGroupIds),
        mr.mergedCommitId,
        mr.reviewerUserId,
        mr.reviewNote,
        mr.createdAt,
        mr.updatedAt,
      );
  }

  updateMergeRequestStatus(params: {
    id: string;
    status: MergeRequestStatus;
    mergedCommitId?: string | null;
    reviewerUserId?: string | null;
    reviewNote?: string | null;
    updatedAt: string;
  }): boolean {
    const res = this.db
      .prepare(
        `UPDATE vcs_merge_requests
         SET status = ?, merged_commit_id = ?, reviewer_user_id = ?, review_note = ?, updated_at = ?
         WHERE id = ? AND status = 'open'`,
      )
      .run(
        params.status,
        params.mergedCommitId ?? null,
        params.reviewerUserId ?? null,
        params.reviewNote ?? null,
        params.updatedAt,
        params.id,
      );
    return Number(res.changes) > 0;
  }

  insertMainNotification(params: {
    commitId: string;
    sourceBranch: string;
    actorUserId: string;
    actorUsername: string;
    title: string;
    summaryJson: string;
    createdAt: string;
  }): number {
    const res = this.db
      .prepare(
        `INSERT INTO notifications (
          event_type, commit_id, source_branch, actor_user_id, actor_username,
          title, summary_json, created_at
        ) VALUES ('main_updated', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.commitId,
        params.sourceBranch,
        params.actorUserId,
        params.actorUsername,
        params.title,
        params.summaryJson,
        params.createdAt,
      );
    return Number(res.lastInsertRowid);
  }

  advanceUserPopupAndSeenCursor(userId: string, seq: number, updatedAt: string): void {
    this.db
      .prepare(
        `INSERT INTO user_notification_cursors (user_id, last_popup_ack_seq, last_seen_seq, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           last_popup_ack_seq = MAX(last_popup_ack_seq, excluded.last_popup_ack_seq),
           last_seen_seq = MAX(last_seen_seq, excluded.last_seen_seq),
           updated_at = excluded.updated_at`,
      )
      .run(userId, seq, seq, updatedAt);
  }

  insertDomainEvent(params: {
    eventType: string;
    targetUserId: string | null;
    targetSessionId: string | null;
    payloadJson: string;
    createdAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO domain_events (event_type, target_user_id, target_session_id, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        params.eventType,
        params.targetUserId,
        params.targetSessionId,
        params.payloadJson,
        params.createdAt,
      );
  }
}
