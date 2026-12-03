"use client";

import * as React from "react";
import {
  AlertCircle,
  Check,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  UploadCloud,
  X,
} from "lucide-react";
import { ContextualHelpPopover } from "@/components/studio/contextual-help-popover";
import {
  evaluateBulkAddRemoteModels,
  isProviderReady,
  mergeBulkAddRemoteModels,
  shouldSyncProviderDraftFromOverrides,
  type RemoteModelsMap,
} from "@/components/studio/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { buildProviderSavePayload } from "@/lib/collab-ui-helpers";
import { BULK_ADD_REMOTE_CAP } from "@/lib/constants";
import type { ProviderSecretUpdateInput } from "@/modules/workspace-sync/domain/models";
import { cn } from "@/lib/utils";
import type {
  ProviderId,
  ProviderPublicInfo,
  ProviderUserOverridesMap,
} from "@/types/studio";

const REMOTE_DISPLAY_CAP = 30;

interface ProviderConfigSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  providers: ProviderPublicInfo[];
  overrides: ProviderUserOverridesMap;
  remoteModels: RemoteModelsMap;
  hasLegacyLocalOverrides?: boolean;
  onImportLegacyOverrides?: () => Promise<void>;
  onSaveProviderConfigs: (
    payload: Partial<Record<ProviderId, ProviderSecretUpdateInput>>,
    nextOverrides: ProviderUserOverridesMap,
  ) => Promise<{ ok: boolean; message?: string }>;
  onFetchModels: (providerId: ProviderId, overridesSnapshot?: ProviderUserOverridesMap) => void;
  onFetchAllReadyModels: () => void;
}

