import type { TokenUsage } from "@/types/studio";

export interface TokenBreakdown {
  input: number;
  reasoning: number;
  output: number;
  unattributed: number;
  total: number;
  cached: number;
  completionRaw: number;
  reasoningReported: boolean;
  hasReasoning: boolean;
  completionIncludedReasoning: boolean;
  inputPct: number;
  reasoningPct: number;
  unattributedPct: number;
  outputPct: number;
}

/**
 * Resolve normalized input / reasoning / output token breakdown and percentages.
 */
export function resolveTokenBreakdown(usage: TokenUsage): TokenBreakdown {
  const input = Math.max(0, Math.round(usage.prompt_tokens || 0));
  const reasoningReported = usage.reasoning_tokens !== undefined;
  const reasoning = Math.max(0, Math.round(usage.reasoning_tokens ?? 0));
  const completionRaw = Math.max(0, Math.round(usage.completion_tokens || 0));

  let output: number;
  if (usage.output_tokens !== undefined) {
    output = Math.max(0, Math.round(usage.output_tokens));
  } else if (reasoning > 0 && completionRaw >= reasoning) {
    output = completionRaw - reasoning;
  } else {
    output = completionRaw;
  }

  const completionIncludedReasoning =
    reasoning > 0 &&
    completionRaw >= reasoning &&
    output === completionRaw - reasoning;

  const sumKnown = input + reasoning + output;
  const total =
    usage.total_tokens > 0
      ? Math.max(Math.round(usage.total_tokens), sumKnown)
      : sumKnown;

  const unattributed = Math.max(0, total - sumKnown);
  const cached = Math.max(0, Math.round(usage.cached_tokens ?? 0));
  const hasReasoning = reasoning > 0;
  const divisor = total > 0 ? total : 1;

  return {
    input,
    reasoning,
    output,
    unattributed,
    total,
    cached,
    completionRaw,
    reasoningReported,
    hasReasoning,
    completionIncludedReasoning,
    inputPct: (input / divisor) * 100,
    reasoningPct: (reasoning / divisor) * 100,
    unattributedPct: (unattributed / divisor) * 100,
    outputPct: (output / divisor) * 100,
  };
}

export function formatTokenCount(n: number): string {
  return Math.max(0, Math.round(n)).toLocaleString("en-US");
}
