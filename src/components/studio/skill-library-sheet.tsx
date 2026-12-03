"use client";

import * as React from "react";
import {
  Download,
  FileText,
  Plus,
  Save,
  Trash2,
  Upload,
} from "lucide-react";
import { CodeEditor } from "@/components/editor/code-editor";
import { ContextualHelpPopover } from "@/components/studio/contextual-help-popover";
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
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import type { EffectiveBranchView } from "@/modules/version-control/application/vcs-service";
import type { SkillDocument, SkillMeta } from "@/types/studio";

interface SkillLibrarySheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  skills: SkillMeta[];
  activeBranch?: string;
  branchVersionKey?: string;
  onBeforeSkillMutation?: () => Promise<void>;
  onSkillsChanged: (nextSkills: SkillMeta[], branchView?: EffectiveBranchView) => void;
  initialSelectName?: string | null;
  readOnlyMain?: boolean;
  onRequestNewBranch?: () => void;
  onAuthInvalidated?: (
    code: "AUTH_REQUIRED" | "SESSION_EVICTED" | "SESSION_EXPIRED",
    message: string,
    detail?: Record<string, unknown>,
  ) => void;
}

export function SkillLibrarySheet({
  open,
  onOpenChange,
  skills,
  activeBranch = "main",
  branchVersionKey = "",
  onBeforeSkillMutation,
  onSkillsChanged,
  initialSelectName,
  readOnlyMain = false,
  onRequestNewBranch,
  onAuthInvalidated,
}: SkillLibrarySheetProps) {
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const skillsRef = React.useRef(skills);
  skillsRef.current = skills;
  const loadDocSeqRef = React.useRef(0);
  const selectedNameRef = React.useRef<string | null>(null);
  const [selectedName, setSelectedName] = React.useState<string | null>(null);
  selectedNameRef.current = selectedName;
  const [activeDoc, setActiveDoc] = React.useState<SkillDocument | null>(null);
  const [draftContent, setDraftContent] = React.useState("");
  const [loadingDoc, setLoadingDoc] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [newName, setNewName] = React.useState("");
  const [creating, setCreating] = React.useState(false);
  const [dragActive, setDragActive] = React.useState(false);
  const [pendingOverwriteFiles, setPendingOverwriteFiles] = React.useState<File[]>([]);
  const [statusMsg, setStatusMsg] = React.useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadDoc = React.useCallback(
    async (fileName: string) => {
      const seq = ++loadDocSeqRef.current;
      setSelectedName(fileName);
      setLoadingDoc(true);
      setStatusMsg(null);
      try {
        const res = await fetch(
          `/api/skills/${encodeURIComponent(fileName)}?branch=${encodeURIComponent(activeBranch)}`,
        );
        const data = await res.json();
        if (seq !== loadDocSeqRef.current) return;
        if (res.status === 401) {
          onAuthInvalidated?.(data.errorCode ?? "AUTH_REQUIRED", data.message ?? "", data.data);
          return;
        }
        if (data.ok && data.skill) {
          setActiveDoc(data.skill);
          setDraftContent(data.skill.content);
        } else {
          setStatusMsg({ type: "error", text: data.message ?? "读取文档失败" });
        }
      } catch {
        if (seq !== loadDocSeqRef.current) return;
        setStatusMsg({ type: "error", text: "读取文档失败" });
      } finally {
        if (seq === loadDocSeqRef.current) {
          setLoadingDoc(false);
        }
      }
    },
    [activeBranch, onAuthInvalidated],
  );

  React.useEffect(() => {
    if (!open) return;
    const currentSkills = skillsRef.current;
    if (initialSelectName) {
      const target = currentSkills.find(
        (s) => s.fileName === initialSelectName || s.name === initialSelectName,
      );
      if (target) {
        void loadDoc(target.fileName);
        return;
      }
    }
    const curSelected = selectedNameRef.current;
    const stillExists = curSelected
      ? currentSkills.find((s) => s.fileName === curSelected)
      : null;
    if (stillExists) {
      void loadDoc(stillExists.fileName);
    } else if (currentSkills.length > 0) {
      void loadDoc(currentSkills[0].fileName);
    } else {
      setSelectedName(null);
      setActiveDoc(null);
      setDraftContent("");
    }
  }, [open, branchVersionKey, initialSelectName, loadDoc]);

  const uploadFiles = async (files: File[], overwrite = false) => {
    if (files.length === 0) return;
    setStatusMsg(null);
    await onBeforeSkillMutation?.();
    const formData = new FormData();
    formData.set("overwrite", String(overwrite));
    formData.set("branchName", activeBranch);
    for (const file of files) {
      formData.append("files", file);
    }

    try {
      const res = await fetch("/api/skills", { method: "POST", body: formData });
      const data = await res.json();
      if (res.status === 401) {
        onAuthInvalidated?.(data.errorCode ?? "AUTH_REQUIRED", data.message ?? "", data.data);
        return;
      }
      if (!data.ok) {
        setStatusMsg({ type: "error", text: data.message ?? "上传失败" });
        return;
      }
      onSkillsChanged(data.skills, data.branchView);

      if (Array.isArray(data.conflicts) && data.conflicts.length > 0 && !overwrite) {
        const conflictFiles = files.filter((f) => data.conflicts.includes(f.name));
        setPendingOverwriteFiles(conflictFiles);
      } else {
        setPendingOverwriteFiles([]);
      }

      if (Array.isArray(data.uploaded) && data.uploaded.length > 0) {
        const first = data.uploaded[0].fileName as string;
        void loadDoc(first);
        setStatusMsg({
          type: "success",
          text: `已上传 ${data.uploaded.length} 份文档`,
        });
      } else if (Array.isArray(data.errors) && data.errors.length > 0) {
        setStatusMsg({ type: "error", text: data.errors[0].message });
      }
    } catch {
      setStatusMsg({ type: "error", text: "上传请求失败" });
    }
  };

  const handleCreateNew = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    setCreating(true);
    setStatusMsg(null);
    try {
      await onBeforeSkillMutation?.();
      const res = await fetch("/api/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmed,
          content: `# ${trimmed.replace(/\.md$/i, "")} Skill 规范\n\n## 1. 适用边界\n\n## 2. 可选工具\n\n## 3. 卡片与播报规范\n`,
          overwrite: false,
          branchName: activeBranch,
        }),
      });
      const data = await res.json();
      if (res.status === 401) {
        onAuthInvalidated?.(data.errorCode ?? "AUTH_REQUIRED", data.message ?? "", data.data);
        return;
      }
      if (!data.ok) {
        setStatusMsg({ type: "error", text: data.message ?? "创建失败" });
        return;
      }
      setNewName("");
      onSkillsChanged(data.skills, data.branchView);
      if (data.skill?.fileName) {
        void loadDoc(data.skill.fileName);
      }
      setStatusMsg({ type: "success", text: "已创建空白 Skill 文档" });
    } finally {
      setCreating(false);
    }
  };

  const handleSaveDoc = async () => {
    if (!activeDoc) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      await onBeforeSkillMutation?.();
      const res = await fetch(
        `/api/skills/${encodeURIComponent(activeDoc.fileName)}?branch=${encodeURIComponent(activeBranch)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: draftContent, branchName: activeBranch }),
        },
      );
      const data = await res.json();
      if (res.status === 401) {
        onAuthInvalidated?.(data.errorCode ?? "AUTH_REQUIRED", data.message ?? "", data.data);
        return;
      }
      if (!data.ok) {
        setStatusMsg({ type: "error", text: data.message ?? "保存失败" });
        return;
      }
      setActiveDoc(data.skill);
      onSkillsChanged(data.skills, data.branchView);
      setStatusMsg({ type: "success", text: `已保存 ${activeDoc.fileName}` });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteDoc = async () => {
    if (!activeDoc) return;
    await onBeforeSkillMutation?.();
    const res = await fetch(
      `/api/skills/${encodeURIComponent(activeDoc.fileName)}?branch=${encodeURIComponent(activeBranch)}`,
      { method: "DELETE" },
    );
    const data = await res.json();
    if (res.status === 401) {
      onAuthInvalidated?.(data.errorCode ?? "AUTH_REQUIRED", data.message ?? "", data.data);
      return;
    }
    if (data.ok) {
      const nextSkills = data.skills as SkillMeta[];
      onSkillsChanged(nextSkills, data.branchView);
      setActiveDoc(null);
      setSelectedName(null);
      setDraftContent("");
      if (nextSkills.length > 0) {
        void loadDoc(nextSkills[0].fileName);
      }
      setStatusMsg({ type: "success", text: "文档已删除" });
    }
  };

  const handleDownloadDoc = () => {
    if (!activeDoc) return;
    const blob = new Blob([draftContent], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = activeDoc.fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const dirty = activeDoc ? draftContent !== activeDoc.content : false;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="max-w-4xl p-0">
        <SheetHeader>
          <div className="flex flex-wrap items-center gap-2">
            <SheetTitle className="flex items-center gap-2">
              <span>Skill 文档库</span>
              <Badge variant="secondary" className="tabular-nums">
                {skills.length} 份 .md
              </Badge>
            </SheetTitle>
            <ContextualHelpPopover topicId="skills-library" />
          </div>
        </SheetHeader>

        <div className="flex flex-1 flex-col overflow-hidden">
          {readOnlyMain && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-amber-50/70 px-6 py-2.5 text-xs text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
              <span>当前正在浏览受保护主干分支 main（Skill 文档只读）。</span>
              {onRequestNewBranch && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={onRequestNewBranch}
                  className="h-7 px-2.5 text-xs"
                >
                  去新建开发分支
                </Button>
              )}
            </div>
          )}

          {/* 批量上传与新建栏 */}
          {!readOnlyMain && (
          <div className="space-y-3 border-b border-border px-6 py-4">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                void uploadFiles(Array.from(e.dataTransfer.files));
              }}
              className={cn(
                "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed px-4 py-3 transition-colors",
                dragActive
                  ? "border-primary bg-accent/60"
                  : "border-border bg-muted/40",
              )}
            >
              <div className="flex items-center gap-2.5 text-xs text-muted-foreground">
                <Upload className="h-4 w-4 text-primary" />
                <span>拖拽或批量选择 .md 文件上传</span>
              </div>
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".md,text/markdown"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const list = Array.from(e.target.files ?? []);
                    void uploadFiles(list);
                    e.target.value = "";
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                >
                  选择 .md 文件
                </Button>
              </div>
            </div>

            {pendingOverwriteFiles.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
                <span>
                  存在同名文档：{pendingOverwriteFiles.map((f) => f.name).join("、")}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-xs"
                    onClick={() => setPendingOverwriteFiles([])}
                  >
                    跳过
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    onClick={() => void uploadFiles(pendingOverwriteFiles, true)}
                  >
                    覆盖上传
                  </Button>
                </div>
              </div>
            )}

            <form onSubmit={handleCreateNew} className="flex items-center gap-2">
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="输入决策域名称新建 .md"
                className="h-8 text-xs"
              />
              <Button
                type="submit"
                size="sm"
                variant="secondary"
                disabled={creating || !newName.trim()}
                className="h-8 shrink-0 gap-1"
              >
                <Plus className="h-3.5 w-3.5" />
                新建 .md
              </Button>
            </form>

            {statusMsg && (
              <div
                className={cn(
                  "rounded-lg px-3 py-1.5 text-xs",
                  statusMsg.type === "error"
                    ? "bg-rose-50 text-rose-800 dark:bg-rose-950/70 dark:text-rose-200"
                    : "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-200",
                )}
              >
                {statusMsg.text}
              </div>
            )}
          </div>
          )}

          {/* 左侧目录 + 右侧 Markdown 编辑器 */}
          {skills.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
              <FileText className="h-8 w-8 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">
                当前暂无 Skill 文档，请上传或新建 .md 文件
              </p>
            </div>
          ) : (
            <div className="grid flex-1 overflow-hidden md:grid-cols-[220px_minmax(0,1fr)]">
              <ScrollArea className="border-b border-border md:border-r md:border-b-0">
                <div className="space-y-1 p-3">
                  {skills.map((item) => {
                    const active = item.fileName === selectedName;
                    return (
                      <button
                        key={item.fileName}
                        type="button"
                        onClick={() => void loadDoc(item.fileName)}
                        className={cn(
                          "flex w-full cursor-pointer flex-col items-start gap-0.5 rounded-lg px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          active
                            ? "bg-accent text-accent-foreground"
                            : "text-foreground hover:bg-muted",
                        )}
                      >
                        <span className="w-full truncate text-xs font-medium">
                          {item.fileName}
                        </span>
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          {(item.sizeBytes / 1024).toFixed(1)} KB
                        </span>
                      </button>
                    );
                  })}
                </div>
              </ScrollArea>

              <div className="flex flex-col overflow-hidden p-4">
                {loadingDoc ? (
                  <div className="py-10 text-center text-xs text-muted-foreground">
                    正在加载文档…
                  </div>
                ) : activeDoc ? (
                  <div className="flex flex-1 flex-col gap-3 overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-foreground">
                          {activeDoc.fileName}
                        </span>
                        {dirty && <Badge variant="warning">未保存</Badge>}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handleDownloadDoc}
                          className="h-8 gap-1 px-2.5 text-xs"
                        >
                          <Download className="h-3.5 w-3.5" />
                          下载
                        </Button>
                        {!readOnlyMain && (
                        <>
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-8 gap-1 px-2.5 text-xs text-destructive hover:text-destructive"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              删除
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>删除 {activeDoc.fileName}？</AlertDialogTitle>
                              <AlertDialogDescription>
                                删除后将从当前分支移除该 Skill 文档，Stage 2 将无法再自动匹配该决策域文档。
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>取消</AlertDialogCancel>
                              <AlertDialogAction
                                onClick={() => void handleDeleteDoc()}
                                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                              >
                                确认删除
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                        <Button
                          type="button"
                          size="sm"
                          disabled={saving || !dirty}
                          onClick={() => void handleSaveDoc()}
                          className="h-8 gap-1 px-3 text-xs"
                        >
                          <Save className="h-3.5 w-3.5" />
                          {saving ? "保存中…" : "保存"}
                        </Button>
                        </>
                        )}
                      </div>
                    </div>

                    <div className="min-h-0 flex-1 overflow-auto">
                      <CodeEditor
                        value={draftContent}
                        onChange={(val) => !readOnlyMain && setDraftContent(val)}
                        language="markdown"
                        readOnly={readOnlyMain}
                        minHeight="360px"
                        maxHeight="520px"
                        ariaLabel={`编辑 ${activeDoc.fileName}`}
                        title={activeDoc.fileName}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
