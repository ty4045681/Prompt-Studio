"use client";

import * as React from "react";
import {
  AlertCircle,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  History,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
} from "lucide-react";
import type { ConflictContextPayload } from "@/components/studio/conflict-resolver-dialog";
import { ContextualHelpPopover } from "@/components/studio/contextual-help-popover";
import type { UserRole } from "@/modules/identity-session/domain/models";
import type {
  LineDiffEntry,
  SnapshotDiff,
  SnapshotFieldKey,
  VcsBranchSummary,
  VcsCommit,
  VcsMergeRequest,
} from "@/modules/version-control/domain/models";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import type { ComparisonGroup } from "@/types/studio";

export type GitSheetTab = "branches" | "changes" | "history" | "mrs";

interface GitCollabSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialTab?: GitSheetTab;
  focusCommitId?: string | null;
  currentUserId: string;
  currentRole: UserRole;
  activeBranch: string;
  headCommitId: string;
  baseCommitId?: string;
  isDirty: boolean;
  diffFromHead: SnapshotDiff;
  branches: VcsBranchSummary[];
  mergeRequests: VcsMergeRequest[];
  comparisonGroups: ComparisonGroup[];
  onSwitchBranch: (branchName: string) => Promise<void>;
  onRefreshWorkspace: () => Promise<void>;
  onBeforeVcsMutation?: () => Promise<void>;
  onCancelPendingSync?: () => void;
  onRescueConflictBranch?: (fromCommitId: string) => Promise<void>;
  onOpenConflictResolver: (ctx: ConflictContextPayload) => void;
  onAuthInvalidated?: (
    code: "AUTH_REQUIRED" | "SESSION_EVICTED" | "SESSION_EXPIRED",
    message: string,
    detail?: Record<string, unknown>,
  ) => void;
}

function LineDiffView({ lines }: { lines: LineDiffEntry[] }) {
  if (lines.length === 0) {
    return (
      <div className="rounded-lg border border-border bg-muted/20 p-3 text-xs text-muted-foreground">
        无行级变动
      </div>
    );
  }
  return (
    <div className="max-h-72 overflow-auto rounded-lg border border-border bg-card font-mono text-[11px]">
      {lines.map((entry, idx) => (
        <div
          key={idx}
          className={cn(
            "flex gap-2 px-2.5 py-0.5 whitespace-pre-wrap break-all",
            entry.type === "added" &&
              "bg-emerald-50 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200",
            entry.type === "removed" &&
              "bg-rose-50 text-rose-900 dark:bg-rose-950/50 dark:text-rose-200",
            entry.type === "context" && "text-muted-foreground",
          )}
        >
          <span className="w-4 shrink-0 select-none text-right opacity-60">
            {entry.type === "added" ? "+" : entry.type === "removed" ? "-" : " "}
          </span>
          <span className="min-w-0 flex-1">{entry.line || " "}</span>
        </div>
      ))}
    </div>
  );
}

