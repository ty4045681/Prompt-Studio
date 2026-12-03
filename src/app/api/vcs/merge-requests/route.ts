import { NextResponse } from "next/server";
import { handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { assertHasSessionCookie, requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    requireRequestContext(request, { touchActivity: false });
    const container = getAppContainer();
    await container.ensureReady();
    const mergeRequests = container.vcs.listMergeRequests();
    return NextResponse.json({ ok: true, mergeRequests });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    assertHasSessionCookie(request);
    const body = (await parseJsonBody(request)) as {
      sourceBranch?: string;
      title?: string;
      description?: string;
      evidenceGroupIds?: string[];
      autoCommitMessage?: string;
      discardDraft?: boolean;
    };
    const ctx = requireRequestContext(request, { touchActivity: true });
    const container = getAppContainer();
    await container.ensureReady();
    const mergeRequest = await container.vcs.createMergeRequest({
      userId: ctx.userId,
      sessionId: ctx.sessionId,
      username: ctx.username,
      sourceBranch: body.sourceBranch ?? "",
      title: body.title ?? "",
      description: body.description,
      evidenceGroupIds: body.evidenceGroupIds,
      autoCommitMessage: body.autoCommitMessage,
      discardDraft: body.discardDraft,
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
