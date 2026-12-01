import {
  MAX_SSE_CONNECTIONS_PER_SESSION,
  SSE_HEARTBEAT_INTERVAL_MS,
} from "@/lib/constants";
import type { NotificationService } from "@/modules/realtime-notification/application/notification-service";
import type { SseEventName, SseServerEvent } from "@/modules/realtime-notification/domain/models";
import type { DomainEvent, EventBus } from "@/shared/event-bus";

interface ActiveConnection {
  id: string;
  userId: string;
  sessionId: string;
  controller: ReadableStreamDefaultController<Uint8Array>;
  heartbeatTimer: ReturnType<typeof setInterval>;
  closed: boolean;
}

export interface SseHubOptions {
  heartbeatIntervalMs?: number;
  maxConnectionsPerSession?: number;
}

function formatSseFrame(ev: SseServerEvent): string {
  const lines: string[] = [];
  if (ev.id !== undefined) {
    lines.push(`id: ${ev.id}`);
  }
  lines.push(`event: ${ev.event}`);
  lines.push(`data: ${JSON.stringify(ev.data)}`);
  return `${lines.join("\n")}\n\n`;
}

export class SseHub {
  private readonly encoder = new TextEncoder();
  private readonly connectionsBySession = new Map<string, ActiveConnection[]>();
  private readonly heartbeatIntervalMs: number;
  private readonly maxConnectionsPerSession: number;
  private unsubscribeBus: (() => void) | null = null;
  private nextConnSeq = 1;

  constructor(
    private readonly notificationService: NotificationService,
    private readonly eventBus: EventBus,
    options?: SseHubOptions,
  ) {
    this.heartbeatIntervalMs = options?.heartbeatIntervalMs ?? SSE_HEARTBEAT_INTERVAL_MS;
    this.maxConnectionsPerSession =
      options?.maxConnectionsPerSession ?? MAX_SSE_CONNECTIONS_PER_SESSION;
  }

  attachEventBus(): void {
    if (this.unsubscribeBus) return;
    this.unsubscribeBus = this.eventBus.subscribeAll((event) => {
      this.handleDomainEvent(event);
    });
  }

  getActiveConnectionCount(sessionId?: string): number {
    if (sessionId) {
      return this.connectionsBySession.get(sessionId)?.length ?? 0;
    }
    let total = 0;
    for (const list of this.connectionsBySession.values()) {
      total += list.length;
    }
    return total;
  }

  openStream(params: {
    userId: string;
    sessionId: string;
    lastEventId?: string | null;
    signal?: AbortSignal;
  }): ReadableStream<Uint8Array> {
    const connId = `sse-${this.nextConnSeq++}`;
    let activeConn: ActiveConnection | null = null;

    const cleanup = () => {
      if (!activeConn || activeConn.closed) return;
      activeConn.closed = true;
      clearInterval(activeConn.heartbeatTimer);
      const list = this.connectionsBySession.get(activeConn.sessionId);
      if (list) {
        const filtered = list.filter((c) => c.id !== activeConn!.id);
        if (filtered.length === 0) {
          this.connectionsBySession.delete(activeConn.sessionId);
        } else {
          this.connectionsBySession.set(activeConn.sessionId, filtered);
        }
      }
      try {
        activeConn.controller.close();
      } catch {
        // stream already closed
      }
    };

    return new ReadableStream<Uint8Array>({
      start: (controller) => {
        if (params.signal?.aborted) {
          try {
            controller.close();
          } catch {
            // already closed
          }
          return;
        }

        const heartbeatTimer = setInterval(() => {
          if (!activeConn || activeConn.closed) return;
          try {
            controller.enqueue(this.encoder.encode(": ping\n\n"));
          } catch {
            cleanup();
          }
        }, this.heartbeatIntervalMs);

        if (typeof heartbeatTimer.unref === "function") {
          heartbeatTimer.unref();
        }

        activeConn = {
          id: connId,
          userId: params.userId,
          sessionId: params.sessionId,
          controller,
          heartbeatTimer,
          closed: false,
        };

        const existingList = this.connectionsBySession.get(params.sessionId) ?? [];
        while (existingList.length >= this.maxConnectionsPerSession) {
          const oldest = existingList.shift();
          if (oldest) {
            oldest.closed = true;
            clearInterval(oldest.heartbeatTimer);
            try {
              oldest.controller.close();
            } catch {
              // ignore
            }
          }
        }
        existingList.push(activeConn);
        this.connectionsBySession.set(params.sessionId, existingList);

        params.signal?.addEventListener("abort", cleanup, { once: true });

        // Replay missed domain events BEFORE emitting connected event id so clients
        // never advance Last-Event-ID past unreplayed events.
        const REPLAY_LIMIT = 200;
        const snapshotMaxId = this.notificationService.getLatestDomainEventId();
        let connectedId = snapshotMaxId;
        const parsedLastId = params.lastEventId ? Number(params.lastEventId) : NaN;
        if (Number.isFinite(parsedLastId) && parsedLastId >= 0) {
          const missed = this.notificationService.listDomainEventsSince(
            parsedLastId,
            { userId: params.userId, sessionId: params.sessionId },
            REPLAY_LIMIT,
          );
          for (const row of missed) {
            const mapped = this.mapStoredDomainEvent(row.id, row.eventType, row.payloadJson);
            if (mapped) {
              this.sendToConnection(activeConn, mapped);
            }
          }
          if (missed.length >= REPLAY_LIMIT) {
            connectedId = missed[missed.length - 1].id;
          } else {
            connectedId = Math.max(
              snapshotMaxId,
              parsedLastId,
              missed.length > 0 ? missed[missed.length - 1].id : 0,
            );
          }
        }

        this.sendToConnection(activeConn, {
          id: String(connectedId),
          event: "connected",
          data: { connectedAt: new Date().toISOString() },
        });
      },
      cancel: () => {
        cleanup();
      },
    });
  }

