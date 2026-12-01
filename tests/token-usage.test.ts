import { describe, expect, it } from "vitest";
import { resolveTokenBreakdown } from "@/lib/token-usage";

describe("resolveTokenBreakdown", () => {
  it("resolves inclusive reasoning_tokens into input + reasoning + output = total", () => {
    const b = resolveTokenBreakdown({
      prompt_tokens: 1200,
      completion_tokens: 640,
      total_tokens: 1840,
      reasoning_tokens: 320,
      cached_tokens: 400,
    });

    expect(b.input).toBe(1200);
    expect(b.reasoning).toBe(320);
    expect(b.output).toBe(320);
    expect(b.unattributed).toBe(0);
    expect(b.total).toBe(1840);
    expect(b.cached).toBe(400);
    expect(b.completionIncludedReasoning).toBe(true);
    expect(b.hasReasoning).toBe(true);
    expect(b.input + b.reasoning + b.output).toBe(b.total);
  });

  it("respects explicit output_tokens for separate-accounting providers", () => {
    const b = resolveTokenBreakdown({
      prompt_tokens: 900,
      completion_tokens: 200,
      total_tokens: 1500,
      reasoning_tokens: 400,
      output_tokens: 200,
    });

    expect(b.input).toBe(900);
    expect(b.reasoning).toBe(400);
    expect(b.output).toBe(200);
    expect(b.unattributed).toBe(0);
    expect(b.total).toBe(1500);
    expect(b.completionIncludedReasoning).toBe(false);
  });

  it("captures unattributed gap when upstream total exceeds prompt + completion without reasoning field", () => {
    const b = resolveTokenBreakdown({
      prompt_tokens: 500,
      completion_tokens: 100,
      total_tokens: 850,
    });

    expect(b.input).toBe(500);
    expect(b.reasoning).toBe(0);
    expect(b.output).toBe(100);
    expect(b.unattributed).toBe(250);
    expect(b.total).toBe(850);
    expect(b.reasoningReported).toBe(false);
  });

  it("handles zero tokens safely without NaN percentages", () => {
    const b = resolveTokenBreakdown({
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0,
    });

    expect(b.total).toBe(0);
    expect(b.inputPct).toBe(0);
    expect(b.reasoningPct).toBe(0);
    expect(b.outputPct).toBe(0);
    expect(b.unattributedPct).toBe(0);
  });
});
