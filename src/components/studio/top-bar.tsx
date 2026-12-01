"use client";

import * as React from "react";
import { BookOpen, Car, KeyRound, RotateCcw } from "lucide-react";
import { FontSizeToggle } from "@/components/font-size-toggle";
import { ThemeToggle } from "@/components/theme-toggle";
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

interface TopBarProps {
  skillCount: number;
  readyProviderCount: number;
  totalProviderCount: number;
  onResetDefault: () => void;
  onOpenSkills: () => void;
  onOpenProviders: () => void;
}

export function TopBar({
  skillCount,
  readyProviderCount,
  totalProviderCount,
  onResetDefault,
  onOpenSkills,
  onOpenProviders,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-40 h-14 border-b border-border bg-card">
      <div className="mx-auto flex h-full max-w-[1480px] items-center justify-between gap-3 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Car className="h-4 w-4" />
          </span>
          <h1 className="truncate text-sm font-semibold tracking-tight text-foreground sm:text-base">
            车载推荐 Prompt Studio
          </h1>
        </div>

        <nav
          aria-label="全局工具栏"
          className="flex shrink-0 items-center gap-2"
        >
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button type="button" variant="outline" size="sm" className="h-9 gap-1.5">
                <RotateCcw className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">载入默认样例</span>
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>载入默认样例？</AlertDialogTitle>
                <AlertDialogDescription>
                  将把 Stage 1 与 Stage 2 的编辑器内容重置为内置新能源晚高峰样例，已上传的 Skill 文档与已保存的对比记录保留不变。
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>取消</AlertDialogCancel>
                <AlertDialogAction onClick={onResetDefault}>
                  确认载入
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onOpenSkills}
            className="h-9 gap-1.5"
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Skill 文档库</span>
            <Badge variant="secondary" className="px-1.5 py-0 text-[11px] tabular-nums">
              {skillCount}
            </Badge>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onOpenProviders}
            className="h-9 gap-1.5"
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">模型与 Key</span>
            <Badge
              variant={readyProviderCount > 0 ? "success" : "secondary"}
              className="px-1.5 py-0 text-[11px] tabular-nums"
            >
              {readyProviderCount}/{totalProviderCount}
            </Badge>
          </Button>

          <FontSizeToggle />
          <ThemeToggle />
        </nav>
      </div>
    </header>
  );
}
