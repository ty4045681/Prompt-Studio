import crypto from "node:crypto";
import path from "node:path";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import { formatModelParamsSummary, sanitizeModelParams } from "@/lib/model-params";
import { resolveTokenBreakdown } from "@/lib/token-usage";
import { AppError } from "@/shared/errors";
import {
  SqliteDatabaseManager,
  openSqliteDatabase,
  runMigrations,
  type UnitOfWork,
} from "@/shared/sqlite-db";
import type {
  ComparisonGroup,
  ExperimentRun,
  LifecycleStatus,
  ModelCallParams,
  PromptBundle,
  ProviderId,
  RenderedPrompt,
  RequestContext,
  Stage1Inputs,
  Stage1Output,
  Stage2Inputs,
  Stage2Output,
  TokenUsage,
} from "@/types/studio";

export interface SaveRunItemInput {
  providerId: ProviderId;
  modelId: string;
  params: ModelCallParams;
  stage1Model: string;
  stage2Output: Stage2Output;
  renderedPrompt: RenderedPrompt;
  rawResponse: string;
  latencyMs: number;
  usage: TokenUsage | null;
}

export interface SaveExperimentsInput {
  inputHash: string;
  title?: string;
  branchName?: string;
  baseCommitId?: string | null;
  stage1Inputs: Stage1Inputs;
  stage1Output: Stage1Output;
  stage2Inputs: Stage2Inputs;
  runs: SaveRunItemInput[];
}

export interface ListGroupsFilter {
  scope?: "mine" | "branch" | "team";
  userId?: string;
  branchName?: string;
}

export interface ExperimentActorGuard {
  userId: string;
  sessionId?: string;
  role: "branch_editor" | "main_maintainer";
}

export interface ExperimentRepository {
  listGroups(tenantId: string, filter?: ListGroupsFilter): Promise<ComparisonGroup[]>;
  getGroup(
    tenantId: string,
    idOrInputHash: string,
    ownerUserId?: string,
  ): Promise<ComparisonGroup | null>;
  saveRuns(ctx: RequestContext, input: SaveExperimentsInput): Promise<ComparisonGroup>;
  renameGroup(
    tenantId: string,
    idOrInputHash: string,
    title: string,
    actor?: ExperimentActorGuard,
  ): Promise<boolean>;
  deleteRun(
    tenantId: string,
    runId: string,
    actor?: ExperimentActorGuard,
  ): Promise<boolean>;
}

interface RawGroupRow {
  id: string;
  input_hash: string;
  tenant_id: string;
  created_by: string;
  owner_user_id: string;
  owner_username?: string | null;
  branch_name: string;
  base_commit_id: string | null;
  lifecycle_status: LifecycleStatus;
  published_version: string | null;
  title: string;
  stage1_inputs_json: string;
  stage1_output_json: string;
  stage2_inputs_json: string;
  created_at: string;
  updated_at: string;
}

interface RawRunRow {
  id: string;
  group_id: string;
  group_hash: string;
  tenant_id: string;
  created_by: string;
  provider_id: ProviderId;
  model_id: string;
  params_json: string;
  stage1_model: string;
  stage2_output_json: string;
  rendered_prompt_json: string;
  raw_response: string;
  latency_ms: number;
  usage_json: string | null;
  created_at: string;
}

function parseRunParamsJson(raw: string): ModelCallParams {
  try {
    return sanitizeModelParams(JSON.parse(raw) as Partial<ModelCallParams>);
  } catch {
    return {};
  }
}

export class SqliteExperimentRepository implements ExperimentRepository {
  private readonly db: DatabaseSyncType;
  private readonly ownsDb: boolean;
  private readonly uow: UnitOfWork;

