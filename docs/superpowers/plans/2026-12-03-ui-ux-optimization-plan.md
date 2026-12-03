# 车载推荐 Prompt Studio UI/UX 优化 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 `feat/ui-ux-optimization` 分支完成六项 UI/UX 与数据模型升级：主页模型严格白名单与抽屉批量操作、7 参数统一调用模型与 6 家云服务网关协议适配、Stage 2 多槽位并行对比（含同模型多参消融）及方案 B 彻底重构（含 SQLite v2 迁移）、Stage 1/2 右栏等高贴底消除留白、Markdown 工具栏 H1 与 System Prompt 完整工具栏、以及 Markdown 分栏行号锚点双向同步滚动。

**Architecture:** 沿「纯逻辑层（`src/lib/`）→ 服务端网关与 SQLite 持久化层（`src/lib/server/`、`src/shared/`、`src/modules/`、`src/app/api/`）→ 工作台与编辑器界面层（`src/components/`）」分层推进。所有参数清洗/摘要、槽位操作、白名单批量规则和分栏滚动插值均收口在无 React/DOM 依赖的纯函数中以便 Node 环境 Vitest 直测；数据结构按方案 B 彻底用 `ModelCallParams` 与 `Stage2RunSlot[]` 替代旧 `temperature`/`stage1Temp`/`stage2Temp`/`stage2MultiTargets`，并通过 `schema_migrations` v2 事务迁移一次性原地转换存量本地数据库。

**Tech Stack:** Next.js 16 App Router、React 19、TypeScript 5.9、Tailwind CSS 4、Radix UI、CodeMirror 6（`@uiw/react-codemirror`）、`react-markdown`、`remark-gfm`、Zod 4、Node `node:sqlite`、Vitest 4。

**Spec:** `docs/superpowers/specs/2026-12-03-ui-ux-optimization-design.md`

## Global Constraints

- 全部改动位于分支 `feat/ui-ux-optimization`（基于最新 `master`），不新增任何外部 npm 依赖或 CDN 脚本。
- 严格采用**方案 B（彻底重构）**：运行时 TypeScript 类型、Zod Schema、API 契约、工作区状态、实验记录与 `PromptBundle`（`bundleVersion: "2.0"`）均移除旧 `temperature`、`stage1Temp`、`stage2Temp`、`stage2MultiTargets` 字段；存量 SQLite 数据仅在 `schema_migrations` v2 迁移中一次性原地转换。
- 严格采用**严格白名单**：主页模型下拉与默认选型只读取各渠道 `customModels`，绝不混入或回退到 `remoteModels`；抽屉批量添加筛选结果上限常量固定为 `BULK_ADD_REMOTE_CAP = 30`。
- 调用参数遵循**留空不传**：7 项参数均可选，`undefined` 一律不写入上游 `/chat/completions` 请求体；新建阶段/槽位默认参数为 `DEFAULT_MODEL_PARAMS = { temperature: 0.2 }`（`DEFAULT_TEMPERATURE = 0.2`），Stage 2 并行槽位上限为 `STAGE2_MAX_PARALLEL_MODELS = 4`。
- 严格保留全站 12 处 `data-tour` 锚点、`tests/onboarding-tour.test.ts` 契约以及 `src/components/editor/code-editor.tsx` 中 `buildEditorTheme(isDark, readOnly)` 的签名与行为契约。
- Vitest 运行在 Node 环境（`environment: "node"`），`src/lib/*.ts` 与 `src/lib/editor/*.ts` 不得引入 React 或依赖浏览器全局对象 `window`/`document`。

## Review Focus

1. **留空参数零污染与双降级有界重试**：当 `params` 为 `{}` 或仅设 `topP`（未设 `temperature`）时，`buildChatCompletionPayload` 不得注入默认 `temperature`、`max_tokens`/`max_completion_tokens` 或思考字段；当上游同时拒绝 `response_format` 与 `max_completion_tokens` 时，`callChatCompletion` 单次最多重试 2 次且避免死循环（归属 Task 2 `tests/llm-gateway.test.ts`）。
2. **SQLite v1 → v2 一次性迁移无损与幂等**：对包含旧 `experiment_runs.temperature`、`user_workspace_states`（含 `stage1Temp`/`stage2Temp`/`stage2MultiTargets`）和 `user_branch_drafts.runtime_state_json`（旧缓存结果缺 `params`/`slotId`）的 v1 库重复执行两次 `runMigrations(db)`，全部转换完整且二次调用零报错（归属 Task 3 `tests/shared-infra.test.ts`）。
3. **同模型多槽位并行调用与按 `slotId` 隔离重试**：并行队列包含 2 个相同 `providerId:modelId` 但不同参数的槽位时，`runStage2Batch` 各自下发对应参数并回传独立 `slotId`；单槽重试合并仅替换对应 `slotId` 行而不覆盖同模型其他槽位（归属 Task 1 `tests/model-params.test.ts` 与 Task 2 `tests/llm-gateway.test.ts`）。
4. **严格白名单清空边界与批量添加 30 条护栏**：清空 `customModels` 后即使 `remoteModels` 含 400+ 模型，`getProviderModels` 仍返回 `[]`；筛选结果超过 30 条时拒绝批量添加，1–30 条时保序去重合并（归属 Task 4 `tests/model-whitelist.test.ts`）。
5. **分栏同步滚动异常锚点清洗与边界对齐**：`scroll-sync.ts` 对空锚点退化为比例映射不产出 `NaN`，对乱序或重复行号锚点自动清洗为严格单调序列，首行与末行精确映射到 `0` 与 `previewMaxScroll`（归属 Task 7 `tests/editor-scroll-sync.test.ts`）。

---

## File Structure

