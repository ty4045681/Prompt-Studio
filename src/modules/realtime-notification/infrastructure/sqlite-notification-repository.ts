import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import type {
  DomainEventRow,
  NotificationCursorState,
  NotificationRecord,
} from "@/modules/realtime-notification/domain/models";
import type { ChangeSummary } from "@/modules/version-control/domain/models";

interface RawNotificationRow {
  seq: number;
  event_type: "main_updated";
  commit_id: string;
  source_branch: string;
  actor_user_id: string;
  actor_username: string;
  title: string;
  summary_json: string;
  created_at: string;
}

interface RawCursorRow {
  user_id: string;
  last_popup_ack_seq: number;
  last_seen_seq: number;
  updated_at: string;
}

interface RawDomainEventRow {
  id: number;
  event_type: string;
  target_user_id: string | null;
  target_session_id: string | null;
  payload_json: string;
  created_at: string;
}

function mapNotification(row: RawNotificationRow): NotificationRecord {
  return {
    seq: row.seq,
    eventType: row.event_type,
    commitId: row.commit_id,
    sourceBranch: row.source_branch,
    actorUserId: row.actor_user_id,
    actorUsername: row.actor_username,
    title: row.title,
    summary: JSON.parse(row.summary_json) as ChangeSummary,
    createdAt: row.created_at,
  };
}

export class SqliteNotificationRepository {
  constructor(private readonly db: DatabaseSyncType) {}

  getMaxNotificationSeq(): number {
    const row = this.db
      .prepare("SELECT COALESCE(MAX(seq), 0) AS max_seq FROM notifications")
      .get() as { max_seq: number };
    return row.max_seq;
  }

  getMaxDomainEventId(): number {
    const row = this.db
      .prepare("SELECT COALESCE(MAX(id), 0) AS max_id FROM domain_events")
      .get() as { max_id: number };
    return row.max_id;
  }

  getCursor(userId: string): NotificationCursorState {
    const row = this.db
      .prepare("SELECT * FROM user_notification_cursors WHERE user_id = ?")
      .get(userId) as RawCursorRow | undefined;
    if (!row) {
      return {
        userId,
        lastPopupAckSeq: 0,
        lastSeenSeq: 0,
        updatedAt: new Date().toISOString(),
      };
    }
    return {
      userId: row.user_id,
      lastPopupAckSeq: row.last_popup_ack_seq,
      lastSeenSeq: row.last_seen_seq,
      updatedAt: row.updated_at,
    };
  }

  ensureCursorInTx(userId: string, initialSeq: number, nowIso: string): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO user_notification_cursors (
          user_id, last_popup_ack_seq, last_seen_seq, updated_at
        ) VALUES (?, ?, ?, ?)`,
      )
      .run(userId, initialSeq, initialSeq, nowIso);
  }

  advancePopupAckCursor(userId: string, seq: number, updatedAt: string): void {
    this.db
      .prepare(
        `INSERT INTO user_notification_cursors (user_id, last_popup_ack_seq, last_seen_seq, updated_at)
         VALUES (?, ?, 0, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           last_popup_ack_seq = MAX(last_popup_ack_seq, excluded.last_popup_ack_seq),
           updated_at = excluded.updated_at`,
      )
      .run(userId, seq, updatedAt);
  }

  advanceSeenCursor(userId: string, seq: number, updatedAt: string): void {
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

  listNotifications(limit = 40): NotificationRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM notifications ORDER BY seq DESC LIMIT ?")
      .all(limit) as unknown as RawNotificationRow[];
    return rows.map(mapNotification);
  }

  listPendingPopupUpdates(userId: string, lastPopupAckSeq: number): NotificationRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM notifications
         WHERE seq > ? AND actor_user_id != ?
         ORDER BY seq DESC`,
      )
      .all(lastPopupAckSeq, userId) as unknown as RawNotificationRow[];
    return rows.map(mapNotification);
  }

  countUnread(userId: string, lastSeenSeq: number): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM notifications
         WHERE seq > ? AND actor_user_id != ?`,
      )
      .get(lastSeenSeq, userId) as { cnt: number };
    return row.cnt;
  }

  listDomainEventsSince(
    lastEventId: number,
    filter?: { userId?: string; sessionId?: string },
    limit = 200,
  ): DomainEventRow[] {
    const rows =
      filter?.userId !== undefined || filter?.sessionId !== undefined
        ? (this.db
            .prepare(
              `SELECT * FROM domain_events
               WHERE id > ?
                 AND (target_user_id IS NULL OR target_user_id = ?)
                 AND (target_session_id IS NULL OR target_session_id = ?)
               ORDER BY id ASC LIMIT ?`,
            )
            .all(
              lastEventId,
              filter?.userId ?? "",
              filter?.sessionId ?? "",
              limit,
            ) as unknown as RawDomainEventRow[])
        : (this.db
            .prepare("SELECT * FROM domain_events WHERE id > ? ORDER BY id ASC LIMIT ?")
            .all(lastEventId, limit) as unknown as RawDomainEventRow[]);
    return rows.map((r) => ({
      id: r.id,
      eventType: r.event_type,
      targetUserId: r.target_user_id,
      targetSessionId: r.target_session_id,
      payloadJson: r.payload_json,
      createdAt: r.created_at,
    }));
  }
}
