import { NextResponse } from "next/server";
import { handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = requireRequestContext(request, {
      touchActivity: true,
      requireRole: "main_maintainer",
    });
    const { id } = await context.params;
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
    const container = getAppContainer();
    const result = container.vcs.mergeIntoMain({
      actorUserId: ctx.userId,
      actorUsername: ctx.username,
      mergeRequestId: decodeURIComponent(id),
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