export function ProviderConfigSheet({
  open,
  onOpenChange,
  providers,
  overrides,
  remoteModels,
  hasLegacyLocalOverrides,
  onImportLegacyOverrides,
  onSaveProviderConfigs,
  onFetchModels,
  onFetchAllReadyModels,
}: ProviderConfigSheetProps) {
  const [draft, setDraft] = React.useState<ProviderUserOverridesMap>(overrides);
  const [clearedKeyProviders, setClearedKeyProviders] = React.useState<
    Partial<Record<ProviderId, boolean>>
  >({});
  const [visibleKeys, setVisibleKeys] = React.useState<Record<string, boolean>>({});
  const [newModelInputs, setNewModelInputs] = React.useState<Record<string, string>>(
    {},
  );
  const [remoteFilters, setRemoteFilters] = React.useState<Record<string, string>>({});
  const [expandedRemote, setExpandedRemote] = React.useState<Record<string, boolean>>(
    {},
  );
  const [validationErrors, setValidationErrors] = React.useState<
    Record<string, string>
  >({});
  const [saving, setSaving] = React.useState(false);
  const [importingLegacy, setImportingLegacy] = React.useState(false);
  const [saveFeedback, setSaveFeedback] = React.useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const wasOpenRef = React.useRef(false);
  const dirtyRef = React.useRef(false);
  const draftRef = React.useRef<ProviderUserOverridesMap>(overrides);
  const clearedRef = React.useRef<Partial<Record<ProviderId, boolean>>>({});
  const lastSyncedOverridesRef = React.useRef<ProviderUserOverridesMap>(overrides);
  const inFlightPersistsRef = React.useRef(0);
  const persistQueueRef = React.useRef<Promise<boolean>>(Promise.resolve(true));

  const setDraftSynced = (
    updater:
      | ProviderUserOverridesMap
      | ((prev: ProviderUserOverridesMap) => ProviderUserOverridesMap),
  ) => {
    const next =
      typeof updater === "function" ? updater(draftRef.current) : updater;
    draftRef.current = next;
    setDraft(next);
    return next;
  };

  const setClearedSynced = (
    updater:
      | Partial<Record<ProviderId, boolean>>
      | ((
          prev: Partial<Record<ProviderId, boolean>>,
        ) => Partial<Record<ProviderId, boolean>>),
  ) => {
    const next =
      typeof updater === "function" ? updater(clearedRef.current) : updater;
    clearedRef.current = next;
    setClearedKeyProviders(next);
    return next;
  };

  React.useEffect(() => {
    const syncMode = shouldSyncProviderDraftFromOverrides({
      open,
      wasOpen: wasOpenRef.current,
      overridesChanged: overrides !== lastSyncedOverridesRef.current,
      isDirty: dirtyRef.current,
      inFlightPersists: inFlightPersistsRef.current,
    });
    if (syncMode === "open") {
      setDraftSynced(overrides);
      setClearedSynced({});
      setValidationErrors({});
      setSaveFeedback(null);
      dirtyRef.current = false;
      lastSyncedOverridesRef.current = overrides;
    } else if (syncMode === "external") {
      setDraftSynced(overrides);
      setClearedSynced({});
      setValidationErrors({});
      lastSyncedOverridesRef.current = overrides;
    }
    wasOpenRef.current = open;
  }, [open, overrides]);

  const anyLoading = providers.some((p) => remoteModels[p.id]?.loading);

  const executePersist = async (
    nextMap: ProviderUserOverridesMap,
    nextCleared: Partial<Record<ProviderId, boolean>>,
  ): Promise<boolean> => {
    setSaving(true);
    setSaveFeedback(null);
    try {
      const payload = buildProviderSavePayload({
        providers,
        draft: nextMap,
        clearedKeyProviders: nextCleared,
      });
      const res = await onSaveProviderConfigs(payload, nextMap);
      if (!res.ok) {
        setSaveFeedback({ type: "error", text: res.message ?? "保存渠道配置失败" });
      } else {
        // Only clear dirtyRef when no newer edits occurred while this save was in flight.
        if (draftRef.current === nextMap && clearedRef.current === nextCleared) {
          dirtyRef.current = false;
        }
        setDraftSynced((prev) => {
          const updated: ProviderUserOverridesMap = { ...prev };
          for (const [pid, submittedCfg] of Object.entries(nextMap)) {
            const k = pid as ProviderId;
            const liveCfg = updated[k];
            if (!liveCfg || !submittedCfg) continue;
            if ((liveCfg.apiKey ?? "") === (submittedCfg.apiKey ?? "")) {
              const copy = { ...liveCfg };
              delete copy.apiKey;
              updated[k] = copy;
            }
          }
          return updated;
        });
        setClearedSynced((prev) => {
          const remaining: Partial<Record<ProviderId, boolean>> = {};
          for (const [pid, flag] of Object.entries(prev)) {
            if (flag && !nextCleared[pid as ProviderId]) {
              remaining[pid as ProviderId] = true;
            }
          }
          return remaining;
        });
        setSaveFeedback({ type: "success", text: "已加密保存至云端账号" });
      }
      return res.ok;
    } finally {
      setSaving(false);
    }
  };

  const persistNow = (): Promise<boolean> => {
    inFlightPersistsRef.current += 1;
    const nextRun = persistQueueRef.current
      .catch(() => false)
      .then(() => executePersist(draftRef.current, clearedRef.current))
      .finally(() => {
        inFlightPersistsRef.current = Math.max(0, inFlightPersistsRef.current - 1);
      });
    persistQueueRef.current = nextRun;
    return nextRun;
  };

  const handleImportLegacy = async () => {
    if (!onImportLegacyOverrides || importingLegacy) return;
    setImportingLegacy(true);
    setSaveFeedback(null);
    // Allow incoming overrides from import/bootstrap to refresh draftRef cleanly.
    dirtyRef.current = false;
    try {
      await onImportLegacyOverrides();
    } finally {
      setImportingLegacy(false);
    }
  };

  const validateProvider = (
    provider: ProviderPublicInfo,
    nextMap: ProviderUserOverridesMap,
    nextCleared: Partial<Record<ProviderId, boolean>>,
  ): boolean => {
    const cfg = nextMap[provider.id] ?? { customModels: [] };
    const hasBase = Boolean(cfg.baseUrl?.trim());
    const hasNewKey = Boolean(cfg.apiKey?.trim());
    const keepsOldKey =
      Boolean(provider.hasUserKey) && !nextCleared[provider.id] && !hasNewKey;
    if (hasBase && !hasNewKey && !keepsOldKey) {
      setValidationErrors((errs) => ({
        ...errs,
        [provider.id]: "自定义 Base URL 必须同时填写个人 API Key",
      }));
      return false;
    }
    setValidationErrors((errs) => {
      const copy = { ...errs };
      delete copy[provider.id];
      return copy;
    });
    return true;
  };

  const updateField = (
    provider: ProviderPublicInfo,
    patch: { apiKey?: string; baseUrl?: string },
  ) => {
    dirtyRef.current = true;
    const nextCleared =
      patch.apiKey !== undefined && patch.apiKey.trim().length > 0
        ? setClearedSynced((prev) => ({ ...prev, [provider.id]: false }))
        : clearedRef.current;

    setDraftSynced((prev) => {
      const current = prev[provider.id] ?? { customModels: [] };
      const updated = { ...current, ...patch };
      const nextMap = { ...prev, [provider.id]: updated };
      validateProvider(provider, nextMap, nextCleared);
      return nextMap;
    });
  };

  const handleFieldBlur = async (provider: ProviderPublicInfo) => {
    if (!dirtyRef.current) return;
    if (!validateProvider(provider, draftRef.current, clearedRef.current)) return;
    const ok = await persistNow();
    if (ok && isProviderReady(provider, draftRef.current, clearedRef.current)) {
      onFetchModels(provider.id, draftRef.current);
    }
  };

  const addCustomModel = async (provider: ProviderPublicInfo) => {
    const modelId = (newModelInputs[provider.id] ?? "").trim();
    if (!modelId) return;
    const current = draftRef.current[provider.id] ?? { customModels: [] };
    if (current.customModels.includes(modelId)) {
      setNewModelInputs((prev) => ({ ...prev, [provider.id]: "" }));
      return;
    }
    const nextMap = setDraftSynced((prev) => {
      const cur = prev[provider.id] ?? { customModels: [] };
      return {
        ...prev,
        [provider.id]: {
          ...cur,
          customModels: cur.customModels.includes(modelId)
            ? cur.customModels
            : [...cur.customModels, modelId],
        },
      };
    });
    setNewModelInputs((prev) => ({ ...prev, [provider.id]: "" }));
    if (validateProvider(provider, nextMap, clearedRef.current)) {
      await persistNow();
    }
  };

  const removeCustomModel = async (provider: ProviderPublicInfo, modelId: string) => {
    const nextMap = setDraftSynced((prev) => {
      const cur = prev[provider.id] ?? { customModels: [] };
      return {
        ...prev,
        [provider.id]: {
          ...cur,
          customModels: cur.customModels.filter((m) => m !== modelId),
        },
      };
    });
    if (validateProvider(provider, nextMap, clearedRef.current)) {
      await persistNow();
    }
  };

  const toggleModelFromRemote = async (provider: ProviderPublicInfo, modelId: string) => {
    const nextMap = setDraftSynced((prev) => {
      const cur = prev[provider.id] ?? { customModels: [] };
      const exists = cur.customModels.includes(modelId);
      const nextModels = exists
        ? cur.customModels.filter((m) => m !== modelId)
        : [...cur.customModels, modelId];
      return {
        ...prev,
        [provider.id]: {
          ...cur,
          customModels: nextModels,
        },
      };
    });
    if (validateProvider(provider, nextMap, clearedRef.current)) {
      await persistNow();
    }
  };

  const clearCustomModels = async (provider: ProviderPublicInfo) => {
    const nextMap = setDraftSynced((prev) => {
      const cur = prev[provider.id] ?? { customModels: [] };
      return {
        ...prev,
        [provider.id]: {
          ...cur,
          customModels: [],
        },
      };
    });
    if (validateProvider(provider, nextMap, clearedRef.current)) {
      await persistNow();
    }
  };

  const bulkAddFilteredRemote = async (
    provider: ProviderPublicInfo,
    filteredRemote: string[],
  ) => {
    const curModels = draftRef.current[provider.id]?.customModels ?? [];
    if (!evaluateBulkAddRemoteModels(filteredRemote, curModels).allowed) return;
    const nextMap = setDraftSynced((prev) => {
      const cur = prev[provider.id] ?? { customModels: [] };
      return {
        ...prev,
        [provider.id]: {
          ...cur,
          customModels: mergeBulkAddRemoteModels(cur.customModels, filteredRemote),
        },
      };
    });
    if (validateProvider(provider, nextMap, clearedRef.current)) {
      await persistNow();
    }
  };

  const clearProviderOverride = async (provider: ProviderPublicInfo) => {
    setClearedSynced((prev) => ({ ...prev, [provider.id]: true }));
    setDraftSynced((prev) => {
      const nextMap = { ...prev };
      delete nextMap[provider.id];
      return nextMap;
    });
    setValidationErrors((errs) => {
      const copy = { ...errs };
      delete copy[provider.id];
      return copy;
    });
    await persistNow();
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="max-w-2xl p-0">
        <SheetHeader className="flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <SheetTitle>模型与 API Key 配置</SheetTitle>
            <ContextualHelpPopover topicId="providers-config" />
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={anyLoading}
              onClick={onFetchAllReadyModels}
              className="h-8 gap-1.5 px-2.5 text-xs"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", anyLoading && "animate-spin")} />
              全部刷新
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={saving || Object.keys(validationErrors).length > 0}
              onClick={() => void persistNow()}
              className="h-8 gap-1.5 px-3 text-xs"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              保存配置
            </Button>
          </div>
        </SheetHeader>

        <ScrollArea className="flex-1 px-6 py-4">
          <div className="space-y-4 pb-8">
            {hasLegacyLocalOverrides && onImportLegacyOverrides && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-300 bg-blue-50 px-4 py-2.5 text-xs text-blue-900 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-200">
                <span>检测到当前浏览器保存过旧版单机 Key，可一键加密同步到云端账号：</span>
                <Button
                  type="button"
                  size="sm"
                  disabled={importingLegacy}
                  onClick={() => void handleImportLegacy()}
                  className="h-7 gap-1 px-2.5 text-xs"
                >
                  {importingLegacy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <UploadCloud className="h-3.5 w-3.5" />
                  )}
                  导入到当前账号
                </Button>
              </div>
            )}

            {saveFeedback && (
              <div
                className={
                  saveFeedback.type === "error"
                    ? "rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/70 dark:text-rose-200"
                    : "rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-200"
                }
              >
                {saveFeedback.text}
              </div>
            )}

            {providers.map((provider) => {
              const cfg = draft[provider.id] ?? { customModels: [] };
              const ready = isProviderReady(provider, draft, clearedKeyProviders);
              const hasServerKey = Boolean(provider.hasUserKey) && !clearedKeyProviders[provider.id];
              const usingUserKey = Boolean(cfg.apiKey?.trim()) || hasServerKey;
              const errorMsg = validationErrors[provider.id];
              const isVisible = Boolean(visibleKeys[provider.id]);
              const remoteState = remoteModels[provider.id];
              const remoteFilter = (remoteFilters[provider.id] ?? "")
                .trim()
                .toLowerCase();
              const allRemote = remoteState?.models ?? [];
              const filteredRemote = remoteFilter
                ? allRemote.filter((m) => m.toLowerCase().includes(remoteFilter))
                : allRemote;
              const isRemoteExpanded = Boolean(expandedRemote[provider.id]);
              const visibleRemote =
                remoteFilter || isRemoteExpanded
                  ? filteredRemote
                  : filteredRemote.slice(0, REMOTE_DISPLAY_CAP);
              const hiddenRemoteCount = filteredRemote.length - visibleRemote.length;
              const bulkState = evaluateBulkAddRemoteModels(
                filteredRemote,
                cfg.customModels,
              );

              return (
                <div
                  key={provider.id}
                  className="space-y-3 rounded-xl border border-border bg-muted/30 p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`h-2.5 w-2.5 rounded-full ${
                          ready ? "bg-emerald-500" : "bg-slate-400 dark:bg-slate-600"
                        }`}
                      />
                      <span className="text-sm font-semibold text-foreground">
                        {provider.name}
                      </span>
                      {usingUserKey ? (
                        <Badge variant="info">
                          已托管个人 Key{hasServerKey && provider.keyMask ? ` (${provider.keyMask})` : ""}
                        </Badge>
                      ) : provider.hasDefaultKey ? (
                        <Badge variant="success">默认 Key 已配置</Badge>
                      ) : (
                        <Badge variant="secondary">未配置 Key</Badge>
                      )}
                    </div>

                    {(usingUserKey || cfg.baseUrl || cfg.customModels.length > 0) && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void clearProviderOverride(provider)}
                        className="h-7 gap-1 px-2 text-xs text-muted-foreground"
                      >
                        <RotateCcw className="h-3 w-3" />
                        清除个人配置
                      </Button>
                    )}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor={`key-${provider.id}`}>
                        个人 API Key（只写加密托管）
                      </Label>
                      <div className="relative">
                        <Input
                          id={`key-${provider.id}`}
                          type={isVisible ? "text" : "password"}
                          value={cfg.apiKey ?? ""}
                          onChange={(e) =>
                            updateField(provider, { apiKey: e.target.value })
                          }
                          onBlur={() => void handleFieldBlur(provider)}
                          placeholder={
                            hasServerKey
                              ? `已加密保存 (${provider.keyMask})，留空保持不变`
                              : provider.hasDefaultKey
                                ? "留空使用服务端默认 Key"
                                : "输入该渠道 API Key"
                          }
                          className="pr-9 font-mono text-xs"
                        />
                        <button
                          type="button"
                          aria-label={isVisible ? "隐藏 Key" : "显示 Key"}
                          onClick={() =>
                            setVisibleKeys((prev) => ({
                              ...prev,
                              [provider.id]: !prev[provider.id],
                            }))
                          }
                          className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded p-1 text-muted-foreground hover:text-foreground"
                        >
                          {isVisible ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor={`base-${provider.id}`}>自定义 Base URL</Label>
                      <Input
                        id={`base-${provider.id}`}
                        type="url"
                        value={cfg.baseUrl ?? ""}
                        onChange={(e) =>
                          updateField(provider, { baseUrl: e.target.value })
                        }
                        onBlur={() => void handleFieldBlur(provider)}
                        placeholder={provider.defaultBaseUrl}
                        className="font-mono text-xs"
                      />
                    </div>
                  </div>

                  {errorMsg && (
                    <div className="flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/70 dark:text-rose-200">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      <span>{errorMsg}</span>
                    </div>
                  )}

                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Label>模型列表</Label>
                        {cfg.customModels.length > 0 && (
                          <>
                            <Badge
                              variant="info"
                              className="font-mono text-[11px] tabular-nums"
                            >
                              已添加 {cfg.customModels.length}
                            </Badge>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => void clearCustomModels(provider)}
                              className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-destructive"
                            >
                              清空已选
                            </Button>
                          </>
                        )}
                        {remoteState && remoteState.models.length > 0 && (
                          <Badge
                            variant="secondary"
                            className="font-mono text-[11px] tabular-nums"
                          >
                            服务端 {remoteState.models.length} 个
                          </Badge>
                        )}
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!ready || Boolean(errorMsg) || Boolean(remoteState?.loading)}
                        onClick={() => onFetchModels(provider.id, draft)}
                        className="h-7 gap-1 px-2 text-xs"
                      >
                        <RefreshCw
                          className={cn(
                            "h-3 w-3",
                            remoteState?.loading && "animate-spin",
                          )}
                        />
                        {remoteState?.loading ? "获取中…" : "获取模型"}
                      </Button>
                    </div>

                    {remoteState?.error && (
                      <div className="flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span className="break-all">{remoteState.error}</span>
                      </div>
                    )}

                    {cfg.customModels.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {cfg.customModels.map((m) => (
                          <Badge
                            key={m}
                            variant="info"
                            className="gap-1 font-mono text-[11px]"
                          >
                            <span>{m}</span>
                            <button
                              type="button"
                              aria-label={`移除模型 ${m}`}
                              onClick={() => void removeCustomModel(provider, m)}
                              className="cursor-pointer rounded-full hover:bg-black/10 dark:hover:bg-white/10"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </Badge>
                        ))}
                      </div>
                    )}

                    {allRemote.length > 0 && (
                      <div className="space-y-2 rounded-lg border border-border bg-card/70 p-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-muted-foreground">
                            服务端可用模型
                          </span>
                          <div className="flex items-center gap-2">
                            <div className="relative w-44">
                              <Search className="pointer-events-none absolute top-1/2 left-2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
                              <Input
                                value={remoteFilters[provider.id] ?? ""}
                                onChange={(e) =>
                                  setRemoteFilters((prev) => ({
                                    ...prev,
                                    [provider.id]: e.target.value,
                                  }))
                                }
                                placeholder="筛选服务端模型…"
                                className="h-7 pl-6 text-[11px]"
                              />
                            </div>
                            <span
                              title={
                                bulkState.allowed
                                  ? `添加当前筛选的 ${bulkState.addable.length} 个模型`
                                  : bulkState.disabledReason
                              }
                              className="inline-flex shrink-0"
                            >
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={!bulkState.allowed}
                                onClick={() =>
                                  void bulkAddFilteredRemote(provider, filteredRemote)
                                }
                                className="h-7 gap-1 px-2 text-[11px]"
                              >
                                <Plus className="h-3 w-3" />
                                添加筛选结果
                              </Button>
                            </span>
                          </div>
                        </div>
                        {filteredRemote.length > BULK_ADD_REMOTE_CAP && (
                          <p className="text-[11px] text-muted-foreground">
                            当前匹配 {filteredRemote.length} 个模型，请先输入关键词缩小至{" "}
                            {BULK_ADD_REMOTE_CAP} 个以内再批量添加
                          </p>
                        )}
                        <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto overscroll-contain pr-1">
                          {visibleRemote.map((m) => {
                            const isAdded = cfg.customModels.includes(m);
                            return (
                              <button
                                key={m}
                                type="button"
                                aria-pressed={isAdded}
                                title={
                                  isAdded
                                    ? "点击移除该模型"
                                    : "点击添加到已选模型"
                                }
                                onClick={() =>
                                  void toggleModelFromRemote(provider, m)
                                }
                                className={cn(
                                  "inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                  isAdded
                                    ? "border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/70 dark:text-blue-200 dark:hover:bg-blue-950"
                                    : "border-border bg-secondary text-secondary-foreground hover:border-primary/50 hover:bg-accent hover:text-accent-foreground",
                                )}
                              >
                                {isAdded ? (
                                  <Check className="h-3 w-3 shrink-0" />
                                ) : (
                                  <Plus className="h-3 w-3 shrink-0 opacity-70" />
                                )}
                                <span>{m}</span>
                              </button>
                            );
                          })}
                          {visibleRemote.length === 0 && (
                            <span className="text-[11px] text-muted-foreground">
                              无匹配模型
                            </span>
                          )}
                        </div>
                        {hiddenRemoteCount > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedRemote((prev) => ({
                                ...prev,
                                [provider.id]: true,
                              }))
                            }
                            className="cursor-pointer text-[11px] font-medium text-primary hover:underline"
                          >
                            展开其余 {hiddenRemoteCount} 个服务端模型
                          </button>
                        )}
                      </div>
                    )}

                    <div className="flex items-center gap-2 pt-1">
                      <Input
                        value={newModelInputs[provider.id] ?? ""}
                        onChange={(e) =>
                          setNewModelInputs((prev) => ({
                            ...prev,
                            [provider.id]: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void addCustomModel(provider);
                          }
                        }}
                        placeholder="新增模型 ID"
                        className="h-8 font-mono text-xs"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void addCustomModel(provider)}
                        className="h-8 shrink-0 gap-1 text-xs"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        添加
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}
