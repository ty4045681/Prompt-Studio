import { STAGE2_MAX_PARALLEL_MODELS } from "@/lib/constants";
import {
  DEFAULT_MODEL_PARAMS,
  sanitizeModelParams,
  type ModelCallParams,
} from "@/lib/model-params";
import {
  PROVIDER_IDS,
  type ModelTarget,
  type ProviderId,
  type Stage2RunSlot,
} from "@/types/studio";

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

function isValidProviderId(value: unknown): value is ProviderId {
  return (
    typeof value === "string" &&
    (PROVIDER_IDS as readonly string[]).includes(value)
  );
}

function normalizeModelTarget(raw: unknown): ModelTarget | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (!isValidProviderId(obj.providerId)) {
    return null;
  }
  if (typeof obj.modelId !== "string" || obj.modelId.trim().length === 0) {
    return null;
  }
  return {
    providerId: obj.providerId,
    modelId: obj.modelId,
  };
}

function normalizeWorkspaceParams(raw: unknown): ModelCallParams {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_MODEL_PARAMS };
  }
  return sanitizeModelParams(raw as Partial<ModelCallParams>);
}

function normalizeStage2ParallelSlots(raw: unknown): Stage2RunSlot[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const slots: Stage2RunSlot[] = [];
  const seenSlotIds = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const obj = item as Record<string, unknown>;
    const slotId = typeof obj.slotId === "string" ? obj.slotId.trim() : "";
    if (!slotId || seenSlotIds.has(slotId)) {
      continue;
    }
    if (!isValidProviderId(obj.providerId)) {
      continue;
    }
    if (typeof obj.modelId !== "string" || obj.modelId.trim().length === 0) {
      continue;
    }
    seenSlotIds.add(slotId);
    slots.push({
      slotId,
      providerId: obj.providerId,
      modelId: obj.modelId,
      params:
        obj.params && typeof obj.params === "object" && !Array.isArray(obj.params)
          ? sanitizeModelParams(obj.params as Partial<ModelCallParams>)
          : {},
    });
    if (slots.length >= STAGE2_MAX_PARALLEL_MODELS) {
      break;
    }
  }
  return slots;
}

/**
 * Whitelist and sanitize a workspace state payload on read and write, stripping legacy
 * temperature/target keys and out-of-range model parameter values.
 */
export function normalizeGlobalWorkspaceState(
  raw: unknown,
  activeBranch: string,
  revision: number,
): GlobalWorkspaceStatePayload {
  const defaults = createDefaultGlobalWorkspaceState(activeBranch);
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  const rawComparisonUi =
    obj.comparisonUi && typeof obj.comparisonUi === "object" && !Array.isArray(obj.comparisonUi)
      ? (obj.comparisonUi as Record<string, unknown>)
      : {};
  const rawUiPrefs =
    obj.uiPreferences && typeof obj.uiPreferences === "object" && !Array.isArray(obj.uiPreferences)
      ? (obj.uiPreferences as Record<string, unknown>)
      : {};

  const scope =
    rawComparisonUi.scope === "mine" ||
    rawComparisonUi.scope === "branch" ||
    rawComparisonUi.scope === "team"
      ? rawComparisonUi.scope
      : defaults.comparisonUi.scope;
  const viewMode =
    rawComparisonUi.viewMode === "table" || rawComparisonUi.viewMode === "cards"
      ? rawComparisonUi.viewMode
      : defaults.comparisonUi.viewMode;
  const selectedGroupId =
    typeof rawComparisonUi.selectedGroupId === "string" &&
    rawComparisonUi.selectedGroupId.length > 0
      ? rawComparisonUi.selectedGroupId
      : null;

  const theme =
    rawUiPrefs.theme === "light" ||
    rawUiPrefs.theme === "dark" ||
    rawUiPrefs.theme === "system"
      ? rawUiPrefs.theme
      : defaults.uiPreferences.theme;
  const fontSize =
    rawUiPrefs.fontSize === "sm" ||
    rawUiPrefs.fontSize === "md" ||
    rawUiPrefs.fontSize === "lg" ||
    rawUiPrefs.fontSize === "xl"
      ? rawUiPrefs.fontSize
      : defaults.uiPreferences.fontSize;

  return {
    activeBranch,
    revision,
    stage1Target: normalizeModelTarget(obj.stage1Target),
    stage1Params: normalizeWorkspaceParams(obj.stage1Params),
    stage1Collapsed:
      typeof obj.stage1Collapsed === "boolean"
        ? obj.stage1Collapsed
        : defaults.stage1Collapsed,
    stage2ParallelMode:
      typeof obj.stage2ParallelMode === "boolean"
        ? obj.stage2ParallelMode
        : defaults.stage2ParallelMode,
    stage2SingleTarget: normalizeModelTarget(obj.stage2SingleTarget),
    stage2ParallelSlots: normalizeStage2ParallelSlots(obj.stage2ParallelSlots),
    stage2SingleParams: normalizeWorkspaceParams(obj.stage2SingleParams),
    stage2Collapsed:
      typeof obj.stage2Collapsed === "boolean"
        ? obj.stage2Collapsed
        : defaults.stage2Collapsed,
    comparisonUi: {
      selectedGroupId,
      scope,
      viewMode,
    },
    uiPreferences: {
      theme,
      fontSize,
    },
    onboardingTour: normalizeOnboardingTourState(
      obj.onboardingTour as Partial<OnboardingTourState> | null | undefined,
    ),
  };
}
