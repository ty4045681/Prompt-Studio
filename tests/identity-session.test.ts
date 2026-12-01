import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { IdentityService } from "@/modules/identity-session/application/identity-service";
import { parseDeviceLabel, validateUsername } from "@/modules/identity-session/domain/models";
import { SqliteSessionStore } from "@/modules/identity-session/infrastructure/sqlite-session-store";
import { AppError } from "@/shared/errors";
import { InMemoryEventBus, type DomainEvent } from "@/shared/event-bus";
import { SqliteDatabaseManager, openSqliteDatabase, runMigrations } from "@/shared/sqlite-db";

describe("identity-session", () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "identity-"));
    dbPath = path.join(tmpDir, "studio.db");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("validates usernames and parses device labels", () => {
    expect(validateUsername("  Alice_01.dev  ")).toEqual({
      displayName: "Alice_01.dev",
      usernameKey: "alice_01.dev",
    });
    expect(validateUsername("张伟-测试")).toEqual({
      displayName: "张伟-测试",
      usernameKey: "张伟-测试",
    });

    for (const bad of ["", "a", "a".repeat(33), "alice/bob", "..", "a..b", "bad name"]) {
      expect(() => validateUsername(bad)).toThrowError(AppError);
    }

    expect(parseDeviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)")).toContain("iPhone");
    expect(parseDeviceLabel("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/122.0")).toContain("Mac");
  });

  it("assigns initial main_maintainer to first user when INITIAL_MAIN_MAINTAINERS is empty, or matches env list", () => {
    const db = openSqliteDatabase(dbPath);
    try {
      runMigrations(db);
      const uow = new SqliteDatabaseManager(db);
      const store = new SqliteSessionStore(db);
      const bus = new InMemoryEventBus();

      const svcDefault = new IdentityService(store, uow, bus, {
        initialMainMaintainers: [],
        idleTimeoutSeconds: 3600,
      });

      const first = svcDefault.login({ username: "Alice" });
      const second = svcDefault.login({ username: "Bob" });
      expect(first.user.role).toBe("main_maintainer");
      expect(second.user.role).toBe("branch_editor");
    } finally {
      db.close();
    }

    const db2Path = path.join(tmpDir, "studio2.db");
    const db2 = openSqliteDatabase(db2Path);
    try {
      runMigrations(db2);
      const uow = new SqliteDatabaseManager(db2);
      const store = new SqliteSessionStore(db2);
      const bus = new InMemoryEventBus();

      const svcEnv = new IdentityService(store, uow, bus, {
        initialMainMaintainers: ["bob"],
        idleTimeoutSeconds: 3600,
      });

      const alice = svcEnv.login({ username: "Alice" });
      const bob = svcEnv.login({ username: "Bob" });
      expect(alice.user.role).toBe("branch_editor");
      expect(bob.user.role).toBe("main_maintainer");
    } finally {
      db2.close();
    }
  });

  it("handles case/whitespace logins cleanly, evicts previous session, and supports relogin", () => {
    const db = openSqliteDatabase(dbPath);
    try {
      runMigrations(db);
      const uow = new SqliteDatabaseManager(db);
      const store = new SqliteSessionStore(db);
      const bus = new InMemoryEventBus();
      const events: DomainEvent[] = [];
      bus.subscribeAll((e) => events.push(e));

      const svc = new IdentityService(store, uow, bus, {
        initialMainMaintainers: [],
        idleTimeoutSeconds: 3600,
      });

      let provisionedCount = 0;
      const loginA = svc.login({
        username: "  Alice  ",
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0",
        onUserProvisionInTx: ({ isNewUser }) => {
          if (isNewUser) provisionedCount += 1;
        },
      });
      expect(loginA.isNewUser).toBe(true);
      expect(loginA.user.sessionEpoch).toBe(1);
      expect(provisionedCount).toBe(1);

      const loginB = svc.login({
        username: "alice",
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)",
        onUserProvisionInTx: ({ isNewUser }) => {
          if (isNewUser) provisionedCount += 1;
        },
      });
      expect(loginB.isNewUser).toBe(false);
      expect(loginB.user.id).toBe(loginA.user.id);
      expect(loginB.user.sessionEpoch).toBe(2);
      // Should NOT re-provision starter branch on same user different case login
      expect(provisionedCount).toBe(1);

      const evictedEvents = events.filter((e) => e.type === "SessionEvictedEvent");
      expect(evictedEvents).toHaveLength(1);
      if (evictedEvents[0]?.type === "SessionEvictedEvent") {
        expect(evictedEvents[0].payload.targetSessionId).toBe(loginA.session.id);
      }

      try {
        svc.authenticateToken(loginA.rawToken, { touchActivity: true });
        expect.unreachable("should throw SESSION_EVICTED");
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).code).toBe("SESSION_EVICTED");
      }

      const authB = svc.authenticateToken(loginB.rawToken, { touchActivity: false });
      expect(authB.session.id).toBe(loginB.session.id);

      // Device A clicks relogin -> evicts Device B
      const reloginA = svc.relogin({
        username: "Alice",
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0",
      });
      expect(reloginA.user.sessionEpoch).toBe(3);

      expect(() => svc.authenticateToken(loginB.rawToken, { touchActivity: true })).toThrowError(
        AppError,
      );
      expect(svc.authenticateToken(reloginA.rawToken, { touchActivity: false }).session.id).toBe(
        reloginA.session.id,
      );
    } finally {
      db.close();
    }
  });

  it("enforces 60-minute sliding idle timeout without extending on passive checks", () => {
    const db = openSqliteDatabase(dbPath);
    try {
      runMigrations(db);
      const uow = new SqliteDatabaseManager(db);
      const store = new SqliteSessionStore(db);
      const bus = new InMemoryEventBus();
      const expiredEvents: DomainEvent[] = [];
      bus.subscribe("SessionExpiredEvent", (e) => expiredEvents.push(e));

      const svc = new IdentityService(store, uow, bus, {
        initialMainMaintainers: [],
        idleTimeoutSeconds: 3600,
      });

      const t0 = new Date("2026-12-01T10:00:00.000Z");
      const res = svc.login({ username: "alice", now: t0 });
      const initialExpiry = res.session.expiresAt;

      // Passive check at +30m does NOT extend expiresAt
      const t30m = new Date("2026-12-01T10:30:00.000Z");
      const passiveAuth = svc.authenticateToken(res.rawToken, { touchActivity: false, now: t30m });
      expect(passiveAuth.session.expiresAt).toBe(initialExpiry);

      // Active heartbeat at +30m DOES extend expiresAt to 11:30
      const hb = svc.heartbeat(res.rawToken, t30m);
      expect(hb.expiresAt).toBe("2026-12-01T11:30:00.000Z");

      // Sweep at +89m (11:29) -> still active
      expect(svc.sweepExpiredSessions(new Date("2026-12-01T11:29:00.000Z"))).toBe(0);

      // Sweep at +91m (11:31) -> expired!
      expect(svc.sweepExpiredSessions(new Date("2026-12-01T11:31:00.000Z"))).toBe(1);
      expect(expiredEvents).toHaveLength(1);

      try {
        svc.authenticateToken(res.rawToken, {
          touchActivity: true,
          now: new Date("2026-12-01T11:31:05.000Z"),
        });
        expect.unreachable("should throw SESSION_EXPIRED");
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).code).toBe("SESSION_EXPIRED");
      }

      // I3: HTTP-triggered expiry emits SessionExpiredEvent + domain_events row; logout returns sessionId
      const loginExp = svc.login({ username: "bob", now: new Date("2026-12-01T12:00:00.000Z") });
      const beforeExpCount = expiredEvents.length;
      try {
        svc.authenticateToken(loginExp.rawToken, {
          touchActivity: false,
          now: new Date("2026-12-01T14:00:00.000Z"),
        });
        expect.unreachable("should throw SESSION_EXPIRED");
      } catch (err) {
        expect((err as AppError).code).toBe("SESSION_EXPIRED");
      }
      expect(expiredEvents.length).toBe(beforeExpCount + 1);
      const evtRows = db
        .prepare("SELECT COUNT(*) AS cnt FROM domain_events WHERE target_session_id = ? AND event_type = 'SessionExpiredEvent'")
        .get(loginExp.session.id) as { cnt: number };
      expect(evtRows.cnt).toBe(1);

      const loginOut = svc.login({ username: "charlie" });
      const loggedOutId = svc.logout(loginOut.rawToken);
      expect(loggedOutId).toBe(loginOut.session.id);
    } finally {
      db.close();
    }
  });
});
