import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { computeStage2InputHash } from "@/lib/prompt-engine";
import {
  SqliteExperimentRepository,
  buildPromptBundle,
  formatComparisonCsv,
} from "@/lib/server/experiment-repository";
import { DEFAULT_STAGE1_INPUTS, DEFAULT_STAGE2_PROMPT } from "@/lib/presets";
import { AppError } from "@/shared/errors";
import { openSqliteDatabase, runMigrations } from "@/shared/sqlite-db";
import type { Stage1Output, Stage2Inputs, Stage2Output } from "@/types/studio";

describe("experiment-repository", () => {
  let tmpDir: string;
  let dbPath: string;
  let repo: SqliteExperimentRepository;

  const s1Out: Stage1Output = {
    thinking_process: "电量低，需补能",
    recommended_scene: "晚高峰低电量沿途补能",
    recommended_domain: "充电规划域",
  };

  const s2Inputs: Stage2Inputs = {
    stage1Result: s1Out,
    systemPrompt: DEFAULT_STAGE2_PROMPT.systemPrompt,
    userPrompt: DEFAULT_STAGE2_PROMPT.userPrompt,
    skillName: "充电规划域.md",
    skillContent: "# 充电规划域",
    fenceData: DEFAULT_STAGE1_INPUTS.fenceData,
    dataSnapshot: DEFAULT_STAGE1_INPUTS.dataSnapshot,
    outputSchema: DEFAULT_STAGE2_PROMPT.outputSchema,
  };

  const sampleStage2Out: Stage2Output = {
    thinking_process: "匹配快充桩",
    selected_tool: 'add_charging_waypoint("颐堤港北区地下超充站", 0.4, 120)',
    card_title: "电量14%，前方3.2km有超充",
    card_body: "前方重度拥堵，建议加为途经点补能，现有4个空闲快充桩。",
    card_buttons: ["加为途经点", "暂不充电"],
    broadcast_text: "当前电量百分之十四，前方三点二公里有空闲超充，已为您准备加站。",
    urgency_level: "高",
    reminder_level: "强弹窗",
  };

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "exp-test-"));
    dbPath = path.join(tmpDir, "studio.db");
    repo = new SqliteExperimentRepository(dbPath);
  });

  afterEach(() => {
    repo.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("merges runs with identical inputHash into the same comparison group and supports rename/delete", async () => {
    const hash = computeStage2InputHash(s2Inputs);

    await repo.saveRuns(
      { tenantId: "default", workspaceId: "default", actorId: "local", roles: ["admin"] },
      {
        inputHash: hash,
        title: "晚高峰补能测试",
        stage1Inputs: DEFAULT_STAGE1_INPUTS,
        stage1Output: s1Out,
        stage2Inputs: s2Inputs,
        runs: [
          {
            providerId: "openai",
            modelId: "gpt-4.1",
            params: { temperature: 0.2 },
            stage1Model: "openai:gpt-4.1",
            stage2Output: sampleStage2Out,
            renderedPrompt: {
              system: "sys",
              user: "usr",
              usedVariables: ["stage1_result"],
              appendedVariables: [],
            },
            rawResponse: "{}",
            latencyMs: 1200,
            usage: { prompt_tokens: 100, completion_tokens: 80, total_tokens: 180 },
          },
        ],
      },
    );

    await repo.saveRuns(
      { tenantId: "default", workspaceId: "default", actorId: "local", roles: ["admin"] },
      {
        inputHash: hash,
        stage1Inputs: DEFAULT_STAGE1_INPUTS,
        stage1Output: s1Out,
        stage2Inputs: s2Inputs,
        runs: [
          {
            providerId: "deepseek",
            modelId: "deepseek-chat",
            params: { temperature: 0.2 },
            stage1Model: "openai:gpt-4.1",
            stage2Output: { ...sampleStage2Out, card_title: "DeepSeek 标题" },
            renderedPrompt: {
              system: "sys",
              user: "usr",
              usedVariables: ["stage1_result"],
              appendedVariables: [],
            },
            rawResponse: "{}",
            latencyMs: 950,
            usage: null,
          },
        ],
      },
    );

    const groups = await repo.listGroups("default");
    expect(groups).toHaveLength(1);
    expect(groups[0].title).toBe("晚高峰补能测试");
    expect(groups[0].lifecycleStatus).toBe("draft");
    expect(groups[0].runs).toHaveLength(2);

    await repo.renameGroup("default", hash, "晚高峰补能-重命名");
    const renamed = await repo.getGroup("default", hash);
    expect(renamed?.title).toBe("晚高峰补能-重命名");

    await repo.deleteRun("default", groups[0].runs[0].id);
    const afterDelete = await repo.getGroup("default", hash);
    expect(afterDelete?.runs).toHaveLength(1);
  });

  it("exports UTF-8 BOM CSV with escaped quotes/commas/newlines and PromptBundle JSON", async () => {
    const hash = computeStage2InputHash(s2Inputs);
    await repo.saveRuns(
      { tenantId: "default", workspaceId: "default", actorId: "local", roles: ["admin"] },
      {
        inputHash: hash,
        title: '测试组,带"引号"',
        stage1Inputs: DEFAULT_STAGE1_INPUTS,
        stage1Output: s1Out,
        stage2Inputs: s2Inputs,
        runs: [
          {
            providerId: "qwen",
            modelId: "qwen-max",
            params: { temperature: 0.2, reasoningEffort: "high" },
            stage1Model: "qwen:qwen-max",
            stage2Output: {
              ...sampleStage2Out,
              card_body: '第一行,含逗号\n第二行"含引号"',
            },
            renderedPrompt: {
              system: "sys",
              user: "usr",
              usedVariables: [],
              appendedVariables: [],
            },
            rawResponse: "{}",
            latencyMs: 800,
            usage: {
              prompt_tokens: 10,
              completion_tokens: 25,
              total_tokens: 35,
              reasoning_tokens: 15,
              output_tokens: 10,
            },
          },
        ],
      },
    );

    const group = (await repo.getGroup("default", hash))!;
    expect(group.runs[0].params).toEqual({ temperature: 0.2, reasoningEffort: "high" });
    const csv = formatComparisonCsv(group);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("Stage 2 模型,调用参数,Stage 1 模型");
    expect(csv).toContain("T=0.2 · 思考:high");
    expect(csv).toContain("输入Tokens,推理Tokens,输出Tokens,总Tokens");
    expect(csv).toContain(",10,15,10,35,");
    expect(csv).toContain('"第一行,含逗号\n第二行""含引号"""');

    const bundle = buildPromptBundle(group);
    expect(bundle.bundleVersion).toBe("2.0");
    expect(bundle.groupHash).toBe(hash);
    expect(bundle.runs).toHaveLength(1);
    expect(bundle.runs[0].modelId).toBe("qwen-max");
    expect(bundle.runs[0].params).toEqual({ temperature: 0.2, reasoningEffort: "high" });
  });

  it("keeps legacy comparison groups read-only for branch_editor (I11)", async () => {
    const hash = computeStage2InputHash(s2Inputs);
    await repo.saveRuns(
      { tenantId: "default", workspaceId: "default", actorId: "legacy", roles: ["admin"] },
      {
        inputHash: hash,
        title: "旧版单机实验组",
        stage1Inputs: DEFAULT_STAGE1_INPUTS,
        stage1Output: s1Out,
        stage2Inputs: s2Inputs,
        runs: [
          {
            providerId: "openai",
            modelId: "gpt-4.1",
            params: { temperature: 0.2 },
            stage1Model: "openai:gpt-4.1",
            stage2Output: sampleStage2Out,
            renderedPrompt: {
              system: "sys",
              user: "usr",
              usedVariables: [],
              appendedVariables: [],
            },
            rawResponse: "{}",
            latencyMs: 500,
            usage: null,
          },
        ],
      },
    );
    repo.close();

    // Mark group owner as legacy explicitly and ensure migrations stay valid
    const rawDb = openSqliteDatabase(dbPath);
    runMigrations(rawDb);
    rawDb.prepare("UPDATE comparison_groups SET owner_user_id = 'legacy' WHERE input_hash = ?").run(hash);
    rawDb.close();

    repo = new SqliteExperimentRepository(dbPath);
    const list = await repo.listGroups("default", { scope: "team", userId: "u-bob" });
    expect(list).toHaveLength(1);
    const runId = list[0].runs[0].id;

    await expect(
      repo.renameGroup("default", list[0].id, "恶意改名", {
        userId: "u-bob",
        role: "branch_editor",
      }),
    ).rejects.toThrowError(AppError);

    await expect(
      repo.deleteRun("default", runId, {
        userId: "u-bob",
        role: "branch_editor",
      }),
    ).rejects.toThrowError(AppError);

    // Maintainer can still rename legacy groups
    const ok = await repo.renameGroup("default", list[0].id, "维护者重命名", {
      userId: "u-alice",
      role: "main_maintainer",
    });
    expect(ok).toBe(true);
  });
});
