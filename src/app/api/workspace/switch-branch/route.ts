import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { assertHasSessionCookie, requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

const SwitchBranchSchema = z.object({
  branchName: z.string().trim().min(1),
});

export async function POST(request: Request) {
  try {
    assertHasSessionCookie(request);
    const body = await parseJsonBody(request);
    const ctx = requireRequestContext(request, { touchActivity: true });
    const parsed = SwitchBranchSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(400, "VALIDATION_ERROR", "请指定要切换的分支名称");
    }

    const container = getAppContainer();
    const payload = container.workspace.switchBranch(
      ctx.userId,
      parsed.data.branchName,
      ctx.sessionId,
    );
    return NextResponse.json({ ok: true, ...payload });
  } catch (err) {
    return handleRouteError(err);
  }
}
