"use client";

import * as React from "react";
import {
  Check,
  Columns2,
  Download,
  FileCode2,
  Pencil,
  Table2,
  Trash2,
} from "lucide-react";
import { CarCardPreview } from "@/components/studio/car-card-preview";
import { ContextualHelpPopover } from "@/components/studio/contextual-help-popover";
import { RawResponseDialog } from "@/components/studio/raw-response-dialog";
import { TokenUsageDisplay } from "@/components/studio/token-usage-badge";
import {
  getReminderBadgeStyle,
  getUrgencyBadgeStyle,
} from "@/components/studio/types";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { UserRole } from "@/modules/identity-session/domain/models";
import { formatModelParamsSummary } from "@/lib/model-params";
import { cn } from "@/lib/utils";
import type { ComparisonGroup, ExperimentRun } from "@/types/studio";

interface ComparisonPanelProps {
  groups: ComparisonGroup[];
  selectedGroupId: string | null;
  scope: "mine" | "branch" | "team";
  viewMode: "table" | "cards";
  currentUserId: string;
  currentRole: UserRole;
  onChangeScope: (scope: "mine" | "branch" | "team") => void;
  onChangeViewMode: (mode: "table" | "cards") => void;
  onSelectGroup: (groupId: string) => void;
  onRenameGroup: (groupId: string, title: string) => Promise<void>;
  onDeleteRun: (runId: string) => Promise<void>;
}

