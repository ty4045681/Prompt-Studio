import { NextResponse } from "next/server";
import { handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = requireRequestContext(request, { touchActivity: true });
    const { id } = await context.params;
    const body = (await parseJsonBody(request)) as {
      action?: "close";
      reviewNote?: string;
    };
    const container = getAppContainer();
    const mergeRequest = container.vcs.closeMergeRequest({
      userId: ctx.userId,
      mergeRequestId: decodeURIComponent(id),
      reviewNote: body.reviewNote,
    });
    return NextResponse.json({
      ok: true,
      mergeRequest,
      mergeRequests: container.vcs.listMergeRequests(),
      branches: container.vcs.listBranches(ctx.userId),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
