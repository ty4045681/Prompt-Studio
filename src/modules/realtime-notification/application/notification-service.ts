import type {
  DomainEventRow,
  NotificationCursorState,
  NotificationRecord,
} from "@/modules/realtime-notification/domain/models";
import type { SqliteNotificationRepository } from "@/modules/realtime-notification/infrastructure/sqlite-notification-repository";
import type { UnitOfWork } from "@/shared/sqlite-db";

export interface NotificationListResponse {
  notifications: NotificationRecord[];
  unreadCount: number;
  cursor: NotificationCursorState;
  latestSeq: number;
}

export class NotificationService {
  constructor(
    private readonly repo: SqliteNotificationRepository,
    private readonly uow: UnitOfWork,
  ) {}

  ensureNewUserCursorInTx(userId: string, nowIso: string): void {
    const currentMax = this.repo.getMaxNotificationSeq();
    // New users start caught up to existing main baseline so they don't get historical merge popups
    this.repo.ensureCursorInTx(userId, currentMax, nowIso);
  }

  listNotifications(userId: string, limit = 40): NotificationListResponse {
    const notifications = this.repo.listNotifications(limit);
    const cursor = this.repo.getCursor(userId);
    const unreadCount = this.repo.countUnread(userId, cursor.lastSeenSeq);
    const latestSeq = this.repo.getMaxNotificationSeq();
    return {
      notifications,
      unreadCount,
      cursor,
      latestSeq,
    };
  }

  getPendingPopupUpdates(userId: string): NotificationRecord[] {
    const cursor = this.repo.getCursor(userId);
    return this.repo.listPendingPopupUpdates(userId, cursor.lastPopupAckSeq);
  }

  ackLive(userId: string, seq?: number): NotificationCursorState {
    const targetSeq = seq ?? this.repo.getMaxNotificationSeq();
    const nowIso = new Date().toISOString();
    return this.uow.runInWriteTransaction(() => {
      this.repo.advancePopupAckCursor(userId, targetSeq, nowIso);
      return this.repo.getCursor(userId);
    });
  }

  ackPopup(userId: string, seq?: number): NotificationCursorState {
    return this.ackLive(userId, seq);
  }

  ackSeen(userId: string, seq?: number): NotificationCursorState {
    const targetSeq = seq ?? this.repo.getMaxNotificationSeq();
    const nowIso = new Date().toISOString();
    return this.uow.runInWriteTransaction(() => {
      this.repo.advanceSeenCursor(userId, targetSeq, nowIso);
      return this.repo.getCursor(userId);
    });
  }

  getLatestDomainEventId(): number {
    return this.repo.getMaxDomainEventId();
  }

  listDomainEventsSince(
    lastEventId: number,
    filter?: { userId?: string; sessionId?: string },
    limit = 200,
  ): DomainEventRow[] {
    return this.repo.listDomainEventsSince(lastEventId, filter, limit);
  }
}
