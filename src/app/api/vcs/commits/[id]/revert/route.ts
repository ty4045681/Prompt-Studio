import { NextResponse } from "next/server";
import { handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { assertHasSessionCookie, requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertHasSessionCookie(request);
    const { id } = await context.params;
    const body = (await parseJsonBody(request)) as {
      branchName?: string;
      message?: string;
    };
    const ctx = requireRequestContext(request, { touchActivity: true });
    const container = getAppContainer();
    const targetBranch =
      body.branchName?.trim() ||
      container.workspace.getActiveBranch(ctx.userId);
    const commit = container.vcs.revertCommitOnBranch({
      userId: ctx.userId,
      username: ctx.username,
      branchName: targetBranch,
      commitId: decodeURIComponent(id),
      message: body.message,
    });
    const branchView = container.vcs.getEffectiveBranchView(ctx.userId, targetBranch);
    return NextResponse.json({
      ok: true,
      commit,
      branchView,
      branches: container.vcs.listBranches(ctx.userId),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
