import { describe, expect, it } from "vitest";
import {
  buildProviderSavePayload,
  formatBranchBadgeSummary,
  hasLegacyLocalOverrides,
} from "@/lib/collab-ui-helpers";
import type { ProviderPublicInfo, ProviderUserOverridesMap } from "@/types/studio";

describe("collab-ui-helpers", () => {
  it("builds provider save payload preserving keepExistingKey when untouched", () => {
    const serverProviders: ProviderPublicInfo[] = [
      {
        id: "openai",
        name: "OpenAI",
        hasDefaultKey: false,
        defaultBaseUrl: "https://api.openai.com/v1",
        hasUserKey: true,
        keyMask: "sk-****8899",
        customBaseUrl: "",
        customModels: ["gpt-4.1"],
      },
      {
        id: "deepseek",
        name: "DeepSeek",
        hasDefaultKey: false,
        defaultBaseUrl: "https://api.deepseek.com/v1",
        hasUserKey: false,
        keyMask: "",
        customBaseUrl: "",
        customModels: [],
      },
    ];

    const payload = buildProviderSavePayload({
      providers: serverProviders,
      draft: {
        openai: {
          baseUrl: "https://gateway.internal/v1",
          customModels: ["gpt-4.1", "gpt-4.1-mini"],
        },
        deepseek: {
          apiKey: "sk-new-ds-key",
          customModels: ["deepseek-chat"],
        },
      },
      clearedKeyProviders: {},
    });

    expect(payload.openai).toEqual({
      keepExistingKey: true,
      clearKey: false,
      baseUrl: "https://gateway.internal/v1",
      customModels: ["gpt-4.1", "gpt-4.1-mini"],
    });
    expect(payload.deepseek).toEqual({
      apiKey: "sk-new-ds-key",
      keepExistingKey: false,
      clearKey: false,
      baseUrl: "",
      customModels: ["deepseek-chat"],
    });

    const cleared = buildProviderSavePayload({
      providers: serverProviders,
      draft: {
        openai: { baseUrl: "", customModels: [] },
      },
      clearedKeyProviders: { openai: true },
    });
    expect(cleared.openai?.clearKey).toBe(true);
    expect(cleared.openai?.keepExistingKey).toBe(false);
  });

  it("detects legacy localStorage overrides only when server has no personal keys", () => {
    const legacy: ProviderUserOverridesMap = {
      openai: { apiKey: "sk-legacy", customModels: ["gpt-4.1"] },
    };
    const noServerKeys: ProviderPublicInfo[] = [
      {
        id: "openai",
        name: "OpenAI",
        hasDefaultKey: false,
        defaultBaseUrl: "https://api.openai.com/v1",
        hasUserKey: false,
      },
    ];
    const hasServerKey: ProviderPublicInfo[] = [
      {
        id: "openai",
        name: "OpenAI",
        hasDefaultKey: false,
        defaultBaseUrl: "https://api.openai.com/v1",
        hasUserKey: true,
      },
    ];

    expect(hasLegacyLocalOverrides(legacy, noServerKeys)).toBe(true);
    expect(hasLegacyLocalOverrides(legacy, hasServerKey)).toBe(false);
    expect(hasLegacyLocalOverrides({}, noServerKeys)).toBe(false);
  });

  it("formats branch badge summary counts accurately", () => {
    expect(
      formatBranchBadgeSummary({
        name: "main",
        isProtected: true,
        isDirty: false,
        behindCount: 0,
        aheadCount: 0,
      }),
    ).toEqual({ statusLabel: "只读基线", hasPendingWork: false });

    expect(
      formatBranchBadgeSummary({
        name: "work/alice",
        isProtected: false,
        isDirty: true,
        behindCount: 2,
        aheadCount: 1,
      }),
    ).toEqual({ statusLabel: "有未提交 · 落后 2 · 领先 1", hasPendingWork: true });
  });
});