| 文件路径 | 操作 | 职责说明 | 归属 Task |
|---|---|---|---|
| `src/lib/constants.ts` | Modify | 新增 `BULK_ADD_REMOTE_CAP = 30` | Task 1 |
| `src/lib/model-params.ts` | Create | `ModelCallParams` 类型、Zod 校验、清洗、摘要格式化、渠道提示、槽位复制/同步/按 `slotId` 合并重试纯函数 | Task 1 |
| `tests/model-params.test.ts` | Create | 7 参数校验、摘要、槽位操作与按 `slotId` 重试合并单测 | Task 1 |
| `src/types/studio.ts` | Modify | 方案 B 重构：导出 `ModelCallParams`、`Stage2RunSlot` 及新 Stage 1/2 请求响应、实验与 `PromptBundle 2.0` 类型 | Task 2 & Task 3 |
| `src/lib/server/llm-gateway.ts` | Modify | 新增 `buildChatCompletionPayload` 6 家协议映射、`max_completion_tokens` 降级重试与按槽 `runStage2Batch` | Task 2 |
| `src/app/api/run/stage1/route.ts` | Modify | 改收 `params` 并在响应返回 `params` | Task 2 |
| `src/app/api/run/stage2/route.ts` | Modify | 改收 `slots` 并透传给 `runStage2Batch` | Task 2 |
| `tests/llm-gateway.test.ts` | Modify | 覆盖 6 家协议映射、留空不传、双降级上限与同模型多槽位并发测试 | Task 2 |
| `src/shared/sqlite-db.ts` | Modify | 新增 `schema_migrations` v2 迁移（`experiment_runs.params_json`、`user_workspace_states`、`user_branch_drafts`） | Task 3 |
| `src/lib/server/experiment-repository.ts` | Modify | 读写 `params_json`、CSV 增加「调用参数」列、`PromptBundle` 升级为 `2.0` | Task 3 |
| `src/modules/workspace-sync/domain/models.ts` | Modify | `GlobalWorkspaceStatePayload` 改为 `stage1Params`/`stage2SingleParams`/`stage2ParallelSlots` | Task 3 |
| `src/modules/version-control/domain/models.ts` | Modify | `CachedStage1RunView` 与 `CachedStage2RunView` 增加 `params` / `slotId` | Task 3 |
| `tests/shared-infra.test.ts` | Modify | 新增 v1 → v2 迁移无损转换与幂等性测试 | Task 3 |
| `tests/experiment-repository.test.ts` | Modify | 适配 `params` 存储、CSV 调用参数列与 `PromptBundle 2.0` 断言 | Task 3 |
| `tests/workspace-sync.test.ts`, `tests/api-collab-routes.test.ts`, `tests/workspace-integration.test.ts` | Modify | 适配新工作区载荷与实验保存契约 | Task 3 |
| `src/components/studio/types.ts` | Modify | `getProviderModels` 改为严格白名单，补充批量添加校验纯函数与带 `slotId`/`params` 的视图类型 | Task 4 |
| `src/components/studio/model-selector.tsx` | Modify | `SingleModelSelect` 移除 `remoteModels` 依赖并更新空态提示，移除旧 `MultiModelPopover` | Task 4 |
| `src/components/studio/provider-config-sheet.tsx` | Modify | 抽屉新增「清空已选」与受 30 条上限保护的「添加筛选结果」快捷操作 | Task 4 |
| `tests/model-whitelist.test.ts` | Create | 严格白名单过滤、清空不回退远端、批量添加 30 条边界测试 | Task 4 |
| `src/components/studio/model-params-popover.tsx` | Create | Stage 1、Stage 2 单模型与并行各槽位共用的 7 参数弹层组件 | Task 5 |
| `src/components/studio/stage2-parallel-slots-bar.tsx` | Create | 1–4 组并行运行槽位条（选模型、独立调参、复制、一键同步、移除） | Task 5 |
| `src/components/studio/stage1-panel.tsx` | Modify | 接入 `ModelParamsPopover`、纯白名单 `SingleModelSelect` 与结果参数摘要 | Task 5 |
| `src/components/studio/stage2-panel.tsx` | Modify | 接入 `ModelParamsPopover`、`Stage2ParallelSlotsBar`、按 `slotId` 渲染/重试与参数摘要展示 | Task 5 |
| `src/components/studio/comparison-panel.tsx` | Modify | 表格视图与卡片视图展示 `formatModelParamsSummary(run.params)` | Task 5 |
| `src/components/studio/studio-workspace.tsx` | Modify | 切换为 `stage1Params`/`stage2SingleParams`/`stage2ParallelSlots` 状态、白名单选型校正与按槽重试 | Task 5 |
| `src/lib/help-topics.ts` | Modify | 更新 `providers-config`、`stage1-params`、`stage2-controls` 帮助说明 | Task 5 |
| `src/lib/editor/markdown-formatter.ts` | Modify | `MarkdownToolbarCommand` 新增 `"h1"` 及一级标题前缀切替 | Task 6 |
| `src/components/editor/editor-toolbar.tsx` | Modify | 工具栏首位补齐 `Heading1` 按钮 | Task 6 |
| `src/components/editor/code-editor.tsx` | Modify | 新增 `fillHeight` 容器自适应填满模式（桌面端贴合父级高度，窄屏保底高度） | Task 6 |
| `src/components/editor/markdown-preview.tsx` | Modify | 支持 `fillHeight` 撑满容器 | Task 6 |
| `src/components/studio/prompt-editor-card.tsx` | Modify | `System Prompt` 改为 `toolbarMode="full"` | Task 6 |
| `src/components/studio/stage1-panel.tsx`, `src/components/studio/stage2-panel.tsx` | Modify | 双栏右侧采用桌面端 `lg:relative` + `lg:absolute lg:inset-y-0` 与 `fillHeight` 消除下方留白 | Task 6 |
| `tests/editor-markdown-formatter.test.ts`, `tests/editor-integration-contract.test.ts` | Modify | 新增 `h1` 测试并更新契约断言（System Prompt 完整工具栏、`fillHeight` 与 `data-tour` 校验） | Task 6 |
| `src/lib/editor/scroll-sync.ts` | Create | 行号锚点清洗、源行→预览偏移与预览偏移→源行双向分段线性插值纯函数 | Task 7 |
| `src/components/editor/markdown-preview.tsx` | Modify | 块级组件注入 `data-source-line`，暴露 `scrollContainerRef` 与 `onScroll` | Task 7 |
| `src/components/editor/code-editor.tsx` | Modify | 分栏模式（内联与全屏）绑定双向同步滚动、方向锁防抖与切入分栏初始化对齐 | Task 7 |
| `tests/editor-scroll-sync.test.ts` | Create | 锚点清洗、双向插值、空锚点退化与首尾边界单测 | Task 7 |

---

### Task 1: 统一模型参数模块、常量与槽位纯逻辑助手

**Files:**
- Modify: `src/lib/constants.ts:1-15`
- Create: `src/lib/model-params.ts`
- Test: `tests/model-params.test.ts`

**Interfaces:**
- Consumes: `DEFAULT_TEMPERATURE`, `STAGE2_MAX_PARALLEL_MODELS` from `@/lib/constants`; type-only `ProviderId`, `ModelTarget` from `@/types/studio`.
- Produces (from `src/lib/constants.ts`): `export const BULK_ADD_REMOTE_CAP = 30;`
- Produces (from `src/lib/model-params.ts`):
  - `export const REASONING_EFFORT_VALUES = ["off", "minimal", "low", "medium", "high"] as const;`
  - `export type ReasoningEffort = (typeof REASONING_EFFORT_VALUES)[number];`
  - `export interface ModelCallParams { temperature?: number; reasoningEffort?: ReasoningEffort; topP?: number; maxTokens?: number; presencePenalty?: number; frequencyPenalty?: number; seed?: number; }`
  - `export const DEFAULT_MODEL_PARAMS: ModelCallParams` (`{ temperature: 0.2 }`)
  - `export const ModelCallParamsSchema` (Zod schema validating ranges in Spec Table 2)
  - `export function sanitizeModelParams(raw?: Partial<ModelCallParams> | null): ModelCallParams`
  - `export function formatModelParamsSummary(params?: ModelCallParams | null): string`
  - `export function countAdvancedModelParams(params?: ModelCallParams | null): number`
  - `export function areModelParamsEqual(a?: ModelCallParams | null, b?: ModelCallParams | null): boolean`
  - `export function getProviderParamHint(providerId?: ProviderId): string`
  - `export function generateSlotId(): string`
  - `export function duplicateStage2Slot<T extends { slotId: string; params: ModelCallParams }>(slots: T[], slotId: string, maxSlots?: number): T[]`
  - `export function syncParamsToAllSlots<T extends { params: ModelCallParams }>(slots: T[], sourceParams: ModelCallParams): T[]`
  - `export function mergeStage2RetryRunsBySlotId<T extends { slotId: string }>(existing: T[], retried: T[]): T[]`

