"use client";

import * as React from "react";
import { CodeEditor, type CodeEditorHandle } from "@/components/editor/code-editor";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export interface VariableChipSpec {
  key: string;
  label: string;
}

interface PromptEditorCardProps {
  systemPrompt: string;
  userPrompt: string;
  onChangeSystem: (val: string) => void;
  onChangeUser: (val: string) => void;
  variables: readonly VariableChipSpec[];
  usedVariables: string[];
  appendedVariables: string[];
  readOnly?: boolean;
  accent?: "stage1" | "stage2";
}

export function PromptEditorCard({
  systemPrompt,
  userPrompt,
  onChangeSystem,
  onChangeUser,
  variables,
  usedVariables,
  appendedVariables,
  readOnly = false,
  accent = "stage1",
}: PromptEditorCardProps) {
  const systemRef = React.useRef<CodeEditorHandle | null>(null);
  const userRef = React.useRef<CodeEditorHandle | null>(null);
  const [activeTarget, setActiveTarget] = React.useState<"system" | "user">("user");

  const usedSet = new Set(usedVariables);
  const appendedSet = new Set(appendedVariables);

  const handleInsertVariable = (varKey: string) => {
    if (readOnly) return;
    const token = `{{${varKey}}}`;
    if (activeTarget === "system") {
      systemRef.current?.insertAtCursor(token);
    } else {
      userRef.current?.insertAtCursor(token);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {variables.map((v) => {
          const isUsed = usedSet.has(v.key);
          const isAppended = appendedSet.has(v.key);
          return (
            <button
              key={v.key}
              type="button"
              disabled={readOnly}
              onClick={() => handleInsertVariable(v.key)}
              title={
                readOnly
                  ? "锁定状态下不可插入变量"
                  : `点击插入 {{${v.key}}} 到当前焦点编辑器`
              }
              className={cn(
                "inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60",
                isUsed
                  ? accent === "stage1"
                    ? "border-[var(--stage1-border)] bg-[var(--stage1-soft)] text-[var(--stage1-fg)]"
                    : "border-[var(--stage2-border)] bg-[var(--stage2-soft)] text-[var(--stage2-fg)]"
                  : "border-dashed border-border bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <span className="font-mono text-[11px]">{`{{${v.key}}}`}</span>
              <span>{v.label}</span>
              {!isUsed && isAppended && (
                <span className="rounded bg-card px-1 text-[10px] text-muted-foreground">
                  自动附带
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="space-y-1.5" onFocusCapture={() => setActiveTarget("system")}>
        <div className="flex items-center justify-between">
          <Label>System Prompt</Label>
          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
            {systemPrompt.length} 字符
          </span>
        </div>
        <CodeEditor
          ref={systemRef}
          value={systemPrompt}
          onChange={onChangeSystem}
          language="markdown"
          readOnly={readOnly}
          minHeight="130px"
          maxHeight="230px"
          ariaLabel="System Prompt"
          title="System Prompt"
          variables={variables}
          accent={accent}
          toolbarMode="compact"
        />
      </div>

      <div className="space-y-1.5" onFocusCapture={() => setActiveTarget("user")}>
        <div className="flex items-center justify-between">
          <Label>User Prompt</Label>
          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
            {userPrompt.length} 字符
          </span>
        </div>
        <CodeEditor
          ref={userRef}
          value={userPrompt}
          onChange={onChangeUser}
          language="markdown"
          readOnly={readOnly}
          minHeight="180px"
          maxHeight="310px"
          ariaLabel="User Prompt"
          title="User Prompt"
          variables={variables}
          accent={accent}
          toolbarMode="full"
        />
      </div>
    </div>
  );
}
