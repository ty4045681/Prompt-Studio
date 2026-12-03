import { z } from "zod";
import { DEFAULT_TEMPERATURE, STAGE2_MAX_PARALLEL_MODELS } from "@/lib/constants";
import type { ProviderId } from "@/types/studio";

export const REASONING_EFFORT_VALUES = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
] as const;

export type ReasoningEffort = (typeof REASONING_EFFORT_VALUES)[number];

export interface ModelCallParams {
  temperature?: number;
  reasoningEffort?: ReasoningEffort;
  topP?: number;
  maxTokens?: number;
  presencePenalty?: number;
  frequencyPenalty?: number;
  seed?: number;
}

export const DEFAULT_MODEL_PARAMS: ModelCallParams = {
  temperature: DEFAULT_TEMPERATURE,
};

export const ModelCallParamsSchema = z.object({
  temperature: z.number().finite().min(0).max(2).optional(),
  reasoningEffort: z.enum(REASONING_EFFORT_VALUES).optional(),
  topP: z.number().finite().min(0).max(1).optional(),
  maxTokens: z.number().int().min(1).max(131072).optional(),
  presencePenalty: z.number().finite().min(-2).max(2).optional(),
  frequencyPenalty: z.number().finite().min(-2).max(2).optional(),
  seed: z.number().int().min(0).max(2147483647).optional(),
});

const ADVANCED_PARAM_KEYS = [
  "topP",
  "maxTokens",
  "presencePenalty",
  "frequencyPenalty",
  "seed",
] as const;

const PROVIDER_PARAM_HINTS: Record<ProviderId, string> = {
  openrouter: "OpenRouter 按上游模型透传；调 Claude 时勿同时设 Temperature 与 Top P。",
  openai:
    "OpenAI 部分推理模型拒收自定义 Temperature，建议留空；旧代理不支持 max_completion_tokens 会自动降级。",
  deepseek:
    "DeepSeek 开启思考模式后服务端会忽略 Temperature、Top P 与惩罚项；Max Tokens 仅限制正文。",
  qwen: "通义千问通过 enable_thinking 与 reasoning_effort 控制思考，留空则跟随模型默认。",
  doubao: "火山方舟开启思考时 Max Tokens 同时计入思维链与正文，建议适当调大或留空。",
  gemini:
    "Gemini 2.5 Pro/3/4 等始终推理模型传「关闭」可能报错，部分模型不支持惩罚项，不兼容时建议留空。",
};

const DEFAULT_PROVIDER_PARAM_HINT = "未填写的参数将留空不传，由目标模型使用默认值。";

function normalizeFiniteNumber(
  value: unknown,
  min: number,
  max: number,
  integerOnly = false,
): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }
  if (integerOnly && !Number.isInteger(value)) {
    return undefined;
  }
  if (value < min || value > max) {
    return undefined;
  }
  return value === 0 ? 0 : value;
}

function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return (
    typeof value === "string" &&
    (REASONING_EFFORT_VALUES as readonly string[]).includes(value)
  );
}

function trimTrailingZero(value: number): string {
  const fixed = Number(value.toFixed(4));
  return String(fixed === 0 ? 0 : fixed);
}

/**
 * Strip undefined, NaN, and out-of-range fields so unset parameters are never serialized.
 */
export function sanitizeModelParams(
  raw?: Partial<ModelCallParams> | null,
): ModelCallParams {
  if (!raw || typeof raw !== "object") {
    return {};
  }

  const sanitized: ModelCallParams = {};

  const temperature = normalizeFiniteNumber(raw.temperature, 0, 2);
  if (temperature !== undefined) {
    sanitized.temperature = temperature;
  }

  if (isReasoningEffort(raw.reasoningEffort)) {
    sanitized.reasoningEffort = raw.reasoningEffort;
  }

  const topP = normalizeFiniteNumber(raw.topP, 0, 1);
  if (topP !== undefined) {
    sanitized.topP = topP;
  }

  const maxTokens = normalizeFiniteNumber(raw.maxTokens, 1, 131072, true);
  if (maxTokens !== undefined) {
    sanitized.maxTokens = maxTokens;
  }

  const presencePenalty = normalizeFiniteNumber(raw.presencePenalty, -2, 2);
  if (presencePenalty !== undefined) {
    sanitized.presencePenalty = presencePenalty;
  }

  const frequencyPenalty = normalizeFiniteNumber(raw.frequencyPenalty, -2, 2);
  if (frequencyPenalty !== undefined) {
    sanitized.frequencyPenalty = frequencyPenalty;
  }

  const seed = normalizeFiniteNumber(raw.seed, 0, 2147483647, true);
  if (seed !== undefined) {
    sanitized.seed = seed;
  }

  return sanitized;
}

/**
 * Format a compact human-readable label for parameter trigger buttons and result tables.
 */
