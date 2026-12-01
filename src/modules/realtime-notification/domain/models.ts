import type { ChangeSummary } from "@/modules/version-control/domain/models";

export interface NotificationRecord {
  seq: number;
  eventType: "main_updated";
  commitId: string;
  sourceBranch: string;
  actorUserId: string;
  actorUsername: string;
  title: string;
  summary: ChangeSummary;
  createdAt: string;
}

export interface NotificationCursorState {
  userId: string;
  lastPopupAckSeq: number;
  lastSeenSeq: number;
  updatedAt: string;
}

export interface DomainEventRow {
  id: number;
  eventType: string;
  targetUserId: string | null;
  targetSessionId: string | null;
  payloadJson: string;
  createdAt: string;
}

export type SseEventName =
  | "connected"
  | "session_evicted"
  | "session_expired"
  | "main_updated"
  | "role_changed"
  | "mr_updated";

export interface SseServerEvent {
  id?: string;
  event: SseEventName;
  data: unknown;
}
