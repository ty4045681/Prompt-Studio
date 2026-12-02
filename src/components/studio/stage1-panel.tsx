"use client";

import * as React from "react";
import {
  AlertTriangle,
  ArrowDown,
  ChevronDown,
  ChevronRight,
  Code2,
  Eye,
  FileCode2,
  Loader2,
  Play,
  SlidersHorizontal,
} from "lucide-react";
import { CodeEditor } from "@/components/editor/code-editor";
import { ContextualHelpPopover } from "@/components/studio/contextual-help-popover";
import { SingleModelSelect } from "@/components/studio/model-selector";
import { PromptEditorCard } from "@/components/studio/prompt-editor-card";
import { PromptPreviewDialog } from "@/components/studio/prompt-preview-dialog";
import { RawResponseDialog } from "@/components/studio/raw-response-dialog";
import { TokenUsageDisplay } from "@/components/studio/token-usage-badge";
import type { RemoteModelsMap, Stage1RunView } from "@/components/studio/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { STAGE1_VARIABLES } from "@/lib/constants";
import { detectStage1VariableUsage, renderStage1Prompt } from "@/lib/prompt-engine";
import type {
  ModelTarget,
  ProviderPublicInfo,
  ProviderUserOverridesMap,
  Stage1Inputs,
} from "@/types/studio";

interface Stage1PanelProps {
  inputs: Stage1Inputs;
  onChangeInputs: (next: Stage1Inputs) => void;
  readOnly?: boolean;
  providers: ProviderPublicInfo[];
  overrides: ProviderUserOverridesMap;
  remoteModels?: RemoteModelsMap;
  target: ModelTarget | null;
  onChangeTarget: (t: ModelTarget) => void;
  temperature: number;
  onChangeTemperature: (t: number) => void;
  running: boolean;
  elapsedMs: number;
  collapsed?: boolean;
  onToggleCollapsed?: (collapsed: boolean) => void;
  runResult: Stage1RunView | null;
  errorState: {
    errorCode: string;
    message: string;
    detail?: string;
    rawContent?: string;
  } | null;
  onRun: () => void;
  onOpenProviders: () => void;
}

function tryFormatJson(value: string): { ok: true; text: string } | { ok: false } {
  try {
    return { ok: true, text: JSON.stringify(JSON.parse(value), null, 2) };
  } catch {
    return { ok: false };
  }
}

