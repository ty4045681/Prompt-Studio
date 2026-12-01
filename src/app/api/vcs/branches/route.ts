import { NextResponse } from "next/server";
import { apiError, handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const ctx = requireRequestContext(request, { touchActivity: false });
    const branches = getAppContainer().vcs.listBranches(ctx.userId);
    return NextResponse.json({ ok: true, branches });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = requireRequestContext(request, { touchActivity: true });
    const body = (await parseJsonBody(request)) as {
      name?: string;
      fromRef?: string;
      switchToBranch?: boolean;
    };
    const container = getAppContainer();
    const branch = container.vcs.createBranch({
      userId: ctx.userId,
      name: body.name ?? "",
      fromRef: body.fromRef,
    });

    const bootstrap =
      body.switchToBranch !== false
        ? container.workspace.switchBranch(ctx.userId, branch.name)
        : null;

    return NextResponse.json({
      ok: true,
      branch,
      branches: container.vcs.listBranches(ctx.userId),
      ...(bootstrap ? { bootstrap } : {}),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = requireRequestContext(request, { touchActivity: true });
    const url = new URL(request.url);
    let name = url.searchParams.get("name")?.trim() ?? "";
    if (!name) {
      try {
        const body = (await request.json()) as { name?: string };
        name = body.name?.trim() ?? "";
      } catch {
        // ignore
      }
    }
    if (!name) {
      return apiError(400, "VALIDATION_ERROR", "请指定要删除的分支名称");
    }

    const container = getAppContainer();
    container.vcs.deleteBranch({ userId: ctx.userId, branchName: name });
    return NextResponse.json({
      ok: true,
      branches: container.vcs.listBranches(ctx.userId),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
