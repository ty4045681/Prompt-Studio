import { NextResponse } from "next/server";
import { DEFAULT_PRESET_RESPONSE } from "@/lib/presets";
import { handleRouteError } from "@/lib/server/api-response";
import { requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const ctx = requireRequestContext(request, { touchActivity: true });
    const container = getAppContainer();
    const branchName = container.workspace.getBootstrapPayload(ctx.userId).workspaceState.activeBranch;
    const skills = container.vcs.listSkillsForBranch(ctx.userId, branchName);

    return NextResponse.json({
      ok: true,
      preset: DEFAULT_PRESET_RESPONSE,
      skills,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
