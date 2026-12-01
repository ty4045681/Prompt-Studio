import { NextResponse } from "next/server";
import { apiError, handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { assertHasSessionCookie, requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";
import { RenameGroupRequestSchema } from "@/types/studio";

export const runtime = "nodejs";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ hash: string }> },
) {
  try {
    assertHasSessionCookie(request);
    const { hash } = await context.params;
    let decodedHash: string;
    try {
      decodedHash = decodeURIComponent(hash);
    } catch {
      return apiError(400, "VALIDATION_ERROR", "对比组标识编码无效");
    }
    const url = new URL(request.url);
    const scope = (url.searchParams.get("scope") as "mine" | "branch" | "team") || "mine";
    const branchName = url.searchParams.get("branch") ?? undefined;

    const body = await parseJsonBody(request);
    const parsed = RenameGroupRequestSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        parsed.error.issues.map((i) => i.message).join("；"),
      );
    }
    const ctx = requireRequestContext(request, { touchActivity: true });

    const container = getAppContainer();
    const updated = await container.experiments.renameGroup(
      ctx.tenantId,
      decodedHash,
      parsed.data.title,
      { userId: ctx.userId, sessionId: ctx.sessionId, role: ctx.role },
    );
    if (!updated) {
      return apiError(404, "GROUP_NOT_FOUND", "未找到对应的对比组");
    }

    const groups = await container.experiments.listGroups(ctx.tenantId, {
      scope,
      userId: ctx.userId,
      branchName,
    });
    return NextResponse.json({ ok: true, groups });
  } catch (err) {
    return handleRouteError(err);
  }
}