export function formatModelParamsSummary(params?: ModelCallParams | null): string {
  const clean = sanitizeModelParams(params);
  const parts: string[] = [];

  if (clean.temperature !== undefined) {
    parts.push(`T=${trimTrailingZero(clean.temperature)}`);
  }
  if (clean.reasoningEffort !== undefined) {
    parts.push(
      `思考:${clean.reasoningEffort === "off" ? "关闭" : clean.reasoningEffort}`,
    );
  }
  if (clean.topP !== undefined) {
    parts.push(`top_p=${trimTrailingZero(clean.topP)}`);
  }
  if (clean.maxTokens !== undefined) {
    parts.push(`max=${clean.maxTokens}`);
  }
  if (clean.presencePenalty !== undefined) {
    parts.push(`pres=${trimTrailingZero(clean.presencePenalty)}`);
  }
  if (clean.frequencyPenalty !== undefined) {
    parts.push(`freq=${trimTrailingZero(clean.frequencyPenalty)}`);
  }
  if (clean.seed !== undefined) {
    parts.push(`seed=${clean.seed}`);
  }

  if (parts.length === 0) {
    return "默认参数";
  }
  if (parts.length <= 2) {
    return parts.join(" · ");
  }
  return `${parts[0]} · ${parts[1]} · +${parts.length - 2}项`;
}

/**
 * Count how many advanced parameters (topP, maxTokens, penalties, seed) are explicitly set.
 */
export function countAdvancedModelParams(params?: ModelCallParams | null): number {
  const clean = sanitizeModelParams(params);
  let count = 0;
  for (const key of ADVANCED_PARAM_KEYS) {
    if (clean[key] !== undefined) {
      count += 1;
    }
  }
  return count;
}

/**
 * Compare two parameter objects semantically after sanitizing undefined/NaN entries.
 */
export function areModelParamsEqual(
  a?: ModelCallParams | null,
  b?: ModelCallParams | null,
): boolean {
  const left = sanitizeModelParams(a);
  const right = sanitizeModelParams(b);
  return (
    left.temperature === right.temperature &&
    left.reasoningEffort === right.reasoningEffort &&
    left.topP === right.topP &&
    left.maxTokens === right.maxTokens &&
    left.presencePenalty === right.presencePenalty &&
    left.frequencyPenalty === right.frequencyPenalty &&
    left.seed === right.seed
  );
}

/**
 * Return a concise 1-line provider compatibility hint for the parameter popover.
 */
export function getProviderParamHint(providerId?: ProviderId): string {
  if (!providerId) {
    return DEFAULT_PROVIDER_PARAM_HINT;
  }
  return PROVIDER_PARAM_HINTS[providerId] ?? DEFAULT_PROVIDER_PARAM_HINT;
}

export interface NumericFieldBounds {
  min: number;
  max: number;
  integerOnly?: boolean;
}

export type NumericInputEvaluation =
  | { kind: "empty" }
  | { kind: "valid"; value: number }
  | { kind: "clamped"; value: number; reason: "range" | "integer" }
  | { kind: "invalid" };

/**
 * Evaluate a raw numeric input string against field bounds, returning either
 * an exact valid value, a clamped/rounded fallback value, empty, or invalid.
 */
export function evaluateOptionalNumericInput(
  raw: string,
  { min, max, integerOnly = false }: NumericFieldBounds,
): NumericInputEvaluation {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { kind: "empty" };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    return { kind: "invalid" };
  }
  const inRange = num >= min && num <= max;
  const intOk = !integerOnly || Number.isInteger(num);
  if (inRange && intOk) {
    return { kind: "valid", value: num === 0 ? 0 : num };
  }
  let clamped = Math.min(max, Math.max(min, num));
  if (integerOnly) {
    clamped = Math.round(clamped);
  }
  const normalized = clamped === 0 ? 0 : Number(clamped.toFixed(4));
  return {
    kind: "clamped",
    value: normalized,
    reason: !inRange ? "range" : "integer",
  };
}

/**
 * Generate a short unique slot ID safe in both Node (Vitest) and browser environments.
 */
export function generateSlotId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `slot_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  }
  return `slot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Clone a Stage 2 slot with a fresh slotId and deep-copied params, respecting maxSlots.
 */
export function duplicateStage2Slot<
  T extends { slotId: string; params: ModelCallParams },
>(slots: T[], slotId: string, maxSlots = STAGE2_MAX_PARALLEL_MODELS): T[] {
  if (slots.length >= maxSlots) {
    return slots;
  }
  const source = slots.find((slot) => slot.slotId === slotId);
  if (!source) {
    return slots;
  }
  const cloned: T = {
    ...source,
    slotId: generateSlotId(),
    params: sanitizeModelParams(source.params),
  };
  return [...slots, cloned];
}

/**
 * Copy sanitized sourceParams to every slot as independent parameter objects.
 */
export function syncParamsToAllSlots<T extends { params: ModelCallParams }>(
  slots: T[],
  sourceParams: ModelCallParams,
): T[] {
  const clean = sanitizeModelParams(sourceParams);
  return slots.map((slot) => ({
    ...slot,
    params: { ...clean },
  }));
}

/**
 * Merge retried Stage 2 runs strictly by slotId, preserving original ordering.
 */
export function mergeStage2RetryRunsBySlotId<T extends { slotId: string }>(
  existing: T[],
  retried: T[],
): T[] {
  if (retried.length === 0) {
    return existing;
  }

  const retriedBySlot = new Map<string, T>();
  for (const item of retried) {
    retriedBySlot.set(item.slotId, item);
  }

  const consumed = new Set<string>();
  const merged = existing.map((item) => {
    const replacement = retriedBySlot.get(item.slotId);
    if (replacement) {
      consumed.add(item.slotId);
      return replacement;
    }
    return item;
  });

  for (const [slotId, item] of retriedBySlot.entries()) {
    if (!consumed.has(slotId)) {
      merged.push(item);
    }
  }

  return merged;
}