export function Stage1Panel({
  inputs,
  onChangeInputs,
  readOnly = false,
  providers,
  overrides,
  remoteModels,
  target,
  onChangeTarget,
  temperature,
  onChangeTemperature,
  running,
  elapsedMs,
  collapsed: controlledCollapsed,
  onToggleCollapsed,
  runResult,
  errorState,
  onRun,
  onOpenProviders,
}: Stage1PanelProps) {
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
  const [rawOpen, setRawOpen] = React.useState(false);
  const [thoughtExpanded, setThoughtExpanded] = React.useState(false);
  const [jsonFormatWarn, setJsonFormatWarn] = React.useState<string | null>(null);

  const usageInfo = React.useMemo(() => detectStage1VariableUsage(inputs), [inputs]);
  const renderedPreview = React.useMemo(
    () => (previewOpen ? renderStage1Prompt(inputs) : null),
    [previewOpen, inputs],
  );

  const formatField = (field: "fenceData" | "dataSnapshot") => {
    const res = tryFormatJson(inputs[field]);
    if (!res.ok) {
      setJsonFormatWarn(field);
      setTimeout(() => setJsonFormatWarn(null), 2000);
      return;
    }
    onChangeInputs({ ...inputs, [field]: res.text });
  };

  return (
    <Card className="border-t-2 border-t-[var(--stage1)]">
      <CardHeader className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? "展开 Stage 1 输入区" : "折叠 Stage 1 输入区"}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-border bg-muted/60 text-muted-foreground hover:text-foreground"
          >
            {collapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </button>
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--stage1)] text-xs font-bold text-white">
            1
          </span>
          <CardTitle>Stage 1 · 场景与决策域识别</CardTitle>
        </div>

        <div data-tour="stage1-actions" className="flex flex-wrap items-center gap-2">
          <SingleModelSelect
            providers={providers}
            overrides={overrides}
            remoteModels={remoteModels}
            value={target}
            onChange={onChangeTarget}
            disabled={running}
            ariaLabel="Stage 1 模型选择"
          />

          <Popover>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 gap-1 px-2.5 font-mono text-xs tabular-nums"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                T={temperature.toFixed(1)}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-60 space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="s1-temp">Temperature</Label>
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {temperature.toFixed(2)}
                </span>
              </div>
              <Input
                id="s1-temp"
                type="number"
                min={0}
                max={1.5}
                step={0.1}
                value={temperature}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (!Number.isNaN(v)) {
                    onChangeTemperature(Math.min(1.5, Math.max(0, v)));
                  }
                }}
                className="h-8 font-mono text-xs"
              />
            </PopoverContent>
          </Popover>

          <ContextualHelpPopover topicId="stage1-params" align="end" />

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setPreviewOpen(true)}
            className="h-9 gap-1.5"
          >
            <Eye className="h-3.5 w-3.5" />
            完整 Prompt
          </Button>

          <Button
            type="button"
            size="sm"
            disabled={running || !target}
            onClick={onRun}
            className="h-9 gap-1.5 bg-[var(--stage1)] text-white hover:bg-[var(--stage1)]/90"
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
                <span>运行 Stage 1</span>
              </>
            )}
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-5">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-md border border-[var(--stage1-border)] bg-[var(--stage1-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--stage1-fg)]">
                输入
              </span>
              <span className="text-xs text-muted-foreground">
                Prompt 模板 · 围栏数据 · 真实数据快照 · 官方标准知识库 · 决策域候选集 · 输出格式规范
              </span>
              <ContextualHelpPopover topicId="stage1-variables" />
            </div>
            {collapsed && (
              <Badge variant="secondary" className="text-[11px]">
                已折叠
              </Badge>
            )}
          </div>

          {!collapsed && (
            <div data-tour="stage1-inputs" className="space-y-4">
              <div className="grid gap-5 lg:grid-cols-2">
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold tracking-wide text-muted-foreground">
                    Prompt 模板
                  </div>
                  <PromptEditorCard
                    systemPrompt={inputs.systemPrompt}
                    userPrompt={inputs.userPrompt}
                    onChangeSystem={(val) => !readOnly && onChangeInputs({ ...inputs, systemPrompt: val })}
                    onChangeUser={(val) => !readOnly && onChangeInputs({ ...inputs, userPrompt: val })}
                    variables={STAGE1_VARIABLES}
                    usedVariables={usageInfo.usedVariables}
                    appendedVariables={usageInfo.appendedVariables}
                    readOnly={readOnly}
                    accent="stage1"
                  />
                </div>

                <div className="space-y-2.5 lg:border-l lg:border-border/70 lg:pl-5">
                  <div className="text-xs font-semibold tracking-wide text-muted-foreground">
                    上下文与知识输入
                  </div>
                  <Tabs defaultValue="fence" className="flex flex-col">
                    <TabsList className="w-full flex-wrap justify-start">
                      <TabsTrigger value="fence">围栏数据</TabsTrigger>
                      <TabsTrigger value="snapshot">真实数据快照</TabsTrigger>
                      <TabsTrigger value="kb">官方标准知识库</TabsTrigger>
                      <TabsTrigger value="domains">决策域候选集</TabsTrigger>
                    </TabsList>

                    <TabsContent value="fence" className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-muted-foreground">JSON</span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={readOnly}
                          onClick={() => formatField("fenceData")}
                          className="h-7 gap-1 px-2 text-xs"
                        >
                          <Code2 className="h-3.5 w-3.5" />
                          {jsonFormatWarn === "fenceData" ? "非合法 JSON" : "格式化 JSON"}
                        </Button>
                      </div>
                      <CodeEditor
                        value={inputs.fenceData}
                        onChange={(val) => !readOnly && onChangeInputs({ ...inputs, fenceData: val })}
                        language="json"
                        readOnly={readOnly}
                        minHeight="360px"
                        maxHeight="460px"
                        ariaLabel="Stage 1 围栏数据"
                      />
                    </TabsContent>

                    <TabsContent value="snapshot" className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-muted-foreground">JSON</span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={readOnly}
                          onClick={() => formatField("dataSnapshot")}
                          className="h-7 gap-1 px-2 text-xs"
                        >
                          <Code2 className="h-3.5 w-3.5" />
                          {jsonFormatWarn === "dataSnapshot"
                            ? "非合法 JSON"
                            : "格式化 JSON"}
                        </Button>
                      </div>
                      <CodeEditor
                        value={inputs.dataSnapshot}
                        onChange={(val) =>
                          !readOnly && onChangeInputs({ ...inputs, dataSnapshot: val })
                        }
                        language="json"
                        readOnly={readOnly}
                        minHeight="360px"
                        maxHeight="460px"
                        ariaLabel="Stage 1 真实数据快照"
                      />
                    </TabsContent>

                    <TabsContent value="kb">
                      <CodeEditor
                        value={inputs.knowledgeBase}
                        onChange={(val) =>
                          !readOnly && onChangeInputs({ ...inputs, knowledgeBase: val })
                        }
                        language="markdown"
                        readOnly={readOnly}
                        minHeight="392px"
                        maxHeight="490px"
                        ariaLabel="官方标准知识库"
                      />
                    </TabsContent>

                    <TabsContent value="domains">
                      <CodeEditor
                        value={inputs.candidateDomains}
                        onChange={(val) =>
                          !readOnly && onChangeInputs({ ...inputs, candidateDomains: val })
                        }
                        language="markdown"
                        readOnly={readOnly}
                        minHeight="392px"
                        maxHeight="490px"
                        ariaLabel="决策域候选集"
                      />
                    </TabsContent>
                  </Tabs>
                </div>
              </div>

              {/* Stage 1 输出格式规范折叠条 */}
              <div className="rounded-xl border border-border bg-muted/30">
                <button
                  type="button"
                  onClick={() => setSchemaOpen((v) => !v)}
                  className="flex w-full cursor-pointer items-center justify-between px-4 py-2.5 text-left text-xs font-medium text-foreground"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span>Stage 1 输出格式规范</span>
                    <Badge variant="outline" className="font-mono text-[11px]">
                      thinking_process
                    </Badge>
                    <Badge variant="outline" className="font-mono text-[11px]">
                      recommended_scene
                    </Badge>
                    <Badge variant="outline" className="font-mono text-[11px]">
                      recommended_domain
                    </Badge>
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
                        !readOnly && onChangeInputs({ ...inputs, outputSchema: val })
                      }
                      language="markdown"
                      readOnly={readOnly}
                      minHeight="130px"
                      maxHeight="220px"
                      ariaLabel="Stage 1 输出格式规范"
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Stage 1 输入/输出强分割带与输出区 */}
        <div className="-mx-6 -mb-6 mt-2 space-y-3 rounded-b-[var(--radius)] border-t-2 border-[var(--stage1-border)] bg-[var(--stage1-soft)]/30 px-6 pt-5 pb-6 dark:bg-[var(--stage1-soft)]/15">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-md border border-[var(--stage1-border)] bg-[var(--stage1-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--stage1-fg)]">
                <ArrowDown className="h-3 w-3" />
                输出区
              </span>
              {running ? (
                <Badge variant="info" className="tabular-nums">
                  推理中 {(elapsedMs / 1000).toFixed(1)}s
                </Badge>
              ) : errorState ? (
                <Badge variant="danger">执行失败</Badge>
              ) : runResult ? (
                <Badge variant="secondary" className="tabular-nums">
                  1 条结果
                </Badge>
              ) : (
                <Badge variant="outline">等待运行</Badge>
              )}
            </div>

            {!running && runResult && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setRawOpen(true)}
                className="h-8 gap-1.5 bg-card text-xs"
              >
                <FileCode2 className="h-3.5 w-3.5" />
                原始响应与快照
              </Button>
            )}
          </div>

          {running && (
            <div className="space-y-2 rounded-xl border border-border bg-card p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>正在请求模型推理…</span>
                <span className="font-mono tabular-nums">
                  {(elapsedMs / 1000).toFixed(1)}s
                </span>
              </div>
              <Skeleton className="h-14 w-full" />
            </div>
          )}

          {!running && errorState && (
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-100">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2 font-semibold">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{errorState.message}</span>
                  <Badge variant="danger">{errorState.errorCode}</Badge>
                </div>
                {errorState.detail && (
                  <p className="font-mono text-xs break-all opacity-90">
                    {errorState.detail}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {(errorState.errorCode === "MISSING_API_KEY" ||
                  errorState.errorCode === "CUSTOM_BASE_URL_REQUIRES_KEY") && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={onOpenProviders}
                  >
                    去配置 Key
                  </Button>
                )}
                {errorState.rawContent && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setRawOpen(true)}
                  >
                    原始响应
                  </Button>
                )}
                <Button type="button" size="sm" onClick={onRun}>
                  重试
                </Button>
              </div>
            </div>
          )}

          {!running && runResult && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-[340px]">思考过程</TableHead>
                  <TableHead className="min-w-[180px]">推荐场景</TableHead>
                  <TableHead className="min-w-[140px]">推荐的决策域</TableHead>
                  <TableHead className="min-w-[215px]">模型 / 耗时 / Token</TableHead>
                  <TableHead className="w-[100px] text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell className="max-w-[460px]">
                    <p
                      className={
                        thoughtExpanded
                          ? "text-sm leading-relaxed whitespace-pre-wrap break-words"
                          : "line-clamp-3 text-sm leading-relaxed whitespace-pre-wrap break-words"
                      }
                    >
                      {runResult.result.thinking_process}
                    </p>
                    {runResult.result.thinking_process.length > 110 && (
                      <button
                        type="button"
                        onClick={() => setThoughtExpanded((v) => !v)}
                        className="mt-1 cursor-pointer text-xs font-medium text-primary hover:underline"
                      >
                        {thoughtExpanded ? "收起" : "展开全文"}
                      </button>
                    )}
                  </TableCell>
                  <TableCell className="font-medium break-words">
                    {runResult.result.recommended_scene}
                  </TableCell>
                  <TableCell>
                    <Badge variant="info">{runResult.result.recommended_domain}</Badge>
                  </TableCell>
                  <TableCell className="space-y-1 font-mono text-xs text-muted-foreground tabular-nums">
                    <div className="font-semibold text-foreground">
                      {runResult.providerId}:{runResult.modelId}
                    </div>
                    <div>{runResult.latencyMs} ms</div>
                    <TokenUsageDisplay usage={runResult.usage} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setRawOpen(true)}
                      className="h-8 gap-1 px-2 text-xs"
                    >
                      <FileCode2 className="h-3.5 w-3.5" />
                      原始响应
                    </Button>
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          )}

          {!running && !errorState && !runResult && (
            <div className="rounded-xl border border-dashed border-border bg-card/70 px-4 py-4 text-center text-xs text-muted-foreground">
              选择模型并点击「运行 Stage 1」，输出推荐场景与决策域后自动进入 Stage 2
            </div>
          )}
        </div>
      </CardContent>

      <PromptPreviewDialog
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        title="Stage 1 完整 Prompt 预览"
        rendered={renderedPreview}
      />

      <RawResponseDialog
        open={rawOpen}
        onOpenChange={setRawOpen}
        title="Stage 1 原始响应与快照"
        rawResponse={runResult?.rawResponse ?? errorState?.rawContent ?? ""}
        renderedPrompt={runResult?.renderedPrompt}
      />
    </Card>
  );
}
