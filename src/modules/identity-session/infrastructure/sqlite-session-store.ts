import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import type {
  SessionRecord,
  SessionStatus,
  UserRecord,
  UserRole,
} from "@/modules/identity-session/domain/models";
import type { SessionStore } from "@/modules/identity-session/domain/ports";

interface RawUserRow {
  id: string;
  username_key: string;
  display_name: string;
  role: UserRole;
  active_session_id: string | null;
  session_epoch: number;
  created_at: string;
  updated_at: string;
}

interface RawSessionRow {
  id: string;
  user_id: string;
  token_hash: string;
  epoch: number;
  status: SessionStatus;
  device_label: string;
  evicted_by_device: string | null;
  evicted_at: string | null;
  last_active_at: string;
  expires_at: string;
  created_at: string;
}

function mapUser(row: RawUserRow): UserRecord {
  return {
    id: row.id,
    usernameKey: row.username_key,
    displayName: row.display_name,
    role: row.role,
    activeSessionId: row.active_session_id,
    sessionEpoch: row.session_epoch,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSession(row: RawSessionRow): SessionRecord {
  return {
    id: row.id,
    userId: row.user_id,
    tokenHash: row.token_hash,
    epoch: row.epoch,
    status: row.status,
    deviceLabel: row.device_label,
    evictedByDevice: row.evicted_by_device,
    evictedAt: row.evicted_at,
    lastActiveAt: row.last_active_at,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

export class SqliteSessionStore implements SessionStore {
  constructor(private readonly db: DatabaseSyncType) {}

  countUsers(): number {
    const row = this.db.prepare("SELECT COUNT(*) AS cnt FROM users").get() as { cnt: number };
    return row.cnt;
  }

  findUserByKey(usernameKey: string): UserRecord | null {
    const row = this.db
      .prepare("SELECT * FROM users WHERE username_key = ?")
      .get(usernameKey) as RawUserRow | undefined;
    return row ? mapUser(row) : null;
  }

  findUserById(userId: string): UserRecord | null {
    const row = this.db
      .prepare("SELECT * FROM users WHERE id = ?")
      .get(userId) as RawUserRow | undefined;
    return row ? mapUser(row) : null;
  }

  listUsers(): UserRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM users ORDER BY created_at ASC")
      .all() as unknown as RawUserRow[];
    return rows.map(mapUser);
  }

  insertUser(user: UserRecord): void {
    this.db
      .prepare(
        `INSERT INTO users (
          id, username_key, display_name, role, active_session_id,
          session_epoch, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        user.id,
        user.usernameKey,
        user.displayName,
        user.role,
        user.activeSessionId,
        user.sessionEpoch,
        user.createdAt,
        user.updatedAt,
      );
  }

  updateUserLoginState(params: {
    userId: string;
    displayName: string;
    role: UserRole;
    activeSessionId: string;
    sessionEpoch: number;
    updatedAt: string;
  }): void {
    this.db
      .prepare(
        `UPDATE users
         SET display_name = ?, role = ?, active_session_id = ?, session_epoch = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        params.displayName,
        params.role,
        params.activeSessionId,
        params.sessionEpoch,
        params.updatedAt,
        params.userId,
      );
  }

  findSessionByTokenHash(tokenHash: string): SessionRecord | null {
    const row = this.db
      .prepare("SELECT * FROM user_sessions WHERE token_hash = ?")
      .get(tokenHash) as RawSessionRow | undefined;
    return row ? mapSession(row) : null;
  }

  findActiveSessionsByUserId(userId: string): SessionRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM user_sessions WHERE user_id = ? AND status = 'active'")
      .all(userId) as unknown as RawSessionRow[];
    return rows.map(mapSession);
  }

  markSessionsEvicted(params: {
    userId: string;
    evictedByDevice: string;
    evictedAt: string;
  }): SessionRecord[] {
    const active = this.findActiveSessionsByUserId(params.userId);
    if (active.length === 0) return [];
    this.db
      .prepare(
        `UPDATE user_sessions
         SET status = 'evicted', evicted_by_device = ?, evicted_at = ?
         WHERE user_id = ? AND status = 'active'`,
      )
      .run(params.evictedByDevice, params.evictedAt, params.userId);
    return active;
  }

  insertSession(session: SessionRecord): void {
    this.db
      .prepare(
        `INSERT INTO user_sessions (
          id, user_id, token_hash, epoch, status, device_label,
          evicted_by_device, evicted_at, last_active_at, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        session.id,
        session.userId,
        session.tokenHash,
        session.epoch,
        session.status,
        session.deviceLabel,
        session.evictedByDevice,
        session.evictedAt,
        session.lastActiveAt,
        session.expiresAt,
        session.createdAt,
      );
  }

  touchSessionIfActive(params: {
    sessionId: string;
    nowIso: string;
    expiresAt: string;
  }): boolean {
    const res = this.db
      .prepare(
        `UPDATE user_sessions
         SET last_active_at = ?, expires_at = ?
         WHERE id = ? AND status = 'active' AND expires_at > ?`,
      )
      .run(params.nowIso, params.expiresAt, params.sessionId, params.nowIso);
    return Number(res.changes) > 0;
  }

  updateSessionStatus(sessionId: string, status: SessionStatus): void {
    this.db
      .prepare("UPDATE user_sessions SET status = ? WHERE id = ?")
      .run(status, sessionId);
  }

  clearUserActiveSessionIfMatches(params: {
    userId: string;
    sessionId: string;
    updatedAt: string;
  }): void {
    this.db
      .prepare(
        `UPDATE users
         SET active_session_id = NULL, updated_at = ?
         WHERE id = ? AND active_session_id = ?`,
      )
      .run(params.updatedAt, params.userId, params.sessionId);
  }

  findExpiredActiveSessions(nowIso: string): SessionRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM user_sessions WHERE status = 'active' AND expires_at <= ?")
      .all(nowIso) as unknown as RawSessionRow[];
    return rows.map(mapSession);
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
