import { NextResponse } from "next/server";
import { apiError, handleRouteError, parseJsonBody } from "@/lib/server/api-response";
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
    let commitId: string;
    try {
      commitId = decodeURIComponent(id);
    } catch {
      return apiError(400, "VALIDATION_ERROR", "提交 ID 编码无效");
    }
    const body = (await parseJsonBody(request)) as {
      branchName?: string;
      message?: string;
    };
    const ctx = requireRequestContext(request, { touchActivity: true });
    const container = getAppContainer();
    await container.ensureReady();
    const targetBranch =
      body.branchName?.trim() ||
      container.workspace.getActiveBranch(ctx.userId);
    const commit = await container.vcs.revertCommitOnBranch({
      userId: ctx.userId,
      sessionId: ctx.sessionId,
      username: ctx.username,
      branchName: targetBranch,
      commitId,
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
