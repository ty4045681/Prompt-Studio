import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import { resolveTokenBreakdown } from "@/lib/token-usage";
import type {
  ComparisonGroup,
  ExperimentRun,
  LifecycleStatus,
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

function loadNodeSqlite(): typeof import("node:sqlite") {
  const builtin = process.getBuiltinModule?.("node:sqlite") as
    | typeof import("node:sqlite")
    | undefined;
  if (builtin) return builtin;
  throw new Error("当前 Node.js 运行时不支持内置 node:sqlite 模块");
}

export interface SaveRunItemInput {
  providerId: ProviderId;
  modelId: string;
  temperature: number;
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
  stage1Inputs: Stage1Inputs;
  stage1Output: Stage1Output;
  stage2Inputs: Stage2Inputs;
  runs: SaveRunItemInput[];
}

export interface ExperimentRepository {
  listGroups(tenantId: string): Promise<ComparisonGroup[]>;
  getGroup(tenantId: string, inputHash: string): Promise<ComparisonGroup | null>;
  saveRuns(ctx: RequestContext, input: SaveExperimentsInput): Promise<ComparisonGroup>;
  renameGroup(tenantId: string, inputHash: string, title: string): Promise<boolean>;
  deleteRun(tenantId: string, runId: string): Promise<boolean>;
}

interface RawGroupRow {
  input_hash: string;
  tenant_id: string;
  created_by: string;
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
  group_hash: string;
  tenant_id: string;
  created_by: string;
  provider_id: ProviderId;
  model_id: string;
  temperature: number;
  stage1_model: string;
  stage2_output_json: string;
  rendered_prompt_json: string;
  raw_response: string;
  latency_ms: number;
  usage_json: string | null;
  created_at: string;
}

export class SqliteExperimentRepository implements ExperimentRepository {
  private readonly db: DatabaseSyncType;

  constructor(dbPath = path.join(process.cwd(), "data", "studio.db")) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const { DatabaseSync } = loadNodeSqlite();
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS comparison_groups (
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

      CREATE INDEX IF NOT EXISTS idx_groups_tenant_updated
        ON comparison_groups (tenant_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS experiment_runs (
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

      CREATE INDEX IF NOT EXISTS idx_runs_group_created
        ON experiment_runs (group_hash, created_at ASC);
    `);
  }

  private mapRunRow(row: RawRunRow): ExperimentRun {
    return {
      id: row.id,
      groupHash: row.group_hash,
      tenantId: row.tenant_id,
      createdBy: row.created_by,
      providerId: row.provider_id,
      modelId: row.model_id,
      temperature: row.temperature,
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
    return {
      inputHash: row.input_hash,
      tenantId: row.tenant_id,
      createdBy: row.created_by,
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

  async listGroups(tenantId: string): Promise<ComparisonGroup[]> {
    const groupRows = this.db
      .prepare(
        `SELECT * FROM comparison_groups WHERE tenant_id = ? ORDER BY updated_at DESC`,
      )
      .all(tenantId) as unknown as RawGroupRow[];

    const runStmt = this.db.prepare(
      `SELECT * FROM experiment_runs WHERE tenant_id = ? AND group_hash = ? ORDER BY created_at ASC`,
    );

    return groupRows.map((g) => {
      const runs = (runStmt.all(tenantId, g.input_hash) as unknown as RawRunRow[]).map(
        (r) => this.mapRunRow(r),
      );
      return this.mapGroupRow(g, runs);
    });
  }

  async getGroup(tenantId: string, inputHash: string): Promise<ComparisonGroup | null> {
    const groupRow = this.db
      .prepare(`SELECT * FROM comparison_groups WHERE tenant_id = ? AND input_hash = ?`)
      .get(tenantId, inputHash) as unknown as RawGroupRow | undefined;

    if (!groupRow) return null;

    const runs = (
      this.db
        .prepare(
          `SELECT * FROM experiment_runs WHERE tenant_id = ? AND group_hash = ? ORDER BY created_at ASC`,
        )
        .all(tenantId, inputHash) as unknown as RawRunRow[]
    ).map((r) => this.mapRunRow(r));

    return this.mapGroupRow(groupRow, runs);
  }

  async saveRuns(
    ctx: RequestContext,
    input: SaveExperimentsInput,
  ): Promise<ComparisonGroup> {
    const now = new Date().toISOString();
    const defaultTitle = `${input.stage1Output.recommended_scene} · ${input.stage1Output.recommended_domain}`;
    const existing = await this.getGroup(ctx.tenantId, input.inputHash);

    if (!existing) {
      this.db
        .prepare(
          `INSERT INTO comparison_groups (
            input_hash, tenant_id, created_by, lifecycle_status, published_version,
            title, stage1_inputs_json, stage1_output_json, stage2_inputs_json,
            created_at, updated_at
          ) VALUES (?, ?, ?, 'draft', NULL, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.inputHash,
          ctx.tenantId,
          ctx.actorId,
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
          `UPDATE comparison_groups SET updated_at = ? WHERE tenant_id = ? AND input_hash = ?`,
        )
        .run(now, ctx.tenantId, input.inputHash);
    }

    const insertRun = this.db.prepare(
      `INSERT INTO experiment_runs (
        id, group_hash, tenant_id, created_by, provider_id, model_id,
        temperature, stage1_model, stage2_output_json, rendered_prompt_json,
        raw_response, latency_ms, usage_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    for (const item of input.runs) {
      insertRun.run(
        crypto.randomUUID(),
        input.inputHash,
        ctx.tenantId,
        ctx.actorId,
        item.providerId,
        item.modelId,
        item.temperature,
        item.stage1Model,
        JSON.stringify(item.stage2Output),
        JSON.stringify(item.renderedPrompt),
        item.rawResponse,
        Math.round(item.latencyMs),
        item.usage ? JSON.stringify(item.usage) : null,
        now,
      );
    }

    return (await this.getGroup(ctx.tenantId, input.inputHash))!;
  }

  async renameGroup(tenantId: string, inputHash: string, title: string): Promise<boolean> {
    const res = this.db
      .prepare(
        `UPDATE comparison_groups SET title = ?, updated_at = ? WHERE tenant_id = ? AND input_hash = ?`,
      )
      .run(title.trim(), new Date().toISOString(), tenantId, inputHash);
    return Number(res.changes) > 0;
  }

  async deleteRun(tenantId: string, runId: string): Promise<boolean> {
    const existing = this.db
      .prepare(`SELECT group_hash FROM experiment_runs WHERE tenant_id = ? AND id = ?`)
      .get(tenantId, runId) as { group_hash: string } | undefined;

    if (!existing) return false;

    this.db
      .prepare(`DELETE FROM experiment_runs WHERE tenant_id = ? AND id = ?`)
      .run(tenantId, runId);

    const remaining = this.db
      .prepare(`SELECT COUNT(*) as cnt FROM experiment_runs WHERE tenant_id = ? AND group_hash = ?`)
      .get(tenantId, existing.group_hash) as { cnt: number };

    if (remaining.cnt === 0) {
      this.db
        .prepare(`DELETE FROM comparison_groups WHERE tenant_id = ? AND input_hash = ?`)
        .run(tenantId, existing.group_hash);
    }

    return true;
  }

  close(): void {
    this.db.close();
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
    bundleVersion: "1.0",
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
      temperature: r.temperature,
      stage1Model: r.stage1Model,
      stage2Output: r.stage2Output,
      latencyMs: r.latencyMs,
      usage: r.usage,
      createdAt: r.createdAt,
    })),
  };
}

let sharedExpRepo: SqliteExperimentRepository | null = null;

export function getExperimentRepository(): SqliteExperimentRepository {
  if (!sharedExpRepo) {
    sharedExpRepo = new SqliteExperimentRepository();
  }
  return sharedExpRepo;
}