- [ ] **Step 1: Write failing unit tests in `tests/model-params.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { BULK_ADD_REMOTE_CAP } from "@/lib/constants";
import {
  DEFAULT_MODEL_PARAMS,
  ModelCallParamsSchema,
  areModelParamsEqual,
  countAdvancedModelParams,
  duplicateStage2Slot,
  formatModelParamsSummary,
  getProviderParamHint,
  mergeStage2RetryRunsBySlotId,
  sanitizeModelParams,
  syncParamsToAllSlots,
} from "@/lib/model-params";

describe("model-params pure helpers", () => {
  it("validates 7 parameter boundaries and rejects out-of-range values", () => {
    expect(BULK_ADD_REMOTE_CAP).toBe(30);
    expect(DEFAULT_MODEL_PARAMS).toEqual({ temperature: 0.2 });

    expect(ModelCallParamsSchema.safeParse({}).success).toBe(true);
    expect(
      ModelCallParamsSchema.safeParse({
        temperature: 2,
        reasoningEffort: "high",
        topP: 0.95,
        maxTokens: 4096,
        presencePenalty: -2,
        frequencyPenalty: 2,
        seed: 42,
      }).success,
    ).toBe(true);

    expect(ModelCallParamsSchema.safeParse({ temperature: 2.1 }).success).toBe(false);
    expect(ModelCallParamsSchema.safeParse({ topP: 1.1 }).success).toBe(false);
    expect(ModelCallParamsSchema.safeParse({ maxTokens: 0 }).success).toBe(false);
    expect(ModelCallParamsSchema.safeParse({ maxTokens: 131073 }).success).toBe(false);
    expect(ModelCallParamsSchema.safeParse({ presencePenalty: -2.1 }).success).toBe(false);
    expect(ModelCallParamsSchema.safeParse({ seed: -1 }).success).toBe(false);
    expect(ModelCallParamsSchema.safeParse({ reasoningEffort: "ultra" }).success).toBe(false);
  });

  it("sanitizes undefined/NaN values and formats compact summaries", () => {
    expect(sanitizeModelParams({ temperature: Number.NaN, topP: undefined })).toEqual({});
    expect(formatModelParamsSummary({})).toBe("默认参数");
    expect(formatModelParamsSummary({ temperature: 0.2 })).toBe("T=0.2");
    expect(formatModelParamsSummary({ temperature: 0.2, reasoningEffort: "high" })).toBe(
      "T=0.2 · 思考:high",
    );
    expect(formatModelParamsSummary({ reasoningEffort: "off" })).toBe("思考:关闭");
    expect(
      formatModelParamsSummary({
        temperature: 0.2,
        reasoningEffort: "medium",
        topP: 0.9,
        maxTokens: 4096,
      }),
    ).toBe("T=0.2 · 思考:medium · +2项");
    expect(countAdvancedModelParams({ temperature: 0.2, topP: 0.9, seed: 7 })).toBe(2);
    expect(areModelParamsEqual({ temperature: 0.2 }, { temperature: 0.2, topP: undefined })).toBe(true);
    expect(getProviderParamHint("openrouter").length).toBeGreaterThan(0);
    expect(getProviderParamHint("gemini").length).toBeGreaterThan(0);
  });

  it("duplicates slots up to cap, syncs params across all slots, and merges retries strictly by slotId (Review Focus #3)", () => {
    const initial = [
      { slotId: "slot_a", providerId: "qwen", modelId: "qwen-max", params: { temperature: 0.2 } },
      { slotId: "slot_b", providerId: "qwen", modelId: "qwen-max", params: { temperature: 0.8 } },
    ];
    const duped = duplicateStage2Slot(initial, "slot_a", 4);
    expect(duped).toHaveLength(3);
    expect(duped[2].slotId).not.toBe("slot_a");
    expect(duped[2].modelId).toBe("qwen-max");
    expect(duped[2].params).toEqual({ temperature: 0.2 });
    expect(duped[2].params).not.toBe(initial[0].params);

    const capped = duplicateStage2Slot(
      [...duped, { slotId: "slot_d", providerId: "qwen", modelId: "qwen-max", params: {} }],
      "slot_a",
      4,
    );
    expect(capped).toHaveLength(4);

    const synced = syncParamsToAllSlots(initial, { temperature: 0.5, reasoningEffort: "low" });
    expect(synced.every((s) => areModelParamsEqual(s.params, { temperature: 0.5, reasoningEffort: "low" }))).toBe(true);

    const existingRuns = [
      { slotId: "slot_a", modelId: "qwen-max", ok: true },
      { slotId: "slot_b", modelId: "qwen-max", ok: false },
    ];
    const merged = mergeStage2RetryRunsBySlotId(existingRuns, [
      { slotId: "slot_b", modelId: "qwen-max", ok: true },
    ]);
    expect(merged).toEqual([
      { slotId: "slot_a", modelId: "qwen-max", ok: true },
      { slotId: "slot_b", modelId: "qwen-max", ok: true },
    ]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/model-params.test.ts`
Expected: FAIL because `@/lib/model-params` and `BULK_ADD_REMOTE_CAP` do not exist yet.

- [ ] **Step 3: Implement `BULK_ADD_REMOTE_CAP` in `src/lib/constants.ts` and pure module `src/lib/model-params.ts`**

- In `src/lib/constants.ts`, add `export const BULK_ADD_REMOTE_CAP = 30;`.
- In `src/lib/model-params.ts`, implement all exported constants, types, Zod schema (`ModelCallParamsSchema`), and functions listed in Interfaces (using only `zod`, `@/lib/constants`, and type-only `ProviderId` from `@/types/studio` to avoid runtime cycles).
- `formatModelParamsSummary` rules: collect formatted parts in priority order (`temperature` → `T=${trimTrailingZero(v)}`, `reasoningEffort` → `思考:${v === "off" ? "关闭" : v}`, `topP` → `top_p=${v}`, `maxTokens` → `max=${v}`, `presencePenalty` → `pres=${v}`, `frequencyPenalty` → `freq=${v}`, `seed` → `seed=${v}`); if 0 parts return `"默认参数"`; if ≤ 2 parts join with `" · "`; if > 2 parts return `${parts[0]} · ${parts[1]} · +${parts.length - 2}项`.
- `mergeStage2RetryRunsBySlotId`: preserve original order by replacing matching `slotId` in place and appending any unseen `slotId` at the end.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/model-params.test.ts`
Expected: PASS (all assertions green).

- [ ] **Step 5: Commit**

```bash
git add src/lib/constants.ts src/lib/model-params.ts tests/model-params.test.ts
git commit -m "feat(params): add unified 7-param model, validation, summary, and slot helpers"
```

---

### Task 2: 6 家云服务网关协议适配与 Stage 1/2 运行接口重构

**Files:**
- Modify: `src/types/studio.ts:55-155, 255-325`
- Modify: `src/lib/server/llm-gateway.ts:1-20, 220-365, 470-560`
- Modify: `src/app/api/run/stage1/route.ts:1-77`
- Modify: `src/app/api/run/stage2/route.ts:1-55`
- Test: `tests/llm-gateway.test.ts`

**Interfaces:**
- Consumes: `ModelCallParams`, `ModelCallParamsSchema`, `sanitizeModelParams` from `@/lib/model-params`.
- Produces (from `src/types/studio.ts`):
  - Re-exports `ModelCallParams`, `ReasoningEffort`, `ModelCallParamsSchema`, `REASONING_EFFORT_VALUES`
  - `export interface Stage2RunSlot { slotId: string; providerId: ProviderId; modelId: string; params: ModelCallParams; }`
  - `export const Stage2RunSlotSchema`
  - `Stage1RunSuccess` (+ `params: ModelCallParams`)
  - `Stage2SingleModelSuccess` (+ `slotId: string; params: ModelCallParams`)
  - `Stage2SingleModelFailure` (+ `slotId: string; params: ModelCallParams`)
  - `Stage1RunRequestSchema` (`inputs`, `target`, `params: ModelCallParamsSchema.optional()`, `userCredentials`)
  - `Stage2RunRequestSchema` (`inputs`, `slots: z.array(Stage2RunSlotSchema).min(1).max(4)`, `userCredentials`)
- Produces (from `src/lib/server/llm-gateway.ts`):
  - `export function buildChatCompletionPayload(options: { providerId: ProviderId; modelId: string; systemPrompt: string; userPrompt: string; params?: ModelCallParams; includeResponseFormat: boolean; maxTokensKey?: "max_tokens" | "max_completion_tokens"; }): Record<string, unknown>`
  - `export async function callChatCompletion(options: { providerId: ProviderId; modelId: string; systemPrompt: string; userPrompt: string; params?: ModelCallParams; credentials: ResolvedCredentials; fetchImpl?: typeof fetch; }): Promise<ChatCompletionResult>`
  - `export async function runStage2Batch(options: { inputs: Stage2Inputs; slots: Stage2RunSlot[]; userCredentials?: Record<string, UserProviderCredentialInput | undefined>; env?: Record<string, string | undefined>; fetchImpl?: typeof fetch; }): Promise<{ inputHash: string; renderedPrompt: RenderedPrompt; runs: Stage2SingleModelRunResult[]; }>`

- [ ] **Step 1: Update & expand `tests/llm-gateway.test.ts` with failing tests for 6-provider mapping, unset-omission, dual fallback retry cap, and same-model multi-slot parallel execution**

Add tests covering:
1. `buildChatCompletionPayload` omits ALL optional keys when `params` is `{}` or only `{ topP: 0.9 }` (specifically verifying `temperature` is NOT injected as `0.2`, Review Focus #1).
2. `buildChatCompletionPayload` exact mapping for all 6 providers (`openrouter`, `openai`, `deepseek`, `qwen`, `doubao`, `gemini`) for `maxTokens`, `reasoningEffort: "off"`, and `reasoningEffort: "high"` per Spec Table 3.
3. `callChatCompletion` on `openai` sends `max_completion_tokens`; when upstream returns 400 rejecting `response_format` AND on retry returns 400 rejecting `max_completion_tokens`, it retries with `max_tokens` (max 2 retries total, 3 attempts total; never loops infinitely if 400 persists, Review Focus #1).
4. `callChatCompletion` does NOT swallow upstream 400 errors caused by explicit user parameters (e.g., Gemini rejecting `reasoning_effort: "none"` or `frequency_penalty`) and throws `GatewayError("UPSTREAM_ERROR")` with sanitized detail.
5. `runStage2Batch` runs 2 slots targeting the SAME `providerId:modelId` with different `params` (`{ temperature: 0.2 }` vs `{ temperature: 0.8, reasoningEffort: "high" }`), verifies each upstream call received its slot's own payload, and verifies returned `runs` preserve distinct `slotId` and `params` (Review Focus #3). Update existing `callChatCompletion` / `runStage2Batch` test call sites to pass `params` / `slots`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/llm-gateway.test.ts`
Expected: FAIL (`buildChatCompletionPayload` not exported and old signatures mismatch).

