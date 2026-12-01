import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteExperimentRepository } from "@/lib/server/experiment-repository";
import { DEFAULT_STAGE1_INPUTS, DEFAULT_STAGE2_PROMPT } from "@/lib/presets";
import { AppError, isAppError } from "@/shared/errors";
import { InMemoryEventBus, type DomainEvent } from "@/shared/event-bus";
import { Aes256GcmCipher, maskApiKey, resolveAppSecretKey } from "@/shared/secret-cipher";
import { SqliteDatabaseManager, loadNodeSqlite, openSqliteDatabase, runMigrations } from "@/shared/sqlite-db";

describe("shared infrastructure", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "shared-infra-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("encrypts, decrypts, masks keys and enforces production secret policy", () => {
    const keyFile = path.join(tmpDir, ".secret.key");
    const devSecret = resolveAppSecretKey({ env: { NODE_ENV: "development" }, secretFilePath: keyFile });
    expect(devSecret.length).toBeGreaterThanOrEqual(32);
    expect(fs.existsSync(keyFile)).toBe(true);
    const stat = fs.statSync(keyFile);
    expect(stat.mode & 0o777).toBe(0o600);

    // Re-reading returns exact same persisted key
    expect(resolveAppSecretKey({ env: { NODE_ENV: "development" }, secretFilePath: keyFile })).toBe(devSecret);

    const cipher = new Aes256GcmCipher(devSecret);
    const encrypted = cipher.encrypt("sk-proj-1234567890abcdef");
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(encrypted).not.toContain("sk-proj");
    expect(cipher.decrypt(encrypted)).toBe("sk-proj-1234567890abcdef");

    expect(() => cipher.decrypt("v1:00:00:00")).toThrowError(AppError);
    expect(() =>
      resolveAppSecretKey({
        env: { NODE_ENV: "production" },
        secretFilePath: path.join(tmpDir, "missing.key"),
      }),
    ).toThrowError(AppError);

    expect(maskApiKey("sk-proj-1234567890")).toBe("sk-****7890");
    expect(maskApiKey("abcd")).toBe("****");
    expect(maskApiKey("")).toBe("");
  });

  it("dispatches domain events to all subscribers even when one throws", () => {
    const bus = new InMemoryEventBus();
    const seen: string[] = [];

    bus.subscribe("MainBranchUpdatedEvent", () => {
      throw new Error("listener boom");
    });
    bus.subscribe("MainBranchUpdatedEvent", (ev: DomainEvent) => {
      if (ev.type === "MainBranchUpdatedEvent") {
        seen.push(`${ev.payload.actorUsername}:${ev.payload.seq}`);
      }
    });

    bus.publish({
      type: "MainBranchUpdatedEvent",
      occurredAt: new Date().toISOString(),
      payload: {
        seq: 7,
        commitId: "c1",
        sourceBranch: "work/alice",
        actorUserId: "u1",
        actorUsername: "alice",
        summary: "Updated prompt",
        mergeRequestId: null,
      },
    });

    expect(seen).toEqual(["alice:7"]);
  });

  it("enforces WAL, BEGIN IMMEDIATE, rollback on error, no re-entrancy, and no async callbacks", () => {
    const dbPath = path.join(tmpDir, "studio.db");
    const db = openSqliteDatabase(dbPath);
    const uow = new SqliteDatabaseManager(db);

    try {
      const mode = db.prepare("PRAGMA journal_mode").get() as { journal_mode: string };
      expect(mode.journal_mode.toLowerCase()).toBe("wal");

      const fk = db.prepare("PRAGMA foreign_keys").get() as { foreign_keys: number };
      expect(fk.foreign_keys).toBe(1);

      uow.runInWriteTransaction(() => {
        db.prepare("CREATE TABLE t1 (id TEXT PRIMARY KEY)").run();
        db.prepare("INSERT INTO t1 (id) VALUES ('ok')").run();
      });

      expect(() =>
        uow.runInWriteTransaction(() => {
          db.prepare("INSERT INTO t1 (id) VALUES ('rolled_back')").run();
          throw new Error("abort tx");
        }),
      ).toThrow("abort tx");

      const rows = db.prepare("SELECT id FROM t1").all() as Array<{ id: string }>;
      expect(rows.map((r) => r.id)).toEqual(["ok"]);

      expect(() =>
        uow.runInWriteTransaction(() => {
          uow.runInWriteTransaction(() => "nested");
        }),
      ).toThrowError(AppError);

      expect(() =>
        uow.runInWriteTransaction((() => Promise.resolve("async")) as unknown as () => void),
      ).toThrowError(AppError);
    } finally {
      db.close();
    }
  });

  it("creates all 15 tables idempotently and migrates legacy comparison_groups without data loss", () => {
    const dbPath = path.join(tmpDir, "legacy.db");
    const { DatabaseSync } = loadNodeSqlite();
    const rawDb = new DatabaseSync(dbPath);

    rawDb.exec(`
      CREATE TABLE comparison_groups (
        input_hash TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'default',
        created_by TEXT NOT NULL DEFAULT 'local',
        lifecycle_status TEXT NOT NULL DEFAULT 'draft',
        published_version TEXT,
        title TEXT NOT NULL,
        stage1_inputs_json TEXT NOT NULL,
        stage1_output_json TEXT NOT NULL,
        stage2_inputs_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE experiment_runs (
        id TEXT PRIMARY KEY,
        group_hash TEXT NOT NULL,
        tenant_id TEXT NOT NULL DEFAULT 'default',
        created_by TEXT NOT NULL DEFAULT 'local',
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        temperature REAL NOT NULL,
        stage1_model TEXT NOT NULL,
        stage2_output_json TEXT NOT NULL,
        rendered_prompt_json TEXT NOT NULL,
        raw_response TEXT NOT NULL,
        latency_ms INTEGER NOT NULL,
        usage_json TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (group_hash) REFERENCES comparison_groups(input_hash) ON DELETE CASCADE
      );
      INSERT INTO comparison_groups VALUES (
        'hash-1', 'default', 'local', 'draft', NULL, 'Legacy Group',
        '{}', '{}', '{}', '2026-11-30T00:00:00.000Z', '2026-11-30T00:00:00.000Z'
      );
      INSERT INTO experiment_runs VALUES (
        'run-1', 'hash-1', 'default', 'local', 'openai', 'gpt-4.1', 0.2,
        'openai:gpt-4.1', '{}', '{}', '{}', 500, NULL, '2026-11-30T00:00:00.000Z'
      );
    `);
    rawDb.close();

    const db = openSqliteDatabase(dbPath);
    try {
      runMigrations(db);
      runMigrations(db); // idempotent second call

      const tables = (
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
          .all() as Array<{ name: string }>
      ).map((t) => t.name);

      for (const required of [
        "schema_migrations",
        "users",
        "user_sessions",
        "user_workspace_states",
        "user_provider_secrets",
        "comparison_groups",
        "experiment_runs",
        "vcs_blobs",
        "vcs_commits",
        "vcs_branches",
        "user_branch_drafts",
        "vcs_merge_requests",
        "role_upgrade_requests",
        "governance_audit_logs",
        "notifications",
        "user_notification_cursors",
        "domain_events",
      ]) {
        expect(tables).toContain(required);
      }

      const migratedGroup = db
        .prepare("SELECT id, input_hash, owner_user_id, branch_name, title FROM comparison_groups")
        .get() as { id: string; input_hash: string; owner_user_id: string; branch_name: string; title: string };
      expect(migratedGroup).toEqual({
        id: "hash-1",
        input_hash: "hash-1",
        owner_user_id: "legacy",
        branch_name: "main",
        title: "Legacy Group",
      });

      const migratedRun = db
        .prepare("SELECT id, group_id, group_hash FROM experiment_runs")
        .get() as { id: string; group_id: string; group_hash: string };
      expect(migratedRun).toEqual({
        id: "run-1",
        group_id: "hash-1",
        group_hash: "hash-1",
      });
    } finally {
      db.close();
    }

    const err = new AppError("DB_BUSY_RETRY", "busy", 503);
    expect(isAppError(err)).toBe(true);
    expect(err.status).toBe(503);
  });

  it("maps real two-connection SQLITE_BUSY to 503 DB_BUSY_RETRY in UnitOfWork & ExperimentRepository (I4/I5)", async () => {
    const dbPath = path.join(tmpDir, "busy.db");
    const db1 = openSqliteDatabase(dbPath);
    const db2 = openSqliteDatabase(dbPath);
    try {
      runMigrations(db1);
      db2.exec("PRAGMA busy_timeout = 10;");
      const uow2 = new SqliteDatabaseManager(db2);
      const expRepo2 = new SqliteExperimentRepository(db2, uow2);

      // Hold write lock on db1
      db1.exec("BEGIN IMMEDIATE");
      try {
        expect(() =>
          uow2.runInWriteTransaction(() => {
            db2.prepare("DELETE FROM users WHERE id = 'none'").run();
          }),
        ).toThrowError(AppError);

        await expect(
          expRepo2.saveRuns(
            { tenantId: "default", workspaceId: "default", actorId: "u1", roles: ["branch_editor"] },
            {
              inputHash: "busy-hash",
              stage1Inputs: DEFAULT_STAGE1_INPUTS,
              stage1Output: {
                thinking_process: "t",
                recommended_scene: "s",
                recommended_domain: "d",
              },
              stage2Inputs: {
                stage1Result: {
                  thinking_process: "t",
                  recommended_scene: "s",
                  recommended_domain: "d",
                },
                systemPrompt: DEFAULT_STAGE2_PROMPT.systemPrompt,
                userPrompt: DEFAULT_STAGE2_PROMPT.userPrompt,
                skillName: null,
                skillContent: "",
                fenceData: "{}",
                dataSnapshot: "{}",
                outputSchema: "{}",
              },
              runs: [],
            },
          ),
        ).rejects.toMatchObject({ code: "DB_BUSY_RETRY", status: 503 });
      } finally {
        db1.exec("ROLLBACK");
      }
    } finally {
      db2.close();
      db1.close();
    }
  });
});
