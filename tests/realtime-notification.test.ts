import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NotificationService } from "@/modules/realtime-notification/application/notification-service";
import { SqliteNotificationRepository } from "@/modules/realtime-notification/infrastructure/sqlite-notification-repository";
import { SseHub } from "@/modules/realtime-notification/infrastructure/sse-hub";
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
  ).run("u-bob", "bob", "Bob", "main_maintainer", now, now);
}

describe("realtime-notification", () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "notify-"));
    dbPath = path.join(tmpDir, "studio.db");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("manages dual cursors for live ack, offline summary popup, and notification bell unread count", () => {
    const db = openSqliteDatabase(dbPath);
    try {
      runMigrations(db);
      seedUsers(db);
      const uow = new SqliteDatabaseManager(db);
      const repo = new SqliteNotificationRepository(db);
      const svc = new NotificationService(repo, uow);

      const now = new Date().toISOString();
      uow.runInWriteTransaction(() => {
        repo.ensureCursorInTx("u-alice", 0, now);
        repo.ensureCursorInTx("u-bob", 0, now);
      });

      const res = db
        .prepare(
          `INSERT INTO notifications (
            event_type, commit_id, source_branch, actor_user_id, actor_username,
            title, summary_json, created_at
          ) VALUES ('main_updated', 'c-1', 'work/bob', 'u-bob', 'Bob', '优化充电文案', '{"text":"更新 Skill"}', ?)`,
        )
        .run(now);
      const seq = Number(res.lastInsertRowid);

      // Bob's own merge does not trigger an offline popup for Bob
      expect(svc.getPendingPopupUpdates("u-bob")).toHaveLength(0);

      // Alice sees both pending popup and unread count 1
      expect(svc.getPendingPopupUpdates("u-alice")).toHaveLength(1);
      const aliceListBefore = svc.listNotifications("u-alice");
      expect(aliceListBefore.unreadCount).toBe(1);

      // Live banner ack advances popup ack cursor, keeping unreadCount = 1 in notification bar
      svc.ackLive("u-alice", seq);
      expect(svc.getPendingPopupUpdates("u-alice")).toHaveLength(0);
      const aliceListAfterLive = svc.listNotifications("u-alice");
      expect(aliceListAfterLive.unreadCount).toBe(1);
      expect(aliceListAfterLive.cursor.lastPopupAckSeq).toBe(seq);
      expect(aliceListAfterLive.cursor.lastSeenSeq).toBe(0);

      // Marking notification bar seen clears unreadCount
      svc.ackSeen("u-alice", seq);
      expect(svc.listNotifications("u-alice").unreadCount).toBe(0);
    } finally {
      db.close();
    }
  });

  it("streams SSE events, caps connections per session at 4, and replays missed domain events via Last-Event-ID", async () => {
    const db = openSqliteDatabase(dbPath);
    const bus = new InMemoryEventBus();
    const repo = new SqliteNotificationRepository(db);
    const uow = new SqliteDatabaseManager(db);
    runMigrations(db);
    seedUsers(db);

    const svc = new NotificationService(repo, uow);
    const hub = new SseHub(svc, bus, { heartbeatIntervalMs: 60_000 });
    hub.attachEventBus();

    try {
      const ac1 = new AbortController();
      const s1 = hub.openStream({
        userId: "u-alice",
        sessionId: "sess-a1",
        signal: ac1.signal,
      });
      const reader1 = s1.getReader();
      const decoder = new TextDecoder();

      const firstChunk = await reader1.read();
      expect(decoder.decode(firstChunk.value)).toContain("event: connected");

      bus.publish({
        type: "MainBranchUpdatedEvent",
        occurredAt: new Date().toISOString(),
        payload: {
          seq: 1,
          commitId: "c-2",
          sourceBranch: "work/bob",
          actorUserId: "u-bob",
          actorUsername: "Bob",
          summary: "更新 Prompt",
          mergeRequestId: null,
        },
      });

      const secondChunk = await reader1.read();
      const text2 = decoder.decode(secondChunk.value);
      expect(text2).toContain("event: main_updated");
      expect(text2).toContain("更新 Prompt");

      // Open 4 more streams for same session -> total capped at 4
      const controllers: AbortController[] = [ac1];
      for (let i = 0; i < 4; i++) {
        const ac = new AbortController();
        controllers.push(ac);
        hub.openStream({ userId: "u-alice", sessionId: "sess-a1", signal: ac.signal });
      }
      expect(hub.getActiveConnectionCount("sess-a1")).toBe(4);

      // Test Last-Event-ID replay from domain_events
      db.prepare(
        `INSERT INTO domain_events (event_type, target_user_id, target_session_id, payload_json, created_at)
         VALUES ('MainBranchUpdatedEvent', NULL, NULL, ?, ?)`,
      ).run(
        JSON.stringify({
          seq: 2,
          commitId: "c-3",
          sourceBranch: "work/bob",
          actorUserId: "u-bob",
          actorUsername: "Bob",
          summary: "补推消息",
          mergeRequestId: null,
        }),
        new Date().toISOString(),
      );

      const acReplay = new AbortController();
      const replayStream = hub.openStream({
        userId: "u-alice",
        sessionId: "sess-a2",
        lastEventId: "0",
        signal: acReplay.signal,
      });
      const replayReader = replayStream.getReader();
      const c1 = decoder.decode((await replayReader.read()).value);
      const c2 = decoder.decode((await replayReader.read()).value);
      expect(c1 + c2).toContain("补推消息");

      for (const ac of controllers) ac.abort();
      acReplay.abort();

      // M3: Already-aborted AbortSignal must not allocate or leak an active SSE connection
      const acPreAborted = new AbortController();
      acPreAborted.abort();
      hub.openStream({
        userId: "u-alice",
        sessionId: "sess-aborted",
        signal: acPreAborted.signal,
      });
      expect(hub.getActiveConnectionCount("sess-aborted")).toBe(0);

      // I3: closeSession closes active streams immediately & replay SQL filtering handles >50 unrelated events
      const acClose = new AbortController();
      hub.openStream({
        userId: "u-alice",
        sessionId: "sess-to-close",
        signal: acClose.signal,
      });
      expect(hub.getActiveConnectionCount("sess-to-close")).toBe(1);
      hub.closeSession("sess-to-close");
      expect(hub.getActiveConnectionCount("sess-to-close")).toBe(0);

      // Insert a targeted event for Alice followed by 60 events targeted at Bob's session only
      const baseEventId = svc.getLatestDomainEventId();
      db.prepare(
        `INSERT INTO domain_events (event_type, target_user_id, target_session_id, payload_json, created_at)
         VALUES ('RoleChangedEvent', 'u-alice', NULL, ?, ?)`,
      ).run(
        JSON.stringify({ userId: "u-alice", oldRole: "branch_editor", newRole: "main_maintainer", actorUserId: "u-bob" }),
        new Date().toISOString(),
      );
      for (let i = 0; i < 60; i++) {
        db.prepare(
          `INSERT INTO domain_events (event_type, target_user_id, target_session_id, payload_json, created_at)
           VALUES ('SessionExpiredEvent', 'u-bob', 'sess-bob-only', ?, ?)`,
        ).run(JSON.stringify({ userId: "u-bob", targetSessionId: "sess-bob-only" }), new Date().toISOString());
      }
      const acAliceFiltered = new AbortController();
      const filteredStream = hub.openStream({
        userId: "u-alice",
        sessionId: "sess-alice-filter",
        lastEventId: String(baseEventId),
        signal: acAliceFiltered.signal,
      });
      const filteredReader = filteredStream.getReader();
      const firstFiltered = decoder.decode((await filteredReader.read()).value);
      expect(firstFiltered).toContain("event: role_changed");
      acAliceFiltered.abort();
    } finally {
      hub.closeAll();
      db.close();
    }
  });
});
