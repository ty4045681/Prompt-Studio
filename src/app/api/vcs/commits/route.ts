import { NextResponse } from "next/server";
import { handleRouteError } from "@/lib/server/api-response";
import { requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    requireRequestContext(request, { touchActivity: false });
    const url = new URL(request.url);
    const branchName = url.searchParams.get("branchName") ?? undefined;
    const limit = Number(url.searchParams.get("limit")) || 80;
    const container = getAppContainer();
    await container.ensureReady();
    const commits = container.vcs.listCommits(branchName, limit);
    return NextResponse.json({ ok: true, commits });
  } catch (err) {
    return handleRouteError(err);
  }
}
