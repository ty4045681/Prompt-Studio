"use client";

import * as React from "react";
import { Copy, CopyCheck, Trash2 } from "lucide-react";
import { ModelParamsPopover } from "@/components/studio/model-params-popover";
import { SingleModelSelect } from "@/components/studio/model-selector";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { STAGE2_MAX_PARALLEL_MODELS } from "@/lib/constants";
import { duplicateStage2Slot, syncParamsToAllSlots } from "@/lib/model-params";
import type {
  ModelCallParams,
  ModelTarget,
  ProviderPublicInfo,
  ProviderUserOverridesMap,
  Stage2RunSlot,
} from "@/types/studio";

export interface Stage2ParallelSlotsBarProps {
  slots: Stage2RunSlot[];
  onChangeSlots: (next: Stage2RunSlot[]) => void;
  providers: ProviderPublicInfo[];
  overrides: ProviderUserOverridesMap;
  disabled?: boolean;
  onOpenProviders?: () => void;
}

export function Stage2ParallelSlotsBar({
  slots,
  onChangeSlots,
  providers,
  overrides,
  disabled = false,
  onOpenProviders,
}: Stage2ParallelSlotsBarProps) {
  const providerNameById = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const p of providers) {
      map.set(p.id, p.name);
    }
    return map;
  }, [providers]);

  const updateSlotTarget = (slotId: string, target: ModelTarget) => {
    onChangeSlots(
      slots.map((slot) =>
        slot.slotId === slotId
          ? { ...slot, providerId: target.providerId, modelId: target.modelId }
          : slot,
      ),
    );
  };

  const updateSlotParams = (slotId: string, params: ModelCallParams) => {
    onChangeSlots(
      slots.map((slot) =>
        slot.slotId === slotId ? { ...slot, params } : slot,
      ),
    );
  };

  const handleDuplicate = (slotId: string) => {
    onChangeSlots(duplicateStage2Slot(slots, slotId, STAGE2_MAX_PARALLEL_MODELS));
  };

  const handleSyncAll = (sourceParams: ModelCallParams) => {
    onChangeSlots(syncParamsToAllSlots(slots, sourceParams));
  };

  const handleRemove = (slotId: string) => {
    if (slots.length <= 1) return;
    onChangeSlots(slots.filter((slot) => slot.slotId !== slotId));
  };

  if (slots.length === 0) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-border bg-muted/20 px-4 py-3 text-xs text-muted-foreground">
        <span>暂无已选模型，请在右上角「模型与 Key」勾选或添加模型后配置并行槽位</span>
        {onOpenProviders && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onOpenProviders}
            className="h-7 px-2.5 text-xs"
          >
            打开「模型与 Key」
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-2 md:grid-cols-2">
      {slots.map((slot, idx) => {
        const atMax = slots.length >= STAGE2_MAX_PARALLEL_MODELS;
        const onlyOne = slots.length <= 1;
        const providerName = providerNameById.get(slot.providerId) ?? slot.providerId;

        return (
          <div
            key={slot.slotId}
            className="flex flex-col gap-2 rounded-xl border border-border bg-muted/25 p-2.5"
          >
            <div className="flex items-center gap-1.5">
              <Badge
                variant="outline"
                className="h-6 shrink-0 px-1.5 font-mono text-[11px] tabular-nums"
              >
                #{idx + 1}
              </Badge>

              <div className="min-w-0 flex-1">
                <SingleModelSelect
                  compact
                  providers={providers}
                  overrides={overrides}
                  value={{ providerId: slot.providerId, modelId: slot.modelId }}
                  onChange={(target) => updateSlotTarget(slot.slotId, target)}
                  disabled={disabled}
                  ariaLabel={`槽位 #${idx + 1} 模型选择`}
                  onOpenProviders={onOpenProviders}
                />
              </div>

              <div className="flex shrink-0 items-center gap-0.5">
                <span
                  title={
                    atMax
                      ? `最多 ${STAGE2_MAX_PARALLEL_MODELS} 个并行槽位`
                      : disabled
                        ? "运行中，暂不可复制槽位"
                        : "复制槽位"
                  }
                  className="inline-flex"
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={disabled || atMax}
                    onClick={() => handleDuplicate(slot.slotId)}
                    aria-label={`复制槽位 #${idx + 1}`}
                    className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                </span>

                {slots.length >= 2 && (
                  <span
                    title={
                      disabled
                        ? "运行中，暂不可同步参数"
                        : "同步参数到全部槽位"
                    }
                    className="inline-flex"
                  >
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={disabled}
                      onClick={() => handleSyncAll(slot.params)}
                      aria-label={`将槽位 #${idx + 1} 参数同步到全部槽位`}
                      className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                    >
                      <CopyCheck className="h-3.5 w-3.5" />
                    </Button>
                  </span>
                )}

                <span
                  title={
                    onlyOne
                      ? "至少保留 1 个槽位"
                      : disabled
                        ? "运行中，暂不可移除槽位"
                        : "移除槽位"
                  }
                  className="inline-flex"
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={disabled || onlyOne}
                    onClick={() => handleRemove(slot.slotId)}
                    aria-label={`移除槽位 #${idx + 1}`}
                    className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <ModelParamsPopover
                compact
                align="start"
                providerId={slot.providerId}
                value={slot.params}
                onChange={(nextParams) => updateSlotParams(slot.slotId, nextParams)}
                disabled={disabled}
                ariaLabel={`槽位 #${idx + 1} 调用参数`}
              />
              <span className="truncate text-[11px] text-muted-foreground">
                {providerName}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
