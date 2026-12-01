import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { assertHasSessionCookie, requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

const SaveWorkspaceStateSchema = z.object({
  expectedRevision: z.number().int().positive(),
  baseCommitId: z.string().min(1).optional(),
  state: z.any(),
  branchSnapshot: z.any().optional(),
  branchRuntimeState: z.any().optional(),
});

export async function PUT(request: Request) {
  try {
    assertHasSessionCookie(request);
    const body = await parseJsonBody(request);
    const ctx = requireRequestContext(request, { touchActivity: true });
    const parsed = SaveWorkspaceStateSchema.safeParse(body);
    if (!parsed.success || !parsed.data.state || typeof parsed.data.state !== "object") {
      return apiError(400, "VALIDATION_ERROR", "工作区同步载荷格式无效");
    }

    const container = getAppContainer();
    const result = container.workspace.saveWorkspaceState({
      userId: ctx.userId,
      sessionId: ctx.sessionId,
      expectedRevision: parsed.data.expectedRevision,
      baseCommitId: parsed.data.baseCommitId,
      state: parsed.data.state,
      branchSnapshot: parsed.data.branchSnapshot,
      branchRuntimeState: parsed.data.branchRuntimeState,
    });

    return NextResponse.json({
      ok: true,
      ...result,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