  private mapStoredDomainEvent(
    eventId: number,
    eventType: string,
    payloadJson: string,
  ): SseServerEvent | null {
    try {
      const payload = JSON.parse(payloadJson) as unknown;
      const nameMap: Record<string, SseEventName> = {
        SessionEvictedEvent: "session_evicted",
        SessionExpiredEvent: "session_expired",
        MainBranchUpdatedEvent: "main_updated",
        RoleChangedEvent: "role_changed",
        MergeRequestUpdatedEvent: "mr_updated",
      };
      const event = nameMap[eventType];
      if (!event) return null;
      return { id: String(eventId), event, data: payload };
    } catch {
      return null;
    }
  }

  private handleDomainEvent(event: DomainEvent): void {
    const latestId = this.notificationService.getLatestDomainEventId();
    const idStr = latestId > 0 ? String(latestId) : undefined;

    switch (event.type) {
      case "SessionEvictedEvent":
        this.sendToSession(event.payload.targetSessionId, {
          id: idStr,
          event: "session_evicted",
          data: event.payload,
        });
        break;
      case "SessionExpiredEvent":
        this.sendToSession(event.payload.targetSessionId, {
          id: idStr,
          event: "session_expired",
          data: event.payload,
        });
        break;
      case "RoleChangedEvent":
        this.sendToUser(event.payload.targetUserId, {
          id: idStr,
          event: "role_changed",
          data: event.payload,
        });
        break;
      case "MainBranchUpdatedEvent":
        this.broadcast({
          id: idStr,
          event: "main_updated",
          data: event.payload,
        });
        break;
      case "MergeRequestUpdatedEvent":
        this.broadcast({
          id: idStr,
          event: "mr_updated",
          data: event.payload,
        });
        break;
      case "UserLoggedInEvent":
        break;
    }
  }

  private sendToSession(sessionId: string, ev: SseServerEvent): void {
    const list = this.connectionsBySession.get(sessionId);
    if (!list) return;
    for (const conn of [...list]) {
      this.sendToConnection(conn, ev);
    }
  }

  private sendToUser(userId: string, ev: SseServerEvent): void {
    for (const list of this.connectionsBySession.values()) {
      for (const conn of [...list]) {
        if (conn.userId === userId) {
          this.sendToConnection(conn, ev);
        }
      }
    }
  }

  private broadcast(ev: SseServerEvent): void {
    for (const list of this.connectionsBySession.values()) {
      for (const conn of [...list]) {
        this.sendToConnection(conn, ev);
      }
    }
  }

  private sendToConnection(conn: ActiveConnection, ev: SseServerEvent): void {
    if (conn.closed) return;
    try {
      conn.controller.enqueue(this.encoder.encode(formatSseFrame(ev)));
    } catch {
      conn.closed = true;
      clearInterval(conn.heartbeatTimer);
      const list = this.connectionsBySession.get(conn.sessionId);
      if (list) {
        const remaining = list.filter((c) => c.id !== conn.id);
        if (remaining.length === 0) {
          this.connectionsBySession.delete(conn.sessionId);
        } else {
          this.connectionsBySession.set(conn.sessionId, remaining);
        }
      }
    }
  }

  closeSession(sessionId: string): void {
    const list = this.connectionsBySession.get(sessionId);
    if (!list) return;
    this.connectionsBySession.delete(sessionId);
    for (const conn of list) {
      conn.closed = true;
      clearInterval(conn.heartbeatTimer);
      try {
        conn.controller.close();
      } catch {
        // stream already closed
      }
    }
  }

  closeAll(): void {
    if (this.unsubscribeBus) {
      this.unsubscribeBus();
      this.unsubscribeBus = null;
    }
    for (const list of this.connectionsBySession.values()) {
      for (const conn of list) {
        conn.closed = true;
        clearInterval(conn.heartbeatTimer);
        try {
          conn.controller.close();
        } catch {
          // ignore
        }
      }
    }
    this.connectionsBySession.clear();
  }
}
