import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

const SaveWorkspaceStateSchema = z.object({
  expectedRevision: z.number().int().positive(),
  state: z.any(),
  branchSnapshot: z.any().optional(),
  branchRuntimeState: z.any().optional(),
});

export async function PUT(request: Request) {
  try {
    const ctx = requireRequestContext(request, { touchActivity: true });
    const body = await parseJsonBody(request);
    const parsed = SaveWorkspaceStateSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(400, "VALIDATION_ERROR", "工作区同步载荷格式无效");
    }

    const container = getAppContainer();
    const result = container.workspace.saveWorkspaceState({
      userId: ctx.userId,
      sessionId: ctx.sessionId,
      expectedRevision: parsed.data.expectedRevision,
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
