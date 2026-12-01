import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import type {
  GovernanceAuditLog,
  GovernanceMemberView,
  RoleUpgradeRequest,
  UpgradeRequestStatus,
} from "@/modules/governance/domain/models";
import type { UserRole } from "@/modules/identity-session/domain/models";

interface RawUserRow {
  id: string;
  display_name: string;
  role: UserRole;
  active_session_id: string | null;
  created_at: string;
}

interface RawUpgradeRequestRow {
  id: string;
  user_id: string;
  reason: string;
  status: UpgradeRequestStatus;
  reviewer_user_id: string | null;
  review_note: string | null;
  created_at: string;
  updated_at: string;
}

interface RawAuditRow {
  id: string;
  actor_user_id: string;
  target_user_id: string;
  action: GovernanceAuditLog["action"];
  from_role: UserRole | null;
  to_role: UserRole | null;
  note: string | null;
  created_at: string;
}

export class SqliteGovernanceRepository {
  constructor(private readonly db: DatabaseSyncType) {}

  findUser(userId: string): { id: string; displayName: string; role: UserRole; activeSessionId: string | null } | null {
    const row = this.db
      .prepare("SELECT id, display_name, role, active_session_id FROM users WHERE id = ?")
      .get(userId) as
      | { id: string; display_name: string; role: UserRole; active_session_id: string | null }
      | undefined;
    return row
      ? {
          id: row.id,
          displayName: row.display_name,
          role: row.role,
          activeSessionId: row.active_session_id,
        }
      : null;
  }

  countMainMaintainers(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'main_maintainer'")
      .get() as { cnt: number };
    return row.cnt;
  }

  updateUserRole(userId: string, role: UserRole, updatedAt: string): void {
    this.db
      .prepare("UPDATE users SET role = ?, updated_at = ? WHERE id = ?")
      .run(role, updatedAt, userId);
  }

  listMembers(): GovernanceMemberView[] {
    const rows = this.db
      .prepare(
        `SELECT u.id, u.display_name, u.role, u.active_session_id, u.created_at,
                EXISTS (
                  SELECT 1 FROM user_sessions s
                  WHERE s.id = u.active_session_id AND s.status = 'active' AND s.expires_at > ?
                ) AS has_active_session
         FROM users u
         ORDER BY CASE WHEN u.role = 'main_maintainer' THEN 0 ELSE 1 END, u.created_at ASC`,
      )
      .all(new Date().toISOString()) as unknown as Array<
      RawUserRow & { has_active_session: number }
    >;

    return rows.map((r) => ({
      id: r.id,
      displayName: r.display_name,
      role: r.role,
      isOnline: r.has_active_session === 1,
      createdAt: r.created_at,
    }));
  }

  findPendingRequestByUser(userId: string): RoleUpgradeRequest | null {
    const row = this.db
      .prepare("SELECT * FROM role_upgrade_requests WHERE user_id = ? AND status = 'pending'")
      .get(userId) as RawUpgradeRequestRow | undefined;
    return row ? this.hydrateRequest(row) : null;
  }

  findRequestById(requestId: string): RoleUpgradeRequest | null {
    const row = this.db
      .prepare("SELECT * FROM role_upgrade_requests WHERE id = ?")
      .get(requestId) as RawUpgradeRequestRow | undefined;
    return row ? this.hydrateRequest(row) : null;
  }

  listRequests(limit = 50): RoleUpgradeRequest[] {
    const rows = this.db
      .prepare("SELECT * FROM role_upgrade_requests ORDER BY created_at DESC LIMIT ?")
      .all(limit) as unknown as RawUpgradeRequestRow[];
    return rows.map((r) => this.hydrateRequest(r));
  }

  insertUpgradeRequest(req: {
    id: string;
    userId: string;
    reason: string;
    createdAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO role_upgrade_requests (
          id, user_id, reason, status, reviewer_user_id, review_note, created_at, updated_at
        ) VALUES (?, ?, ?, 'pending', NULL, NULL, ?, ?)`,
      )
      .run(req.id, req.userId, req.reason, req.createdAt, req.createdAt);
  }

  updateUpgradeRequestStatus(params: {
    id: string;
    status: "approved" | "rejected";
    reviewerUserId: string;
    reviewNote: string | null;
    updatedAt: string;
  }): boolean {
    const res = this.db
      .prepare(
        `UPDATE role_upgrade_requests
         SET status = ?, reviewer_user_id = ?, review_note = ?, updated_at = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(params.status, params.reviewerUserId, params.reviewNote, params.updatedAt, params.id);
    return Number(res.changes) > 0;
  }

  insertAuditLog(log: {
    id: string;
    actorUserId: string;
    targetUserId: string;
    action: GovernanceAuditLog["action"];
    fromRole: UserRole | null;
    toRole: UserRole | null;
    note: string | null;
    createdAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO governance_audit_logs (
          id, actor_user_id, target_user_id, action, from_role, to_role, note, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        log.id,
        log.actorUserId,
        log.targetUserId,
        log.action,
        log.fromRole,
        log.toRole,
        log.note,
        log.createdAt,
      );
  }

  listAuditLogs(limit = 50): GovernanceAuditLog[] {
    const rows = this.db
      .prepare("SELECT * FROM governance_audit_logs ORDER BY created_at DESC LIMIT ?")
      .all(limit) as unknown as RawAuditRow[];
    const userMap = this.getUserNameMap();
    return rows.map((r) => ({
      id: r.id,
      actorUserId: r.actor_user_id,
      actorUsername: userMap.get(r.actor_user_id) ?? r.actor_user_id,
      targetUserId: r.target_user_id,
      targetUsername: userMap.get(r.target_user_id) ?? r.target_user_id,
      action: r.action,
      fromRole: r.from_role,
      toRole: r.to_role,
      note: r.note,
      createdAt: r.created_at,
    }));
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

  private getUserNameMap(): Map<string, string> {
    const rows = this.db
      .prepare("SELECT id, display_name FROM users")
      .all() as unknown as Array<{ id: string; display_name: string }>;
    return new Map(rows.map((r) => [r.id, r.display_name]));
  }

  private hydrateRequest(row: RawUpgradeRequestRow): RoleUpgradeRequest {
    const applicant = this.findUser(row.user_id);
    const reviewer = row.reviewer_user_id ? this.findUser(row.reviewer_user_id) : null;
    return {
      id: row.id,
      userId: row.user_id,
      username: applicant?.displayName ?? row.user_id,
      reason: row.reason,
      status: row.status,
      reviewerUserId: row.reviewer_user_id,
      reviewerUsername: reviewer?.displayName ?? null,
      reviewNote: row.review_note,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
