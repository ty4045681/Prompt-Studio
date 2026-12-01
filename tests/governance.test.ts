import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GovernanceService } from "@/modules/governance/application/governance-service";
import { ROLE_CAPABILITIES, hasCapability } from "@/modules/governance/domain/models";
import { SqliteGovernanceRepository } from "@/modules/governance/infrastructure/sqlite-governance-repository";
import { AppError } from "@/shared/errors";
import { InMemoryEventBus, type DomainEvent } from "@/shared/event-bus";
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
  ).run("u-bob", "bob", "Bob", "branch_editor", now, now);
}

describe("governance", () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gov-"));
    dbPath = path.join(tmpDir, "studio.db");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("enforces main_maintainer capabilities as a strict superset of branch_editor", () => {
    for (const cap of ROLE_CAPABILITIES.branch_editor) {
      expect(hasCapability("main_maintainer", cap)).toBe(true);
    }
    expect(hasCapability("branch_editor", "canMergeMain")).toBe(false);
    expect(hasCapability("main_maintainer", "canMergeMain")).toBe(true);
    expect(hasCapability("branch_editor", "canManageRoles")).toBe(false);
    expect(hasCapability("main_maintainer", "canManageRoles")).toBe(true);
  });

  it("handles upgrade request submission, duplicate guard, approval, audit log, and last-maintainer protection", () => {
    const db = openSqliteDatabase(dbPath);
    try {
      runMigrations(db);
      seedUsers(db);
      const uow = new SqliteDatabaseManager(db);
      const repo = new SqliteGovernanceRepository(db);
      const bus = new InMemoryEventBus();
      const roleEvents: DomainEvent[] = [];
      bus.subscribe("RoleChangedEvent", (e) => roleEvents.push(e));

      const svc = new GovernanceService(repo, uow, bus);

      // Cannot revoke the sole maintainer Alice
      try {
        svc.setMemberRole({
          actorUserId: "u-alice",
          targetUserId: "u-alice",
          newRole: "branch_editor",
        });
        expect.unreachable("should throw LAST_MAINTAINER_PROTECTED");
      } catch (err) {
        expect((err as AppError).code).toBe("LAST_MAINTAINER_PROTECTED");
      }

      // Bob submits upgrade request
      const req = svc.submitUpgradeRequest({
        userId: "u-bob",
        reason: "需要合并充电策略优化到主干",
      });
      expect(req.status).toBe("pending");

      // Duplicate pending request blocked
      try {
        svc.submitUpgradeRequest({ userId: "u-bob", reason: "再次申请" });
        expect.unreachable("should throw PENDING_REQUEST_EXISTS");
      } catch (err) {
        expect((err as AppError).code).toBe("PENDING_REQUEST_EXISTS");
      }

      // Bob cannot approve his own request
      try {
        svc.reviewUpgradeRequest({
          reviewerUserId: "u-bob",
          requestId: req.id,
          decision: "approved",
        });
        expect.unreachable("should throw FORBIDDEN_MAIN_ROLE");
      } catch (err) {
        expect((err as AppError).code).toBe("FORBIDDEN_MAIN_ROLE");
      }

      // Alice approves Bob
      const approved = svc.reviewUpgradeRequest({
        reviewerUserId: "u-alice",
        requestId: req.id,
        decision: "approved",
        reviewNote: "批准",
      });
      expect(approved.status).toBe("approved");
      expect(roleEvents).toHaveLength(1);

      // Now 2 maintainers exist, so Alice can demote Bob back
      svc.setMemberRole({
        actorUserId: "u-alice",
        targetUserId: "u-bob",
        newRole: "branch_editor",
        note: "临时调整",
      });

      const list = svc.listMembersAndRequests("u-alice");
      const bobMember = list.members.find((m) => m.id === "u-bob");
      expect(bobMember?.role).toBe("branch_editor");
      expect(list.auditLogs.length).toBeGreaterThanOrEqual(2);
    } finally {
      db.close();
    }
  });
});