export function GitCollabSheet({
  open,
  onOpenChange,
  initialTab = "branches",
  focusCommitId,
  currentUserId,
  currentRole,
  activeBranch,
  headCommitId,
  baseCommitId,
  isDirty,
  diffFromHead,
  branches,
  mergeRequests,
  comparisonGroups,
  onSwitchBranch,
  onRefreshWorkspace,
  onBeforeVcsMutation,
  onCancelPendingSync,
  onRescueConflictBranch,
  onOpenConflictResolver,
  onAuthInvalidated,
}: GitCollabSheetProps) {
  const [tab, setTab] = React.useState<GitSheetTab>(initialTab);
  const [historyScope, setHistoryScope] = React.useState<"branch" | "main">("branch");
  const [newBranchName, setNewBranchName] = React.useState("");
  const [commitMessage, setCommitMessage] = React.useState("");
  const [mrTitle, setMrTitle] = React.useState("");
  const [mrDesc, setMrDesc] = React.useState("");
  const [selectedEvidenceIds, setSelectedEvidenceIds] = React.useState<string[]>([]);

  const [commits, setCommits] = React.useState<VcsCommit[]>([]);
  const [compareFromId, setCompareFromId] = React.useState<string>("");
  const [compareToId, setCompareToId] = React.useState<string>("");
  const [customDiff, setCustomDiff] = React.useState<SnapshotDiff | null>(null);
  const [mrPreviewBranch, setMrPreviewBranch] = React.useState<string | null>(null);
  const [mrPreviewDiff, setMrPreviewDiff] = React.useState<SnapshotDiff | null>(null);
  const [dirtyActionPrompt, setDirtyActionPrompt] = React.useState<{
    action: "sync-main" | "create-mr" | "direct-merge";
    branchName: string;
  } | null>(null);
  const [branchConflictPrompt, setBranchConflictPrompt] = React.useState(false);

  const historySeqRef = React.useRef(0);
  const customDiffSeqRef = React.useRef(0);
  const mrPreviewSeqRef = React.useRef(0);

  const [busy, setBusy] = React.useState(false);
  const [statusMsg, setStatusMsg] = React.useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const handleIf401 = React.useCallback(
    (res: Response, data: Record<string, unknown>): boolean => {
      if (res.status === 401) {
        onAuthInvalidated?.(
          (data.errorCode as "AUTH_REQUIRED" | "SESSION_EVICTED" | "SESSION_EXPIRED") ??
            "AUTH_REQUIRED",
          (data.message as string) ?? "",
          data.data as Record<string, unknown> | undefined,
        );
        return true;
      }
      return false;
    },
    [onAuthInvalidated],
  );

  React.useEffect(() => {
    if (open) {
      setTab(initialTab);
      setHistoryScope(focusCommitId ? "main" : "branch");
      setStatusMsg(null);
      setDirtyActionPrompt(null);
      setBranchConflictPrompt(false);
    }
  }, [open, initialTab, focusCommitId]);

  const loadHistory = React.useCallback(
    async (branch?: string) => {
      const seq = ++historySeqRef.current;
      const query = branch ? `?branchName=${encodeURIComponent(branch)}` : "";
      const res = await fetch(`/api/vcs/commits${query}`);
      const data = await res.json();
      if (seq !== historySeqRef.current) return;
      if (handleIf401(res, data)) return;
      if (data.ok && Array.isArray(data.commits)) {
        setCommits(data.commits);
        if (focusCommitId) {
          const idx = (data.commits as VcsCommit[]).findIndex((c) => c.id === focusCommitId);
          if (idx !== -1) {
            const target = data.commits[idx] as VcsCommit;
            if (target.parentCommitIds[0]) {
              setCompareFromId(target.parentCommitIds[0]);
              setCompareToId(target.id);
            }
          }
        }
      }
    },
    [focusCommitId, handleIf401],
  );

  React.useEffect(() => {
    if (open && (tab === "history" || focusCommitId)) {
      const targetBranch = historyScope === "main" ? "main" : activeBranch;
      void loadHistory(targetBranch);
    }
  }, [open, tab, historyScope, activeBranch, focusCommitId, loadHistory]);

  React.useEffect(() => {
    const seq = ++customDiffSeqRef.current;
    if (!compareFromId || !compareToId) {
      setCustomDiff(null);
      return;
    }
    void (async () => {
      const res = await fetch(
        `/api/vcs/diff?mode=commits&fromCommitId=${encodeURIComponent(compareFromId)}&toCommitId=${encodeURIComponent(compareToId)}`,
      );
      const data = await res.json();
      if (seq !== customDiffSeqRef.current) return;
      if (handleIf401(res, data)) return;
      if (data.ok) setCustomDiff(data.diff);
    })();
  }, [compareFromId, compareToId, handleIf401]);

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBranchName.trim()) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      await onBeforeVcsMutation?.();
      const res = await fetch("/api/vcs/branches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newBranchName.trim(),
          fromRef: activeBranch,
          switchToBranch: true,
        }),
      });
      const data = await res.json();
      if (handleIf401(res, data)) return;
      if (!data.ok) {
        setStatusMsg({ type: "error", text: data.message ?? "创建分支失败" });
        return;
      }
      setNewBranchName("");
      await onRefreshWorkspace();
      setStatusMsg({ type: "success", text: `已创建并切换至分支 ${data.branch.name}` });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBranchFromCommit = async (commitId: string) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      await onBeforeVcsMutation?.();
      const targetName = `feat/from-${commitId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 12)}-${Date.now().toString(36).slice(-4)}`;
      const res = await fetch("/api/vcs/branches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: targetName,
          fromRef: commitId,
          switchToBranch: true,
        }),
      });
      const data = await res.json();
      if (handleIf401(res, data)) return;
      if (!data.ok) {
        setStatusMsg({ type: "error", text: data.message ?? "基于提交建分支失败" });
        return;
      }
      await onRefreshWorkspace();
      setStatusMsg({ type: "success", text: `已基于 ${commitId} 创建并切换至分支 ${data.branch.name}` });
    } finally {
      setBusy(false);
    }
  };

  const handleRescueDraftBranch = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const fromId = baseCommitId || headCommitId;
      if (onRescueConflictBranch) {
        await onRescueConflictBranch(fromId);
      } else {
        const rescueName = `feat/rescue-${Date.now().toString(36).slice(-4)}`;
        const res = await fetch("/api/vcs/branches", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: rescueName,
            fromRef: fromId,
            switchToBranch: true,
          }),
        });
        const data = await res.json();
        if (handleIf401(res, data)) return;
        if (!data.ok) {
          setStatusMsg({ type: "error", text: data.message ?? "切出新分支失败" });
          return;
        }
        await onRefreshWorkspace();
      }
      setBranchConflictPrompt(false);
      setStatusMsg({ type: "success", text: "已将当前草稿保留并切出为新开发分支" });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteBranch = async (branchName: string) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      await onBeforeVcsMutation?.();
      const res = await fetch(
        `/api/vcs/branches?name=${encodeURIComponent(branchName)}`,
        { method: "DELETE" },
      );
      const data = await res.json();
      if (handleIf401(res, data)) return;
      if (!data.ok) {
        setStatusMsg({ type: "error", text: data.message ?? "删除分支失败" });
        return;
      }
      await onRefreshWorkspace();
      setStatusMsg({ type: "success", text: `已删除分支 ${branchName}` });
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async () => {
    if (!commitMessage.trim()) return;
    setBusy(true);
    setStatusMsg(null);
    setBranchConflictPrompt(false);
    try {
      await onBeforeVcsMutation?.();
      const res = await fetch("/api/vcs/branch-commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchName: activeBranch,
          message: commitMessage.trim(),
          expectedHeadCommitId: baseCommitId || headCommitId,
        }),
      });
      const data = await res.json();
      if (handleIf401(res, data)) return;
      if (!data.ok) {
        if (data.errorCode === "BRANCH_HEAD_CONFLICT") {
          setBranchConflictPrompt(true);
        }
        setStatusMsg({ type: "error", text: data.message ?? "提交失败" });
        return;
      }
      setCommitMessage("");
      await onRefreshWorkspace();
      setStatusMsg({ type: "success", text: `已提交 ${data.commit.id}` });
    } finally {
      setBusy(false);
    }
  };

  const handleSyncHead = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      await onBeforeVcsMutation?.();
      const res = await fetch("/api/vcs/branch-sync-head", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branchName: activeBranch }),
      });
      const data = await res.json();
      if (handleIf401(res, data)) return;
      if (!data.ok) {
        if (data.errorCode === "MERGE_CONFLICT" && data.data) {
          onOpenConflictResolver({
            mode: "sync-head",
            branchName: activeBranch,
            conflicts: data.data.conflicts,
          });
          return;
        }
        setStatusMsg({ type: "error", text: data.message ?? "同步分支最新提交失败" });
        return;
      }
      setBranchConflictPrompt(false);
      await onRefreshWorkspace();
      setStatusMsg({ type: "success", text: "已追平当前分支最新提交，可以重新提交" });
    } finally {
      setBusy(false);
    }
  };

  const handleDiscardDraft = async (opts?: {
    fieldKey?: SnapshotFieldKey;
    skillName?: string;
  }) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      if (opts?.fieldKey || opts?.skillName) {
        await onBeforeVcsMutation?.();
      } else {
        onCancelPendingSync?.();
      }
      const res = await fetch("/api/vcs/branch-draft", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchName: activeBranch,
          fieldKey: opts?.fieldKey,
          skillName: opts?.skillName,
        }),
      });
      const data = await res.json();
      if (handleIf401(res, data)) return;
      if (!data.ok) {
        setStatusMsg({ type: "error", text: data.message ?? "还原失败" });
        return;
      }
      await onRefreshWorkspace();
      setStatusMsg({ type: "success", text: "已还原对应改动" });
    } finally {
      setBusy(false);
    }
  };

  const handleSyncMain = async (extra?: {
    autoCommitMessage?: string;
    discardDraft?: boolean;
  }) => {
    setBusy(true);
    setStatusMsg(null);
    setDirtyActionPrompt(null);
    try {
      await onBeforeVcsMutation?.();
      const res = await fetch("/api/vcs/branch-sync-main", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchName: activeBranch,
          ...extra,
        }),
      });
      const data = await res.json();
      if (handleIf401(res, data)) return;
      if (!data.ok) {
        if (data.errorCode === "DIRTY_DRAFT_REQUIRES_COMMIT") {
          setDirtyActionPrompt({ action: "sync-main", branchName: activeBranch });
          return;
        }
        if (data.errorCode === "MERGE_CONFLICT" && data.data) {
          onOpenConflictResolver({
            mode: "sync-main",
            branchName: activeBranch,
            conflicts: data.data.conflicts,
          });
          return;
        }
        setStatusMsg({ type: "error", text: data.message ?? "同步 main 失败" });
        return;
      }
      await onRefreshWorkspace();
      setStatusMsg({
        type: "success",
        text:
          data.status === "already_up_to_date"
            ? "当前分支已包含全部 main 最新基线"
            : "已将 main 最新改动合并到当前分支",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateMr = async (extra?: {
    autoCommitMessage?: string;
    discardDraft?: boolean;
  }) => {
    const title = mrTitle.trim() || `合入 ${activeBranch} 到 main`;
    setBusy(true);
    setStatusMsg(null);
    setDirtyActionPrompt(null);
    try {
      await onBeforeVcsMutation?.();
      const res = await fetch("/api/vcs/merge-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceBranch: activeBranch,
          title,
          description: mrDesc.trim(),
          evidenceGroupIds: selectedEvidenceIds,
          ...extra,
        }),
      });
      const data = await res.json();
      if (handleIf401(res, data)) return;
      if (!data.ok) {
        if (data.errorCode === "DIRTY_DRAFT_REQUIRES_COMMIT") {
          setDirtyActionPrompt({ action: "create-mr", branchName: activeBranch });
          return;
        }
        setStatusMsg({ type: "error", text: data.message ?? "创建合并请求失败" });
        return;
      }
      setMrTitle("");
      setMrDesc("");
      setSelectedEvidenceIds([]);
      await onRefreshWorkspace();
      setStatusMsg({ type: "success", text: `已发起合并请求 ${data.mergeRequest.id}` });
    } finally {
      setBusy(false);
    }
  };

  const mainHeadCommitId =
    branches.find((b) => b.name === "main")?.headCommitId ?? undefined;

  const handleMergeMr = async (mr: VcsMergeRequest) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      await onBeforeVcsMutation?.();
      const sourceBranchHead =
        branches.find((b) => b.name === mr.sourceBranch)?.headCommitId ??
        undefined;
      const res = await fetch(
        `/api/vcs/merge-requests/${encodeURIComponent(mr.id)}/merge`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            expectedMainHeadCommitId: mainHeadCommitId,
            expectedSourceCommitId: sourceBranchHead,
          }),
        },
      );
      const data = await res.json();
      if (handleIf401(res, data)) return;
      if (!data.ok) {
        if (data.errorCode === "BRANCH_HEAD_CONFLICT") {
          await onRefreshWorkspace();
        }
        setStatusMsg({ type: "error", text: data.message ?? "合入 main 失败" });
        return;
      }
      await onRefreshWorkspace();
      setStatusMsg({ type: "success", text: `已成功合入 main（${data.commit.id}）` });
    } finally {
      setBusy(false);
    }
  };

  const handleCloseMr = async (mrId: string) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch(
        `/api/vcs/merge-requests/${encodeURIComponent(mrId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "closed" }),
        },
      );
      const data = await res.json();
      if (handleIf401(res, data)) return;
      if (!data.ok) {
        setStatusMsg({ type: "error", text: data.message ?? "关闭合并请求失败" });
        return;
      }
      await onRefreshWorkspace();
      setStatusMsg({ type: "success", text: "已关闭合并请求" });
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewBranchVsMain = async (branchName: string) => {
    const seq = ++mrPreviewSeqRef.current;
    if (mrPreviewBranch === branchName) {
      setMrPreviewBranch(null);
      setMrPreviewDiff(null);
      return;
    }
    const res = await fetch(
      `/api/vcs/diff?mode=branch-vs-main&branchName=${encodeURIComponent(branchName)}`,
    );
    const data = await res.json();
    if (seq !== mrPreviewSeqRef.current) return;
    if (handleIf401(res, data)) return;
    if (data.ok && data.diff) {
      setMrPreviewBranch(branchName);
      setMrPreviewDiff(data.diff);
    } else {
      setStatusMsg({ type: "error", text: data.message ?? "获取与 main 差异失败" });
    }
  };

  const handleDirectMergeMain = async (extra?: {
    autoCommitMessage?: string;
    discardDraft?: boolean;
  }) => {
    setBusy(true);
    setStatusMsg(null);
    setDirtyActionPrompt(null);
    try {
      await onBeforeVcsMutation?.();
      const res = await fetch("/api/vcs/branch-merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchName: activeBranch,
          title: mrTitle.trim() || `合入 ${activeBranch} 到 main`,
          expectedMainHeadCommitId: mainHeadCommitId,
          expectedSourceCommitId: headCommitId || undefined,
          ...extra,
        }),
      });
      const data = await res.json();
      if (handleIf401(res, data)) return;
      if (!data.ok) {
        if (data.errorCode === "DIRTY_DRAFT_REQUIRES_COMMIT") {
          setDirtyActionPrompt({ action: "direct-merge", branchName: activeBranch });
          return;
        }
        if (data.errorCode === "BRANCH_HEAD_CONFLICT") {
          await onRefreshWorkspace();
        }
        setStatusMsg({ type: "error", text: data.message ?? "直合 main 失败" });
        return;
      }
      await onRefreshWorkspace();
      setStatusMsg({ type: "success", text: `已直接合入 main（${data.commit.id}）` });
    } finally {
      setBusy(false);
    }
  };

  const handleRevertCommit = async (commitId: string) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      await onBeforeVcsMutation?.();
      const res = await fetch(
        `/api/vcs/commits/${encodeURIComponent(commitId)}/revert`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ branchName: activeBranch }),
        },
      );
      const data = await res.json();
      if (handleIf401(res, data)) return;
      if (!data.ok) {
        setStatusMsg({ type: "error", text: data.message ?? "回滚失败" });
        return;
      }
      await onRefreshWorkspace();
      await loadHistory(historyScope === "main" ? "main" : activeBranch);
      setStatusMsg({ type: "success", text: `已生成反向回滚提交 ${data.commit.id}` });
    } finally {
      setBusy(false);
    }
  };

  const modifiedFields = diffFromHead.fields.filter((f) => f.status !== "unchanged");
  const modifiedSkills = diffFromHead.skills.filter((s) => s.status !== "unchanged");
  const isOnMain = activeBranch === "main";
  const myBranches = branches.filter(
    (b) => !b.isProtected && b.createdByUserId === currentUserId,
  );
  const teamBranches = branches.filter(
    (b) => !b.isProtected && b.createdByUserId !== currentUserId,
  );
  const mainBranch = branches.find((b) => b.isProtected);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="max-w-4xl p-0">
        <SheetHeader>
          <div className="flex flex-wrap items-center gap-2">
            <SheetTitle className="flex flex-wrap items-center gap-2">
              <GitBranch className="h-4 w-4 text-primary" />
              <span>版本协作管理</span>
              <Badge variant={isOnMain ? "secondary" : "info"} className="font-mono text-xs">
                {activeBranch}
              </Badge>
              {isDirty && <Badge variant="warning">未提交改动</Badge>}
            </SheetTitle>
            <ContextualHelpPopover topicId="git-collab-overview" />
          </div>
        </SheetHeader>

        <div className="flex flex-1 flex-col overflow-hidden px-6 py-4">
          {statusMsg && (
            <div
              className={cn(
                "mb-3 flex items-center gap-2 rounded-lg px-3 py-2 text-xs",
                statusMsg.type === "error"
                  ? "border border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/70 dark:text-rose-200"
                  : "border border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-200",
              )}
            >
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{statusMsg.text}</span>
            </div>
          )}

          {dirtyActionPrompt && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
              <span>当前分支仍有未提交改动，请先处理草稿再继续操作：</span>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    const act = dirtyActionPrompt.action;
                    if (act === "sync-main") void handleSyncMain({ discardDraft: true });
                    else if (act === "create-mr") void handleCreateMr({ discardDraft: true });
                    else void handleDirectMergeMain({ discardDraft: true });
                  }}
                  className="h-7 px-2 text-xs"
                >
                  丢弃草稿并继续
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    const act = dirtyActionPrompt.action;
                    const msg = "保存当前工作区未提交草稿";
                    if (act === "sync-main") void handleSyncMain({ autoCommitMessage: msg });
                    else if (act === "create-mr") void handleCreateMr({ autoCommitMessage: msg });
                    else void handleDirectMergeMain({ autoCommitMessage: msg });
                  }}
                  className="h-7 px-2.5 text-xs"
                >
                  一键提交草稿并继续
                </Button>
              </div>
            </div>
          )}

          <Tabs
            value={tab}
            onValueChange={(v) => setTab(v as GitSheetTab)}
            className="flex min-h-0 flex-1 flex-col"
          >
            <TabsList className="w-full justify-start">
              <TabsTrigger value="branches">分支管理</TabsTrigger>
              <TabsTrigger value="changes">
                当前改动（{modifiedFields.length + modifiedSkills.length}）
              </TabsTrigger>
              <TabsTrigger value="history">提交历史</TabsTrigger>
              <TabsTrigger value="mrs">
                合并请求（{mergeRequests.filter((m) => m.status === "open").length}）
              </TabsTrigger>
            </TabsList>

            <TabsContent value="branches" className="min-h-0 flex-1 overflow-hidden pt-3">
              <ScrollArea className="h-[calc(100vh-14rem)] pr-2">
                <div className="space-y-4 pb-6">
                  <form onSubmit={handleCreateBranch} className="flex items-center gap-2">
                    <Input
                      value={newBranchName}
                      onChange={(e) => setNewBranchName(e.target.value)}
                      placeholder={`基于 ${activeBranch} 新建分支（如 feat/rain-soc）`}
                      className="h-9 text-xs"
                      disabled={busy}
                    />
                    <Button
                      type="submit"
                      size="sm"
                      disabled={busy || !newBranchName.trim()}
                      className="h-9 shrink-0 gap-1"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      新建并切换
                    </Button>
                  </form>

                  {!isOnMain && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/30 px-4 py-2.5 text-xs">
                      <span>当前工作分支：{activeBranch}</span>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void handleSyncMain()}
                          className="h-7 gap-1 px-2.5 text-xs"
                        >
                          <RefreshCw className="h-3 w-3" />
                          从 main 同步最新
                        </Button>
                        {currentRole === "main_maintainer" && (
                          <Button
                            type="button"
                            size="sm"
                            disabled={busy}
                            onClick={() => void handleDirectMergeMain()}
                            className="h-7 gap-1 px-2.5 text-xs"
                          >
                            <GitMerge className="h-3 w-3" />
                            直接合入 main
                          </Button>
                        )}
                      </div>
                    </div>
                  )}

                  {[
                    { title: "受保护主干", list: mainBranch ? [mainBranch] : [] },
                    { title: "我的分支", list: myBranches },
                    { title: "团队其他分支", list: teamBranches },
                  ].map((group) => (
                    <div key={group.title} className="space-y-2">
                      <div className="text-xs font-semibold text-muted-foreground">
                        {group.title}（{group.list.length}）
                      </div>
                      {group.list.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-border px-3 py-3 text-xs text-muted-foreground">
                          暂无分支
                        </div>
                      ) : (
                        <div className="divide-y divide-border rounded-xl border border-border bg-card">
                          {group.list.map((b) => {
                            const isCurrent = b.name === activeBranch;
                            const canDelete =
                              !b.isProtected &&
                              !isCurrent &&
                              (b.createdByUserId === currentUserId ||
                                currentRole === "main_maintainer");
                            return (
                              <div
                                key={b.name}
                                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono font-semibold text-foreground">
                                    {b.name}
                                  </span>
                                  {isCurrent && <Badge variant="info">当前</Badge>}
                                  {b.isProtected && <Badge variant="secondary">只读</Badge>}
                                  {b.isDirtyForCurrentUser && (
                                    <Badge variant="warning">未提交</Badge>
                                  )}
                                  {b.behindCount > 0 && (
                                    <Badge variant="outline">落后 {b.behindCount}</Badge>
                                  )}
                                  {b.aheadCount > 0 && (
                                    <Badge variant="outline">领先 {b.aheadCount}</Badge>
                                  )}
                                  <span className="text-[11px] text-muted-foreground">
                                    创建：{b.createdByUsername}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  {!isCurrent && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      disabled={busy}
                                      onClick={() => void onSwitchBranch(b.name)}
                                      className="h-7 px-2.5 text-xs"
                                    >
                                      切换
                                    </Button>
                                  )}
                                  {canDelete && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      disabled={busy}
                                      onClick={() => void handleDeleteBranch(b.name)}
                                      className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </Button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </ScrollArea>
            </TabsContent>

            <TabsContent value="changes" className="min-h-0 flex-1 overflow-hidden pt-3">
              <ScrollArea className="h-[calc(100vh-14rem)] pr-2">
                <div className="space-y-4 pb-6">
                  {branchConflictPrompt && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
                      <span>该分支已被其他成员提交新版本，可先追平最新提交或将当前草稿切出为新分支：</span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          disabled={busy}
                          onClick={() => void handleSyncHead()}
                          className="h-7 px-2.5 text-xs"
                        >
                          同步分支最新提交
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void handleRescueDraftBranch()}
                          className="h-7 px-2.5 text-xs"
                        >
                          将当前草稿切出新分支
                        </Button>
                      </div>
                    </div>
                  )}

                  {isOnMain ? (
                    <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-xs text-muted-foreground">
                      当前处于受保护主干分支 main（只读），请先切出开发分支再修改与提交
                    </div>
                  ) : !diffFromHead.hasChanges ? (
                    <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-xs text-muted-foreground">
                      当前工作区相对分支头提交 {headCommitId} 暂无未提交改动
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted/30 p-3">
                        <Input
                          value={commitMessage}
                          onChange={(e) => setCommitMessage(e.target.value)}
                          placeholder="输入提交说明（例如：收紧低电量补能触发阈值）"
                          className="h-9 flex-1 text-xs"
                          disabled={busy}
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void handleDiscardDraft()}
                          className="h-9 text-xs"
                        >
                          全部还原
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={busy || !commitMessage.trim()}
                          onClick={() => void handleCommit()}
                          className="h-9 gap-1.5 text-xs"
                        >
                          {busy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <GitCommitHorizontal className="h-3.5 w-3.5" />
                          )}
                          提交到 {activeBranch}
                        </Button>
                      </div>

                      {modifiedFields.map((field) => (
                        <div
                          key={field.key}
                          className="space-y-2 rounded-xl border border-border bg-card p-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-semibold">{field.label}</span>
                              <Badge variant="warning">已修改</Badge>
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => void handleDiscardDraft({ fieldKey: field.key })}
                              className="h-7 gap-1 px-2 text-xs"
                            >
                              <RotateCcw className="h-3 w-3" />
                              还原该项
                            </Button>
                          </div>
                          <LineDiffView lines={field.lines} />
                        </div>
                      ))}

                      {modifiedSkills.map((skill) => (
                        <div
                          key={skill.fileName}
                          className="space-y-2 rounded-xl border border-border bg-card p-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-mono font-semibold">{skill.fileName}</span>
                              <Badge
                                variant={
                                  skill.status === "added"
                                    ? "success"
                                    : skill.status === "deleted"
                                      ? "danger"
                                      : "warning"
                                }
                              >
                                {skill.status}
                              </Badge>
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() =>
                                void handleDiscardDraft({ skillName: skill.fileName })
                              }
                              className="h-7 gap-1 px-2 text-xs"
                            >
                              <RotateCcw className="h-3 w-3" />
                              还原该文档
                            </Button>
                          </div>
                          <LineDiffView lines={skill.lines} />
                        </div>
                      ))}
                    </>
                  )}
                </div>
              </ScrollArea>
            </TabsContent>

            <TabsContent value="history" className="min-h-0 flex-1 overflow-hidden pt-3">
              <ScrollArea className="h-[calc(100vh-14rem)] pr-2">
                <div className="space-y-4 pb-6">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/30 p-3 text-xs">
                    <div className="flex items-center gap-1.5">
                      <span className="text-muted-foreground">查看范围：</span>
                      <Button
                        type="button"
                        size="sm"
                        variant={historyScope === "branch" ? "default" : "outline"}
                        onClick={() => setHistoryScope("branch")}
                        className="h-7 px-2.5 text-xs"
                      >
                        当前分支 ({activeBranch})
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={historyScope === "main" ? "default" : "outline"}
                        onClick={() => setHistoryScope("main")}
                        className="h-7 px-2.5 text-xs"
                      >
                        主干 main
                      </Button>
                    </div>

                    {commits.length >= 2 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-muted-foreground">任意两次对比：</span>
                        <Select
                          value={compareFromId}
                          onValueChange={setCompareFromId}
                        >
                          <SelectTrigger className="h-7 w-32 font-mono text-[11px]">
                            <SelectValue placeholder="基线提交" />
                          </SelectTrigger>
                          <SelectContent>
                            {commits.map((c) => (
                              <SelectItem key={c.id} value={c.id} className="font-mono text-xs">
                                {c.id}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <span className="text-muted-foreground">→</span>
                        <Select
                          value={compareToId}
                          onValueChange={setCompareToId}
                        >
                          <SelectTrigger className="h-7 w-32 font-mono text-[11px]">
                            <SelectValue placeholder="目标提交" />
                          </SelectTrigger>
                          <SelectContent>
                            {commits.map((c) => (
                              <SelectItem key={c.id} value={c.id} className="font-mono text-xs">
                                {c.id}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </div>

                  {customDiff && (
                    <div className="space-y-2 rounded-xl border border-primary/30 bg-primary/5 p-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold">
                          提交对比：{compareFromId} → {compareToId}（{customDiff.summary.text}）
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setCompareFromId("");
                            setCompareToId("");
                          }}
                          className="h-6 px-2 text-xs"
                        >
                          收起对比
                        </Button>
                      </div>
                      {customDiff.fields
                        .filter((f) => f.status !== "unchanged")
                        .map((f) => (
                          <div key={f.key} className="space-y-1">
                            <div className="text-xs font-medium">{f.label}</div>
                            <LineDiffView lines={f.lines} />
                          </div>
                        ))}
                      {customDiff.skills
                        .filter((s) => s.status !== "unchanged")
                        .map((s) => (
                          <div key={s.fileName} className="space-y-1">
                            <div className="font-mono text-xs font-medium">{s.fileName}</div>
                            <LineDiffView lines={s.lines} />
                          </div>
                        ))}
                    </div>
                  )}

                  <div className="divide-y divide-border rounded-xl border border-border bg-card">
                    {commits.map((c) => (
                      <div
                        key={c.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[11px] font-semibold text-primary">
                              {c.id}
                            </span>
                            <span className="font-medium text-foreground">{c.message}</span>
                            {c.parentCommitIds.length > 1 && (
                              <Badge variant="success" className="text-[10px]">
                                合并提交
                              </Badge>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {c.authorUsername} · {c.changeSummary.text} ·{" "}
                            {new Date(c.createdAt).toLocaleString("zh-CN")}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {c.parentCommitIds[0] && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setCompareFromId(c.parentCommitIds[0]);
                                setCompareToId(c.id);
                              }}
                              className="h-7 gap-1 px-2 text-xs"
                            >
                              <History className="h-3 w-3" />
                              看改动
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => void handleCreateBranchFromCommit(c.id)}
                            className="h-7 gap-1 px-2 text-xs"
                          >
                            <GitBranch className="h-3 w-3" />
                            基于此提交建分支
                          </Button>
                          {!isOnMain && historyScope === "branch" && c.parentCommitIds.length > 0 && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => void handleRevertCommit(c.id)}
                              className="h-7 gap-1 px-2 text-xs"
                            >
                              <RotateCcw className="h-3 w-3" />
                              回滚此提交
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </ScrollArea>
            </TabsContent>

            <TabsContent value="mrs" className="min-h-0 flex-1 overflow-hidden pt-3">
              <ScrollArea className="h-[calc(100vh-14rem)] pr-2">
                <div className="space-y-5 pb-6">
                  {!isOnMain && (
                    <div className="space-y-3 rounded-xl border border-border bg-muted/30 p-4">
                      <div className="text-sm font-semibold">
                        从 {activeBranch} 向 main 发起合并请求
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label htmlFor="mr-title">合并标题</Label>
                          <Input
                            id="mr-title"
                            value={mrTitle}
                            onChange={(e) => setMrTitle(e.target.value)}
                            placeholder={`合入 ${activeBranch} 到 main`}
                            className="h-8 text-xs"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="mr-desc">变更说明（可选）</Label>
                          <Input
                            id="mr-desc"
                            value={mrDesc}
                            onChange={(e) => setMrDesc(e.target.value)}
                            placeholder="简述调优结论与关注点"
                            className="h-8 text-xs"
                          />
                        </div>
                      </div>

                      {comparisonGroups.length > 0 && (
                        <div className="space-y-1.5">
                          <Label className="text-xs text-muted-foreground">
                            关联对比实验组作为效果验证证据（可选）
                          </Label>
                          <div className="flex max-h-28 flex-wrap gap-2 overflow-y-auto">
                            {comparisonGroups.slice(0, 10).map((g) => {
                              const checked = selectedEvidenceIds.includes(g.id);
                              return (
                                <label
                                  key={g.id}
                                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 text-xs"
                                >
                                  <Checkbox
                                    checked={checked}
                                    onCheckedChange={(val) =>
                                      setSelectedEvidenceIds((prev) =>
                                        val
                                          ? [...prev, g.id]
                                          : prev.filter((id) => id !== g.id),
                                      )
                                    }
                                  />
                                  <span className="max-w-44 truncate">{g.title}</span>
                                  <Badge variant="outline" className="text-[10px]">
                                    {g.runs.length} 模型
                                  </Badge>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleCreateMr()}
                        className="gap-1.5"
                      >
                        <GitMerge className="h-3.5 w-3.5" />
                        提交合并请求
                      </Button>
                    </div>
                  )}

                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-muted-foreground">
                      合并请求列表（{mergeRequests.length}）
                    </div>
                    {mergeRequests.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
                        暂无合并请求记录
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {mergeRequests.map((mr) => (
                          <div
                            key={mr.id}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3.5 text-xs"
                          >
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge
                                  variant={
                                    mr.status === "open"
                                      ? "info"
                                      : mr.status === "merged"
                                        ? "success"
                                        : "secondary"
                                  }
                                >
                                  {mr.status === "open"
                                    ? "待合并"
                                    : mr.status === "merged"
                                      ? "已合入"
                                      : "已关闭"}
                                </Badge>
                                <span className="font-semibold text-foreground">
                                  {mr.title}
                                </span>
                                <span className="font-mono text-[11px] text-muted-foreground">
                                  {mr.sourceBranch} → main
                                </span>
                              </div>
                              <div className="text-[11px] text-muted-foreground">
                                发起人：{mr.authorUsername}
                                {mr.evidenceGroupIds.length > 0
                                  ? ` · 附带 ${mr.evidenceGroupIds.length} 组对比实测`
                                  : ""}
                                {mr.mergedCommitId ? ` · 主干提交 ${mr.mergedCommitId}` : ""}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              {mr.status === "open" && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={busy}
                                  onClick={() => void handlePreviewBranchVsMain(mr.sourceBranch)}
                                  className="h-8 text-xs"
                                >
                                  {mrPreviewBranch === mr.sourceBranch ? "收起差异" : "对比 main 差异"}
                                </Button>
                              )}
                              {mr.status === "open" &&
                                (mr.authorUserId === currentUserId ||
                                  currentRole === "main_maintainer") && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    disabled={busy}
                                    onClick={() => void handleCloseMr(mr.id)}
                                    className="h-8 text-xs text-muted-foreground"
                                  >
                                    关闭请求
                                  </Button>
                                )}
                              {mr.status === "open" && currentRole === "main_maintainer" && (
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => void handleMergeMr(mr)}
                                  className="h-8 gap-1.5 text-xs"
                                >
                                  <GitMerge className="h-3.5 w-3.5" />
                                  审批并合入 main
                                </Button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {mrPreviewBranch && mrPreviewDiff && (
                      <div className="mt-3 space-y-2 rounded-xl border border-border bg-muted/20 p-3 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold">
                            分支 {mrPreviewBranch} 相对 main 的变更预览
                          </span>
                          <Badge variant="outline">
                            {mrPreviewDiff.summary.text || "无变更"}
                          </Badge>
                        </div>
                        {!mrPreviewDiff.hasChanges ? (
                          <div className="text-muted-foreground">当前与 main 无差异</div>
                        ) : (
                          <>
                            {mrPreviewDiff.fields
                              .filter((f) => f.status !== "unchanged")
                              .map((f) => (
                                <div key={f.key} className="space-y-1">
                                  <div className="font-medium">{f.label}</div>
                                  <LineDiffView lines={f.lines} />
                                </div>
                              ))}
                            {mrPreviewDiff.skills
                              .filter((s) => s.status !== "unchanged")
                              .map((s) => (
                                <div key={s.fileName} className="space-y-1">
                                  <div className="font-medium">
                                    Skill: {s.fileName} ({s.status})
                                  </div>
                                  <LineDiffView lines={s.lines} />
                                </div>
                              ))}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </ScrollArea>
            </TabsContent>
          </Tabs>
        </div>
      </SheetContent>
    </Sheet>
  );
}
