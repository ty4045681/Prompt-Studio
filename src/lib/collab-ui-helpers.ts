import type { ProviderSecretUpdateInput } from "@/modules/workspace-sync/domain/models";
import type {
  ProviderId,
  ProviderPublicInfo,
  ProviderUserOverridesMap,
} from "@/types/studio";

export function buildProviderSavePayload(params: {
  providers: ProviderPublicInfo[];
  draft: ProviderUserOverridesMap;
  clearedKeyProviders: Partial<Record<ProviderId, boolean>>;
}): Partial<Record<ProviderId, ProviderSecretUpdateInput>> {
  const payload: Partial<Record<ProviderId, ProviderSecretUpdateInput>> = {};

  for (const provider of params.providers) {
    const cfg = params.draft[provider.id];
    const cleared = Boolean(params.clearedKeyProviders[provider.id]);
    const typedKey = cfg?.apiKey?.trim() ?? "";
    const hasServerKey = Boolean(provider.hasUserKey);
    const keepExistingKey = !cleared && typedKey.length === 0 && hasServerKey;

    payload[provider.id] = {
      ...(typedKey ? { apiKey: typedKey } : {}),
      keepExistingKey,
      clearKey: cleared,
      baseUrl: cfg?.baseUrl?.trim() ?? "",
      customModels: cfg?.customModels ?? [],
    };
  }

  return payload;
}

export function hasLegacyLocalOverrides(
  localOverrides: ProviderUserOverridesMap,
  serverProviders: ProviderPublicInfo[],
): boolean {
  const serverHasAnyKey = serverProviders.some((p) => p.hasUserKey);
  if (serverHasAnyKey) return false;
  return Object.values(localOverrides).some(
    (cfg) =>
      Boolean(cfg?.apiKey?.trim()) ||
      Boolean(cfg?.baseUrl?.trim()) ||
      (cfg?.customModels?.length ?? 0) > 0,
  );
}

export function formatBranchBadgeSummary(params: {
  name: string;
  isProtected: boolean;
  isDirty: boolean;
  behindCount: number;
  aheadCount: number;
}): { statusLabel: string; hasPendingWork: boolean } {
  if (params.isProtected) {
    return { statusLabel: "只读基线", hasPendingWork: false };
  }
  const parts: string[] = [];
  if (params.isDirty) parts.push("有未提交");
  if (params.behindCount > 0) parts.push(`落后 ${params.behindCount}`);
  if (params.aheadCount > 0) parts.push(`领先 ${params.aheadCount}`);
  return {
    statusLabel: parts.length > 0 ? parts.join(" · ") : "与主干一致",
    hasPendingWork: params.isDirty || params.behindCount > 0 || params.aheadCount > 0,
  };
}
