import { NextResponse } from "next/server";
import { handleRouteError } from "@/lib/server/api-response";
import { requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const ctx = requireRequestContext(request, { touchActivity: false });
    const url = new URL(request.url);
    const mode =
      (url.searchParams.get("mode") as "working" | "commits" | "branch-vs-main") ??
      "working";
    const branchName = url.searchParams.get("branchName") ?? undefined;
    const fromCommitId = url.searchParams.get("fromCommitId") ?? undefined;
    const toCommitId = url.searchParams.get("toCommitId") ?? undefined;

    const container = getAppContainer();
    await container.ensureReady();
    const diff = await container.vcs.diffCommitsOrWorking({
      userId: ctx.userId,
      mode,
      branchName,
      fromCommitId,
      toCommitId,
    });
    return NextResponse.json({ ok: true, diff });
  } catch (err) {
    return handleRouteError(err);
  }
}