  constructor(
    dbOrPath: string | DatabaseSyncType = path.join(process.cwd(), "data", "studio.db"),
    uow?: UnitOfWork,
  ) {
    if (typeof dbOrPath === "string") {
      this.db = openSqliteDatabase(dbOrPath);
      this.ownsDb = true;
    } else {
      this.db = dbOrPath;
      this.ownsDb = false;
    }
    this.uow = uow ?? new SqliteDatabaseManager(this.db);
    this.initSchema();
  }

  private initSchema(): void {
    runMigrations(this.db);
  }

  private mapRunRow(row: RawRunRow): ExperimentRun {
    return {
      id: row.id,
      groupHash: row.group_hash,
      tenantId: row.tenant_id,
      createdBy: row.created_by,
      providerId: row.provider_id,
      modelId: row.model_id,
      params: parseRunParamsJson(row.params_json),
      stage1Model: row.stage1_model,
      stage2Output: JSON.parse(row.stage2_output_json) as Stage2Output,
      renderedPrompt: JSON.parse(row.rendered_prompt_json) as RenderedPrompt,
      rawResponse: row.raw_response,
      latencyMs: row.latency_ms,
      usage: row.usage_json ? (JSON.parse(row.usage_json) as TokenUsage) : null,
      createdAt: row.created_at,
    };
  }

  private mapGroupRow(row: RawGroupRow, runs: ExperimentRun[]): ComparisonGroup {
    const ownerUsername =
      row.owner_username?.trim() ||
      (row.owner_user_id === "legacy" ? "单机历史" : row.created_by);

    return {
      id: row.id,
      inputHash: row.input_hash,
      tenantId: row.tenant_id,
      createdBy: row.created_by,
      ownerUserId: row.owner_user_id,
      ownerUsername,
      branchName: row.branch_name,
      baseCommitId: row.base_commit_id,
      lifecycleStatus: row.lifecycle_status,
      publishedVersion: row.published_version,
      title: row.title,
      stage1Inputs: JSON.parse(row.stage1_inputs_json) as Stage1Inputs,
      stage1Output: JSON.parse(row.stage1_output_json) as Stage1Output,
      stage2Inputs: JSON.parse(row.stage2_inputs_json) as Stage2Inputs,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      runs,
    };
  }

  async listGroups(tenantId: string, filter?: ListGroupsFilter): Promise<ComparisonGroup[]> {
    const conditions = ["g.tenant_id = ?"];
    const params: Array<string> = [tenantId];

    if (filter?.scope === "mine" && filter.userId) {
      conditions.push("g.owner_user_id = ?");
      params.push(filter.userId);
    } else if (filter?.scope === "branch" && filter.branchName) {
      conditions.push("g.branch_name = ?");
      params.push(filter.branchName);
    }

    const groupRows = this.db
      .prepare(
        `SELECT g.*, u.display_name AS owner_username
         FROM comparison_groups g
         LEFT JOIN users u ON u.id = g.owner_user_id
         WHERE ${conditions.join(" AND ")}
         ORDER BY g.updated_at DESC`,
      )
      .all(...params) as unknown as RawGroupRow[];

    const runStmt = this.db.prepare(
      `SELECT * FROM experiment_runs WHERE tenant_id = ? AND group_id = ? ORDER BY created_at ASC`,
    );

    return groupRows.map((g) => {
      const runs = (runStmt.all(tenantId, g.id) as unknown as RawRunRow[]).map((r) =>
        this.mapRunRow(r),
      );
      return this.mapGroupRow(g, runs);
    });
  }

