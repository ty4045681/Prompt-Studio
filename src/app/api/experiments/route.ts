import { NextResponse } from "next/server";
import { computeStage2InputHash } from "@/lib/prompt-engine";
import { apiError, handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { assertHasSessionCookie, requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";
import { SaveExperimentRequestSchema } from "@/types/studio";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const ctx = requireRequestContext(request, { touchActivity: false });
    const url = new URL(request.url);
    const scope = (url.searchParams.get("scope") as "mine" | "branch" | "team") || "mine";
    const branchName = url.searchParams.get("branch") ?? undefined;
    const groups = await getAppContainer().experiments.listGroups(ctx.tenantId, {
      scope,
      userId: ctx.userId,
      branchName,
    });
    return NextResponse.json({ ok: true, groups });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    assertHasSessionCookie(request);
    const body = await parseJsonBody(request);
    const ctx = requireRequestContext(request, { touchActivity: true });

    const parsed = SaveExperimentRequestSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        parsed.error.issues.map((i) => i.message).join("；"),
      );
    }

    const container = getAppContainer();
    const activeBranch =
      parsed.data.branchName ??
      container.workspace.getActiveBranch(ctx.userId);

    const inputHash = computeStage2InputHash(parsed.data.stage2Inputs);
    const group = await container.experiments.saveRuns(ctx, {
      inputHash,
      title: parsed.data.title,
      branchName: activeBranch,
      baseCommitId: parsed.data.baseCommitId,
      stage1Inputs: parsed.data.stage1Inputs,
      stage1Output: parsed.data.stage1Output,
      stage2Inputs: parsed.data.stage2Inputs,
      runs: parsed.data.runs,
    });
    const groups = await container.experiments.listGroups(ctx.tenantId, {
      scope: "mine",
      userId: ctx.userId,
      branchName: activeBranch,
    });

    return NextResponse.json({
      ok: true,
      group,
      groups,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