- [ ] **Step 3: Implement run schemas in `src/types/studio.ts`, 6-provider protocol adapter in `src/lib/server/llm-gateway.ts`, and update Stage 1/2 API routes**

- Update `src/types/studio.ts` with `Stage2RunSlot`, `Stage2RunSlotSchema`, updated `Stage1RunSuccess`, `Stage2SingleModelSuccess`, `Stage2SingleModelFailure`, `Stage1RunRequestSchema`, `Stage2RunRequestSchema`.
- In `src/lib/server/llm-gateway.ts`:
  - Implement `buildChatCompletionPayload` following Spec Table 3 exactly (`sanitizeModelParams` first; only write defined keys; `openai` defaults `maxTokensKey` to `"max_completion_tokens"`, others to `"max_tokens"`).
  - In `callChatCompletion`, manage compatibility fallback flags `includeResponseFormat = true` and `maxTokensKey = providerId === "openai" ? "max_completion_tokens" : "max_tokens"` with a loop capped at `retries < 2`:
    - If 400 and `includeResponseFormat` and `/response_format|json_object/i.test(text)`: set `includeResponseFormat = false`, retry.
    - Else if 400 and `params.maxTokens !== undefined` and `maxTokensKey === "max_completion_tokens"` and `/max_completion_tokens/i.test(text)`: set `maxTokensKey = "max_tokens"`, retry.
    - Else if 400 and `params.maxTokens !== undefined` and `maxTokensKey === "max_tokens"` and `/max_completion_tokens/i.test(text)`: set `maxTokensKey = "max_completion_tokens"`, retry.
    - Else stop retrying and throw `GatewayError("UPSTREAM_ERROR", ...)`.
  - In `runStage2Batch`, iterate `slots`, sanitize `slot.params`, call `callChatCompletion({ ..., params: sanitizedParams })`, and return `{ slotId: slot.slotId, params: sanitizedParams, ... }` on both success and failure items.
