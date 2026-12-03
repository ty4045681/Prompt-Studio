import { describe, expect, it } from "vitest";
import {
  evaluateBulkAddRemoteModels,
  getProviderModels,
  listAvailableWhitelistTargets,
  mergeBulkAddRemoteModels,
  shouldSyncProviderDraftFromOverrides,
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
        openrouter: {
          customModels: [" openai/gpt-4.1 ", "anthropic/claude-sonnet-4", "openai/gpt-4.1", ""],
        },
      }),
    ).toEqual(["openai/gpt-4.1", "anthropic/claude-sonnet-4"]);
  });

  it("blocks bulk add when filtered list is empty or exceeds 30, and merges addable models in order otherwise", () => {
    const tooMany = Array.from({ length: 31 }, (_, i) => `model-${i}`);
    const emptyRes = evaluateBulkAddRemoteModels([], []);
    expect(emptyRes).toEqual({
      allowed: false,
      addable: [],
      disabledReason: "当前筛选无可用模型",
    });

    const whitespaceOnlyRes = evaluateBulkAddRemoteModels(["  ", ""], []);
    expect(whitespaceOnlyRes).toEqual({
      allowed: false,
      addable: [],
      disabledReason: "当前筛选无可用模型",
    });

    const over = evaluateBulkAddRemoteModels(tooMany, []);
    expect(over).toEqual({
      allowed: false,
      addable: [],
      disabledReason: "请先输入关键词将结果缩小至 30 个以内再批量添加",
    });

    const atCap = Array.from({ length: 30 }, (_, i) => `model-${i}`);
    const atCapRes = evaluateBulkAddRemoteModels(atCap, []);
    expect(atCapRes.allowed).toBe(true);
    expect(atCapRes.addable).toHaveLength(30);

    const allAdded = evaluateBulkAddRemoteModels(["m1", " m2 ", "m1"], ["m2", "m1"]);
    expect(allAdded).toEqual({
      allowed: false,
      addable: [],
      disabledReason: "当前筛选结果均已添加",
    });

    const ok = evaluateBulkAddRemoteModels(["m1", "m2", "m3", "m1"], ["m2"]);
    expect(ok).toEqual({
      allowed: true,
      addable: ["m1", "m3"],
    });
    expect(mergeBulkAddRemoteModels(["m2"], ["m1", "m2", "m3"])).toEqual(["m2", "m1", "m3"]);
    expect(mergeBulkAddRemoteModels(["m1"], tooMany)).toEqual(["m1"]);

    const customCapOver = evaluateBulkAddRemoteModels(["a", "b", "c"], [], 2);
    expect(customCapOver.allowed).toBe(false);
    expect(mergeBulkAddRemoteModels(["x"], ["a", "b", "c"], 2)).toEqual(["x"]);
  });

  it("flattens whitelist targets prioritizing ready providers before unready ones", () => {
    const openaiUnready: ProviderPublicInfo = {
      id: "openai",
      name: "OpenAI",
      hasDefaultKey: false,
      defaultBaseUrl: "https://api.openai.com/v1",
    };
    const deepseekReady: ProviderPublicInfo = {
      id: "deepseek",
      name: "DeepSeek",
      hasDefaultKey: true,
      defaultBaseUrl: "https://api.deepseek.com/v1",
    };

    expect(
      listAvailableWhitelistTargets([openaiUnready, deepseekReady], {}),
    ).toEqual([]);

    expect(
      listAvailableWhitelistTargets([openaiUnready, deepseekReady], {
        openai: { customModels: ["gpt-4.1", "gpt-4.1-mini"] },
        deepseek: { customModels: ["deepseek-chat"] },
      }),
    ).toEqual([
      { providerId: "deepseek", modelId: "deepseek-chat" },
      { providerId: "openai", modelId: "gpt-4.1" },
      { providerId: "openai", modelId: "gpt-4.1-mini" },
    ]);
  });

  it("syncs drawer draft on open and external overrides update after legacy import unless dirty or saving", () => {
    expect(
      shouldSyncProviderDraftFromOverrides({
        open: false,
        wasOpen: false,
        overridesChanged: true,
        isDirty: false,
        inFlightPersists: 0,
      }),
    ).toBe("none");

    expect(
      shouldSyncProviderDraftFromOverrides({
        open: true,
        wasOpen: false,
        overridesChanged: false,
        isDirty: true,
        inFlightPersists: 0,
      }),
    ).toBe("open");

    // Drawer already open, legacy import updates overrides externally -> must sync draft
    expect(
      shouldSyncProviderDraftFromOverrides({
        open: true,
        wasOpen: true,
        overridesChanged: true,
        isDirty: false,
        inFlightPersists: 0,
      }),
    ).toBe("external");

    // Drawer open with unsaved edits -> do not clobber draft
    expect(
      shouldSyncProviderDraftFromOverrides({
        open: true,
        wasOpen: true,
        overridesChanged: true,
        isDirty: true,
        inFlightPersists: 0,
      }),
    ).toBe("none");

    // Drawer open with in-flight persist -> do not clobber queued rapid edits
    expect(
      shouldSyncProviderDraftFromOverrides({
        open: true,
        wasOpen: true,
        overridesChanged: true,
        isDirty: false,
        inFlightPersists: 1,
      }),
    ).toBe("none");
  });
});
