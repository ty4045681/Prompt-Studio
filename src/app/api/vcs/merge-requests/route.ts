import { NextResponse } from "next/server";
import { handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    requireRequestContext(request, { touchActivity: false });
    const mergeRequests = getAppContainer().vcs.listMergeRequests();
    return NextResponse.json({ ok: true, mergeRequests });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = requireRequestContext(request, { touchActivity: true });
    const body = (await parseJsonBody(request)) as {
      sourceBranch?: string;
      title?: string;
      description?: string;
      evidenceGroupIds?: string[];
      autoCommitMessage?: string;
      discardDraft?: boolean;
    };
    const container = getAppContainer();
    const mergeRequest = container.vcs.createMergeRequest({
      userId: ctx.userId,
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