- Update `src/app/api/run/stage1/route.ts` to read `params = {}` (`sanitizeModelParams(parsedReq.data.params)`), pass `params` to `callChatCompletion`, and include `params` in the JSON response.
- Update `src/app/api/run/stage2/route.ts` to read `slots` and pass `slots` to `runStage2Batch`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/llm-gateway.test.ts`
Expected: PASS (all tests in `llm-gateway.test.ts` green).

- [ ] **Step 5: Commit**

```bash
git add src/types/studio.ts src/lib/server/llm-gateway.ts src/app/api/run/stage1/route.ts src/app/api/run/stage2/route.ts tests/llm-gateway.test.ts
git commit -m "feat(gateway): support 7 model params, 6-provider reasoning mapping, and Stage 2 slots"
```

---

### Task 3: 方案 B 持久化彻底重构与 SQLite Schema v2 一次性迁移

**Files:**
- Modify: `src/types/studio.ts:175-240, 320-360`
- Modify: `src/shared/sqlite-db.ts:212-460`
- Modify: `src/lib/server/experiment-repository.ts:25-45, 100-165, 345-395, 510-599`
- Modify: `src/modules/workspace-sync/domain/models.ts:40-106`
- Modify: `src/modules/version-control/domain/models.ts:45-76`
- Test: `tests/shared-infra.test.ts`, `tests/experiment-repository.test.ts`, `tests/workspace-sync.test.ts`, `tests/api-collab-routes.test.ts`, `tests/workspace-integration.test.ts`

**Interfaces:**
- Consumes: `DEFAULT_MODEL_PARAMS`, `ModelCallParams`, `ModelCallParamsSchema`, `formatModelParamsSummary`, `sanitizeModelParams` from `@/lib/model-params`; `Stage2RunSlot` from `@/types/studio`.
- Produces:
  - `ExperimentRun.params: ModelCallParams` (no `temperature`)
  - `PromptBundle.bundleVersion: "2.0"` and `PromptBundle.runs[i].params: ModelCallParams`
  - `SaveExperimentRequestSchema` run item `{ ..., params: ModelCallParamsSchema }`
  - `GlobalWorkspaceStatePayload` with `stage1Params: ModelCallParams`, `stage2SingleParams: ModelCallParams`, `stage2ParallelSlots: Stage2RunSlot[]` (no `stage1Temp`, `stage2Temp`, `stage2MultiTargets`)
  - `CachedStage1RunView` (+ `params: ModelCallParams`) and `CachedStage2RunView` (+ `slotId: string; params: ModelCallParams`)
  - `runMigrations(db)` applying `schema_migrations` v2 idempotently

- [ ] **Step 1: Add v1 → v2 migration test in `tests/shared-infra.test.ts` and update repository/workspace/collab test assertions to fail first**

- In `tests/shared-infra.test.ts`, add a test that constructs a v1 SQLite database (with `schema_migrations` version 1, `experiment_runs` having `temperature = 0.35`, `user_workspace_states` having `stage1Temp: 0.4, stage2Temp: 0.6, stage2MultiTargets: [{ providerId: "openai", modelId: "gpt-4.1" }]`, and `user_branch_drafts.runtime_state_json` containing legacy `stage1Result` / `stage2Runs` lacking `params` and `slotId`), invokes `runMigrations(db)` TWICE, and asserts:
  - `schema_migrations` contains `2`;
  - `experiment_runs` no longer has `temperature` column, has `params_json`, and the migrated row parses to `{ temperature: 0.35 }`;
  - `user_workspace_states.state_json` has `stage1Params: { temperature: 0.4 }`, `stage2SingleParams: { temperature: 0.6 }`, `stage2ParallelSlots: [{ slotId: expect.any(String), providerId: "openai", modelId: "gpt-4.1", params: { temperature: 0.6 } }]`, and NO `stage1Temp`/`stage2Temp`/`stage2MultiTargets`;
  - `user_branch_drafts.runtime_state_json` cached runs now have `params: {}` and non-empty `slotId` (Review Focus #2).
- Update `tests/experiment-repository.test.ts` to save `params: { temperature: 0.2, reasoningEffort: "high" }`, assert CSV header includes `Stage 2 模型,调用参数,Stage 1 模型` and row includes `T=0.2 · 思考:high`, and assert `bundle.bundleVersion === "2.0"` with `bundle.runs[0].params`.
- Update `tests/workspace-sync.test.ts`, `tests/api-collab-routes.test.ts`, and `tests/workspace-integration.test.ts` to use `stage1Params` / `stage2SingleParams` / `stage2ParallelSlots` instead of `stage1Temp` / `stage2Temp` / `stage2MultiTargets`.

- [ ] **Step 2: Run affected tests to verify they fail**

Run: `pnpm vitest run tests/shared-infra.test.ts tests/experiment-repository.test.ts tests/workspace-sync.test.ts tests/api-collab-routes.test.ts tests/workspace-integration.test.ts`
Expected: FAIL because v2 migration and schema refactor are not implemented yet.

- [ ] **Step 3: Implement Schema v2 migration and repository/domain refactors**

- Update `src/types/studio.ts`: replace `temperature` with `params: ModelCallParams` in `ExperimentRun`, `PromptBundle` (`bundleVersion: "2.0"`), and `SaveExperimentRequestSchema`.
- Update `src/shared/sqlite-db.ts`:
  - Add `if (!applied.has(2))` block inside `runMigrations(db)` running in a single write transaction (`PRAGMA foreign_keys = OFF` outside transaction around table rebuild, restored in `finally`, mirroring existing `migrateLegacyExperimentsIfNeeded` pattern):
    1. Inspect `PRAGMA table_info(experiment_runs)`: if `params_json` column does not exist, create `experiment_runs_v2` with `params_json TEXT NOT NULL` (without `temperature`), copy rows using `json_object('temperature', temperature)`, swap table and recreate `idx_runs_group_created`.
    2. Read all rows from `user_workspace_states`; for each row whose parsed `state_json` contains any of `stage1Temp`, `stage2Temp`, `stage2MultiTargets` or lacks `stage1Params`/`stage2SingleParams`/`stage2ParallelSlots`, transform in place and delete old keys, then `UPDATE`.
    3. Read all rows from `user_branch_drafts` where `runtime_state_json IS NOT NULL`; backfill `params: {}` on `stage1Result` and `slotId` / `params: {}` on each item of `stage2Runs` when missing, then `UPDATE`.
    4. Insert `version = 2` into `schema_migrations`.
- Update `src/lib/server/experiment-repository.ts`:
  - Replace `temperature` with `params: ModelCallParams` in `SaveRunItemInput`, `RawRunRow` (`params_json: string`), `mapRunRow`, `saveRuns` SQL INSERT (`params_json`), and `buildPromptBundle` (`bundleVersion: "2.0"`, `params: r.params`).
  - In `formatComparisonCsv`, insert `"调用参数"` column immediately after `"Stage 2 模型"` with cell value `formatModelParamsSummary(run.params)`.
- Update `src/modules/workspace-sync/domain/models.ts`: replace `stage1Temp`/`stage2Temp`/`stage2MultiTargets` with `stage1Params`/`stage2SingleParams`/`stage2ParallelSlots` (defaults `{ ...DEFAULT_MODEL_PARAMS }`, `{ ...DEFAULT_MODEL_PARAMS }`, `[]`).
- Update `src/modules/version-control/domain/models.ts`: add `params: ModelCallParams` to `CachedStage1RunView` and `slotId: string; params: ModelCallParams` to both branches of `CachedStage2RunView`.

- [ ] **Step 4: Run persistence & collab tests to verify they pass**

Run: `pnpm vitest run tests/shared-infra.test.ts tests/experiment-repository.test.ts tests/workspace-sync.test.ts tests/api-collab-routes.test.ts tests/workspace-integration.test.ts`
Expected: PASS (all 5 suites green).

- [ ] **Step 5: Commit**

```bash
git add src/types/studio.ts src/shared/sqlite-db.ts src/lib/server/experiment-repository.ts src/modules/workspace-sync/domain/models.ts src/modules/version-control/domain/models.ts tests/shared-infra.test.ts tests/experiment-repository.test.ts tests/workspace-sync.test.ts tests/api-collab-routes.test.ts tests/workspace-integration.test.ts
git commit -m "feat(storage): refactor schema to ModelCallParams and add idempotent SQLite v2 migration"
```

---

### Task 4: 模型严格白名单与配置抽屉批量操作

**Files:**
- Modify: `src/components/studio/types.ts:80-155`
- Modify: `src/components/studio/model-selector.tsx:1-433`
- Modify: `src/components/studio/provider-config-sheet.tsx:245-315, 515-660`
- Test: `tests/model-whitelist.test.ts`

**Interfaces:**
- Consumes: `BULK_ADD_REMOTE_CAP` from `@/lib/constants`; `ModelCallParams` from `@/types/studio`.
- Produces (from `src/components/studio/types.ts`):
  - `export function getProviderModels(provider: ProviderPublicInfo, overrides: ProviderUserOverridesMap): string[]` (strict whitelist only; no `remoteModels` param)
  - `export function evaluateBulkAddRemoteModels(filteredRemote: string[], currentCustomModels: string[], cap?: number): { allowed: boolean; addable: string[]; disabledReason?: string }`
  - `export function mergeBulkAddRemoteModels(currentCustomModels: string[], filteredRemote: string[], cap?: number): string[]`
  - `Stage1RunView` (+ `params: ModelCallParams`)
  - `Stage2RunSuccessView` & `Stage2RunFailureView` (+ `slotId: string; params: ModelCallParams`)
- Produces (from `src/components/studio/model-selector.tsx`):
  - `SingleModelSelect` without `remoteModels` prop, optional `compact?: boolean` & `onOpenProviders?: () => void` for slot bar / empty CTA; old `MultiModelPopover` removed.

- [ ] **Step 1: Write failing unit tests in `tests/model-whitelist.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import {
  evaluateBulkAddRemoteModels,
  getProviderModels,
  mergeBulkAddRemoteModels,
} from "@/components/studio/types";
import type { ProviderPublicInfo } from "@/types/studio";

const openrouter: ProviderPublicInfo = {
  id: "openrouter",
  name: "OpenRouter",
  hasDefaultKey: true,
  defaultBaseUrl: "https://openrouter.ai/api/v1",
};