export function ComparisonPanel({
  groups,
  selectedGroupId,
  scope,
  viewMode,
  currentUserId,
  currentRole,
  onChangeScope,
  onChangeViewMode,
  onSelectGroup,
  onRenameGroup,
  onDeleteRun,
}: ComparisonPanelProps) {
  const [editingTitle, setEditingTitle] = React.useState(false);
  const [draftTitle, setDraftTitle] = React.useState("");
  const [expandedThoughts, setExpandedThoughts] = React.useState<Record<string, boolean>>(
    {},
  );
  const [snapshotRun, setSnapshotRun] = React.useState<ExperimentRun | null>(null);

  const activeGroup = React.useMemo(() => {
    if (groups.length === 0) return null;
    return (
      groups.find((g) => g.id === selectedGroupId || g.inputHash === selectedGroupId) ??
      groups[0]
    );
  }, [groups, selectedGroupId]);

  const canModifyActiveGroup = Boolean(
    activeGroup &&
      (activeGroup.ownerUserId === currentUserId ||
        currentRole === "main_maintainer"),
  );

  React.useEffect(() => {
    if (activeGroup) {
      setDraftTitle(activeGroup.title);
      setEditingTitle(false);
    }
  }, [activeGroup]);

  const handleSaveRename = async () => {
    if (!activeGroup) return;
    const trimmed = draftTitle.trim();
    if (!trimmed || trimmed === activeGroup.title) {
      setEditingTitle(false);
      return;
    }
    await onRenameGroup(activeGroup.id, trimmed);
    setEditingTitle(false);
  };

  const triggerExport = (format: "csv" | "json") => {
    if (!activeGroup) return;
    window.location.href = `/api/experiments/export?groupId=${encodeURIComponent(
      activeGroup.id,
    )}&format=${format}`;
  };

  return (
    <Card data-tour="comparison-panel">
      <CardHeader className="flex flex-col gap-3 border-b border-border pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-800 text-xs font-bold text-white dark:bg-slate-200 dark:text-slate-900">
            3
          </span>
          <CardTitle>多模型横向对比</CardTitle>
          <Badge variant="secondary" className="tabular-nums">
            {groups.length} 组
          </Badge>
          <ContextualHelpPopover topicId="comparison-overview" />

          <Select
            value={scope}
            onValueChange={(v) => onChangeScope(v as "mine" | "branch" | "team")}
          >
            <SelectTrigger className="h-8 w-[120px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="mine">我的对比</SelectItem>
              <SelectItem value="branch">当前分支</SelectItem>
              <SelectItem value="team">全部团队</SelectItem>
            </SelectContent>
          </Select>

          {activeGroup && (
            <>
              <Select
                value={activeGroup.id}
                onValueChange={onSelectGroup}
              >
                <SelectTrigger className="h-8 w-[260px] text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {groups.map((g) => (
                    <SelectItem key={g.id} value={g.id}>
                      {g.title}（{g.ownerUsername} · {g.runs.length}）
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {canModifyActiveGroup &&
                (editingTitle ? (
                  <div className="flex items-center gap-1">
                    <Input
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void handleSaveRename();
                        if (e.key === "Escape") setEditingTitle(false);
                      }}
                      className="h-8 w-48 text-xs"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleSaveRename()}
                      className="h-8 w-8 p-0"
                      aria-label="保存对比组名称"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setEditingTitle(true)}
                    className="h-8 gap-1 px-2 text-xs text-muted-foreground"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    重命名
                  </Button>
                ))}
            </>
          )}
        </div>

        {activeGroup && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-border bg-muted p-0.5">
              <button
                type="button"
                onClick={() => onChangeViewMode("table")}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  viewMode === "table"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Table2 className="h-3.5 w-3.5" />
                表格对照
              </button>
              <button
                type="button"
                onClick={() => onChangeViewMode("cards")}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  viewMode === "cards"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Columns2 className="h-3.5 w-3.5" />
                并排卡片
              </button>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => triggerExport("csv")}
              className="h-8 gap-1 px-2.5 text-xs"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => triggerExport("json")}
              className="h-8 gap-1 px-2.5 text-xs"
            >
              <Download className="h-3.5 w-3.5" />
              JSON
            </Button>
          </div>
        )}
      </CardHeader>

      <CardContent className="pt-4">
        {!activeGroup ? (
          <div className="rounded-xl border border-dashed border-border bg-muted/20 px-4 py-8 text-center text-xs text-muted-foreground">
            在 Stage 2 点击「保存到对比集」，相同二阶段入参的不同模型结果会自动聚合到同一对比组
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <Badge variant="info">
                {activeGroup.stage1Output.recommended_scene}
              </Badge>
              <Badge variant="outline">
                {activeGroup.stage1Output.recommended_domain}
              </Badge>
              <Badge variant="secondary">
                Skill：{activeGroup.stage2Inputs.skillName ?? "无 Skill"}
              </Badge>
              <Badge variant="outline">
                创建：{activeGroup.ownerUsername} · 分支 {activeGroup.branchName}
              </Badge>
              <span className="font-mono text-[11px] tabular-nums">
                入参指纹：{activeGroup.inputHash.slice(0, 12)}
              </span>
            </div>

            {viewMode === "table" ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="sticky left-0 z-10 min-w-[210px] bg-muted">
                      模型 / 耗时 / Token
                    </TableHead>
                    <TableHead className="min-w-[140px]">推荐场景</TableHead>
                    <TableHead className="min-w-[110px]">决策域</TableHead>
                    <TableHead className="min-w-[260px]">Stage 2 思考过程</TableHead>
                    <TableHead className="min-w-[170px]">选择的工具</TableHead>
                    <TableHead className="min-w-[150px]">卡片标题</TableHead>
                    <TableHead className="min-w-[220px]">卡片正文</TableHead>
                    <TableHead className="min-w-[140px]">卡片按钮</TableHead>
                    <TableHead className="min-w-[220px]">播报文本</TableHead>
                    <TableHead className="min-w-[85px]">紧急程度</TableHead>
                    <TableHead className="min-w-[95px]">提醒等级</TableHead>
                    <TableHead className="w-[120px] text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {activeGroup.runs.map((run) => {
                    const expanded = Boolean(expandedThoughts[run.id]);
                    return (
                      <TableRow key={run.id}>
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
                          {activeGroup.stage1Output.recommended_scene}
                        </TableCell>
                        <TableCell>
                          <Badge variant="info">
                            {activeGroup.stage1Output.recommended_domain}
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
                            {run.stage2Output.thinking_process}
                          </p>
                          {run.stage2Output.thinking_process.length > 90 && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedThoughts((prev) => ({
                                  ...prev,
                                  [run.id]: !expanded,
                                }))
                              }
                              className="mt-1 cursor-pointer text-xs font-medium text-primary hover:underline"
                            >
                              {expanded ? "收起" : "展开"}
                            </button>
                          )}
                        </TableCell>
                        <TableCell>
                          <code className="block rounded bg-muted px-2 py-1 font-mono text-xs break-all">
                            {run.stage2Output.selected_tool}
                          </code>
                        </TableCell>
                        <TableCell className="text-xs font-semibold">
                          {run.stage2Output.card_title}
                        </TableCell>
                        <TableCell className="text-xs leading-relaxed break-words">
                          {run.stage2Output.card_body}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {run.stage2Output.card_buttons.map((b, bIdx) => (
                              <Badge key={`${b}-${bIdx}`} variant="outline">
                                {b}
                              </Badge>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs leading-relaxed break-words">
                          {run.stage2Output.broadcast_text}
                        </TableCell>
                        <TableCell>
                          <Badge
                            className={getUrgencyBadgeStyle(
                              run.stage2Output.urgency_level,
                            )}
                          >
                            {run.stage2Output.urgency_level}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge
                            className={getReminderBadgeStyle(
                              run.stage2Output.reminder_level,
                            )}
                          >
                            {run.stage2Output.reminder_level}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setSnapshotRun(run)}
                              className="h-7 px-2 text-xs"
                              title="查看实发 Prompt 与原始响应"
                            >
                              <FileCode2 className="h-3.5 w-3.5" />
                            </Button>

                            {canModifyActiveGroup && (
                              <AlertDialog>
                                <AlertDialogTrigger asChild>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                                    title="删除该条记录"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </Button>
                                </AlertDialogTrigger>
                                <AlertDialogContent>
                                  <AlertDialogHeader>
                                    <AlertDialogTitle>
                                      删除 {run.providerId}:{run.modelId}（{formatModelParamsSummary(run.params)}）对比记录？
                                    </AlertDialogTitle>
                                    <AlertDialogDescription>
                                      删除后不可恢复；若这是该对比组的最后一条记录，对比组也会一并移除。
                                    </AlertDialogDescription>
                                  </AlertDialogHeader>
                                  <AlertDialogFooter>
                                    <AlertDialogCancel>取消</AlertDialogCancel>
                                    <AlertDialogAction
                                      onClick={() => void onDeleteRun(run.id)}
                                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                                    >
                                      确认删除
                                    </AlertDialogAction>
                                  </AlertDialogFooter>
                                </AlertDialogContent>
                              </AlertDialog>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            ) : (
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {activeGroup.runs.map((run) => (
                  <div
                    key={run.id}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4"
                  >
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-mono text-xs font-semibold text-foreground">
                            {run.providerId}:{run.modelId}
                          </span>
                          <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                            {run.latencyMs} ms
                          </span>
                        </div>
                        <div className="font-mono text-[11px] text-muted-foreground tabular-nums">
                          {formatModelParamsSummary(run.params)}
                        </div>
                        <TokenUsageDisplay usage={run.usage} compact />
                      </div>

                      <CarCardPreview
                        compact
                        modelLabel={`${run.providerId}:${run.modelId} · ${formatModelParamsSummary(run.params)}`}
                        scene={activeGroup.stage1Output.recommended_scene}
                        domain={activeGroup.stage1Output.recommended_domain}
                        output={run.stage2Output}
                      />

                      <div className="space-y-1">
                        <div className="text-xs font-semibold text-muted-foreground">
                          思考过程
                        </div>
                        <p className="max-h-36 overflow-auto rounded-lg bg-muted/40 p-2.5 text-xs leading-relaxed whitespace-pre-wrap break-words text-foreground">
                          {run.stage2Output.thinking_process}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between border-t border-border pt-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setSnapshotRun(run)}
                        className="h-7 gap-1 px-2 text-xs"
                      >
                        <FileCode2 className="h-3.5 w-3.5" />
                        快照
                      </Button>
                      {canModifyActiveGroup && (
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 gap-1 px-2 text-xs text-destructive hover:text-destructive"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              删除
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>
                                删除 {run.providerId}:{run.modelId}（{formatModelParamsSummary(run.params)}）对比记录？
                              </AlertDialogTitle>
                              <AlertDialogDescription>
                                删除后不可恢复。
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>取消</AlertDialogCancel>
                              <AlertDialogAction
                                onClick={() => void onDeleteRun(run.id)}
                                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                              >
                                确认删除
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>

      {snapshotRun && (
        <RawResponseDialog
          open={Boolean(snapshotRun)}
          onOpenChange={(open) => !open && setSnapshotRun(null)}
          title={`${snapshotRun.providerId}:${snapshotRun.modelId} · ${formatModelParamsSummary(snapshotRun.params)} · 运行快照`}
          rawResponse={snapshotRun.rawResponse}
          renderedPrompt={snapshotRun.renderedPrompt}
        />
      )}
    </Card>
  );
}
