import { DEFAULT_TEMPERATURE } from "@/lib/constants";
import type { ModelTarget, ProviderId } from "@/types/studio";

export interface GlobalWorkspaceStatePayload {
  activeBranch: string;
  revision: number;
  stage1Target: ModelTarget | null;
  stage1Temp: number;
  stage1Collapsed: boolean;
  stage2ParallelMode: boolean;
  stage2SingleTarget: ModelTarget | null;
  stage2MultiTargets: ModelTarget[];
  stage2Temp: number;
  stage2Collapsed: boolean;
  comparisonUi: {
    selectedGroupId: string | null;
    scope: "mine" | "branch" | "team";
    viewMode: "table" | "cards";
  };
  uiPreferences: {
    theme: "light" | "dark" | "system";
    fontSize: "sm" | "md" | "lg" | "xl";
  };
}

export interface StoredProviderSecretRow {
  userId: string;
  providerId: ProviderId;
  apiKeyCiphertext: string | null;
  keyMask: string;
  baseUrl: string | null;
  customModels: string[];
  updatedAt: string;
}

export interface ProviderSecretUpdateInput {
  apiKey?: string;
  keepExistingKey?: boolean;
  clearKey?: boolean;
  baseUrl?: string;
  customModels?: string[];
}

export function createDefaultGlobalWorkspaceState(
  activeBranch: string,
): GlobalWorkspaceStatePayload {
  return {
    activeBranch,
    revision: 1,
    stage1Target: null,
    stage1Temp: DEFAULT_TEMPERATURE,
    stage1Collapsed: false,
    stage2ParallelMode: false,
    stage2SingleTarget: null,
    stage2MultiTargets: [],
    stage2Temp: DEFAULT_TEMPERATURE,
    stage2Collapsed: false,
    comparisonUi: {
      selectedGroupId: null,
      scope: "mine",
      viewMode: "table",
    },
    uiPreferences: {
      theme: "light",
      fontSize: "md",
    },
  };
}
