"use client";

import * as React from "react";
import {
  AlertTriangle,
  ArrowDown,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  FileCode2,
  Loader2,
  Lock,
  LockOpen,
  Play,
  Plus,
  Upload,
} from "lucide-react";
import { CodeEditor } from "@/components/editor/code-editor";
import { CarCardPreview } from "@/components/studio/car-card-preview";
import { ContextualHelpPopover } from "@/components/studio/contextual-help-popover";
import { ModelParamsPopover } from "@/components/studio/model-params-popover";
import { SingleModelSelect } from "@/components/studio/model-selector";
import { PromptEditorCard } from "@/components/studio/prompt-editor-card";
import { PromptPreviewDialog } from "@/components/studio/prompt-preview-dialog";
import { RawResponseDialog } from "@/components/studio/raw-response-dialog";
import { Stage2ParallelSlotsBar } from "@/components/studio/stage2-parallel-slots-bar";
import { TokenUsageDisplay } from "@/components/studio/token-usage-badge";
import {
  getReminderBadgeStyle,
  getUrgencyBadgeStyle,
  listAvailableWhitelistTargets,
  type Stage2RunItemView,
  type Stage2RunSuccessView,
} from "@/components/studio/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { STAGE2_MAX_PARALLEL_MODELS, STAGE2_VARIABLES } from "@/lib/constants";
import {
  DEFAULT_MODEL_PARAMS,
  formatModelParamsSummary,
  generateSlotId,
} from "@/lib/model-params";
import { detectStage2VariableUsage, renderStage2Prompt } from "@/lib/prompt-engine";
import { cn } from "@/lib/utils";
import type {
  ModelCallParams,
  ModelTarget,
  ProviderPublicInfo,
  ProviderUserOverridesMap,
  RenderedPrompt,
  SkillMeta,
  Stage1Output,
  Stage2Inputs,
  Stage2RunSlot,
} from "@/types/studio";

interface Stage2PanelProps {
  hasStage1Result: boolean;
  inputs: Stage2Inputs;
  onChangeInputs: (next: Stage2Inputs) => void;
  readOnlyAssets?: boolean;
  locked: boolean;
  onToggleLock: (locked: boolean) => void;
  syncFence: boolean;
  onToggleSyncFence: (sync: boolean) => void;
  syncSnapshot: boolean;
  onToggleSyncSnapshot: (sync: boolean) => void;
  skillMatchStatus: "matched" | "missing" | "fallback" | "bare";
  skills: SkillMeta[];
  onQuickUploadSkill: (file: File) => void;
  onSelectFallbackSkill: (fileName: string) => void;
  onAllowBareRun: () => void;
  onOpenSkillDoc: (fileName?: string) => void;
  providers: ProviderPublicInfo[];
  overrides: ProviderUserOverridesMap;
  parallelMode: boolean;
  onChangeParallelMode: (parallel: boolean) => void;
  singleTarget: ModelTarget | null;
  onChangeSingleTarget: (t: ModelTarget) => void;
  singleParams: ModelCallParams;
  onChangeSingleParams: (next: ModelCallParams) => void;
  parallelSlots: Stage2RunSlot[];
  onChangeParallelSlots: (next: Stage2RunSlot[]) => void;
  running: boolean;
  elapsedMs: number;
  collapsed?: boolean;
  onToggleCollapsed?: (collapsed: boolean) => void;
  runs: Stage2RunItemView[];
  lastRenderedPrompt: RenderedPrompt | null;
  savingComparison: boolean;
  justSavedGroup: boolean;
  onRun: () => void;
  onRetrySlot: (slot: Stage2RunSlot) => void;
  onSaveComparison: () => void;
  onOpenProviders: () => void;
}