  async getGroup(
    tenantId: string,
    idOrInputHash: string,
    ownerUserId?: string,
  ): Promise<ComparisonGroup | null> {
    let groupRow = this.db
      .prepare(
        `SELECT g.*, u.display_name AS owner_username
         FROM comparison_groups g
         LEFT JOIN users u ON u.id = g.owner_user_id
         WHERE g.tenant_id = ? AND g.id = ?`,
      )
      .get(tenantId, idOrInputHash) as unknown as RawGroupRow | undefined;

    if (!groupRow && ownerUserId) {
      groupRow = this.db
        .prepare(
          `SELECT g.*, u.display_name AS owner_username
           FROM comparison_groups g
           LEFT JOIN users u ON u.id = g.owner_user_id
           WHERE g.tenant_id = ? AND g.input_hash = ? AND g.owner_user_id = ?
           ORDER BY g.updated_at DESC LIMIT 1`,
        )
        .get(tenantId, idOrInputHash, ownerUserId) as unknown as RawGroupRow | undefined;
    }

    if (!groupRow) {
      groupRow = this.db
        .prepare(
          `SELECT g.*, u.display_name AS owner_username
           FROM comparison_groups g
           LEFT JOIN users u ON u.id = g.owner_user_id
           WHERE g.tenant_id = ? AND g.input_hash = ?
           ORDER BY g.updated_at DESC LIMIT 1`,
        )
        .get(tenantId, idOrInputHash) as unknown as RawGroupRow | undefined;
    }

    if (!groupRow) return null;

    const runs = (
      this.db
        .prepare(
          `SELECT * FROM experiment_runs WHERE tenant_id = ? AND group_id = ? ORDER BY created_at ASC`,
        )
        .all(tenantId, groupRow.id) as unknown as RawRunRow[]
    ).map((r) => this.mapRunRow(r));

    return this.mapGroupRow(groupRow, runs);
  }

  private resolveActorRoleInTx(
    userId: string | undefined,
    sessionId: string | undefined,
    fallbackRole: "branch_editor" | "main_maintainer",
  ): "branch_editor" | "main_maintainer" {
    if (!userId) return fallbackRole;
    const row = this.db
      .prepare("SELECT role, active_session_id FROM users WHERE id = ?")
      .get(userId) as
      | { role: "branch_editor" | "main_maintainer"; active_session_id: string | null }
      | undefined;
    if (!row) {
      if (sessionId) {
        throw new AppError("SESSION_EVICTED", "当前设备会话已失效，请重新登录", 401);
      }
      return fallbackRole;
    }
    if (sessionId && row.active_session_id !== sessionId) {
      throw new AppError("SESSION_EVICTED", "当前设备会话已失效，请重新登录", 401);
    }
    return row.role;
  }

