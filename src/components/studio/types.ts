import { BULK_ADD_REMOTE_CAP, STAGE2_MAX_PARALLEL_MODELS } from "@/lib/constants";
import type {
  ModelCallParams,
  ModelTarget,
  ProviderId,
  ProviderPublicInfo,
  ProviderUserOverridesMap,
  RenderedPrompt,
  Stage1Output,
  Stage2Output,
  TokenUsage,
} from "@/types/studio";

export const OVERRIDES_STORAGE_KEY = "car_rec_provider_overrides_v1";

export function loadProviderOverrides(): ProviderUserOverridesMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(OVERRIDES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as ProviderUserOverridesMap)
      : {};
  } catch {
    return {};
  }
}

export function saveProviderOverrides(map: ProviderUserOverridesMap): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(OVERRIDES_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function buildUserCredentialsPayload(
  overrides: ProviderUserOverridesMap,
): Record<string, { apiKey?: string; baseUrl?: string }> {
  const payload: Record<string, { apiKey?: string; baseUrl?: string }> = {};
  for (const [providerId, cfg] of Object.entries(overrides)) {
    if (!cfg) continue;
    const apiKey = cfg.apiKey?.trim();
    const baseUrl = cfg.baseUrl?.trim();
    if (apiKey || baseUrl) {
      payload[providerId] = {
        ...(apiKey ? { apiKey } : {}),
        ...(baseUrl ? { baseUrl } : {}),
      };
    }
  }
  return payload;
}

export function isProviderReady(
  provider: ProviderPublicInfo,
  overrides: ProviderUserOverridesMap,
  clearedKeyProviders?: Partial<Record<ProviderId, boolean>>,
): boolean {
  const userCfg = overrides[provider.id];
  const hasNewKey = Boolean(userCfg?.apiKey?.trim());
  const hasStoredKey = Boolean(
    provider.hasUserKey && !clearedKeyProviders?.[provider.id],
  );
  const hasUserKey = hasNewKey || hasStoredKey;
  const hasCustomBase = Boolean(userCfg?.baseUrl?.trim() || provider.customBaseUrl?.trim());
  if (hasCustomBase) {
    return hasUserKey;
  }
  return hasUserKey || provider.hasDefaultKey;
}

export interface RemoteModelsState {
  models: string[];
  loading: boolean;
  error: string | null;
  fetchedAt: number | null;
}

export type RemoteModelsMap = Partial<Record<ProviderId, RemoteModelsState>>;

function dedupeTrimmedModels(models: string[]): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const m of models) {
    const trimmed = m.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      unique.push(trimmed);
    }
  }
  return unique;
}

export function getProviderModels(
  provider: ProviderPublicInfo,
  overrides: ProviderUserOverridesMap,
): string[] {
  return dedupeTrimmedModels(overrides[provider.id]?.customModels ?? []);
}

export function listAvailableWhitelistTargets(
  providers: ProviderPublicInfo[],
  overrides: ProviderUserOverridesMap,
): ModelTarget[] {
  const ordered = [
    ...providers.filter((p) => isProviderReady(p, overrides)),
    ...providers.filter((p) => !isProviderReady(p, overrides)),
  ];
  const targets: ModelTarget[] = [];
  for (const p of ordered) {
    for (const modelId of getProviderModels(p, overrides)) {
      targets.push({ providerId: p.id, modelId });
    }
  }
  return targets;
}

export function evaluateBulkAddRemoteModels(
  filteredRemote: string[],
  currentCustomModels: string[],
  cap = BULK_ADD_REMOTE_CAP,
): { allowed: boolean; addable: string[]; disabledReason?: string } {
  const uniqueFiltered = dedupeTrimmedModels(filteredRemote);
  if (uniqueFiltered.length === 0) {
    return {
      allowed: false,
      addable: [],
      disabledReason: "当前筛选无可用模型",
    };
  }
  if (uniqueFiltered.length > cap) {
    return {
      allowed: false,
      addable: [],
      disabledReason: `请先输入关键词将结果缩小至 ${cap} 个以内再批量添加`,
    };
  }
  const existing = new Set(
    currentCustomModels.map((m) => m.trim()).filter(Boolean),
  );
  const addable = uniqueFiltered.filter((m) => !existing.has(m));
  if (addable.length === 0) {
    return {
      allowed: false,
      addable: [],
      disabledReason: "当前筛选结果均已添加",
    };
  }
  return { allowed: true, addable };
}

