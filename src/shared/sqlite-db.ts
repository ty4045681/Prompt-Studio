import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import { SQLITE_BUSY_TIMEOUT_MS } from "@/lib/constants";
import {
  DEFAULT_MODEL_PARAMS,
  generateSlotId,
  sanitizeModelParams,
  type ModelCallParams,
} from "@/lib/model-params";
import { AppError } from "@/shared/errors";

export function loadNodeSqlite(): typeof import("node:sqlite") {
  const builtin = process.getBuiltinModule?.("node:sqlite") as
    | typeof import("node:sqlite")
    | undefined;
  if (builtin) return builtin;
  throw new Error("当前 Node.js 运行时不支持内置 node:sqlite 模块");
}

export function openSqliteDatabase(
  dbPath = path.join(process.cwd(), "data", "studio.db"),
): DatabaseSyncType {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const { DatabaseSync } = loadNodeSqlite();
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS};
    PRAGMA foreign_keys = ON;
  `);
  return db;
}

export interface UnitOfWork {
  runInWriteTransaction<T>(fn: () => T): T;
}

function isThenable(value: unknown): boolean {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

function isSqliteBusyError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const msg = "message" in err ? String((err as { message?: unknown }).message) : "";
  const code = "code" in err ? String((err as { code?: unknown }).code) : "";
  return /SQLITE_BUSY|database is locked/i.test(msg) || code === "ERR_SQLITE_ERROR" && /locked|busy/i.test(msg);
}

export class SqliteDatabaseManager implements UnitOfWork {
  readonly db: DatabaseSyncType;
  private inWriteTransaction = false;

  constructor(db: DatabaseSyncType) {
    this.db = db;
  }

  runInWriteTransaction<T>(fn: () => T): T {
    if (this.inWriteTransaction) {
      throw new AppError(
        "INTERNAL_ERROR",
        "禁止在写事务内嵌套开启新的写事务",
        500,
      );
    }

    try {
      this.db.exec("BEGIN IMMEDIATE");
    } catch (err) {
      if (isSqliteBusyError(err)) {
        throw new AppError(
          "DB_BUSY_RETRY",
          "服务当前写入繁忙，请稍后重试",
          503,
        );
      }
      throw err;
    }

    this.inWriteTransaction = true;
    try {
      const result = fn();
      if (isThenable(result)) {
        throw new AppError(
          "INTERNAL_ERROR",
          "数据库写事务回调必须保持纯同步，禁止返回 Promise",
          500,
        );
      }
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore rollback failure if already rolled back
      }
      if (isSqliteBusyError(err)) {
        throw new AppError(
          "DB_BUSY_RETRY",
          "服务当前写入繁忙，请稍后重试",
          503,
        );
      }
      throw err;
    } finally {
      this.inWriteTransaction = false;
    }
  }
}

interface TableColumnInfo {
  name: string;
}

function getTableColumns(db: DatabaseSyncType, tableName: string): string[] {
  const rows = db
    .prepare(`PRAGMA table_info(${tableName})`)
    .all() as unknown as TableColumnInfo[];
  return rows.map((r) => r.name);
}

function migrateLegacyExperimentsIfNeeded(db: DatabaseSyncType): void {
  const preCols = getTableColumns(db, "comparison_groups");
  if (preCols.length === 0 || preCols.includes("id")) {
    return;
  }

  db.exec("PRAGMA foreign_keys = OFF;");
  try {
    const mgr = new SqliteDatabaseManager(db);
    mgr.runInWriteTransaction(() => {
      const cols = getTableColumns(db, "comparison_groups");
      if (cols.length === 0 || cols.includes("id")) {
        return;
      }

      db.exec(`
        CREATE TABLE comparison_groups_v2 (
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

        INSERT INTO comparison_groups_v2 (
          id, input_hash, tenant_id, created_by, owner_user_id, branch_name, base_commit_id,
          lifecycle_status, published_version, title, stage1_inputs_json, stage1_output_json,
          stage2_inputs_json, created_at, updated_at
        )
        SELECT
          input_hash, input_hash, tenant_id, created_by, 'legacy', 'main', NULL,
          lifecycle_status, published_version, title, stage1_inputs_json, stage1_output_json,
          stage2_inputs_json, created_at, updated_at
        FROM comparison_groups;

        CREATE TABLE experiment_runs_v2 (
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
          FOREIGN KEY (group_id) REFERENCES comparison_groups_v2(id) ON DELETE CASCADE
        );

        INSERT INTO experiment_runs_v2 (
          id, group_id, group_hash, tenant_id, created_by, provider_id, model_id,
          temperature, stage1_model, stage2_output_json, rendered_prompt_json,
          raw_response, latency_ms, usage_json, created_at
        )
        SELECT
          id, group_hash, group_hash, tenant_id, created_by, provider_id, model_id,
          temperature, stage1_model, stage2_output_json, rendered_prompt_json,
          raw_response, latency_ms, usage_json, created_at
        FROM experiment_runs;

        DROP TABLE experiment_runs;
        DROP TABLE comparison_groups;
        ALTER TABLE comparison_groups_v2 RENAME TO comparison_groups;
        ALTER TABLE experiment_runs_v2 RENAME TO experiment_runs;
      `);
    });
  } finally {
    try {
      db.exec("PRAGMA foreign_keys = ON;");
    } catch {
      // ignore pragma restore error
    }
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function toLegacyTempParams(rawTemp: unknown): ModelCallParams {
  if (typeof rawTemp === "number" && Number.isFinite(rawTemp)) {
    const clean = sanitizeModelParams({ temperature: rawTemp });
    if (clean.temperature !== undefined) {
      return clean;
    }
  }
  return { ...DEFAULT_MODEL_PARAMS };
}

function rebuildExperimentRunsForV2(db: DatabaseSyncType): void {
  const cols = getTableColumns(db, "experiment_runs");
  if (cols.length === 0 || cols.includes("params_json")) {
    return;
  }

  const paramsExpr = cols.includes("temperature")
    ? "CASE WHEN temperature IS NULL THEN '{}' ELSE json_object('temperature', temperature) END"
    : "'{}'";

  db.exec(`
    CREATE TABLE experiment_runs_v2 (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      group_hash TEXT NOT NULL,
      tenant_id TEXT NOT NULL DEFAULT 'default',
      created_by TEXT NOT NULL DEFAULT 'local',
      provider_id TEXT NOT NULL,
      model_id TEXT NOT NULL,
      params_json TEXT NOT NULL,
      stage1_model TEXT NOT NULL,
      stage2_output_json TEXT NOT NULL,
      rendered_prompt_json TEXT NOT NULL,
      raw_response TEXT NOT NULL,
      latency_ms INTEGER NOT NULL,
      usage_json TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (group_id) REFERENCES comparison_groups(id) ON DELETE CASCADE
    );

    INSERT INTO experiment_runs_v2 (
      id, group_id, group_hash, tenant_id, created_by, provider_id, model_id,
      params_json, stage1_model, stage2_output_json, rendered_prompt_json,
      raw_response, latency_ms, usage_json, created_at
    )
    SELECT
      id, group_id, group_hash, tenant_id, created_by, provider_id, model_id,
      ${paramsExpr}, stage1_model, stage2_output_json, rendered_prompt_json,
      raw_response, latency_ms, usage_json, created_at
    FROM experiment_runs;

    DROP TABLE experiment_runs;
    ALTER TABLE experiment_runs_v2 RENAME TO experiment_runs;
    CREATE INDEX IF NOT EXISTS idx_runs_group_created
      ON experiment_runs (group_id, created_at ASC);
  `);
}

function migrateWorkspaceStatePayloadV1ToV2(rawJson: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }
  if (!isPlainRecord(parsed)) {
    return null;
  }

  const hasLegacyKeys =
    "stage1Temp" in parsed ||
    "stage2Temp" in parsed ||
    "stage2MultiTargets" in parsed;
  const missingNewKeys =
    !isPlainRecord(parsed.stage1Params) ||
    !isPlainRecord(parsed.stage2SingleParams) ||
    !Array.isArray(parsed.stage2ParallelSlots);

  if (!hasLegacyKeys && !missingNewKeys) {
    return null;
  }

  const stage1Params = isPlainRecord(parsed.stage1Params)
    ? sanitizeModelParams(parsed.stage1Params as Partial<ModelCallParams>)
    : toLegacyTempParams(parsed.stage1Temp);

  const stage2SingleParams = isPlainRecord(parsed.stage2SingleParams)
    ? sanitizeModelParams(parsed.stage2SingleParams as Partial<ModelCallParams>)
    : toLegacyTempParams(parsed.stage2Temp);

  let stage2ParallelSlots: Array<Record<string, unknown>>;
  if (Array.isArray(parsed.stage2ParallelSlots)) {
    stage2ParallelSlots = parsed.stage2ParallelSlots
      .filter(isPlainRecord)
      .map((slot) => ({
        ...slot,
        slotId:
          typeof slot.slotId === "string" && slot.slotId.trim().length > 0
            ? slot.slotId
            : generateSlotId(),
        params: isPlainRecord(slot.params)
          ? sanitizeModelParams(slot.params as Partial<ModelCallParams>)
          : { ...stage2SingleParams },
      }));
  } else if (Array.isArray(parsed.stage2MultiTargets)) {
    stage2ParallelSlots = parsed.stage2MultiTargets
      .filter(
        (t): t is { providerId: string; modelId: string } =>
          isPlainRecord(t) &&
          typeof t.providerId === "string" &&
          t.providerId.trim().length > 0 &&
          typeof t.modelId === "string" &&
          t.modelId.trim().length > 0,
      )
      .map((t) => ({
        slotId: generateSlotId(),
        providerId: t.providerId,
        modelId: t.modelId,
        params: { ...stage2SingleParams },
      }));
  } else {
    stage2ParallelSlots = [];
  }

  const next: Record<string, unknown> = {
    ...parsed,
    stage1Params,
    stage2SingleParams,
    stage2ParallelSlots,
  };
  delete next.stage1Temp;
  delete next.stage2Temp;
  delete next.stage2MultiTargets;

  return JSON.stringify(next);
}

function migrateBranchDraftRuntimeV1ToV2(rawJson: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }
  if (!isPlainRecord(parsed)) {
    return null;
  }

  let changed = false;
  const next: Record<string, unknown> = { ...parsed };

  if (isPlainRecord(parsed.stage1Result) && !isPlainRecord(parsed.stage1Result.params)) {
    next.stage1Result = {
      ...parsed.stage1Result,
      params: {},
    };
    changed = true;
  }

  if (Array.isArray(parsed.stage2Runs)) {
    let runsChanged = false;
    const nextRuns = parsed.stage2Runs.map((run) => {
      if (!isPlainRecord(run)) return run;
      const needsSlotId = typeof run.slotId !== "string" || run.slotId.trim().length === 0;
      const needsParams = !isPlainRecord(run.params);
      if (!needsSlotId && !needsParams) return run;
      runsChanged = true;
      return {
        ...run,
        ...(needsSlotId ? { slotId: generateSlotId() } : {}),
        ...(needsParams ? { params: {} } : {}),
      };
    });
    if (runsChanged) {
      next.stage2Runs = nextRuns;
      changed = true;
    }
  }

  return changed ? JSON.stringify(next) : null;
}

export function runMigrations(db: DatabaseSyncType): void {
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set(
    (
      db
        .prepare("SELECT version FROM schema_migrations")
        .all() as Array<{ version: number }>
    ).map((r) => r.version),
  );

  if (!applied.has(1)) {
    migrateLegacyExperimentsIfNeeded(db);

    const mgr = new SqliteDatabaseManager(db);
    mgr.runInWriteTransaction(() => {
      const alreadyApplied = db
        .prepare("SELECT 1 FROM schema_migrations WHERE version = 1")
        .get();
      if (alreadyApplied) return;
      db.exec(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          username_key TEXT NOT NULL UNIQUE,
          display_name TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'branch_editor',
          active_session_id TEXT,
          session_epoch INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS user_sessions (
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
        CREATE INDEX IF NOT EXISTS idx_sessions_user_status
          ON user_sessions (user_id, status);
        CREATE INDEX IF NOT EXISTS idx_sessions_expires
          ON user_sessions (status, expires_at);

        CREATE TABLE IF NOT EXISTS role_upgrade_requests (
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
        CREATE UNIQUE INDEX IF NOT EXISTS idx_role_upgrade_pending_user
          ON role_upgrade_requests (user_id)
          WHERE status = 'pending';

        CREATE TABLE IF NOT EXISTS governance_audit_logs (
          id TEXT PRIMARY KEY,
          actor_user_id TEXT NOT NULL,
          target_user_id TEXT NOT NULL,
          action TEXT NOT NULL,
          from_role TEXT,
          to_role TEXT,
          note TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_gov_audit_created
          ON governance_audit_logs (created_at DESC);

        CREATE TABLE IF NOT EXISTS vcs_blobs (
          blob_hash TEXT PRIMARY KEY,
          snapshot_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS vcs_commits (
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
        CREATE INDEX IF NOT EXISTS idx_vcs_commits_created
          ON vcs_commits (created_at DESC);

        CREATE TABLE IF NOT EXISTS vcs_branches (
          name TEXT PRIMARY KEY,
          head_commit_id TEXT NOT NULL,
          is_protected INTEGER NOT NULL DEFAULT 0,
          created_by_user_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (head_commit_id) REFERENCES vcs_commits(id)
        );

        CREATE TABLE IF NOT EXISTS vcs_merge_requests (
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
        CREATE UNIQUE INDEX IF NOT EXISTS idx_vcs_mr_open_branch
          ON vcs_merge_requests (source_branch, target_branch)
          WHERE status = 'open';

        CREATE TABLE IF NOT EXISTS user_branch_drafts (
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

        CREATE TABLE IF NOT EXISTS user_workspace_states (
          user_id TEXT PRIMARY KEY,
          active_branch TEXT NOT NULL,
          revision INTEGER NOT NULL DEFAULT 1,
          state_json TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS user_provider_secrets (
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

        CREATE TABLE IF NOT EXISTS comparison_groups (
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
        CREATE UNIQUE INDEX IF NOT EXISTS idx_groups_owner_branch_hash
          ON comparison_groups (tenant_id, owner_user_id, branch_name, input_hash);
        CREATE INDEX IF NOT EXISTS idx_groups_tenant_updated
          ON comparison_groups (tenant_id, updated_at DESC);

        CREATE TABLE IF NOT EXISTS experiment_runs (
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
        CREATE INDEX IF NOT EXISTS idx_runs_group_created
          ON experiment_runs (group_id, created_at ASC);

        CREATE TABLE IF NOT EXISTS notifications (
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

        CREATE TABLE IF NOT EXISTS user_notification_cursors (
          user_id TEXT PRIMARY KEY,
          last_popup_ack_seq INTEGER NOT NULL DEFAULT 0,
          last_seen_seq INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS domain_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          event_type TEXT NOT NULL,
          target_user_id TEXT,
          target_session_id TEXT,
          payload_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_domain_events_target
          ON domain_events (target_session_id, id);

        INSERT OR IGNORE INTO schema_migrations (version, applied_at)
        VALUES (1, '${new Date().toISOString()}');
      `);
    });
  }

  if (!applied.has(2)) {
    db.exec("PRAGMA foreign_keys = OFF;");
    try {
      const mgr = new SqliteDatabaseManager(db);
      mgr.runInWriteTransaction(() => {
        const alreadyApplied = db
          .prepare("SELECT 1 FROM schema_migrations WHERE version = 2")
          .get();
        if (alreadyApplied) return;

        rebuildExperimentRunsForV2(db);

        const wsRows = db
          .prepare("SELECT user_id, state_json FROM user_workspace_states")
          .all() as Array<{ user_id: string; state_json: string }>;
        const updateWsStmt = db.prepare(
          "UPDATE user_workspace_states SET state_json = ? WHERE user_id = ?",
        );
        for (const row of wsRows) {
          const migrated = migrateWorkspaceStatePayloadV1ToV2(row.state_json);
          if (migrated !== null) {
            updateWsStmt.run(migrated, row.user_id);
          }
        }

        const draftRows = db
          .prepare(
            "SELECT user_id, branch_name, runtime_state_json FROM user_branch_drafts WHERE runtime_state_json IS NOT NULL",
          )
          .all() as Array<{
          user_id: string;
          branch_name: string;
          runtime_state_json: string;
        }>;
        const updateDraftStmt = db.prepare(
          "UPDATE user_branch_drafts SET runtime_state_json = ? WHERE user_id = ? AND branch_name = ?",
        );
        for (const row of draftRows) {
          const migrated = migrateBranchDraftRuntimeV1ToV2(row.runtime_state_json);
          if (migrated !== null) {
            updateDraftStmt.run(migrated, row.user_id, row.branch_name);
          }
        }

        db.prepare(
          "INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (2, ?)",
        ).run(new Date().toISOString());
      });
    } finally {
      try {
        db.exec("PRAGMA foreign_keys = ON;");
      } catch {
        // ignore pragma restore error
      }
    }
  }
}
