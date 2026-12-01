import { NextResponse } from "next/server";
import { handleRouteError } from "@/lib/server/api-response";
import { requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const ctx = requireRequestContext(request, { touchActivity: false });
    const url = new URL(request.url);
    const domain = url.searchParams.get("domain") ?? "";
    const container = getAppContainer();
    const branchName =
      url.searchParams.get("branch")?.trim() ||
      container.workspace.getBootstrapPayload(ctx.userId).workspaceState.activeBranch;
    const match = container.vcs.matchSkillForBranch(ctx.userId, branchName, domain);

    return NextResponse.json({
      ok: true,
      ...match,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
