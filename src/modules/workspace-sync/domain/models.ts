import { DEFAULT_MODEL_PARAMS, type ModelCallParams } from "@/lib/model-params";
import type { ModelTarget, ProviderId, Stage2RunSlot } from "@/types/studio";

export const ONBOARDING_TOUR_VERSION = 1;

export type OnboardingTourStatus = "pending" | "completed" | "dismissed";

export interface OnboardingTourState {
  version: number;
  status: OnboardingTourStatus;
  updatedAt: string | null;
}

export function createDefaultOnboardingTourState(): OnboardingTourState {
  return {
    version: ONBOARDING_TOUR_VERSION,
    status: "pending",
    updatedAt: null,
  };
}

export function normalizeOnboardingTourState(
  raw?: Partial<OnboardingTourState> | null,
): OnboardingTourState {
  if (!raw || typeof raw !== "object") {
    return createDefaultOnboardingTourState();
  }
  const version =
    typeof raw.version === "number" && Number.isInteger(raw.version) && raw.version > 0
      ? raw.version
      : ONBOARDING_TOUR_VERSION;
  const status: OnboardingTourStatus =
    raw.status === "pending" || raw.status === "completed" || raw.status === "dismissed"
      ? raw.status
      : "pending";
  const updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : null;
  return { version, status, updatedAt };
}

export interface GlobalWorkspaceStatePayload {
  activeBranch: string;
  revision: number;
  stage1Target: ModelTarget | null;
  stage1Params: ModelCallParams;
  stage1Collapsed: boolean;
  stage2ParallelMode: boolean;
  stage2SingleTarget: ModelTarget | null;
  stage2ParallelSlots: Stage2RunSlot[];
  stage2SingleParams: ModelCallParams;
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
  onboardingTour?: OnboardingTourState;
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
    stage1Params: { ...DEFAULT_MODEL_PARAMS },
    stage1Collapsed: false,
    stage2ParallelMode: false,
    stage2SingleTarget: null,
    stage2ParallelSlots: [],
    stage2SingleParams: { ...DEFAULT_MODEL_PARAMS },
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
    onboardingTour: createDefaultOnboardingTourState(),
  };
}
