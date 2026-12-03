"use client";

import * as React from "react";
import { ChevronDown, ChevronRight, SlidersHorizontal, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  DEFAULT_MODEL_PARAMS,
  REASONING_EFFORT_VALUES,
  countAdvancedModelParams,
  evaluateOptionalNumericInput,
  formatModelParamsSummary,
  getProviderParamHint,
  sanitizeModelParams,
  type ModelCallParams,
  type ReasoningEffort,
} from "@/lib/model-params";
import { cn } from "@/lib/utils";
import type { ProviderId } from "@/types/studio";

export interface ModelParamsPopoverProps {
  value: ModelCallParams;
  onChange: (next: ModelCallParams) => void;
  providerId?: ProviderId;
  disabled?: boolean;
  compact?: boolean;
  align?: "start" | "center" | "end";
  ariaLabel?: string;
}

const REASONING_OPTIONS: Array<{
  value: ReasoningEffort | undefined;
  label: string;
}> = [
  { value: undefined, label: "跟随默认" },
  ...REASONING_EFFORT_VALUES.map((effort) => ({
    value: effort,
    label: effort === "off" ? "关闭" : effort,
  })),
];

type NumericParamKey =
  | "temperature"
  | "topP"
  | "maxTokens"
  | "presencePenalty"
  | "frequencyPenalty"
  | "seed";

type NumericFieldFlushResult = {
  hasUpdate: boolean;
  nextValue: number | undefined;
};

type RegisterFieldFlusher = (
  fieldKey: NumericParamKey,
  flusher: (() => NumericFieldFlushResult) | null,
) => void;

interface OptionalNumberFieldProps {
  id: string;
  fieldKey: NumericParamKey;
  label: string;
  value: number | undefined;
  min: number;
  max: number;
  step: number;
  integerOnly?: boolean;
  placeholder?: string;
  showClearWhenDefined?: boolean;
  resetNonce: number;
  onCommit: (next: number | undefined) => void;
  registerFlusher: RegisterFieldFlusher;
}

function OptionalNumberField({
  id,
  fieldKey,
  label,
  value,
  min,
  max,
  step,
  integerOnly = false,
  placeholder = "跟随模型默认",
  showClearWhenDefined = false,
  resetNonce,
  onCommit,
  registerFlusher,
}: OptionalNumberFieldProps) {
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const [pendingHint, setPendingHint] = React.useState<string | null>(null);

  React.useEffect(() => {
    setPendingHint(null);
    const el = inputRef.current;
    if (!el) return;
    if (value === undefined) {
      if (el.value !== "") {
        el.value = "";
      }
      return;
    }
    const parsed = el.value.trim() === "" ? undefined : Number(el.value);
    if (parsed !== value) {
      el.value = String(value);
    }
  }, [value, resetNonce]);

  const resolveAndNormalizeDomValue = React.useCallback((): NumericFieldFlushResult => {
    const el = inputRef.current;
    setPendingHint(null);
    if (!el) {
      return { hasUpdate: false, nextValue: value };
    }
    if (el.validity?.badInput) {
      el.value = value !== undefined ? String(value) : "";
      return { hasUpdate: false, nextValue: value };
    }
    const evaluated = evaluateOptionalNumericInput(el.value, {
      min,
      max,
      integerOnly,
    });
    if (evaluated.kind === "empty") {
      return {
        hasUpdate: value !== undefined,
        nextValue: undefined,
      };
    }
    if (evaluated.kind === "invalid") {
      el.value = value !== undefined ? String(value) : "";
      return { hasUpdate: false, nextValue: value };
    }
    const normalized = evaluated.value;
    el.value = String(normalized);
    return {
      hasUpdate: normalized !== value,
      nextValue: normalized,
    };
  }, [value, min, max, integerOnly]);

  React.useEffect(() => {
    registerFlusher(fieldKey, resolveAndNormalizeDomValue);
    return () => {
      registerFlusher(fieldKey, null);
    };
  }, [fieldKey, registerFlusher, resolveAndNormalizeDomValue]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.validity?.badInput) {
      setPendingHint("请输入有效数字");
      return;
    }
    const evaluated = evaluateOptionalNumericInput(e.target.value, {
      min,
      max,
      integerOnly,
    });
    if (evaluated.kind === "empty") {
      setPendingHint(null);
      onCommit(undefined);
      return;
    }
    if (evaluated.kind === "valid") {
      setPendingHint(null);
      onCommit(evaluated.value);
      return;
    }
    if (evaluated.kind === "clamped") {
      setPendingHint(
        evaluated.reason === "range"
          ? `超出范围，失焦或关闭将修正为 ${evaluated.value}`
          : `需为整数，失焦或关闭将修正为 ${evaluated.value}`,
      );
      return;
    }
    setPendingHint("请输入有效数字");
  };

  const handleBlur = () => {
    const { hasUpdate, nextValue } = resolveAndNormalizeDomValue();
    if (hasUpdate) {
      onCommit(nextValue);
    }
  };

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id} className="text-xs font-medium text-foreground">
          {label}
        </Label>
        {showClearWhenDefined && value !== undefined && (
          <button
            type="button"
            onClick={() => {
              setPendingHint(null);
              if (inputRef.current) {
                inputRef.current.value = "";
              }
              onCommit(undefined);
            }}
            className="inline-flex cursor-pointer items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="h-3 w-3" />
            留空
          </button>
        )}
      </div>
      <Input
        ref={inputRef}
        id={id}
        type="number"
        min={min}
        max={max}
        step={step}
        defaultValue={value !== undefined ? String(value) : ""}
        placeholder={placeholder}
        onChange={handleChange}
        onBlur={handleBlur}
        className={cn(
          "h-8 font-mono text-xs tabular-nums",
          pendingHint && "border-amber-400 focus-visible:ring-amber-400/40",
        )}
      />
      {pendingHint && (
        <p className="text-[11px] leading-snug text-amber-600 dark:text-amber-400">
          {pendingHint}
        </p>
      )}
    </div>
  );
}

