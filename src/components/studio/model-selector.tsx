"use client";

import * as React from "react";
import { Check, ChevronDown, Layers, Search } from "lucide-react";
import {
  decodeModelTarget,
  encodeModelTarget,
  getProviderModels,
  isProviderReady,
  type RemoteModelsMap,
} from "@/components/studio/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { STAGE2_MAX_PARALLEL_MODELS } from "@/lib/constants";
import { cn } from "@/lib/utils";
import type {
  ModelTarget,
  ProviderPublicInfo,
  ProviderUserOverridesMap,
} from "@/types/studio";

const DEFAULT_VISIBLE_CAP = 16;

interface SingleModelSelectProps {
  providers: ProviderPublicInfo[];
  overrides: ProviderUserOverridesMap;
  remoteModels?: RemoteModelsMap;
  value: ModelTarget | null;
  onChange: (target: ModelTarget) => void;
  disabled?: boolean;
  ariaLabel?: string;
}

export function SingleModelSelect({
  providers,
  overrides,
  remoteModels,
  value,
  onChange,
  disabled,
  ariaLabel = "选择推理模型",
}: SingleModelSelectProps) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [expandedProviders, setExpandedProviders] = React.useState<
    Record<string, boolean>
  >({});

  React.useEffect(() => {
    if (!open) {
      setQuery("");
    }
  }, [open]);

  const activeProvider = value
    ? providers.find((p) => p.id === value.providerId)
    : undefined;
  const activeReady = activeProvider
    ? isProviderReady(activeProvider, overrides)
    : false;
  const encodedValue = value ? encodeModelTarget(value) : "";
  const normalizedQuery = query.trim().toLowerCase();

  let totalModels = 0;
  let renderedGroups = 0;

  const groupNodes = providers.map((provider) => {
    const ready = isProviderReady(provider, overrides);
    const allModels = getProviderModels(provider, overrides, remoteModels);
    totalModels += allModels.length;

    const providerMatches =
      normalizedQuery.length > 0 &&
      provider.name.toLowerCase().includes(normalizedQuery);

    const filtered =
      normalizedQuery.length === 0 || providerMatches
        ? allModels
        : allModels.filter((m) => m.toLowerCase().includes(normalizedQuery));

    if (filtered.length === 0) return null;
    renderedGroups += 1;

    const isExpanded = Boolean(expandedProviders[provider.id]);
    let visibleModels = filtered;
    let hiddenCount = 0;

    if (
      normalizedQuery.length === 0 &&
      !isExpanded &&
      filtered.length > DEFAULT_VISIBLE_CAP
    ) {
      const head = filtered.slice(0, DEFAULT_VISIBLE_CAP);
      if (
        value &&
        value.providerId === provider.id &&
        value.modelId &&
        !head.includes(value.modelId) &&
        filtered.includes(value.modelId)
      ) {
        visibleModels = [...head, value.modelId];
      } else {
        visibleModels = head;
      }
      hiddenCount = filtered.length - visibleModels.length;
    }

    return (
      <div key={provider.id} className="space-y-1">
        <div className="flex items-center justify-between gap-2 px-2 py-1 text-xs font-semibold text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span
              className={`h-2 w-2 rounded-full ${
                ready ? "bg-emerald-500" : "bg-slate-400 dark:bg-slate-600"
              }`}
            />
            <span>{provider.name}</span>
          </span>
          <span className="font-mono text-[10px] tabular-nums">
            {filtered.length}
          </span>
        </div>

        {visibleModels.map((modelId) => {
          const enc = encodeModelTarget({
            providerId: provider.id,
            modelId,
          });
          const isSelected = enc === encodedValue;
          return (
            <button
              key={enc}
              type="button"
              onClick={() => {
                const parsed = decodeModelTarget(enc);
                if (parsed) onChange(parsed);
                setOpen(false);
              }}
              className={cn(
                "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-muted",
                isSelected && "bg-accent text-accent-foreground",
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    ready ? "bg-emerald-500" : "bg-slate-400 dark:bg-slate-600"
                  }`}
                />
                <span className="truncate font-mono">{modelId}</span>
              </span>
              {isSelected && (
                <Check className="h-3.5 w-3.5 shrink-0 text-primary" />
              )}
            </button>
          );
        })}

        {hiddenCount > 0 && (
          <button
            type="button"
            onClick={() =>
              setExpandedProviders((prev) => ({
                ...prev,
                [provider.id]: true,
              }))
            }
            className="w-full cursor-pointer rounded-lg px-2 py-1 text-left text-[11px] font-medium text-primary hover:bg-muted"
          >
            展开其余 {hiddenCount} 个模型
          </button>
        )}
      </div>
    );
  });

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          aria-label={ariaLabel}
          className="h-9 w-[230px] justify-between gap-2 px-3 font-normal sm:w-[260px]"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                activeReady
                  ? "bg-emerald-500"
                  : "bg-slate-400 dark:bg-slate-600"
              }`}
            />
            <span
              className={cn(
                "truncate font-mono text-xs",
                value?.modelId ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {value?.modelId || "选择模型"}
            </span>
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="border-b border-border p-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索模型或厂商…"
              className="h-8 pl-8 text-xs"
            />
          </div>
        </div>
        <div className="max-h-80 overflow-y-auto overscroll-contain p-2">
          {renderedGroups > 0 ? (
            <div className="space-y-3">{groupNodes}</div>
          ) : (
            <div className="px-3 py-6 text-center text-xs text-muted-foreground">
              {normalizedQuery
                ? "无匹配模型"
                : totalModels === 0
                  ? "暂无可用模型，请在「模型与 Key」获取或手动添加"
                  : "暂无可用模型"}
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

interface MultiModelPopoverProps {
  providers: ProviderPublicInfo[];
  overrides: ProviderUserOverridesMap;
  remoteModels?: RemoteModelsMap;
  selected: ModelTarget[];
  onChange: (targets: ModelTarget[]) => void;
  disabled?: boolean;
}

export function MultiModelPopover({
  providers,
  overrides,
  remoteModels,
  selected,
  onChange,
  disabled,
}: MultiModelPopoverProps) {
  const [query, setQuery] = React.useState("");
  const [expandedProviders, setExpandedProviders] = React.useState<
    Record<string, boolean>
  >({});

  const selectedKeys = new Set(selected.map(encodeModelTarget));
  const normalizedQuery = query.trim().toLowerCase();

  const toggleTarget = (target: ModelTarget) => {
    const key = encodeModelTarget(target);
    if (selectedKeys.has(key)) {
      if (selected.length <= 1) return;
      onChange(selected.filter((t) => encodeModelTarget(t) !== key));
      return;
    }
    if (selected.length >= STAGE2_MAX_PARALLEL_MODELS) return;
    onChange([...selected, target]);
  };

  let totalModels = 0;
  let renderedGroups = 0;

  const groupNodes = providers.map((provider) => {
    const ready = isProviderReady(provider, overrides);
    const allModels = getProviderModels(provider, overrides, remoteModels);
    totalModels += allModels.length;

    const providerMatches =
      normalizedQuery.length > 0 &&
      provider.name.toLowerCase().includes(normalizedQuery);

    const filtered =
      normalizedQuery.length === 0 || providerMatches
        ? allModels
        : allModels.filter((m) => m.toLowerCase().includes(normalizedQuery));

    if (filtered.length === 0) return null;
    renderedGroups += 1;

    const isExpanded = Boolean(expandedProviders[provider.id]);
    let visibleModels = filtered;
    let hiddenCount = 0;

    if (
      normalizedQuery.length === 0 &&
      !isExpanded &&
      filtered.length > DEFAULT_VISIBLE_CAP
    ) {
      const head = filtered.slice(0, DEFAULT_VISIBLE_CAP);
      const extraSelected = filtered.filter(
        (m) =>
          !head.includes(m) &&
          selectedKeys.has(
            encodeModelTarget({ providerId: provider.id, modelId: m }),
          ),
      );
      visibleModels = [...head, ...extraSelected];
      hiddenCount = filtered.length - visibleModels.length;
    }

    return (
      <div key={provider.id} className="space-y-1">
        <div className="flex items-center justify-between gap-2 px-2 py-1 text-xs font-semibold text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span
              className={`h-2 w-2 rounded-full ${
                ready ? "bg-emerald-500" : "bg-slate-400 dark:bg-slate-600"
              }`}
            />
            <span>{provider.name}</span>
          </span>
          <span className="font-mono text-[10px] tabular-nums">
            {filtered.length}
          </span>
        </div>
        {visibleModels.map((modelId) => {
          const target = { providerId: provider.id, modelId };
          const key = encodeModelTarget(target);
          const checked = selectedKeys.has(key);
          const limitReached =
            !checked && selected.length >= STAGE2_MAX_PARALLEL_MODELS;

          return (
            <label
              key={key}
              className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-xs transition-colors hover:bg-muted ${
                limitReached ? "cursor-not-allowed opacity-45" : ""
              }`}
            >
              <Checkbox
                checked={checked}
                disabled={limitReached}
                onCheckedChange={() => toggleTarget(target)}
              />
              <span className="truncate font-mono text-foreground">
                {modelId}
              </span>
            </label>
          );
        })}
        {hiddenCount > 0 && (
          <button
            type="button"
            onClick={() =>
              setExpandedProviders((prev) => ({
                ...prev,
                [provider.id]: true,
              }))
            }
            className="w-full cursor-pointer rounded-lg px-2 py-1 text-left text-[11px] font-medium text-primary hover:bg-muted"
          >
            展开其余 {hiddenCount} 个模型
          </button>
        )}
      </div>
    );
  });

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          className="h-9 min-w-[210px] justify-between gap-2 px-3"
        >
          <span className="flex items-center gap-1.5 truncate">
            <Layers className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="text-xs font-medium">
              {selected.length > 0
                ? `已选 ${selected.length}/${STAGE2_MAX_PARALLEL_MODELS} 个模型`
                : "选择对比模型"}
            </span>
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
          <span className="text-xs font-semibold text-foreground">
            多模型并行对比
          </span>
          <Badge variant="secondary" className="text-[11px] tabular-nums">
            {selected.length} / {STAGE2_MAX_PARALLEL_MODELS}
          </Badge>
        </div>
        <div className="border-b border-border p-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索模型或厂商…"
              className="h-8 pl-8 text-xs"
            />
          </div>
        </div>
        <div className="max-h-72 overflow-y-auto overscroll-contain p-2">
          {renderedGroups > 0 ? (
            <div className="space-y-3">{groupNodes}</div>
          ) : (
            <div className="px-3 py-6 text-center text-xs text-muted-foreground">
              {normalizedQuery
                ? "无匹配模型"
                : totalModels === 0
                  ? "暂无可用模型，请在「模型与 Key」获取或手动添加"
                  : "暂无可用模型"}
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
