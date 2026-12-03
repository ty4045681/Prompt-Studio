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

  it("migrates SQLite v1 schema and legacy workspace/draft/run records to v2 losslessly and idempotently (Review Focus #2)", () => {
    const dbPath = path.join(tmpDir, "v1-to-v2.db");
    const { DatabaseSync } = loadNodeSqlite();
    const rawDb = new DatabaseSync(dbPath);

    rawDb.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        username_key TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'branch_editor',
        active_session_id TEXT,
        session_epoch INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE user_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        epoch INTEGER NOT NULL,
        status TEXT NOT NULL,
        device_label TEXT NOT NULL,
        evicted_by_device TEXT,
        evicted_at TEXT,
        last_active_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE TABLE role_upgrade_requests (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL,
        reviewer_user_id TEXT,
        review_note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE TABLE governance_audit_logs (
        id TEXT PRIMARY KEY,
        actor_user_id TEXT NOT NULL,
        target_user_id TEXT NOT NULL,
        action TEXT NOT NULL,
        from_role TEXT,
        to_role TEXT,
        note TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE vcs_blobs (
        blob_hash TEXT PRIMARY KEY,
        snapshot_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE vcs_commits (
        id TEXT PRIMARY KEY,
        blob_hash TEXT NOT NULL,
        parent_commit_ids_json TEXT NOT NULL,
        branch_hint TEXT NOT NULL,
        author_user_id TEXT NOT NULL,
        author_username TEXT NOT NULL,
        message TEXT NOT NULL,
        change_summary_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (blob_hash) REFERENCES vcs_blobs(blob_hash)
      );
      CREATE TABLE vcs_branches (
        name TEXT PRIMARY KEY,
        head_commit_id TEXT NOT NULL,
        is_protected INTEGER NOT NULL DEFAULT 0,
        created_by_user_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (head_commit_id) REFERENCES vcs_commits(id)
      );
      CREATE TABLE vcs_merge_requests (
        id TEXT PRIMARY KEY,
        source_branch TEXT NOT NULL,
        target_branch TEXT NOT NULL DEFAULT 'main',
        author_user_id TEXT NOT NULL,
        author_username TEXT NOT NULL,
        status TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        evidence_group_ids_json TEXT NOT NULL DEFAULT '[]',
        merged_commit_id TEXT,
        reviewer_user_id TEXT,
        review_note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE user_branch_drafts (
        user_id TEXT NOT NULL,
        branch_name TEXT NOT NULL,
        base_commit_id TEXT NOT NULL,
        snapshot_json TEXT,
        runtime_state_json TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, branch_name),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (branch_name) REFERENCES vcs_branches(name) ON DELETE CASCADE
      );
      CREATE TABLE user_workspace_states (
        user_id TEXT PRIMARY KEY,
        active_branch TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        state_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE TABLE user_provider_secrets (
        user_id TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        api_key_ciphertext TEXT,
        key_mask TEXT NOT NULL DEFAULT '',
        base_url TEXT,
        custom_models_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, provider_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE TABLE comparison_groups (
        id TEXT PRIMARY KEY,
        input_hash TEXT NOT NULL,
        tenant_id TEXT NOT NULL DEFAULT 'default',
        created_by TEXT NOT NULL DEFAULT 'local',
        owner_user_id TEXT NOT NULL DEFAULT 'legacy',
        branch_name TEXT NOT NULL DEFAULT 'main',
        base_commit_id TEXT,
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
        group_id TEXT NOT NULL,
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
        FOREIGN KEY (group_id) REFERENCES comparison_groups(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_runs_group_created ON experiment_runs (group_id, created_at ASC);
      CREATE TABLE notifications (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        event_type TEXT NOT NULL,
        commit_id TEXT NOT NULL,
        source_branch TEXT NOT NULL,
        actor_user_id TEXT NOT NULL,
        actor_username TEXT NOT NULL,
        title TEXT NOT NULL,
        summary_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE user_notification_cursors (
        user_id TEXT PRIMARY KEY,
        last_popup_ack_seq INTEGER NOT NULL DEFAULT 0,
        last_seen_seq INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE TABLE domain_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_type TEXT NOT NULL,
        target_user_id TEXT,
        target_session_id TEXT,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      INSERT INTO schema_migrations (version, applied_at) VALUES (1, '2026-12-01T00:00:00.000Z');
      INSERT INTO users (id, username_key, display_name, role, created_at, updated_at)
        VALUES ('u1', 'alice', 'Alice', 'main_maintainer', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');
      INSERT INTO vcs_blobs (blob_hash, snapshot_json, created_at)
        VALUES ('blob-1', '{}', '2026-12-01T00:00:00.000Z');
      INSERT INTO vcs_commits (id, blob_hash, parent_commit_ids_json, branch_hint, author_user_id, author_username, message, change_summary_json, created_at)
        VALUES ('commit-1', 'blob-1', '[]', 'main', 'u1', 'Alice', 'init', '{}', '2026-12-01T00:00:00.000Z');
      INSERT INTO vcs_branches (name, head_commit_id, is_protected, created_by_user_id, created_at, updated_at)
        VALUES ('work/alice', 'commit-1', 0, 'u1', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');
      INSERT INTO comparison_groups (
        id, input_hash, tenant_id, created_by, owner_user_id, branch_name,
        title, stage1_inputs_json, stage1_output_json, stage2_inputs_json, created_at, updated_at
      ) VALUES (
        'grp-v1', 'hash-v1', 'default', 'Alice', 'u1', 'work/alice',
        'v1 Group', '{}', '{}', '{}', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'
      );
      INSERT INTO experiment_runs (
        id, group_id, group_hash, tenant_id, created_by, provider_id, model_id,
        temperature, stage1_model, stage2_output_json, rendered_prompt_json,
        raw_response, latency_ms, usage_json, created_at
      ) VALUES (
        'run-v1', 'grp-v1', 'hash-v1', 'default', 'Alice', 'openai', 'gpt-4.1',
        0.35, 'openai:gpt-4.1', '{}', '{}', '{}', 420, NULL, '2026-12-01T00:00:00.000Z'
      );
    `);

    const v1WorkspaceJson = JSON.stringify({
      activeBranch: "work/alice",
      revision: 3,
      stage1Target: { providerId: "openai", modelId: "gpt-4.1" },
      stage1Temp: 0.4,
      stage1Collapsed: false,
      stage2ParallelMode: true,
      stage2SingleTarget: { providerId: "qwen", modelId: "qwen-max" },
      stage2MultiTargets: [{ providerId: "openai", modelId: "gpt-4.1" }],
      stage2Temp: 0.6,
      stage2Collapsed: false,
      comparisonUi: { selectedGroupId: null, scope: "mine", viewMode: "table" },
      uiPreferences: { theme: "dark", fontSize: "md" },
    });
    rawDb
      .prepare(
        `INSERT INTO user_workspace_states (user_id, active_branch, revision, state_json, updated_at)
         VALUES ('u1', 'work/alice', 3, ?, '2026-12-01T00:00:00.000Z')`,
      )
      .run(v1WorkspaceJson);

    const v1RuntimeJson = JSON.stringify({
      stage1Result: {
        providerId: "openai",
        modelId: "gpt-4.1",
        result: { thinking_process: "t", recommended_scene: "s", recommended_domain: "d" },
        renderedPrompt: { system: "s", user: "u", usedVariables: [], appendedVariables: [] },
        rawResponse: "{}",
        latencyMs: 300,
        usage: null,
      },
      stage1Error: null,
      stage2Stage1Result: { thinking_process: "t", recommended_scene: "s", recommended_domain: "d" },
      stage2FenceData: "{}",
      stage2DataSnapshot: "{}",
      stage2SkillName: null,
      stage2SkillContent: "",
      stage2Locked: false,
      stage2LockedInputs: null,
      syncFence: true,
      syncSnapshot: true,
      skillMatchStatus: "bare",
      stage2Runs: [
        {
          ok: true,
          providerId: "openai",
          modelId: "gpt-4.1",
          result: {
            thinking_process: "t2",
            selected_tool: "tool",
            card_title: "title",
            card_body: "body",
            card_buttons: [],
            broadcast_text: "voice",
            urgency_level: "高",
            reminder_level: "强弹窗",
          },
          rawResponse: "{}",
          latencyMs: 200,
          usage: null,
        },
        {
          ok: false,
          providerId: "qwen",
          modelId: "qwen-max",
          errorCode: "UPSTREAM_ERROR",
          message: "timeout",
          latencyMs: 1000,
        },
      ],
      stage2LastPrompt: null,
      justSavedGroup: false,
    });
    rawDb
      .prepare(
        `INSERT INTO user_branch_drafts (user_id, branch_name, base_commit_id, snapshot_json, runtime_state_json, updated_at)
         VALUES ('u1', 'work/alice', 'commit-1', NULL, ?, '2026-12-01T00:00:00.000Z')`,
      )
      .run(v1RuntimeJson);
    rawDb.close();

    const db = openSqliteDatabase(dbPath);
    try {
      runMigrations(db);
      const firstWsJson = (
        db.prepare("SELECT state_json FROM user_workspace_states WHERE user_id = 'u1'").get() as {
          state_json: string;
        }
      ).state_json;
      const firstRtJson = (
        db
          .prepare(
            "SELECT runtime_state_json FROM user_branch_drafts WHERE user_id = 'u1' AND branch_name = 'work/alice'",
          )
          .get() as { runtime_state_json: string }
      ).runtime_state_json;

      // Second invocation must be strictly idempotent
      runMigrations(db);

      const versions = (
        db.prepare("SELECT version FROM schema_migrations ORDER BY version ASC").all() as Array<{
          version: number;
        }>
      ).map((r) => r.version);
      expect(versions).toContain(2);
      expect(versions).toEqual([1, 2]);

      const runColumns = (
        db.prepare("PRAGMA table_info(experiment_runs)").all() as Array<{ name: string }>
      ).map((c) => c.name);
      expect(runColumns).not.toContain("temperature");
      expect(runColumns).toContain("params_json");

      const runIndexes = (
        db.prepare("PRAGMA index_list(experiment_runs)").all() as Array<{ name: string }>
      ).map((i) => i.name);
      expect(runIndexes).toContain("idx_runs_group_created");

      const fkState = db.prepare("PRAGMA foreign_keys").get() as { foreign_keys: number };
      expect(fkState.foreign_keys).toBe(1);

      const migratedRunRow = db
        .prepare("SELECT params_json FROM experiment_runs WHERE id = 'run-v1'")
        .get() as { params_json: string };
      expect(JSON.parse(migratedRunRow.params_json)).toEqual({ temperature: 0.35 });

      const secondWsJson = (
        db.prepare("SELECT state_json FROM user_workspace_states WHERE user_id = 'u1'").get() as {
          state_json: string;
        }
      ).state_json;
      expect(secondWsJson).toBe(firstWsJson);
      const migratedWs = JSON.parse(secondWsJson) as Record<string, unknown>;
      expect(migratedWs.stage1Params).toEqual({ temperature: 0.4 });
      expect(migratedWs.stage2SingleParams).toEqual({ temperature: 0.6 });
      expect(migratedWs.stage2ParallelSlots).toEqual([
        {
          slotId: expect.any(String),
          providerId: "openai",
          modelId: "gpt-4.1",
          params: { temperature: 0.6 },
        },
      ]);
      expect(
        ((migratedWs.stage2ParallelSlots as Array<{ slotId: string }>)[0]?.slotId ?? "").length,
      ).toBeGreaterThan(0);
      expect("stage1Temp" in migratedWs).toBe(false);
      expect("stage2Temp" in migratedWs).toBe(false);
      expect("stage2MultiTargets" in migratedWs).toBe(false);

      const secondRtJson = (
        db
          .prepare(
            "SELECT runtime_state_json FROM user_branch_drafts WHERE user_id = 'u1' AND branch_name = 'work/alice'",
          )
          .get() as { runtime_state_json: string }
      ).runtime_state_json;
      expect(secondRtJson).toBe(firstRtJson);
      const migratedRt = JSON.parse(secondRtJson) as {
        stage1Result: { params?: unknown };
        stage2Runs: Array<{ ok: boolean; slotId?: string; params?: unknown }>;
      };
      expect(migratedRt.stage1Result.params).toEqual({});
      expect(migratedRt.stage2Runs).toHaveLength(2);
      for (const cachedRun of migratedRt.stage2Runs) {
        expect(cachedRun.params).toEqual({});
        expect(typeof cachedRun.slotId).toBe("string");
        expect((cachedRun.slotId ?? "").length).toBeGreaterThan(0);
      }
    } finally {
      db.close();
    }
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
