"use client";

import * as React from "react";
import { Check, Loader2, Shield, ShieldCheck, UserPlus, X } from "lucide-react";
import { ContextualHelpPopover } from "@/components/studio/contextual-help-popover";
import type {
  GovernanceAuditLog,
  GovernanceMemberView,
  RoleUpgradeRequest,
} from "@/modules/governance/domain/models";
import type { UserRole } from "@/modules/identity-session/domain/models";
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

interface GovernanceSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentUserId: string;
  currentRole: UserRole;
  onAfterRoleChange: () => Promise<void>;
  onAuthInvalidated?: (
    code: "AUTH_REQUIRED" | "SESSION_EVICTED" | "SESSION_EXPIRED",
    message: string,
    detail?: Record<string, unknown>,
  ) => void;
}

export function GovernanceSheet({
  open,
  onOpenChange,
  currentUserId,
  currentRole,
  onAfterRoleChange,
  onAuthInvalidated,
}: GovernanceSheetProps) {
  const [loading, setLoading] = React.useState(false);
  const [members, setMembers] = React.useState<GovernanceMemberView[]>([]);
  const [requests, setRequests] = React.useState<RoleUpgradeRequest[]>([]);
  const [myPendingRequest, setMyPendingRequest] =
    React.useState<RoleUpgradeRequest | null>(null);
  const [auditLogs, setAuditLogs] = React.useState<GovernanceAuditLog[]>([]);
  const [maintainerCount, setMaintainerCount] = React.useState(1);

  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadOverview = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/governance/members");
      const data = await res.json();
      if (res.status === 401) {
        onAuthInvalidated?.(data.errorCode ?? "AUTH_REQUIRED", data.message ?? "", data.data);
        return;
      }
      if (data.ok) {
        setMembers(data.members ?? []);
        setRequests(data.requests ?? []);
        setMyPendingRequest(data.myPendingRequest ?? null);
        setAuditLogs(data.auditLogs ?? []);
        setMaintainerCount(data.maintainerCount ?? 1);
      }
    } finally {
      setLoading(false);
    }
  }, [onAuthInvalidated]);

  React.useEffect(() => {
    if (open) {
      setFeedback(null);
      void loadOverview();
    }
  }, [open, loadOverview]);

  const applyOverview = (data: {
    members?: GovernanceMemberView[];
    requests?: RoleUpgradeRequest[];
    myPendingRequest?: RoleUpgradeRequest | null;
    auditLogs?: GovernanceAuditLog[];
    maintainerCount?: number;
  }) => {
    if (data.members) setMembers(data.members);
    if (data.requests) setRequests(data.requests);
    if ("myPendingRequest" in data) setMyPendingRequest(data.myPendingRequest ?? null);
    if (data.auditLogs) setAuditLogs(data.auditLogs);
    if (typeof data.maintainerCount === "number") setMaintainerCount(data.maintainerCount);
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/governance/upgrade-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const data = await res.json();
      if (res.status === 401) {
        onAuthInvalidated?.(data.errorCode ?? "AUTH_REQUIRED", data.message ?? "", data.data);
        return;
      }
      if (!data.ok) {
        setFeedback({ type: "error", text: data.message ?? "提交失败" });
        return;
      }
      setReason("");
      applyOverview(data);
      setFeedback({ type: "success", text: "已提交主干权限申请，等待主干维护者审批" });
    } finally {
      setBusy(false);
    }
  };

  const handleReviewRequest = async (
    requestId: string,
    decision: "approved" | "rejected",
  ) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/governance/upgrade-requests/${encodeURIComponent(requestId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision }),
        },
      );
      const data = await res.json();
      if (res.status === 401) {
        onAuthInvalidated?.(data.errorCode ?? "AUTH_REQUIRED", data.message ?? "", data.data);
        return;
      }
      if (!data.ok) {
        setFeedback({ type: "error", text: data.message ?? "审批失败" });
        return;
      }
      applyOverview(data);
      await onAfterRoleChange();
      setFeedback({
        type: "success",
        text: decision === "approved" ? "已批准并授予主干权限" : "已拒绝该申请",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSetRole = async (targetUserId: string, role: UserRole) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/governance/members/${encodeURIComponent(targetUserId)}/role`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role }),
        },
      );
      const data = await res.json();
      if (res.status === 401) {
        onAuthInvalidated?.(data.errorCode ?? "AUTH_REQUIRED", data.message ?? "", data.data);
        return;
      }
      if (!data.ok) {
        setFeedback({ type: "error", text: data.message ?? "权限变更失败" });
        return;
      }
      applyOverview(data);
      await onAfterRoleChange();
      setFeedback({
        type: "success",
        text: role === "main_maintainer" ? "已授予主干维护权限" : "已降级为分支编辑者",
      });
    } finally {
      setBusy(false);
    }
  };

  const pendingRequests = requests.filter((r) => r.status === "pending");

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="max-w-2xl p-0">
        <SheetHeader>
          <div className="flex flex-wrap items-center gap-2">
            <SheetTitle className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-primary" />
              <span>成员与主干权限治理</span>
              <Badge variant={currentRole === "main_maintainer" ? "success" : "secondary"}>
                {currentRole === "main_maintainer" ? "主干维护者" : "分支编辑者"}
              </Badge>
            </SheetTitle>
            <ContextualHelpPopover topicId="governance-roles" />
          </div>
        </SheetHeader>

        <ScrollArea className="flex-1 px-6 py-4">
          <div className="space-y-5 pb-8">
            {feedback && (
              <div
                className={
                  feedback.type === "error"
                    ? "rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/70 dark:text-rose-200"
                    : "rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-200"
                }
              >
                {feedback.text}
              </div>
            )}

            {currentRole === "branch_editor" && (
              <div className="space-y-3 rounded-xl border border-border bg-muted/30 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold">申请升级为主干维护者</span>
                  {myPendingRequest && <Badge variant="warning">审批中</Badge>}
                </div>
                {myPendingRequest ? (
                  <p className="text-xs text-muted-foreground">
                    已提交申请：{myPendingRequest.reason}（等待当前主干维护者审批）
                  </p>
                ) : (
                  <form onSubmit={handleSubmitRequest} className="space-y-2.5">
                    <div className="space-y-1">
                      <Label htmlFor="upgrade-reason">申请理由</Label>
                      <Input
                        id="upgrade-reason"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="说明需要合入 main 的业务域或协作职责"
                        disabled={busy}
                        className="h-9 text-xs"
                      />
                    </div>
                    <Button
                      type="submit"
                      size="sm"
                      disabled={busy || reason.trim().length < 2}
                      className="gap-1.5"
                    >
                      {busy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <UserPlus className="h-3.5 w-3.5" />
                      )}
                      提交升级申请
                    </Button>
                  </form>
                )}
              </div>
            )}

            {currentRole === "main_maintainer" && (
              <div className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold tracking-wide text-muted-foreground">
                    待审批升级申请
                  </span>
                  <Badge variant="secondary" className="tabular-nums">
                    {pendingRequests.length}
                  </Badge>
                </div>
                {pendingRequests.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border px-4 py-4 text-center text-xs text-muted-foreground">
                    暂无待处理的升级申请
                  </div>
                ) : (
                  <div className="space-y-2">
                    {pendingRequests.map((req) => (
                      <div
                        key={req.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3"
                      >
                        <div className="space-y-0.5 text-xs">
                          <div className="font-semibold text-foreground">
                            {req.username}
                          </div>
                          <div className="text-muted-foreground">{req.reason}</div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => void handleReviewRequest(req.id, "rejected")}
                            className="h-7 gap-1 px-2 text-xs"
                          >
                            <X className="h-3 w-3" />
                            拒绝
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            disabled={busy}
                            onClick={() => void handleReviewRequest(req.id, "approved")}
                            className="h-7 gap-1 px-2.5 text-xs"
                          >
                            <Check className="h-3 w-3" />
                            批准升级
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold tracking-wide text-muted-foreground">
                  平台成员列表（{members.length} 人）
                </span>
                {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
              </div>
              <div className="divide-y divide-border rounded-xl border border-border bg-card">
                {members.map((m) => {
                  const isSoleMaintainer =
                    m.role === "main_maintainer" && maintainerCount <= 1;
                  return (
                    <div
                      key={m.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            m.isOnline ? "bg-emerald-500" : "bg-slate-400"
                          }`}
                        />
                        <span className="font-semibold text-foreground">
                          {m.displayName}
                        </span>
                        {m.id === currentUserId && (
                          <Badge variant="outline" className="text-[10px]">
                            我
                          </Badge>
                        )}
                        <Badge
                          variant={m.role === "main_maintainer" ? "success" : "secondary"}
                          className="gap-1"
                        >
                          <Shield className="h-3 w-3" />
                          {m.role === "main_maintainer" ? "主干维护者" : "分支编辑者"}
                        </Badge>
                      </div>

                      {currentRole === "main_maintainer" && (
                        <div className="flex items-center gap-2">
                          {m.role === "branch_editor" ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => void handleSetRole(m.id, "main_maintainer")}
                              className="h-7 px-2.5 text-xs"
                            >
                              授予主干权限
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={busy || isSoleMaintainer}
                              title={
                                isSoleMaintainer
                                  ? "系统至少需保留 1 位主干维护者"
                                  : "撤销主干维护权限"
                              }
                              onClick={() => void handleSetRole(m.id, "branch_editor")}
                              className="h-7 px-2 text-xs text-muted-foreground"
                            >
                              {isSoleMaintainer ? "末位维护者受保护" : "降为分支编辑"}
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {currentRole === "main_maintainer" && auditLogs.length > 0 && (
              <div className="space-y-2">
                <span className="text-xs font-semibold tracking-wide text-muted-foreground">
                  权限审计记录
                </span>
                <div className="space-y-1.5 rounded-xl border border-border bg-muted/20 p-3 text-[11px]">
                  {auditLogs.slice(0, 15).map((log) => (
                    <div
                      key={log.id}
                      className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground"
                    >
                      <span>
                        <strong className="text-foreground">{log.actorUsername}</strong> →{" "}
                        <strong className="text-foreground">{log.targetUsername}</strong>：
                        {log.action}
                        {log.note ? `（${log.note}）` : ""}
                      </span>
                      <span className="font-mono text-[10px]">
                        {new Date(log.createdAt).toLocaleString("zh-CN")}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}