export function mergeBulkAddRemoteModels(
  currentCustomModels: string[],
  filteredRemote: string[],
  cap = BULK_ADD_REMOTE_CAP,
): string[] {
  const evaluation = evaluateBulkAddRemoteModels(
    filteredRemote,
    currentCustomModels,
    cap,
  );
  if (!evaluation.allowed) {
    return currentCustomModels;
  }
  return [...currentCustomModels, ...evaluation.addable];
}

export type ProviderDraftSyncMode = "open" | "external" | "none";

export interface ProviderDraftSyncArgs {
  open: boolean;
  wasOpen: boolean;
  overridesChanged: boolean;
  isDirty: boolean;
  inFlightPersists: number;
}

/**
 * Determine whether `ProviderConfigSheet` should re-sync its local draft from `overrides`.
 */
export function shouldSyncProviderDraftFromOverrides({
  open,
  wasOpen,
  overridesChanged,
  isDirty,
  inFlightPersists,
}: ProviderDraftSyncArgs): ProviderDraftSyncMode {
  if (!open) {
    return "none";
  }
  if (!wasOpen) {
    return "open";
  }
  if (overridesChanged && !isDirty && inFlightPersists === 0) {
    return "external";
  }
  return "none";
}

export function encodeModelTarget(target: ModelTarget): string {
  return `${target.providerId}::${target.modelId}`;
}

export function decodeModelTarget(encoded: string): ModelTarget | null {
  const idx = encoded.indexOf("::");
  if (idx === -1) return null;
  const providerId = encoded.slice(0, idx) as ProviderId;
  const modelId = encoded.slice(idx + 2);
  if (!providerId || !modelId) return null;
  return { providerId, modelId };
}

export function clampParallelTargets(targets: ModelTarget[]): ModelTarget[] {
  return targets.slice(0, STAGE2_MAX_PARALLEL_MODELS);
}

export interface Stage1RunView {
  providerId: ProviderId;
  modelId: string;
  params: ModelCallParams;
  result: Stage1Output;
  renderedPrompt: RenderedPrompt;
  rawResponse: string;
  latencyMs: number;
  usage: TokenUsage | null;
}

export interface Stage2RunSuccessView {
  ok: true;
  slotId: string;
  providerId: ProviderId;
  modelId: string;
  params: ModelCallParams;
  result: Stage2Output;
  rawResponse: string;
  latencyMs: number;
  usage: TokenUsage | null;
}

export interface Stage2RunFailureView {
  ok: false;
  slotId: string;
  providerId: ProviderId;
  modelId: string;
  params: ModelCallParams;
  errorCode: string;
  message: string;
  detail?: string;
  rawContent?: string;
  latencyMs: number;
}

export type Stage2RunItemView = Stage2RunSuccessView | Stage2RunFailureView;

export function getUrgencyBadgeStyle(level: string): string {
  const normalized = level.trim();
  if (/紧急|critical|urgent/i.test(normalized)) {
    return "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/75 dark:text-rose-200";
  }
  if (/高|high/i.test(normalized)) {
    return "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/75 dark:text-amber-200";
  }
  if (/中|medium/i.test(normalized)) {
    return "border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/75 dark:text-blue-200";
  }
  return "border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200";
}

export function getReminderBadgeStyle(level: string): string {
  const normalized = level.trim();
  if (/语音强|voice|强提醒/i.test(normalized)) {
    return "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/75 dark:text-rose-200";
  }
  if (/强弹窗|弹窗|modal/i.test(normalized)) {
    return "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/75 dark:text-amber-200";
  }
  if (/轻提示|toast/i.test(normalized)) {
    return "border-teal-300 bg-teal-50 text-teal-800 dark:border-teal-800 dark:bg-teal-950/75 dark:text-teal-200";
  }
  return "border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200";
}
