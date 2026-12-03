import { describe, expect, it } from "vitest";
import { BULK_ADD_REMOTE_CAP } from "@/lib/constants";
import {
  DEFAULT_MODEL_PARAMS,
  ModelCallParamsSchema,
  areModelParamsEqual,
  countAdvancedModelParams,
  duplicateStage2Slot,
  evaluateOptionalNumericInput,
  formatModelParamsSummary,
  generateSlotId,
  getProviderParamHint,
  mergeStage2RetryRunsBySlotId,
  sanitizeModelParams,
  syncParamsToAllSlots,
} from "@/lib/model-params";
import { PROVIDER_IDS } from "@/types/studio";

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
    expect(
      ModelCallParamsSchema.safeParse({
        temperature: 0,
        reasoningEffort: "off",
        topP: 0,
        maxTokens: 1,
        presencePenalty: 2,
        frequencyPenalty: -2,
        seed: 0,
      }).success,
    ).toBe(true);
    expect(
      ModelCallParamsSchema.safeParse({
        topP: 1,
        maxTokens: 131072,
        seed: 2147483647,
      }).success,
    ).toBe(true);

    expect(ModelCallParamsSchema.safeParse({ temperature: -0.1 }).success).toBe(false);
    expect(ModelCallParamsSchema.safeParse({ temperature: 2.1 }).success).toBe(false);
    expect(ModelCallParamsSchema.safeParse({ topP: -0.01 }).success).toBe(false);
    expect(ModelCallParamsSchema.safeParse({ topP: 1.1 }).success).toBe(false);
    expect(ModelCallParamsSchema.safeParse({ maxTokens: 0 }).success).toBe(false);
    expect(ModelCallParamsSchema.safeParse({ maxTokens: 1.5 }).success).toBe(false);
    expect(ModelCallParamsSchema.safeParse({ maxTokens: 131073 }).success).toBe(false);
    expect(ModelCallParamsSchema.safeParse({ presencePenalty: -2.1 }).success).toBe(false);
    expect(ModelCallParamsSchema.safeParse({ presencePenalty: 2.1 }).success).toBe(false);
    expect(ModelCallParamsSchema.safeParse({ frequencyPenalty: -2.1 }).success).toBe(false);
    expect(ModelCallParamsSchema.safeParse({ frequencyPenalty: 2.1 }).success).toBe(false);
    expect(ModelCallParamsSchema.safeParse({ seed: -1 }).success).toBe(false);
    expect(ModelCallParamsSchema.safeParse({ seed: 1.5 }).success).toBe(false);
    expect(ModelCallParamsSchema.safeParse({ seed: 2147483648 }).success).toBe(false);
    expect(ModelCallParamsSchema.safeParse({ reasoningEffort: "ultra" }).success).toBe(false);
  });

  it("sanitizes undefined/NaN/invalid values and formats compact summaries", () => {
    expect(sanitizeModelParams(null)).toEqual({});
    expect(sanitizeModelParams(undefined)).toEqual({});
    expect(sanitizeModelParams({ temperature: Number.NaN, topP: undefined })).toEqual({});
    expect(
      sanitizeModelParams({
        temperature: 2.5,
        maxTokens: 12.5,
        seed: -1,
        topP: Number.POSITIVE_INFINITY,
      }),
    ).toEqual({});

    expect(formatModelParamsSummary({})).toBe("默认参数");
    expect(formatModelParamsSummary(null)).toBe("默认参数");
    expect(formatModelParamsSummary({ temperature: 0.2 })).toBe("T=0.2");
    expect(formatModelParamsSummary({ temperature: 1.0 })).toBe("T=1");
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
    expect(
      formatModelParamsSummary({
        presencePenalty: -0.5,
        frequencyPenalty: 0.5,
      }),
    ).toBe("pres=-0.5 · freq=0.5");
    expect(formatModelParamsSummary({ seed: 42 })).toBe("seed=42");

    expect(countAdvancedModelParams(null)).toBe(0);
    expect(countAdvancedModelParams({ temperature: 0.2, reasoningEffort: "high" })).toBe(0);
    expect(countAdvancedModelParams({ temperature: 0.2, topP: 0.9, seed: 7 })).toBe(2);
    expect(
      areModelParamsEqual({ temperature: 0.2 }, { temperature: 0.2, topP: undefined }),
    ).toBe(true);
    expect(areModelParamsEqual(undefined, { temperature: Number.NaN })).toBe(true);
    expect(areModelParamsEqual({ temperature: 0.2 }, { temperature: 0.3 })).toBe(false);

    for (const providerId of PROVIDER_IDS) {
      expect(getProviderParamHint(providerId).length).toBeGreaterThan(0);
    }
    expect(getProviderParamHint(undefined).length).toBeGreaterThan(0);
  });

  it("duplicates slots up to cap, syncs params across all slots, and merges retries strictly by slotId (Review Focus #3)", () => {
    const id1 = generateSlotId();
    const id2 = generateSlotId();
    expect(id1.startsWith("slot_")).toBe(true);
    expect(id1).not.toBe(id2);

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

    expect(duplicateStage2Slot(initial, "slot_missing", 4)).toHaveLength(2);

    const capped = duplicateStage2Slot(
      [...duped, { slotId: "slot_d", providerId: "qwen", modelId: "qwen-max", params: {} }],
      "slot_a",
      4,
    );
    expect(capped).toHaveLength(4);

    const synced = syncParamsToAllSlots(initial, { temperature: 0.5, reasoningEffort: "low" });
    expect(
      synced.every((s) =>
        areModelParamsEqual(s.params, { temperature: 0.5, reasoningEffort: "low" }),
      ),
    ).toBe(true);
    expect(synced[0].params).not.toBe(synced[1].params);

    const existingRuns = [
      { slotId: "slot_a", modelId: "qwen-max", ok: true },
      { slotId: "slot_b", modelId: "qwen-max", ok: false },
    ];
    const merged = mergeStage2RetryRunsBySlotId(existingRuns, [
      { slotId: "slot_b", modelId: "qwen-max", ok: true },
      { slotId: "slot_c", modelId: "qwen-plus", ok: true },
    ]);
    expect(merged).toEqual([
      { slotId: "slot_a", modelId: "qwen-max", ok: true },
      { slotId: "slot_b", modelId: "qwen-max", ok: true },
      { slotId: "slot_c", modelId: "qwen-plus", ok: true },
    ]);
  });

  it("evaluates optional numeric inputs with range/integer clamping and -0 normalization", () => {
    expect(evaluateOptionalNumericInput("   ", { min: 0, max: 2 })).toEqual({
      kind: "empty",
    });
    expect(evaluateOptionalNumericInput("-0", { min: 0, max: 2 })).toEqual({
      kind: "valid",
      value: 0,
    });
    expect(evaluateOptionalNumericInput("0.75", { min: 0, max: 2 })).toEqual({
      kind: "valid",
      value: 0.75,
    });
    expect(evaluateOptionalNumericInput("3.5", { min: 0, max: 2 })).toEqual({
      kind: "clamped",
      value: 2,
      reason: "range",
    });
    expect(evaluateOptionalNumericInput("-5", { min: -2, max: 2 })).toEqual({
      kind: "clamped",
      value: -2,
      reason: "range",
    });
    expect(
      evaluateOptionalNumericInput("12.6", { min: 1, max: 131072, integerOnly: true }),
    ).toEqual({
      kind: "clamped",
      value: 13,
      reason: "integer",
    });
    expect(
      evaluateOptionalNumericInput("200000", { min: 1, max: 131072, integerOnly: true }),
    ).toEqual({
      kind: "clamped",
      value: 131072,
      reason: "range",
    });
    expect(evaluateOptionalNumericInput("Infinity", { min: 0, max: 2 })).toEqual({
      kind: "invalid",
    });
    expect(evaluateOptionalNumericInput("abc", { min: 0, max: 2 })).toEqual({
      kind: "invalid",
    });
  });
});
