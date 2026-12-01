import { NextResponse } from "next/server";
import { computeStage2InputHash } from "@/lib/prompt-engine";
import { apiError } from "@/lib/server/api-response";
import { getExperimentRepository } from "@/lib/server/experiment-repository";
import { resolveRequestContext } from "@/lib/server/request-context";
import { SaveExperimentRequestSchema } from "@/types/studio";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const ctx = resolveRequestContext(request);
  const groups = await getExperimentRepository().listGroups(ctx.tenantId);
  return NextResponse.json({ ok: true, groups });
}

export async function POST(request: Request) {
  const ctx = resolveRequestContext(request);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(400, "INVALID_JSON", "请求体必须是合法 JSON");
  }

  const parsed = SaveExperimentRequestSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      400,
      "VALIDATION_ERROR",
      parsed.error.issues.map((i) => i.message).join("；"),
    );
  }

  const inputHash = computeStage2InputHash(parsed.data.stage2Inputs);
  const repo = getExperimentRepository();
  const group = await repo.saveRuns(ctx, {
    inputHash,
    title: parsed.data.title,
    stage1Inputs: parsed.data.stage1Inputs,
    stage1Output: parsed.data.stage1Output,
    stage2Inputs: parsed.data.stage2Inputs,
    runs: parsed.data.runs,
  });
  const groups = await repo.listGroups(ctx.tenantId);

  return NextResponse.json({
    ok: true,
    group,
    groups,
  });
}