export function ModelParamsPopover({
  value,
  onChange,
  providerId,
  disabled = false,
  compact = false,
  align = "end",
  ariaLabel = "模型调用参数配置",
}: ModelParamsPopoverProps) {
  const baseId = React.useId();
  const [open, setOpen] = React.useState(false);
  const [advancedOpen, setAdvancedOpen] = React.useState(false);
  const [resetNonce, setResetNonce] = React.useState(0);

  const cleanValue = React.useMemo(() => sanitizeModelParams(value), [value]);
  const latestCleanValueRef = React.useRef<ModelCallParams>(cleanValue);
  latestCleanValueRef.current = cleanValue;
  const fieldFlushersRef = React.useRef<Map<NumericParamKey, () => NumericFieldFlushResult>>(
    new Map(),
  );

  const registerFlusher = React.useCallback<RegisterFieldFlusher>((fieldKey, flusher) => {
    if (flusher) {
      fieldFlushersRef.current.set(fieldKey, flusher);
    } else {
      fieldFlushersRef.current.delete(fieldKey);
    }
  }, []);

  const flushPendingFields = React.useCallback(() => {
    if (fieldFlushersRef.current.size === 0) return;
    const next: ModelCallParams = { ...latestCleanValueRef.current };
    let changed = false;
    for (const [fieldKey, flusher] of fieldFlushersRef.current.entries()) {
      const res = flusher();
      if (!res.hasUpdate) continue;
      changed = true;
      if (res.nextValue === undefined) {
        delete next[fieldKey];
      } else {
        next[fieldKey] = res.nextValue;
      }
    }
    if (changed) {
      const sanitized = sanitizeModelParams(next);
      latestCleanValueRef.current = sanitized;
      onChange(sanitized);
    }
  }, [onChange]);

  const summary = React.useMemo(
    () => formatModelParamsSummary(cleanValue),
    [cleanValue],
  );
  const advancedCount = React.useMemo(
    () => countAdvancedModelParams(cleanValue),
    [cleanValue],
  );
  const providerHint = React.useMemo(
    () => getProviderParamHint(providerId),
    [providerId],
  );

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      flushPendingFields();
    }
    setOpen(nextOpen);
    if (nextOpen) {
      setAdvancedOpen(countAdvancedModelParams(latestCleanValueRef.current) > 0);
    }
  };

  const updateParam = <K extends keyof ModelCallParams>(
    key: K,
    nextVal: ModelCallParams[K],
  ) => {
    const next: ModelCallParams = { ...latestCleanValueRef.current };
    if (nextVal === undefined) {
      delete next[key];
    } else {
      next[key] = nextVal;
    }
    const sanitized = sanitizeModelParams(next);
    latestCleanValueRef.current = sanitized;
    onChange(sanitized);
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          aria-label={ariaLabel}
          title={summary}
          className={cn(
            "min-w-0 font-mono text-xs tabular-nums",
            compact ? "h-8 max-w-full gap-1.5 px-2.5" : "h-9 gap-1.5 px-2.5",
          )}
        >
          <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{summary}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align={align}
        collisionPadding={16}
        onEscapeKeyDown={(e) => e.stopPropagation()}
        className="w-[340px] max-h-[80vh] space-y-3 overflow-y-auto p-3.5 sm:w-[360px]"
      >
        <div className="space-y-3">
          <OptionalNumberField
            id={`${baseId}-temperature`}
            fieldKey="temperature"
            label="Temperature (0–2)"
            value={cleanValue.temperature}
            min={0}
            max={2}
            step={0.1}
            placeholder="跟随模型默认"
            showClearWhenDefined
            resetNonce={resetNonce}
            onCommit={(v) => updateParam("temperature", v)}
            registerFlusher={registerFlusher}
          />

          <div className="space-y-1.5">
            <Label className="text-xs font-medium text-foreground">推理强度</Label>
            <div
              role="group"
              aria-label="推理强度"
              className="grid grid-cols-3 gap-1 rounded-lg border border-border bg-muted/40 p-1"
            >
              {REASONING_OPTIONS.map((opt) => {
                const active = cleanValue.reasoningEffort === opt.value;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateParam("reasoningEffort", opt.value)}
                    className={cn(
                      "cursor-pointer rounded-md px-2 py-1 text-center text-[11px] font-medium transition-colors",
                      active
                        ? "bg-card text-foreground shadow-xs ring-1 ring-border"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {providerHint}
            </p>
          </div>
        </div>

        <div className="border-t border-border pt-2.5">
          <button
            type="button"
            aria-expanded={advancedOpen}
            onClick={() => {
              if (advancedOpen) {
                flushPendingFields();
              }
              setAdvancedOpen((prev) => !prev);
            }}
            className="flex w-full cursor-pointer items-center justify-between rounded-md py-1 text-left text-xs font-medium text-foreground transition-colors hover:text-primary"
          >
            <span className="flex items-center gap-1.5">
              {advancedOpen ? (
                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
              )}
              <span>高级参数</span>
              {advancedCount > 0 && (
                <Badge
                  variant="secondary"
                  className="px-1.5 py-0 font-mono text-[10px] tabular-nums"
                >
                  {advancedCount}
                </Badge>
              )}
            </span>
            <span className="text-[11px] font-normal text-muted-foreground">
              {advancedOpen ? "收起" : "展开"}
            </span>
          </button>

          {advancedOpen && (
            <div className="mt-2.5 grid grid-cols-2 gap-2.5">
              <OptionalNumberField
                id={`${baseId}-topP`}
                fieldKey="topP"
                label="Top P (0–1)"
                value={cleanValue.topP}
                min={0}
                max={1}
                step={0.05}
                resetNonce={resetNonce}
                onCommit={(v) => updateParam("topP", v)}
                registerFlusher={registerFlusher}
              />
              <OptionalNumberField
                id={`${baseId}-maxTokens`}
                fieldKey="maxTokens"
                label="Max Tokens"
                value={cleanValue.maxTokens}
                min={1}
                max={131072}
                step={1}
                integerOnly
                resetNonce={resetNonce}
                onCommit={(v) => updateParam("maxTokens", v)}
                registerFlusher={registerFlusher}
              />
              <OptionalNumberField
                id={`${baseId}-presencePenalty`}
                fieldKey="presencePenalty"
                label="Presence (-2–2)"
                value={cleanValue.presencePenalty}
                min={-2}
                max={2}
                step={0.1}
                resetNonce={resetNonce}
                onCommit={(v) => updateParam("presencePenalty", v)}
                registerFlusher={registerFlusher}
              />
              <OptionalNumberField
                id={`${baseId}-frequencyPenalty`}
                fieldKey="frequencyPenalty"
                label="Frequency (-2–2)"
                value={cleanValue.frequencyPenalty}
                min={-2}
                max={2}
                step={0.1}
                resetNonce={resetNonce}
                onCommit={(v) => updateParam("frequencyPenalty", v)}
                registerFlusher={registerFlusher}
              />
              <div className="col-span-2">
                <OptionalNumberField
                  id={`${baseId}-seed`}
                  fieldKey="seed"
                  label="Seed (0–2147483647)"
                  value={cleanValue.seed}
                  min={0}
                  max={2147483647}
                  step={1}
                  integerOnly
                  resetNonce={resetNonce}
                  onCommit={(v) => updateParam("seed", v)}
                  registerFlusher={registerFlusher}
                />
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border pt-2.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              const next = { ...DEFAULT_MODEL_PARAMS };
              latestCleanValueRef.current = next;
              setResetNonce((n) => n + 1);
              onChange(next);
            }}
            className="h-7 flex-1 px-2 text-xs"
          >
            默认 T=0.2
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              latestCleanValueRef.current = {};
              setResetNonce((n) => n + 1);
              onChange({});
            }}
            className="h-7 flex-1 px-2 text-xs text-muted-foreground hover:text-foreground"
          >
            全部留空
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
