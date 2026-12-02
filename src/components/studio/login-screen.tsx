"use client";

import * as React from "react";
import Link from "next/link";
import { Car, Loader2, LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getGuideHref } from "@/lib/help-topics";

interface LoginScreenProps {
  onLoginSuccess: (payload: {
    user: {
      id: string;
      displayName: string;
      role: "branch_editor" | "main_maintainer";
      sessionEpoch: number;
    };
    pendingMainUpdates: Array<{
      seq: number;
      commitId: string;
      sourceBranch: string;
      actorUsername: string;
      title: string;
      summary: { text: string };
      createdAt: string;
    }>;
  }) => void;
  noticeMessage?: string | null;
}

export function LoginScreen({ onLoginSuccess, noticeMessage }: LoginScreenProps) {
  const [username, setUsername] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = username.trim();
    if (!trimmed) {
      setError("请输入用户名");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: trimmed }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.message ?? "登录失败");
        return;
      }
      onLoginSuccess({
        user: data.user,
        pendingMainUpdates: data.pendingMainUpdates ?? [],
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "网络请求失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <Card className="w-full max-w-md border-border shadow-sm">
        <CardHeader className="space-y-3 pb-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <Car className="h-5 w-5" />
            </span>
            <div>
              <CardTitle className="text-lg">车载推荐 Prompt Studio</CardTitle>
              <p className="text-xs text-muted-foreground">
                多模型二阶段调优与团队协作工作台
              </p>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {noticeMessage && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
              {noticeMessage}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="login-username">用户名</Label>
              <Input
                id="login-username"
                autoFocus
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="输入用户名即可登录（2–32 个字符）"
                disabled={submitting}
                className="h-10"
              />
              <p className="text-[11px] text-muted-foreground">
                登录后自动恢复上次状态；同一账号新设备登录会下线旧设备。
              </p>
            </div>

            {error && (
              <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/70 dark:text-rose-200">
                {error}
              </div>
            )}

            <Button
              type="submit"
              disabled={submitting || !username.trim()}
              className="h-10 w-full gap-2"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>正在进入工作台…</span>
                </>
              ) : (
                <>
                  <LogIn className="h-4 w-4" />
                  <span>进入工作台</span>
                </>
              )}
            </Button>
          </form>

          <div className="pt-1 text-center">
            <Link
              href={getGuideHref()}
              className="inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-primary hover:underline"
            >
              <span>第一次使用？查看使用手册 →</span>
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
