"use client";

import * as React from "react";
import {
  AlertCircle,
  Check,
  Eye,
  EyeOff,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { isProviderReady, type RemoteModelsMap } from "@/components/studio/types";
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
  onSaveOverrides: (next: ProviderUserOverridesMap) => void;
  onFetchModels: (providerId: ProviderId, overridesSnapshot?: ProviderUserOverridesMap) => void;
  onFetchAllReadyModels: () => void;
}

export function ProviderConfigSheet({
  open,
  onOpenChange,
  providers,
  overrides,
  remoteModels,
  onSaveOverrides,
  onFetchModels,
  onFetchAllReadyModels,
}: ProviderConfigSheetProps) {
  const [draft, setDraft] = React.useState<ProviderUserOverridesMap>(overrides);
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
  const dirtyCredentialsRef = React.useRef<Record<string, boolean>>({});

  React.useEffect(() => {
    if (open) {
      setDraft(overrides);
      setValidationErrors({});
      dirtyCredentialsRef.current = {};
    }
  }, [open, overrides]);

  const anyLoading = providers.some((p) => remoteModels[p.id]?.loading);

  const updateField = (
    providerId: ProviderId,
    patch: { apiKey?: string; baseUrl?: string },
  ) => {
    dirtyCredentialsRef.current[providerId] = true;
    setDraft((prev) => {
      const current = prev[providerId] ?? { customModels: [] };
      const updated = { ...current, ...patch };
      const nextMap = { ...prev, [providerId]: updated };
      // Validate custom baseUrl security rule before persisting
      const hasBase = Boolean(updated.baseUrl?.trim());
      const hasKey = Boolean(updated.apiKey?.trim());
      if (hasBase && !hasKey) {
        setValidationErrors((errs) => ({
          ...errs,
          [providerId]: "自定义 Base URL 必须同时填写个人 API Key",
        }));
        return nextMap;
      }
      setValidationErrors((errs) => {
        const copy = { ...errs };
        delete copy[providerId];
        return copy;
      });
      onSaveOverrides(nextMap);
      return nextMap;
    });
  };

  const handleFieldBlur = (provider: ProviderPublicInfo) => {
    if (!dirtyCredentialsRef.current[provider.id]) return;
    dirtyCredentialsRef.current[provider.id] = false;
    if (validationErrors[provider.id]) return;
    if (isProviderReady(provider, draft)) {
      onFetchModels(provider.id, draft);
    }
  };

  const addCustomModel = (providerId: ProviderId) => {
    const modelId = (newModelInputs[providerId] ?? "").trim();
    if (!modelId) return;
    setDraft((prev) => {
      const current = prev[providerId] ?? { customModels: [] };
      if (current.customModels.includes(modelId)) return prev;
      const nextMap = {
        ...prev,
        [providerId]: {
          ...current,
          customModels: [...current.customModels, modelId],
        },
      };
      onSaveOverrides(nextMap);
      return nextMap;
    });
    setNewModelInputs((prev) => ({ ...prev, [providerId]: "" }));
  };

  const removeCustomModel = (providerId: ProviderId, modelId: string) => {
    setDraft((prev) => {
      const current = prev[providerId] ?? { customModels: [] };
      const nextMap = {
        ...prev,
        [providerId]: {
          ...current,
          customModels: current.customModels.filter((m) => m !== modelId),
        },
      };
      onSaveOverrides(nextMap);
      return nextMap;
    });
  };

  const toggleModelFromRemote = (providerId: ProviderId, modelId: string) => {
    setDraft((prev) => {
      const current = prev[providerId] ?? { customModels: [] };
      const exists = current.customModels.includes(modelId);
      const nextModels = exists
        ? current.customModels.filter((m) => m !== modelId)
        : [...current.customModels, modelId];
      const nextMap = {
        ...prev,
        [providerId]: {
          ...current,
          customModels: nextModels,
        },
      };
      onSaveOverrides(nextMap);
      return nextMap;
    });
  };

  const clearProviderOverride = (providerId: ProviderId) => {
    dirtyCredentialsRef.current[providerId] = false;
    setDraft((prev) => {
      const nextMap = { ...prev };
      delete nextMap[providerId];
      onSaveOverrides(nextMap);
      return nextMap;
    });
    setValidationErrors((errs) => {
      const copy = { ...errs };
      delete copy[providerId];
      return copy;
    });
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="max-w-2xl p-0">
        <SheetHeader className="flex-row items-center justify-between gap-3">
          <SheetTitle>模型与 API Key 配置</SheetTitle>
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
        </SheetHeader>

        <ScrollArea className="flex-1 px-6 py-4">
          <div className="space-y-4 pb-8">
            {providers.map((provider) => {
              const cfg = draft[provider.id] ?? { customModels: [] };
              const ready = isProviderReady(provider, draft);
              const usingUserKey = Boolean(cfg.apiKey?.trim());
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
                        <Badge variant="info">使用个人 Key</Badge>
                      ) : provider.hasDefaultKey ? (
                        <Badge variant="success">默认 Key 已配置</Badge>
                      ) : (
                        <Badge variant="secondary">未配置 Key</Badge>
                      )}
                    </div>

                    {(cfg.apiKey || cfg.baseUrl || cfg.customModels.length > 0) && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => clearProviderOverride(provider.id)}
                        className="h-7 gap-1 px-2 text-xs text-muted-foreground"
                      >
                        <RotateCcw className="h-3 w-3" />
                        恢复默认
                      </Button>
                    )}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor={`key-${provider.id}`}>个人 API Key</Label>
                      <div className="relative">
                        <Input
                          id={`key-${provider.id}`}
                          type={isVisible ? "text" : "password"}
                          value={cfg.apiKey ?? ""}
                          onChange={(e) =>
                            updateField(provider.id, { apiKey: e.target.value })
                          }
                          onBlur={() => handleFieldBlur(provider)}
                          placeholder={
                            provider.hasDefaultKey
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
                          updateField(provider.id, { baseUrl: e.target.value })
                        }
                        onBlur={() => handleFieldBlur(provider)}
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
                          <Badge
                            variant="info"
                            className="font-mono text-[11px] tabular-nums"
                          >
                            已添加 {cfg.customModels.length}
                          </Badge>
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
                              onClick={() => removeCustomModel(provider.id, m)}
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
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-muted-foreground">
                            服务端可用模型
                          </span>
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
                        </div>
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
                                  toggleModelFromRemote(provider.id, m)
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
                            addCustomModel(provider.id);
                          }
                        }}
                        placeholder="新增模型 ID"
                        className="h-8 font-mono text-xs"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => addCustomModel(provider.id)}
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