export function Stage2Panel({
  hasStage1Result,
  inputs,
  onChangeInputs,
  readOnlyAssets = false,
  locked,
  onToggleLock,
  syncFence,
  onToggleSyncFence,
  syncSnapshot,
  onToggleSyncSnapshot,
  skillMatchStatus,
  skills,
  onQuickUploadSkill,
  onSelectFallbackSkill,
  onAllowBareRun,
  onOpenSkillDoc,
  providers,
  overrides,
  parallelMode,
  onChangeParallelMode,
  singleTarget,
  onChangeSingleTarget,
  singleParams,
  onChangeSingleParams,
  parallelSlots,
  onChangeParallelSlots,
  running,
  elapsedMs,
  collapsed: controlledCollapsed,
  onToggleCollapsed,
  runs,
  lastRenderedPrompt,
  savingComparison,
  justSavedGroup,
  onRun,
  onRetrySlot,
  onSaveComparison,
  onOpenProviders,
}: Stage2PanelProps) {
  const quickUploadRef = React.useRef<HTMLInputElement | null>(null);
  const [internalCollapsed, setInternalCollapsed] = React.useState(false);
  const collapsed = controlledCollapsed ?? internalCollapsed;
  const setCollapsed = (updater: boolean | ((v: boolean) => boolean)) => {
    const next = typeof updater === "function" ? updater(collapsed) : updater;
    if (onToggleCollapsed) {
      onToggleCollapsed(next);
    } else {
      setInternalCollapsed(next);
    }
  };
  const [schemaOpen, setSchemaOpen] = React.useState(false);
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [rawModal, setRawModal] = React.useState<{
    title: string;
    rawResponse: string;
    rendered?: RenderedPrompt | null;
  } | null>(null);
  const [expandedRows, setExpandedRows] = React.useState<Record<string, boolean>>({});
  const [selectedPreviewIdx, setSelectedPreviewIdx] = React.useState(0);

  const successfulRuns = React.useMemo(
    () => runs.filter((r): r is Stage2RunSuccessView => r.ok),
    [runs],
  );
  const failedRuns = React.useMemo(
    () => runs.filter((r) => !r.ok),
    [runs],
  );

  React.useEffect(() => {
    setSelectedPreviewIdx(0);
  }, [successfulRuns.length]);

  const usageInfo = React.useMemo(() => detectStage2VariableUsage(inputs), [inputs]);
  const renderedPreview = React.useMemo(
    () => (previewOpen ? renderStage2Prompt(inputs) : null),
    [previewOpen, inputs],
  );

  const availableTargets = React.useMemo<ModelTarget[]>(
    () => listAvailableWhitelistTargets(providers, overrides),
    [providers, overrides],
  );

  const firstAvailableTarget = availableTargets[0] ?? null;

  const handleAddSlot = () => {
    if (
      running ||
      parallelSlots.length >= STAGE2_MAX_PARALLEL_MODELS ||
      !firstAvailableTarget
    ) {
      return;
    }
    const existingPairs = new Set(
      parallelSlots.map((s) => `${s.providerId}::${s.modelId}`),
    );
    const chosen =
      availableTargets.find(
        (t) => !existingPairs.has(`${t.providerId}::${t.modelId}`),
      ) ?? firstAvailableTarget;
    onChangeParallelSlots([
      ...parallelSlots,
      {
        slotId: generateSlotId(),
        providerId: chosen.providerId,
        modelId: chosen.modelId,
        params: { ...DEFAULT_MODEL_PARAMS },
      },
    ]);
  };

  const skillBlocking = hasStage1Result && skillMatchStatus === "missing";
  const hasSelectedModel = parallelMode
    ? parallelSlots.length > 0
    : Boolean(singleTarget);
  const canRun = hasStage1Result && !skillBlocking && !running && hasSelectedModel;

  const updateStage1Field = (patch: Partial<Stage1Output>) => {
    if (locked) return;
    onChangeInputs({
      ...inputs,
      stage1Result: { ...inputs.stage1Result, ...patch },
    });
  };

  const activePreviewRun =
    successfulRuns[selectedPreviewIdx] ?? successfulRuns[0] ?? null;

  return (
    <Card className="border-t-2 border-t-[var(--stage2)]">
      <CardHeader
        data-tour="stage2-header"
        className="flex flex-col gap-3 border-b border-border pb-4 lg:flex-row lg:items-center lg:justify-between"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? "展开 Stage 2 输入区" : "折叠 Stage 2 输入区"}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-border bg-muted/60 text-muted-foreground hover:text-foreground"
          >
            {collapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </button>
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--stage2)] text-xs font-bold text-white">
            2
          </span>
          <CardTitle>Stage 2 · 策略生成与多模型对比</CardTitle>

          <div
            className={cn(
              "flex items-center gap-2 rounded-full border px-3 py-1 text-xs",
              locked
                ? "border-[var(--stage2-border)] bg-[var(--stage2-soft)] text-[var(--stage2-fg)]"
                : "border-border bg-muted/40 text-muted-foreground",
            )}
          >
            {locked ? (
              <Lock className="h-3.5 w-3.5" />
            ) : (
              <LockOpen className="h-3.5 w-3.5" />
            )}
            <Label htmlFor="lock-stage2" className="cursor-pointer text-xs">
              锁定入参
            </Label>
            <Switch
              id="lock-stage2"
              checked={locked}
              disabled={!hasStage1Result}
              onCheckedChange={onToggleLock}
            />
          </div>

          <ContextualHelpPopover topicId="stage2-controls" />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-muted p-0.5">
            <button
              type="button"
              onClick={() => onChangeParallelMode(false)}
              className={cn(
                "cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                !parallelMode
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              单模型
            </button>
            <button
              type="button"
              onClick={() => onChangeParallelMode(true)}
              className={cn(
                "cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                parallelMode
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              多模型并行
            </button>
          </div>

          {parallelMode ? (
            <>
              <Badge
                variant="secondary"
                className="h-9 px-2.5 font-mono text-xs tabular-nums"
              >
                并行槽位 {parallelSlots.length}/{STAGE2_MAX_PARALLEL_MODELS}
              </Badge>
              <span
                title={
                  !firstAvailableTarget
                    ? "暂无已选模型，请在右上角「模型与 Key」勾选或添加模型"
                    : parallelSlots.length >= STAGE2_MAX_PARALLEL_MODELS
                      ? `最多支持 ${STAGE2_MAX_PARALLEL_MODELS} 个并行槽位`
                      : running
                        ? "运行中，暂不可添加槽位"
                        : "添加并行槽位"
                }
                className="inline-flex"
              >
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={
                    running ||
                    parallelSlots.length >= STAGE2_MAX_PARALLEL_MODELS ||
                    !firstAvailableTarget
                  }
                  onClick={handleAddSlot}
                  className="h-9 gap-1 px-2.5 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  添加槽位
                </Button>
              </span>
            </>
          ) : (
            <>
              <SingleModelSelect
                providers={providers}
                overrides={overrides}
                value={singleTarget}
                onChange={onChangeSingleTarget}
                disabled={running}
                ariaLabel="Stage 2 模型选择"
                onOpenProviders={onOpenProviders}
              />
              <ModelParamsPopover
                value={singleParams}
                onChange={onChangeSingleParams}
                providerId={singleTarget?.providerId}
                disabled={running}
                align="end"
                ariaLabel="Stage 2 单模型调用参数"
              />
            </>
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!hasStage1Result}
            onClick={() => setPreviewOpen(true)}
            className="h-9 gap-1.5"
          >
            <Eye className="h-3.5 w-3.5" />
            完整 Prompt
          </Button>

          <Button
            type="button"
            size="sm"
            disabled={!canRun}
            onClick={onRun}
            className="h-9 gap-1.5 bg-[var(--stage2)] text-white hover:bg-[var(--stage2)]/90"
          >
            {running ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span className="tabular-nums">
                  运行中 {(elapsedMs / 1000).toFixed(1)}s
                </span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" />
                <span>运行 Stage 2</span>
              </>
            )}
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-4">
        {parallelMode && (
          <Stage2ParallelSlotsBar
            slots={parallelSlots}
            onChangeSlots={onChangeParallelSlots}
            providers={providers}
            overrides={overrides}
            disabled={running}
            onOpenProviders={onOpenProviders}
          />
        )}

        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-md border border-[var(--stage2-border)] bg-[var(--stage2-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--stage2-fg)]">
                输入
              </span>
              <span className="text-xs text-muted-foreground">
                Stage 1 承接 · Skill 文档 · Prompt 模板 · 围栏数据 · 真实数据快照 · 输出结构规范
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {locked && (
                <Badge variant="info" className="text-[11px]">
                  已锁定入参
                </Badge>
              )}
              {collapsed && (
                <Badge variant="secondary" className="text-[11px]">
                  已折叠
                </Badge>
              )}
            </div>
          </div>

          {/* 自动承接与 Skill 匹配状态条 */}
          <div data-tour="stage2-bridge">
            {!hasStage1Result ? (
              <div className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-muted/20 px-4 py-4 text-center text-xs text-muted-foreground">
                <span>等待 Stage 1 完成后自动承接场景、决策域并匹配同名 Skill</span>
                <ContextualHelpPopover topicId="stage2-skill-matching" />
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/35 px-4 py-2.5">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-foreground">Stage 1 承接:</span>
                  <span className="font-medium text-foreground">
                    {inputs.stage1Result.recommended_scene}
                  </span>
                  <Badge variant="info">{inputs.stage1Result.recommended_domain}</Badge>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={quickUploadRef}
                    type="file"
                    accept=".md,text/markdown"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) onQuickUploadSkill(file);
                      e.target.value = "";
                    }}
                  />

                  {skillMatchStatus === "matched" && inputs.skillName && (
                    <button
                      type="button"
                      onClick={() => onOpenSkillDoc(inputs.skillName ?? undefined)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800 transition-colors hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-200"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{inputs.skillName}</span>
                    </button>
                  )}

                  {skillMatchStatus === "fallback" && inputs.skillName && (
                    <button
                      type="button"
                      onClick={() => onOpenSkillDoc(inputs.skillName ?? undefined)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-blue-300 bg-blue-50 px-3 py-1 text-xs font-medium text-blue-800 dark:border-blue-800 dark:bg-blue-950/70 dark:text-blue-200"
                    >
                      <span>兜底 Skill：{inputs.skillName}</span>
                    </button>
                  )}

                  {skillMatchStatus === "bare" && (
                    <Badge variant="warning">无 Skill 裸跑模式</Badge>
                  )}

                  {skillMatchStatus === "missing" && (
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="warning">
                        缺少 {inputs.stage1Result.recommended_domain}.md
                      </Badge>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={locked || readOnlyAssets}
                        onClick={() => quickUploadRef.current?.click()}
                        className="h-7 gap-1 px-2 text-xs"
                      >
                        <Upload className="h-3 w-3" />
                        上传
                      </Button>
                      {skills.length > 0 && (
                        <Select
                          disabled={locked}
                          onValueChange={(fileName) => onSelectFallbackSkill(fileName)}
                        >
                          <SelectTrigger className="h-7 w-36 text-xs">
                            <SelectValue placeholder="选兜底文档" />
                          </SelectTrigger>
                          <SelectContent>
                            {skills.map((s) => (
                              <SelectItem key={s.fileName} value={s.fileName}>
                                {s.fileName}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={locked}
                        onClick={onAllowBareRun}
                        className="h-7 px-2 text-xs"
                      >
                        无 Skill 运行
                      </Button>
                    </div>
                  )}

                  <ContextualHelpPopover topicId="stage2-skill-matching" align="end" />
                </div>
              </div>
            )}
          </div>

          {hasStage1Result && !collapsed && (
            <div className="space-y-4">
              <div className="grid gap-5 lg:grid-cols-2">
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold tracking-wide text-muted-foreground">
                    Prompt 模板
                  </div>
                  <PromptEditorCard
                    systemPrompt={inputs.systemPrompt}
                    userPrompt={inputs.userPrompt}
                    onChangeSystem={(val) =>
                      !locked && !readOnlyAssets && onChangeInputs({ ...inputs, systemPrompt: val })
                    }
                    onChangeUser={(val) =>
                      !locked && !readOnlyAssets && onChangeInputs({ ...inputs, userPrompt: val })
                    }
                    variables={STAGE2_VARIABLES}
                    usedVariables={usageInfo.usedVariables}
                    appendedVariables={usageInfo.appendedVariables}
                    readOnly={locked || readOnlyAssets}
                    accent="stage2"
                  />
                </div>

                <div className="lg:relative lg:border-l lg:border-border/70 lg:pl-5">
                  <div className="flex flex-col space-y-2.5 lg:absolute lg:inset-y-0 lg:right-0 lg:left-5">
                    <div className="shrink-0 text-xs font-semibold tracking-wide text-muted-foreground">
                      上下文与承接输入
                    </div>
                    <Tabs defaultValue="skill" className="flex min-h-0 flex-1 flex-col">
                      <TabsList className="h-auto min-h-9 w-full shrink-0 flex-wrap justify-start">
                        <TabsTrigger value="skill">命中 Skill</TabsTrigger>
                        <TabsTrigger value="fence">围栏数据</TabsTrigger>
                        <TabsTrigger value="snapshot">真实数据快照</TabsTrigger>
                        <TabsTrigger value="stage1">Stage 1 结果</TabsTrigger>
                      </TabsList>

                      <TabsContent
                        value="skill"
                        className="flex min-h-0 flex-1 flex-col space-y-2 data-[state=inactive]:hidden"
                      >
                        <div className="flex shrink-0 items-center justify-between">
                          <span className="font-mono text-xs text-muted-foreground">
                            {inputs.skillName ?? "未加载 Skill"}
                          </span>
                          {inputs.skillName && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => onOpenSkillDoc(inputs.skillName ?? undefined)}
                              className="h-7 px-2 text-xs"
                            >
                              在 Skill 库编辑
                            </Button>
                          )}
                        </div>
                        <CodeEditor
                          value={inputs.skillContent}
                          onChange={(val) =>
                            !locked && onChangeInputs({ ...inputs, skillContent: val })
                          }
                          language="markdown"
                          readOnly={locked}
                          minHeight="360px"
                          maxHeight="460px"
                          fillHeight
                          className="flex min-h-0 flex-1 flex-col"
                          ariaLabel="Stage 2 Skill 文档内容"
                          title="命中 Skill 文档"
                        />
                      </TabsContent>

                      <TabsContent
                        value="fence"
                        className="flex min-h-0 flex-1 flex-col space-y-2 data-[state=inactive]:hidden"
                      >
                        <div className="flex shrink-0 items-center gap-2">
                          <Switch
                            id="sync-fence"
                            checked={syncFence}
                            disabled={locked}
                            onCheckedChange={onToggleSyncFence}
                          />
                          <Label htmlFor="sync-fence" className="cursor-pointer text-xs">
                            同步 Stage 1
                          </Label>
                        </div>
                        <CodeEditor
                          value={inputs.fenceData}
                          onChange={(val) =>
                            !locked &&
                            !syncFence &&
                            onChangeInputs({ ...inputs, fenceData: val })
                          }
                          language="json"
                          readOnly={locked || syncFence}
                          minHeight="360px"
                          maxHeight="460px"
                          fillHeight
                          className="flex min-h-0 flex-1 flex-col"
                          ariaLabel="Stage 2 围栏数据"
                          title="Stage 2 围栏数据"
                        />
                      </TabsContent>

                      <TabsContent
                        value="snapshot"
                        className="flex min-h-0 flex-1 flex-col space-y-2 data-[state=inactive]:hidden"
                      >
                        <div className="flex shrink-0 items-center gap-2">
                          <Switch
                            id="sync-snap"
                            checked={syncSnapshot}
                            disabled={locked}
                            onCheckedChange={onToggleSyncSnapshot}
                          />
                          <Label htmlFor="sync-snap" className="cursor-pointer text-xs">
                            同步 Stage 1
                          </Label>
                        </div>
                        <CodeEditor
                          value={inputs.dataSnapshot}
                          onChange={(val) =>
                            !locked &&
                            !syncSnapshot &&
                            onChangeInputs({ ...inputs, dataSnapshot: val })
                          }
                          language="json"
                          readOnly={locked || syncSnapshot}
                          minHeight="360px"
                          maxHeight="460px"
                          fillHeight
                          className="flex min-h-0 flex-1 flex-col"
                          ariaLabel="Stage 2 真实数据快照"
                          title="Stage 2 真实数据快照"
                        />
                      </TabsContent>

                      <TabsContent
                        value="stage1"
                        className="flex min-h-0 flex-1 flex-col space-y-3 pt-1 data-[state=inactive]:hidden"
                      >
                        <div className="shrink-0 space-y-1.5">
                          <Label htmlFor="s2-s1-scene">推荐场景</Label>
                          <Input
                            id="s2-s1-scene"
                            value={inputs.stage1Result.recommended_scene}
                            readOnly={locked}
                            disabled={locked}
                            onChange={(e) =>
                              updateStage1Field({ recommended_scene: e.target.value })
                            }
                          />
                        </div>
                        <div className="shrink-0 space-y-1.5">
                          <Label htmlFor="s2-s1-domain">推荐的决策域</Label>
                          <Input
                            id="s2-s1-domain"
                            value={inputs.stage1Result.recommended_domain}
                            readOnly={locked}
                            disabled={locked}
                            onChange={(e) =>
                              updateStage1Field({ recommended_domain: e.target.value })
                            }
                          />
                        </div>
                        <div className="flex min-h-0 flex-1 flex-col space-y-1.5">
                          <Label className="shrink-0">Stage 1 思考过程</Label>
                          <CodeEditor
                            value={inputs.stage1Result.thinking_process}
                            onChange={(val) => updateStage1Field({ thinking_process: val })}
                            language="markdown"
                            readOnly={locked}
                            minHeight="210px"
                            maxHeight="280px"
                            fillHeight
                            className="flex min-h-0 flex-1 flex-col"
                            ariaLabel="Stage 2 承接的 Stage 1 思考过程"
                            title="Stage 1 思考过程"
                            toolbarMode="compact"
                          />
                        </div>
                      </TabsContent>
                    </Tabs>
                  </div>
                </div>
              </div>

              {/* Stage 2 输出结构规范折叠条 */}
              <div className="rounded-xl border border-border bg-muted/30">
                <button
                  type="button"
                  onClick={() => setSchemaOpen((v) => !v)}
                  className="flex w-full cursor-pointer items-center justify-between px-4 py-2.5 text-left text-xs font-medium text-foreground"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span>Stage 2 输出结构规范</span>
                    {[
                      "thinking_process",
                      "selected_tool",
                      "card_title",
                      "card_body",
                      "card_buttons",
                      "broadcast_text",
                      "urgency_level",
                      "reminder_level",
                    ].map((field) => (
                      <Badge
                        key={field}
                        variant="outline"
                        className="font-mono text-[10px]"
                      >
                        {field}
                      </Badge>
                    ))}
                  </div>
                  {schemaOpen ? (
                    <ChevronDown className="h-4 w-4 text-muted-foreground" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                  )}
                </button>
                {schemaOpen && (
                  <div className="border-t border-border p-3">
                    <CodeEditor
                      value={inputs.outputSchema}
                      onChange={(val) =>
                        !locked && !readOnlyAssets && onChangeInputs({ ...inputs, outputSchema: val })
                      }
                      language="markdown"
                      readOnly={locked || readOnlyAssets}
                      minHeight="150px"
                      maxHeight="240px"
                      ariaLabel="Stage 2 输出结构规范"
                      title="Stage 2 输出结构规范"
                      toolbarMode="compact"
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Stage 2 输入/输出强分割带与输出区 */}
        <div className="-mx-6 -mb-6 mt-2 space-y-4 rounded-b-[var(--radius)] border-t-2 border-[var(--stage2-border)] bg-[var(--stage2-soft)]/30 px-6 pt-5 pb-6 dark:bg-[var(--stage2-soft)]/15">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-md border border-[var(--stage2-border)] bg-[var(--stage2-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--stage2-fg)]">
                <ArrowDown className="h-3 w-3" />
                输出区 · Stage 1 + Stage 2 联合结果
              </span>
              {running ? (
                <Badge variant="info" className="tabular-nums">
                  并发推理中 {(elapsedMs / 1000).toFixed(1)}s
                </Badge>
              ) : successfulRuns.length > 0 ? (
                <>
                  <Badge variant="secondary" className="tabular-nums">
                    {successfulRuns.length} 条
                  </Badge>
                  {justSavedGroup && (
                    <Badge variant="success">已保存至下方对比集</Badge>
                  )}
                </>
              ) : failedRuns.length > 0 ? (
                <Badge variant="danger">{failedRuns.length} 条失败</Badge>
              ) : (
                <Badge variant="outline">等待运行</Badge>
              )}
            </div>

            {!running && successfulRuns.length > 0 && (
              <div className="flex items-center gap-2">
                {justSavedGroup && !locked && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onToggleLock(true)}
                    className="h-8 gap-1.5 bg-card text-xs"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    锁定入参继续对比
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  disabled={savingComparison}
                  onClick={onSaveComparison}
                  className="h-8 gap-1.5 bg-[var(--stage2)] text-white hover:bg-[var(--stage2)]/90"
                >
                  <BookmarkPlus className="h-3.5 w-3.5" />
                  {savingComparison ? "保存中…" : "保存到对比集"}
                </Button>
              </div>
            )}
          </div>

          {/* 运行加载骨架屏 */}
          {running && (
            <div className="space-y-2 rounded-xl border border-border bg-card p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  正在并发调用 {parallelMode ? parallelSlots.length : 1} 个模型…
                </span>
                <span className="font-mono tabular-nums">
                  {(elapsedMs / 1000).toFixed(1)}s
                </span>
              </div>
              <Skeleton className="h-24 w-full" />
            </div>
          )}

          {/* 单模型隔离报错区 */}
          {!running && failedRuns.length > 0 && (
            <div className="space-y-2">
              {failedRuns.map((errItem) => (
                <div
                  key={errItem.slotId}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-100"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 font-semibold">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span className="font-mono text-xs">
                        {errItem.providerId}:{errItem.modelId}
                      </span>
                      <Badge
                        variant="outline"
                        className="font-mono text-[11px] font-normal tabular-nums"
                      >
                        {formatModelParamsSummary(errItem.params)}
                      </Badge>
                      <Badge variant="danger">{errItem.errorCode}</Badge>
                    </div>
                    <p className="text-xs">{errItem.message}</p>
                    {errItem.detail && (
                      <p className="font-mono text-xs break-all opacity-90">
                        {errItem.detail}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {(errItem.errorCode === "MISSING_API_KEY" ||
                      errItem.errorCode === "CUSTOM_BASE_URL_REQUIRES_KEY") && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={onOpenProviders}
                      >
                        去配置 Key
                      </Button>
                    )}
                    {errItem.rawContent && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setRawModal({
                            title: `${errItem.providerId}:${errItem.modelId} · ${formatModelParamsSummary(errItem.params)} · 原始输出`,
                            rawResponse: errItem.rawContent ?? "",
                            rendered: lastRenderedPrompt,
                          })
                        }
                      >
                        原始响应
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      onClick={() =>
                        onRetrySlot({
                          slotId: errItem.slotId,
                          providerId: errItem.providerId,
                          modelId: errItem.modelId,
                          params: errItem.params,
                        })
                      }
                    >
                      重试该模型
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Stage 1 + Stage 2 联合结果表 + 车机预览 */}
          {!running && successfulRuns.length > 0 && (
            <div className="space-y-4">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="sticky left-0 z-10 min-w-[210px] bg-muted">
                      模型 / 耗时 / Token
                    </TableHead>
                    <TableHead className="min-w-[150px]">推荐场景</TableHead>
                    <TableHead className="min-w-[120px]">推荐决策域</TableHead>
                    <TableHead className="min-w-[260px]">Stage 2 思考过程</TableHead>
                    <TableHead className="min-w-[180px]">选择的工具</TableHead>
                    <TableHead className="min-w-[160px]">卡片标题</TableHead>
                    <TableHead className="min-w-[220px]">卡片正文</TableHead>
                    <TableHead className="min-w-[150px]">卡片按钮</TableHead>
                    <TableHead className="min-w-[220px]">播报文本</TableHead>
                    <TableHead className="min-w-[90px]">紧急程度</TableHead>
                    <TableHead className="min-w-[100px]">提醒等级</TableHead>
                    <TableHead className="w-[90px] text-right">快照</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {successfulRuns.map((run, idx) => {
                    const rowKey = run.slotId || `${run.providerId}:${run.modelId}:${idx}`;
                    const expanded = Boolean(expandedRows[rowKey]);
                    const selected = idx === selectedPreviewIdx;
                    return (
                      <TableRow
                        key={rowKey}
                        data-state={selected ? "selected" : undefined}
                        onClick={() => setSelectedPreviewIdx(idx)}
                        className="cursor-pointer"
                      >
                        <TableCell className="sticky left-0 z-10 space-y-1 bg-card font-mono text-xs tabular-nums">
                          <div className="font-semibold text-foreground">
                            {run.providerId}:{run.modelId}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
                            <span>{run.latencyMs} ms</span>
                            <span>·</span>
                            <span>{formatModelParamsSummary(run.params)}</span>
                          </div>
                          <TokenUsageDisplay usage={run.usage} />
                        </TableCell>
                        <TableCell className="text-xs font-medium">
                          {inputs.stage1Result.recommended_scene}
                        </TableCell>
                        <TableCell>
                          <Badge variant="info">
                            {inputs.stage1Result.recommended_domain}
                          </Badge>
                        </TableCell>
                        <TableCell className="max-w-[300px]">
                          <p
                            className={
                              expanded
                                ? "text-xs leading-relaxed whitespace-pre-wrap break-words"
                                : "line-clamp-3 text-xs leading-relaxed whitespace-pre-wrap break-words"
                            }
                          >
                            {run.result.thinking_process}
                          </p>
                          {run.result.thinking_process.length > 90 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedRows((prev) => ({
                                  ...prev,
                                  [rowKey]: !expanded,
                                }));
                              }}
                              className="mt-1 cursor-pointer text-xs font-medium text-primary hover:underline"
                            >
                              {expanded ? "收起" : "展开"}
                            </button>
                          )}
                        </TableCell>
                        <TableCell>
                          <code className="block rounded bg-muted px-2 py-1 font-mono text-xs break-all">
                            {run.result.selected_tool}
                          </code>
                        </TableCell>
                        <TableCell className="text-xs font-semibold">
                          {run.result.card_title}
                        </TableCell>
                        <TableCell className="text-xs leading-relaxed break-words">
                          {run.result.card_body}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {run.result.card_buttons.map((b, bIdx) => (
                              <Badge key={`${b}-${bIdx}`} variant="outline">
                                {b}
                              </Badge>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs leading-relaxed break-words">
                          {run.result.broadcast_text}
                        </TableCell>
                        <TableCell>
                          <Badge className={getUrgencyBadgeStyle(run.result.urgency_level)}>
                            {run.result.urgency_level}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge className={getReminderBadgeStyle(run.result.reminder_level)}>
                            {run.result.reminder_level}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setRawModal({
                                title: `${run.providerId}:${run.modelId} · ${formatModelParamsSummary(run.params)} · 原始输出`,
                                rawResponse: run.rawResponse,
                                rendered: lastRenderedPrompt,
                              });
                            }}
                            className="h-7 gap-1 px-2 text-xs"
                          >
                            <FileCode2 className="h-3.5 w-3.5" />
                            查看
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>

              {activePreviewRun && (
                <CarCardPreview
                  modelLabel={`${activePreviewRun.providerId}:${activePreviewRun.modelId} · ${formatModelParamsSummary(activePreviewRun.params)}`}
                  scene={inputs.stage1Result.recommended_scene}
                  domain={inputs.stage1Result.recommended_domain}
                  output={activePreviewRun.result}
                />
              )}
            </div>
          )}

          {!running && successfulRuns.length === 0 && failedRuns.length === 0 && (
            <div className="rounded-xl border border-dashed border-border bg-card/70 px-4 py-4 text-center text-xs text-muted-foreground">
              确认 Skill 文档与 Stage 2 Prompt 后，选择单个或多个模型点击「运行 Stage 2」
            </div>
          )}
        </div>
      </CardContent>

      <PromptPreviewDialog
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        title="Stage 2 完整 Prompt 预览"
        rendered={renderedPreview}
      />

      {rawModal && (
        <RawResponseDialog
          open={Boolean(rawModal)}
          onOpenChange={(open) => !open && setRawModal(null)}
          title={rawModal.title}
          rawResponse={rawModal.rawResponse}
          renderedPrompt={rawModal.rendered}
        />
      )}
    </Card>
  );
}