  async saveRuns(
    ctx: RequestContext,
    input: SaveExperimentsInput,
  ): Promise<ComparisonGroup> {
    const now = new Date().toISOString();
    const defaultTitle = `${input.stage1Output.recommended_scene} · ${input.stage1Output.recommended_domain}`;
    const ownerUserId = ctx.userId || ctx.actorId || "local";
    const branchName = input.branchName?.trim() || "main";
    const creatorLabel = ctx.username || ctx.actorId || "local";

    const groupId = this.uow.runInWriteTransaction(() => {
      if (ctx.userId && ctx.sessionId) {
        this.resolveActorRoleInTx(ctx.userId, ctx.sessionId, ctx.role ?? "branch_editor");
      }
      const existing = this.db
        .prepare(
          `SELECT id FROM comparison_groups
           WHERE tenant_id = ? AND owner_user_id = ? AND branch_name = ? AND input_hash = ?`,
        )
        .get(ctx.tenantId, ownerUserId, branchName, input.inputHash) as
        | { id: string }
        | undefined;

      const nextGroupId = existing?.id ?? crypto.randomUUID();

      if (!existing) {
        this.db
          .prepare(
            `INSERT INTO comparison_groups (
              id, input_hash, tenant_id, created_by, owner_user_id, branch_name, base_commit_id,
              lifecycle_status, published_version, title, stage1_inputs_json, stage1_output_json,
              stage2_inputs_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', NULL, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            nextGroupId,
            input.inputHash,
            ctx.tenantId,
            creatorLabel,
            ownerUserId,
            branchName,
            input.baseCommitId ?? null,
            input.title?.trim() || defaultTitle,
            JSON.stringify(input.stage1Inputs),
            JSON.stringify(input.stage1Output),
            JSON.stringify(input.stage2Inputs),
            now,
            now,
          );
      } else {
        this.db
          .prepare(
            `UPDATE comparison_groups SET updated_at = ? WHERE tenant_id = ? AND id = ?`,
          )
          .run(now, ctx.tenantId, nextGroupId);
      }

      const insertRun = this.db.prepare(
        `INSERT INTO experiment_runs (
          id, group_id, group_hash, tenant_id, created_by, provider_id, model_id,
          params_json, stage1_model, stage2_output_json, rendered_prompt_json,
          raw_response, latency_ms, usage_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );

      for (const item of input.runs) {
        insertRun.run(
          crypto.randomUUID(),
          nextGroupId,
          input.inputHash,
          ctx.tenantId,
          creatorLabel,
          item.providerId,
          item.modelId,
          JSON.stringify(sanitizeModelParams(item.params)),
          item.stage1Model,
          JSON.stringify(item.stage2Output),
          JSON.stringify(item.renderedPrompt),
          item.rawResponse,
          Math.round(item.latencyMs),
          item.usage ? JSON.stringify(item.usage) : null,
          now,
        );
      }

      return nextGroupId;
    });

    return (await this.getGroup(ctx.tenantId, groupId))!;
  }

  async renameGroup(
    tenantId: string,
    idOrInputHash: string,
    title: string,
    actor?: ExperimentActorGuard,
  ): Promise<boolean> {
    return this.uow.runInWriteTransaction(() => {
      const effectiveRole = actor
        ? this.resolveActorRoleInTx(actor.userId, actor.sessionId, actor.role)
        : "branch_editor";

      let existing = this.db
        .prepare(
          `SELECT id, owner_user_id FROM comparison_groups
           WHERE tenant_id = ? AND id = ?`,
        )
        .get(tenantId, idOrInputHash) as
        | { id: string; owner_user_id: string }
        | undefined;

      if (!existing && actor?.userId) {
        existing = this.db
          .prepare(
            `SELECT id, owner_user_id FROM comparison_groups
             WHERE tenant_id = ? AND input_hash = ? AND owner_user_id = ?
             ORDER BY updated_at DESC LIMIT 1`,
          )
          .get(tenantId, idOrInputHash, actor.userId) as
          | { id: string; owner_user_id: string }
          | undefined;
      }
      if (!existing) {
        existing = this.db
          .prepare(
            `SELECT id, owner_user_id FROM comparison_groups
             WHERE tenant_id = ? AND input_hash = ?
             ORDER BY updated_at DESC LIMIT 1`,
          )
          .get(tenantId, idOrInputHash) as
          | { id: string; owner_user_id: string }
          | undefined;
      }

      if (!existing) return false;
      if (
        actor &&
        existing.owner_user_id !== actor.userId &&
        effectiveRole !== "main_maintainer"
      ) {
        throw new AppError("FORBIDDEN_MAIN_ROLE", "仅创建者或主干维护者可以重命名该对比组", 403);
      }

      const res = this.db
        .prepare(
          `UPDATE comparison_groups SET title = ?, updated_at = ? WHERE tenant_id = ? AND id = ?`,
        )
        .run(title.trim(), new Date().toISOString(), tenantId, existing.id);
      return Number(res.changes) > 0;
    });
  }

  async deleteRun(
    tenantId: string,
    runId: string,
    actor?: ExperimentActorGuard,
  ): Promise<boolean> {
    return this.uow.runInWriteTransaction(() => {
      const effectiveRole = actor
        ? this.resolveActorRoleInTx(actor.userId, actor.sessionId, actor.role)
        : "branch_editor";

      const existing = this.db
        .prepare(
          `SELECT r.group_id, g.owner_user_id
           FROM experiment_runs r
           JOIN comparison_groups g ON g.id = r.group_id
           WHERE r.tenant_id = ? AND r.id = ?`,
        )
        .get(tenantId, runId) as { group_id: string; owner_user_id: string } | undefined;

      if (!existing) return false;

      if (
        actor &&
        existing.owner_user_id !== actor.userId &&
        effectiveRole !== "main_maintainer"
      ) {
        throw new AppError("FORBIDDEN_MAIN_ROLE", "仅创建者或主干维护者可以删除该对比记录", 403);
      }

      this.db
        .prepare(`DELETE FROM experiment_runs WHERE tenant_id = ? AND id = ?`)
        .run(tenantId, runId);

      const remaining = this.db
        .prepare(`SELECT COUNT(*) as cnt FROM experiment_runs WHERE tenant_id = ? AND group_id = ?`)
        .get(tenantId, existing.group_id) as { cnt: number };

      if (remaining.cnt === 0) {
        this.db
          .prepare(`DELETE FROM comparison_groups WHERE tenant_id = ? AND id = ?`)
          .run(tenantId, existing.group_id);
      }

      return true;
    });
  }

  close(): void {
    if (this.ownsDb) {
      this.db.close();
    }
  }
}

function escapeCsvCell(value: string): string {
  const normalized = value.replace(/\r\n/g, "\n");
  if (/[",\n]/.test(normalized)) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }
  return normalized;
}

export function formatComparisonCsv(group: ComparisonGroup): string {
  const headers = [
    "对比组名称",
    "渠道",
    "Stage 2 模型",
    "调用参数",
    "Stage 1 模型",
    "推荐场景",
    "推荐的决策域",
    "命中 Skill 文档",
    "Stage 1 思考过程",
    "Stage 2 思考过程",
    "选择的工具",
    "卡片标题",
    "卡片正文",
    "卡片按钮",
    "播报文本",
    "紧急程度",
    "提醒等级",
    "耗时(ms)",
    "输入Tokens",
    "推理Tokens",
    "输出Tokens",
    "总Tokens",
    "保存时间",
  ];

  const rows = group.runs.map((run) => {
    const breakdown = run.usage ? resolveTokenBreakdown(run.usage) : null;
    return [
      group.title,
      run.providerId,
      run.modelId,
      formatModelParamsSummary(run.params),
      run.stage1Model,
      group.stage1Output.recommended_scene,
      group.stage1Output.recommended_domain,
      group.stage2Inputs.skillName ?? "无 Skill",
      group.stage1Output.thinking_process,
      run.stage2Output.thinking_process,
      run.stage2Output.selected_tool,
      run.stage2Output.card_title,
      run.stage2Output.card_body,
      run.stage2Output.card_buttons.join(" / "),
      run.stage2Output.broadcast_text,
      run.stage2Output.urgency_level,
      run.stage2Output.reminder_level,
      String(run.latencyMs),
      breakdown ? String(breakdown.input) : "",
      breakdown ? String(breakdown.reasoning) : "",
      breakdown ? String(breakdown.output) : "",
      breakdown ? String(breakdown.total) : "",
      run.createdAt,
    ];
  });

  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ];

  return `\uFEFF${lines.join("\n")}`;
}

export function buildPromptBundle(group: ComparisonGroup): PromptBundle {
  return {
    bundleVersion: "2.0",
    groupHash: group.inputHash,
    title: group.title,
    lifecycleStatus: group.lifecycleStatus,
    exportedAt: new Date().toISOString(),
    stage1: {
      inputs: group.stage1Inputs,
      output: group.stage1Output,
    },
    stage2: {
      inputs: group.stage2Inputs,
    },
    runs: group.runs.map((r) => ({
      id: r.id,
      providerId: r.providerId,
      modelId: r.modelId,
      params: sanitizeModelParams(r.params),
      stage1Model: r.stage1Model,
      stage2Output: r.stage2Output,
      latencyMs: r.latencyMs,
      usage: r.usage,
      createdAt: r.createdAt,
    })),
  };
}
