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
    let mergeRequestId: string;
    try {
      mergeRequestId = decodeURIComponent(id);
    } catch {
      return apiError(400, "VALIDATION_ERROR", "合并请求 ID 编码无效");
    }
    let body: {
      reviewNote?: string;
      expectedMainHeadCommitId?: string;
      expectedSourceCommitId?: string;
    } = {};
    try {
      body = (await parseJsonBody(request)) as typeof body;
    } catch {
      // empty body allowed
    }
    const ctx = requireRequestContext(request, {
      touchActivity: true,
      requireRole: "main_maintainer",
    });
    const container = getAppContainer();
    await container.ensureReady();
    const result = await container.vcs.mergeIntoMain({
      actorUserId: ctx.userId,
      sessionId: ctx.sessionId,
      actorUsername: ctx.username,
      mergeRequestId,
      reviewNote: body.reviewNote,
      expectedMainHeadCommitId: body.expectedMainHeadCommitId,
      expectedSourceCommitId: body.expectedSourceCommitId,
    });
    return NextResponse.json({
      ok: true,
      ...result,
      mergeRequests: container.vcs.listMergeRequests(),
      branches: container.vcs.listBranches(ctx.userId),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