describe("strict model whitelist and drawer bulk-add helpers (Review Focus #4)", () => {
  it("returns ONLY customModels (trimmed & deduped) and returns empty array when customModels is cleared", () => {
    expect(getProviderModels(openrouter, {})).toEqual([]);
    expect(getProviderModels(openrouter, { openrouter: { customModels: [] } })).toEqual([]);
    expect(
      getProviderModels(openrouter, {
        openrouter: { customModels: [" openai/gpt-4.1 ", "anthropic/claude-sonnet-4", "openai/gpt-4.1", ""] },
      }),
    ).toEqual(["openai/gpt-4.1", "anthropic/claude-sonnet-4"]);
  });

  it("blocks bulk add when filtered list is empty or exceeds 30, and merges addable models in order otherwise", () => {
    const tooMany = Array.from({ length: 31 }, (_, i) => `model-${i}`);
    expect(evaluateBulkAddRemoteModels([], []).allowed).toBe(false);
    const over = evaluateBulkAddRemoteModels(tooMany, []);
    expect(over.allowed).toBe(false);
    expect(over.disabledReason).toContain("30");

    const ok = evaluateBulkAddRemoteModels(["m1", "m2", "m3"], ["m2"]);
    expect(ok.allowed).toBe(true);
    expect(ok.addable).toEqual(["m1", "m3"]);
    expect(mergeBulkAddRemoteModels(["m2"], ["m1", "m2", "m3"])).toEqual(["m2", "m1", "m3"]);
    expect(mergeBulkAddRemoteModels(["m1"], tooMany)).toEqual(["m1"]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/model-whitelist.test.ts`
Expected: FAIL (`evaluateBulkAddRemoteModels` / `mergeBulkAddRemoteModels` not exported).

- [ ] **Step 3: Implement strict whitelist helpers, update `SingleModelSelect`, and add drawer quick actions**

- In `src/components/studio/types.ts`:
  - Update `getProviderModels(provider, overrides)` to read ONLY `overrides[provider.id]?.customModels ?? []`.
  - Add `evaluateBulkAddRemoteModels` and `mergeBulkAddRemoteModels` using `BULK_ADD_REMOTE_CAP = 30`.
  - Update `Stage1RunView`, `Stage2RunSuccessView`, `Stage2RunFailureView` to include `params` (and `slotId` for Stage 2).
- In `src/components/studio/model-selector.tsx`:
  - Remove `remoteModels` prop from `SingleModelSelect`, remove `MultiModelPopover`, add optional `compact?: boolean` (for Stage 2 slot cards) and `onOpenProviders?: () => void`.
  - Update empty state text to `暂无已选模型，请在右上角「模型与 Key」勾选或添加模型` (with optional quick button when `onOpenProviders` is provided).
- In `src/components/studio/provider-config-sheet.tsx`:
  - Add `clearCustomModels(provider)` handler and render 「清空已选」 button beside 「已添加 N」 badge when `cfg.customModels.length > 0`.
  - Add `bulkAddFilteredRemote(provider, filteredRemote)` handler using `evaluateBulkAddRemoteModels` / `mergeBulkAddRemoteModels` and render 「添加筛选结果」 button in the remote filter header bar, disabled with `title={bulkState.disabledReason}` when `!bulkState.allowed`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/model-whitelist.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/studio/types.ts src/components/studio/model-selector.tsx src/components/studio/provider-config-sheet.tsx tests/model-whitelist.test.ts
git commit -m "feat(models): enforce strict whitelist in model selector and add drawer bulk actions"
```

---

### Task 5: 共用调参弹层、Stage 2 多槽位并行条与全工作台接线

**Files:**
- Create: `src/components/studio/model-params-popover.tsx`
- Create: `src/components/studio/stage2-parallel-slots-bar.tsx`
- Modify: `src/components/studio/stage1-panel.tsx:45-225, 475-540`
- Modify: `src/components/studio/stage2-panel.tsx:70-390, 800-1035`
- Modify: `src/components/studio/comparison-panel.tsx:315-335, 460-480`
- Modify: `src/components/studio/studio-workspace.tsx` (state, bootstrap hydration, outbox payload, whitelist reconciliation, Stage 1/2 run & retry, save comparison, JSX props)
- Modify: `src/lib/help-topics.ts:51-110`

**Interfaces:**
- Consumes: `ModelCallParams`, `DEFAULT_MODEL_PARAMS`, `REASONING_EFFORT_VALUES`, `formatModelParamsSummary`, `countAdvancedModelParams`, `getProviderParamHint`, `sanitizeModelParams`, `generateSlotId`, `duplicateStage2Slot`, `syncParamsToAllSlots`, `mergeStage2RetryRunsBySlotId` from `@/lib/model-params`; `getProviderModels` from `@/components/studio/types`; `SingleModelSelect` from `@/components/studio/model-selector`.
- Produces:
  - `ModelParamsPopover({ value, onChange, providerId?, disabled?, compact?, align?, ariaLabel? })`
  - `Stage2ParallelSlotsBar({ slots, onChangeSlots, providers, overrides, disabled?, onOpenProviders? })`

- [ ] **Step 1: Create `src/components/studio/model-params-popover.tsx`**

- Trigger button shows `SlidersHorizontal` icon + `formatModelParamsSummary(value)` (tabular-nums, mono, compact when `compact={true}`).
- Popover body:
  - Common section:
    - `Temperature` (`0`–`2`, step `0.1`, placeholder `跟随模型默认`, plus a small 「留空」 clear button when defined)
    - `推理强度` segmented/select options: `跟随默认` (`undefined`), `关闭` (`off`), `minimal`, `low`, `medium`, `high`, plus 1-line muted hint from `getProviderParamHint(providerId)`.
  - Collapsible 「高级参数」 toggle (shows count badge when `countAdvancedModelParams(value) > 0`; auto-expands if opened with advanced params already set):
    - `Top P` (`0`–`1`, step `0.05`)
    - `Max Tokens` (integer `1`–`131072`)
    - `Presence Penalty` (`-2`–`2`, step `0.1`)
    - `Frequency Penalty` (`-2`–`2`, step `0.1`)
    - `Seed` (integer `0`–`2147483647`)
  - Footer quick reset buttons: 「默认 T=0.2」 (`{ ...DEFAULT_MODEL_PARAMS }`) and 「全部留空」 (`{}`).

- [ ] **Step 2: Create `src/components/studio/stage2-parallel-slots-bar.tsx`**

- Renders a compact responsive strip (`grid gap-2 md:grid-cols-2`) for `slots` (`1`–`4` items).
- Each slot card renders:
  - `#1`..`#4` index badge
  - `<SingleModelSelect compact ... />` bound to that slot's `{ providerId, modelId }`
  - `<ModelParamsPopover compact providerId={slot.providerId} value={slot.params} ... />`
  - Action icon buttons with tooltips: 「复制槽位」 (`duplicateStage2Slot`, disabled at `STAGE2_MAX_PARALLEL_MODELS`), 「同步参数到全部槽位」 (`syncParamsToAllSlots`, shown when `slots.length >= 2`), 「移除槽位」 (disabled when `slots.length <= 1`).

- [ ] **Step 3: Wire `Stage1Panel`, `Stage2Panel`, `ComparisonPanel`, `StudioWorkspace`, and `help-topics.ts`**

- `stage1-panel.tsx`: replace `temperature`/`onChangeTemperature` props with `params: ModelCallParams` / `onChangeParams`, remove `remoteModels` prop, use `<ModelParamsPopover providerId={target?.providerId} ... />`, show `formatModelParamsSummary(runResult.params)` in Stage 1 output table model cell. Preserve `data-tour="stage1-actions"` and `data-tour="stage1-inputs"`.
- `stage2-panel.tsx`: replace `multiTargets`/`temperature` props with `singleParams`, `onChangeSingleParams`, `parallelSlots`, `onChangeParallelSlots`, and `onRetrySlot: (slot: Stage2RunSlot) => void`; remove `remoteModels` prop.
  - In single mode: header renders `<SingleModelSelect>` + `<ModelParamsPopover>`.
  - In parallel mode: header hides single `T=` popover and `MultiModelPopover`, shows slot count badge `并行槽位 N/4` + `[+ 添加槽位]` button (disabled at 4 or when no whitelist model exists); below header renders `<Stage2ParallelSlotsBar>`.
  - In Stage 2 failed cards & success table: key by `slotId`, display `formatModelParamsSummary(run.params)`, and retry invokes `onRetrySlot({ slotId, providerId, modelId, params })`. Preserve `data-tour="stage2-header"` and `data-tour="stage2-bridge"`.
- `comparison-panel.tsx`: replace `T={run.temperature.toFixed(1)}` in table view and add param summary line in cards view using `formatModelParamsSummary(run.params)`.
- `studio-workspace.tsx`:
  - Replace `stage1Temp`, `stage2Temp`, `stage2MultiTargets` state with `stage1Params`, `stage2SingleParams`, `stage2ParallelSlots` across state declarations, `applyBootstrapData`, `buildWorkspaceStatePayload` / autosave deps, and JSX props.
  - Update whitelist reconciliation `useEffect` (no longer depending on `remoteModels`): keep selected targets/slots only if present in `getProviderModels(p, overrides)`; fallback `stage1Target`/`stage2SingleTarget` to `availableTargets[0] ?? null`; prune missing `stage2ParallelSlots` and seed 1 default slot if emptied while `availableTargets[0]` exists.
  - When toggling `stage2ParallelMode` from `false` → `true` and `stage2ParallelSlots.length === 0`, initialize `#1` slot from `stage2SingleTarget ?? availableTargets[0]` with `{ ...stage2SingleParams }`.
  - Update `handleRunStage1` to send `{ inputs: stage1Inputs, target: stage1Target, params: stage1Params }` and store `params: data.params ?? stage1Params` on `Stage1RunView`.
  - Update `executeStage2Slots(slots: Stage2RunSlot[], mergeWithExisting: boolean)` to send `{ inputs: stage2Inputs, slots }`, wrap single-model run as 1 slot with `slotId: "single"`, and merge retries using `mergeStage2RetryRunsBySlotId`.
  - Update `handleSaveComparison` to send each run's own `params: r.params` instead of a shared temperature.
- `src/lib/help-topics.ts`: update `providers-config`, `stage1-params`, and `stage2-controls` bullets to match strict whitelist, 7 parameters, and parallel slots (keeping all 10 `HelpTopicId`s and anchors intact).

- [ ] **Step 4: Run typecheck and full Vitest suite to verify everything compiles and passes**

Run: `pnpm typecheck && pnpm test`
Expected: 0 TypeScript errors and all existing + new test suites PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/studio/model-params-popover.tsx src/components/studio/stage2-parallel-slots-bar.tsx src/components/studio/stage1-panel.tsx src/components/studio/stage2-panel.tsx src/components/studio/comparison-panel.tsx src/components/studio/studio-workspace.tsx src/lib/help-topics.ts
git commit -m "feat(studio): wire shared 7-param popover, Stage 2 parallel slots, and strict whitelist"
```

---

### Task 6: Markdown 工具栏 H1、System Prompt 完整工具栏与双栏等高布局

**Files:**
- Modify: `src/lib/editor/markdown-formatter.ts:4-15, 162-230`
- Modify: `src/components/editor/editor-toolbar.tsx:4-30, 55-75`
- Modify: `src/components/editor/code-editor.tsx:80-100, 430-478, 925-1055, 1070-1230`
- Modify: `src/components/editor/markdown-preview.tsx:16-95`
- Modify: `src/components/studio/prompt-editor-card.tsx:90-120`
- Modify: `src/components/studio/stage1-panel.tsx:244-335`
- Modify: `src/components/studio/stage2-panel.tsx:520-685`
- Test: `tests/editor-markdown-formatter.test.ts`, `tests/editor-integration-contract.test.ts`

**Interfaces:**
- Consumes: existing `CodeEditor`, `EditorToolbar`, `MarkdownPreview`, `applyMarkdownCommand`.
- Produces:
  - `MarkdownToolbarCommand` including `"h1"`
  - `CodeEditorProps.fillHeight?: boolean` (default `false`)
  - `MarkdownPreviewProps.fillHeight?: boolean` (default `false`)

- [ ] **Step 1: Update `tests/editor-markdown-formatter.test.ts` and `tests/editor-integration-contract.test.ts` with failing tests**

- In `tests/editor-markdown-formatter.test.ts`, add assertions testing `"h1"` toggle (`"文档标题"` → `"# 文档标题"` → `"文档标题"`), switching `"## 二级"` → `"# 二级"`, and multi-line `"h1"` prefixing.
- In `tests/editor-integration-contract.test.ts`:
  - Assert `prompt-editor-card.tsx` uses `toolbarMode="full"` for BOTH System Prompt and User Prompt (and no longer passes `toolbarMode="compact"`).
  - Assert `editor-toolbar.tsx` contains `Heading1` and `cmd: "h1"`.
  - Assert `stage1-panel.tsx` and `stage2-panel.tsx` pass `fillHeight` to their right-column context `CodeEditor`s and use `lg:absolute` equal-height right-column containers while preserving `data-tour` anchors and `toolbarMode="compact"` on output schema / thinking process editors.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm vitest run tests/editor-markdown-formatter.test.ts tests/editor-integration-contract.test.ts`
Expected: FAIL on missing `"h1"`, `toolbarMode="full"`, and `fillHeight`.

- [ ] **Step 3: Implement H1 toolbar, System Prompt full toolbar, and `fillHeight` equal-height layout**

- `src/lib/editor/markdown-formatter.ts`: add `"h1"` to `MarkdownToolbarCommand` and handle `command === "h1"` with prefix `"# "` inside `applyLinePrefixCommand` (stripping `^#{1,6}\s+` when switching heading level).
- `src/components/editor/editor-toolbar.tsx`: import `Heading1` from `lucide-react` and prepend `{ cmd: "h1", label: "一级标题", Icon: Heading1 }` to `MARKDOWN_FORMAT_BUTTONS`.
- `src/components/studio/prompt-editor-card.tsx`: change System Prompt `CodeEditor` from `toolbarMode="compact"` to `toolbarMode="full"`.
- `src/components/editor/code-editor.tsx` & `src/components/editor/markdown-preview.tsx`:
  - Add `fillHeight = false` prop.
  - When `fillHeight && !isFullscreen`: wrapper `div` and `EditorSurface` root use `flex min-h-0 flex-1 flex-col`; split/editor body container uses `flex min-h-0 flex-1 flex-col` (or `grid ... min-h-0 flex-1` in split mode); CodeMirror pane uses `min-h-0 flex-1 [&_.cm-editor]:lg:h-full [&_.cm-scroller]:lg:overflow-auto`, passing `height={undefined}` on narrow screens via CSS or `lg:h-full` with `minHeight` fallback so `< lg` never collapses while `>= lg` fills 100% of parent height cleanly without pushing parent taller; `MarkdownPreview` applies `lg:h-full lg:max-h-none flex-1 min-h-0` when `fillHeight` is true.
- `src/components/studio/stage1-panel.tsx` & `src/components/studio/stage2-panel.tsx`:
  - Wrap right column in `<div className="lg:relative lg:border-l lg:border-border/70 lg:pl-5">` containing `<div className="flex flex-col space-y-2.5 lg:absolute lg:inset-y-0 lg:right-0 lg:left-5">`.
  - Give `<Tabs>` `className="flex min-h-0 flex-1 flex-col"`, `<TabsList>` `className="w-full shrink-0 flex-wrap justify-start"`, and each `<TabsContent>` `className="flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden"` (keeping `space-y-2` where action bars exist, with top action bars marked `shrink-0`).
  - Pass `fillHeight` + `className="flex min-h-0 flex-1 flex-col"` to all 4 Stage 1 right-column `CodeEditor`s and all 4 Stage 2 right-column `CodeEditor`s (including `stage1` tab's thinking process editor wrapped in `flex min-h-0 flex-1 flex-col space-y-1.5`).

- [ ] **Step 4: Run tests and typecheck to verify they pass**

Run: `pnpm vitest run tests/editor-markdown-formatter.test.ts tests/editor-integration-contract.test.ts tests/code-editor-theme.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/editor/markdown-formatter.ts src/components/editor/editor-toolbar.tsx src/components/editor/code-editor.tsx src/components/editor/markdown-preview.tsx src/components/studio/prompt-editor-card.tsx src/components/studio/stage1-panel.tsx src/components/studio/stage2-panel.tsx tests/editor-markdown-formatter.test.ts tests/editor-integration-contract.test.ts
git commit -m "feat(editor): add H1 button, enable full System Prompt toolbar, and align equal-height panels"
```

---

### Task 7: Markdown 分栏行号锚点双向同步滚动与全量验证

**Files:**
- Create: `src/lib/editor/scroll-sync.ts`
- Modify: `src/components/editor/markdown-preview.tsx:16-195`
- Modify: `src/components/editor/code-editor.tsx:455-560, 975-1060`
- Test: `tests/editor-scroll-sync.test.ts`

**Interfaces:**
- Consumes: `ReactMarkdown` HAST `node.position.start.line`; CodeMirror `EditorView.scrollDOM` & `lineBlockAtHeight` / `lineBlockAt`.
- Produces (from `src/lib/editor/scroll-sync.ts`):
  - `export interface ScrollAnchor { sourceLine: number; previewTop: number; }`
  - `export function normalizeScrollAnchors(raw: ScrollAnchor[]): ScrollAnchor[]`
  - `export function mapSourceLineToPreviewScrollTop(sourceLine: number, totalLines: number, anchors: ScrollAnchor[], previewMaxScroll: number): number`
  - `export function mapPreviewScrollTopToSourceLine(previewScrollTop: number, previewMaxScroll: number, totalLines: number, anchors: ScrollAnchor[]): number`
- Produces (from `src/components/editor/markdown-preview.tsx`):
  - `MarkdownPreviewProps.scrollContainerRef?: React.Ref<HTMLDivElement>`
  - `MarkdownPreviewProps.onScroll?: React.UIEventHandler<HTMLDivElement>`
  - `data-source-line` attribute rendered on block elements (`h1`–`h4`, `p`, `ul`, `ol`, `blockquote`, `hr`, `pre`, `table` wrapper).

- [ ] **Step 1: Write failing unit tests in `tests/editor-scroll-sync.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import {
  mapPreviewScrollTopToSourceLine,
  mapSourceLineToPreviewScrollTop,
  normalizeScrollAnchors,
  type ScrollAnchor,
} from "@/lib/editor/scroll-sync";

describe("markdown split-view scroll-sync math (Review Focus #5)", () => {
  it("normalizes unsorted, duplicate, and non-monotonic anchors cleanly", () => {
    const cleaned = normalizeScrollAnchors([
      { sourceLine: 10, previewTop: 300 },
      { sourceLine: 1, previewTop: 0 },
      { sourceLine: 5, previewTop: 120 },
      { sourceLine: 5, previewTop: 150 },
      { sourceLine: 8, previewTop: 90 }, // out-of-order top filtered
    ]);
    expect(cleaned).toEqual([
      { sourceLine: 1, previewTop: 0 },
      { sourceLine: 5, previewTop: 120 },
      { sourceLine: 10, previewTop: 300 },
    ]);
  });

  it("interpolates sourceLine <-> previewScrollTop accurately between anchors and at top/bottom bounds", () => {
    const anchors: ScrollAnchor[] = [
      { sourceLine: 1, previewTop: 0 },
      { sourceLine: 10, previewTop: 200 },
      { sourceLine: 20, previewTop: 600 },
    ];
    expect(mapSourceLineToPreviewScrollTop(1, 30, anchors, 1000)).toBe(0);
    expect(mapSourceLineToPreviewScrollTop(5.5, 30, anchors, 1000)).toBeCloseTo(100, 3);
    expect(mapSourceLineToPreviewScrollTop(15, 30, anchors, 1000)).toBeCloseTo(400, 3);
    expect(mapSourceLineToPreviewScrollTop(25, 30, anchors, 1000)).toBeCloseTo(800, 3);
    expect(mapSourceLineToPreviewScrollTop(30, 30, anchors, 1000)).toBe(1000);

    expect(mapPreviewScrollTopToSourceLine(0, 1000, 30, anchors)).toBe(1);
    expect(mapPreviewScrollTopToSourceLine(400, 1000, 30, anchors)).toBeCloseTo(15, 3);
    expect(mapPreviewScrollTopToSourceLine(1000, 1000, 30, anchors)).toBe(30);
  });

  it("falls back safely to proportional mapping with zero/degenerate anchors without NaN", () => {
    expect(mapSourceLineToPreviewScrollTop(15, 30, [], 1000)).toBeCloseTo((14 / 29) * 1000, 2);
    expect(mapSourceLineToPreviewScrollTop(1, 1, [], 0)).toBe(0);
    expect(mapPreviewScrollTopToSourceLine(500, 1000, 30, [])).toBeCloseTo(1 + 0.5 * 29, 2);
    expect(mapPreviewScrollTopToSourceLine(0, 0, 1, [])).toBe(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/editor-scroll-sync.test.ts`
Expected: FAIL because `@/lib/editor/scroll-sync` does not exist yet.

- [ ] **Step 3: Implement `src/lib/editor/scroll-sync.ts`, attach `data-source-line` in `MarkdownPreview`, and wire bidirectional sync in `CodeEditor`**

- Create `src/lib/editor/scroll-sync.ts` implementing `normalizeScrollAnchors`, `mapSourceLineToPreviewScrollTop`, and `mapPreviewScrollTopToSourceLine`.
- Update `src/components/editor/markdown-preview.tsx`:
  - Add `scrollContainerRef` and `onScroll` props and bind them to the scrollable root `<div>`.
  - Add tiny helper `getSourceLine(node?: { position?: { start?: { line?: number } } }): number | undefined` and attach `data-source-line={getSourceLine(node)}` to `h1`, `h2`, `h3`, `h4`, `p`, `ul`, `ol`, `blockquote`, `hr`, `pre`, and `table` wrapper `<div>`.
- Update `src/components/editor/code-editor.tsx` (`EditorSurface`):
  - Hold `previewScrollRef`, `activeScrollSourceRef` (`"editor" | "preview" | null`), `scrollLockTimerRef`, and `scrollRafRef`.
  - Add helper `collectPreviewAnchors(previewEl)`: queries `[data-source-line]`, computes `elRect.top - containerRect.top + previewEl.scrollTop`, passes through `normalizeScrollAnchors`.
  - When `effectiveViewMode === "split"`, attach passive `scroll` listener to `view.scrollDOM` (editor → preview) and pass `onScroll` to `MarkdownPreview` (preview → editor):
    - Ignore events when `activeScrollSourceRef.current` belongs to the opposite pane.
    - Acquire direction lock for the active pane, cancel pending rAF, schedule rAF to compute target scrollTop (with bottom-snap when `scrollTop + clientHeight >= scrollHeight - 2`), write passive pane's `scrollTop`, and reset a `100ms` timeout to clear the direction lock.
  - Perform one-shot editor → preview sync when `effectiveViewMode` transitions into `"split"` (both inline and fullscreen). Clean up timers, rAFs, and listeners on unmount or mode change.

- [ ] **Step 4: Run scroll-sync unit test, full typecheck, full test suite, and production build**

Run:
```bash
pnpm vitest run tests/editor-scroll-sync.test.ts
pnpm typecheck
pnpm test
pnpm build
```
Expected: All unit/integration tests PASS, 0 TypeScript errors, and Next.js production build succeeds cleanly.

- [ ] **Step 5: Commit**

```bash
git add src/lib/editor/scroll-sync.ts src/components/editor/markdown-preview.tsx src/components/editor/code-editor.tsx tests/editor-scroll-sync.test.ts
git commit -m "feat(editor): add line-anchored bidirectional scroll sync for split Markdown view"
```
