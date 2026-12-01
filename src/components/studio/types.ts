import { STAGE2_MAX_PARALLEL_MODELS } from "@/lib/constants";
import type {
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

export function getProviderModels(
  provider: ProviderPublicInfo,
  overrides: ProviderUserOverridesMap,
  remoteModels?: RemoteModelsMap,
): string[] {
  const custom = overrides[provider.id]?.customModels ?? [];
  const remote = remoteModels?.[provider.id]?.models ?? [];
  const merged: string[] = [];
  const seen = new Set<string>();

  for (const list of [custom, remote]) {
    for (const m of list) {
      const trimmed = m.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        merged.push(trimmed);
      }
    }
  }
  return merged;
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
  result: Stage1Output;
  renderedPrompt: RenderedPrompt;
  rawResponse: string;
  latencyMs: number;
  usage: TokenUsage | null;
}

export interface Stage2RunSuccessView {
  ok: true;
  providerId: ProviderId;
  modelId: string;
  result: Stage2Output;
  rawResponse: string;
  latencyMs: number;
  usage: TokenUsage | null;
}

export interface Stage2RunFailureView {
  ok: false;
  providerId: ProviderId;
  modelId: string;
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
