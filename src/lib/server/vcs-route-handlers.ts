import { NextResponse } from "next/server";
import { apiError, handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { assertHasSessionCookie, requireRequestContext } from "@/lib/server/request-context";
import type {
  BranchRuntimeState,
  ConflictResolutionChoice,
  SnapshotFieldKey,
  WorkspaceAssetSnapshot,
} from "@/modules/version-control/domain/models";
import { getAppContainer } from "@/shared/app-container";
import { AppError } from "@/shared/errors";

export function decodeBranchParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new AppError("INVALID_BRANCH_NAME", "分支名称编码无效", 400);
  }
}

export async function handleDraftPut(request: Request, explicitBranchName?: string) {
  try {
    assertHasSessionCookie(request);
    const body = (await parseJsonBody(request)) as {
      branchName?: string;
      baseCommitId?: string;
      snapshot?: WorkspaceAssetSnapshot | null;
      runtimeState?: BranchRuntimeState | null;
    };
    const ctx = requireRequestContext(request, { touchActivity: true });
    const branchName = (explicitBranchName ?? body.branchName ?? "").trim();
    if (!branchName) {
      return apiError(400, "VALIDATION_ERROR", "请指定目标分支名称");
    }
    const container = getAppContainer();
    await container.ensureReady();
    const view = container.vcs.saveBranchDraft({
      userId: ctx.userId,
      sessionId: ctx.sessionId,
      branchName,
      baseCommitId: body.baseCommitId,
      snapshot: body.snapshot,
      runtimeState: body.runtimeState,
    });
    return NextResponse.json({
      ok: true,
      branchView: view,
      branches: container.vcs.listBranches(ctx.userId),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function handleDraftDelete(request: Request, explicitBranchName?: string) {
  try {
    assertHasSessionCookie(request);
    const url = new URL(request.url);
    let body: {
      branchName?: string;
      fieldKey?: SnapshotFieldKey;
      skillName?: string;
    } = {};
    try {
      body = (await request.json()) as typeof body;
    } catch {
      // query-only DELETE allowed
    }
    const ctx = requireRequestContext(request, { touchActivity: true });
    const branchName = (
      explicitBranchName ??
      url.searchParams.get("branchName") ??
      body.branchName ??
      ""
    ).trim();
    if (!branchName) {
      return apiError(400, "VALIDATION_ERROR", "请指定目标分支名称");
    }

    const container = getAppContainer();
    await container.ensureReady();
    const view = container.vcs.discardBranchDraft({
      userId: ctx.userId,
      sessionId: ctx.sessionId,
      branchName,
      fieldKey: (url.searchParams.get("fieldKey") as SnapshotFieldKey | null) ?? body.fieldKey,
      skillName: url.searchParams.get("skillName") ?? body.skillName,
    });
    return NextResponse.json({
      ok: true,
      branchView: view,
      branches: container.vcs.listBranches(ctx.userId),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function handleBranchCommit(request: Request, explicitBranchName?: string) {
  try {
    assertHasSessionCookie(request);
    const body = (await parseJsonBody(request)) as {
      branchName?: string;
      message?: string;
      expectedHeadCommitId?: string;
    };
    const ctx = requireRequestContext(request, { touchActivity: true });
    const branchName = (explicitBranchName ?? body.branchName ?? "").trim();
    if (!branchName) {
      return apiError(400, "VALIDATION_ERROR", "请指定要提交的分支名称");
    }
    const container = getAppContainer();
    await container.ensureReady();
    const commit = await container.vcs.commitBranchDraft({
      userId: ctx.userId,
      sessionId: ctx.sessionId,
      username: ctx.username,
      branchName,
      message: body.message ?? "",
      expectedHeadCommitId: body.expectedHeadCommitId,
    });
    const branchView = container.vcs.getEffectiveBranchView(ctx.userId, branchName);
    return NextResponse.json({
      ok: true,
      commit,
      branchView,
      branches: container.vcs.listBranches(ctx.userId),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function handleSyncHead(request: Request, explicitBranchName?: string) {
  try {
    assertHasSessionCookie(request);
    const body = (await parseJsonBody(request)) as {
      branchName?: string;
      resolutions?: Record<string, ConflictResolutionChoice>;
    };
    const ctx = requireRequestContext(request, { touchActivity: true });
    const branchName = (explicitBranchName ?? body.branchName ?? "").trim();
    if (!branchName) {
      return apiError(400, "VALIDATION_ERROR", "请指定要同步的分支名称");
    }
    const container = getAppContainer();
    await container.ensureReady();
    const outcome = await container.vcs.syncBranchHead({
      userId: ctx.userId,
      sessionId: ctx.sessionId,
      branchName,
      resolutions: body.resolutions,
    });
    if (outcome.hasConflicts) {
      return NextResponse.json(
        {
          ok: false,
          errorCode: "MERGE_CONFLICT",
          message: "同步分支最新提交存在三方冲突，请在弹窗中解决",
          data: {
            mode: "sync-head",
            branchName,
            conflicts: outcome.conflicts,
            baseSnapshot: outcome.baseSnapshot,
            oursSnapshot: outcome.oursSnapshot,
            theirsSnapshot: outcome.theirsSnapshot,
          },
        },
        { status: 409 },
      );
    }
    const branchView = container.vcs.getEffectiveBranchView(ctx.userId, branchName);
    return NextResponse.json({
      ok: true,
      branchView,
      branches: container.vcs.listBranches(ctx.userId),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function handleSyncMain(request: Request, explicitBranchName?: string) {
  try {
    assertHasSessionCookie(request);
    const body = (await parseJsonBody(request)) as {
      branchName?: string;
      autoCommitMessage?: string;
      discardDraft?: boolean;
      resolutions?: Record<string, ConflictResolutionChoice>;
    };
    const ctx = requireRequestContext(request, { touchActivity: true });
    const branchName = (explicitBranchName ?? body.branchName ?? "").trim();
    if (!branchName) {
      return apiError(400, "VALIDATION_ERROR", "请指定目标开发分支");
    }
    const container = getAppContainer();
    await container.ensureReady();
    const outcome = await container.vcs.syncMainIntoBranch({
      userId: ctx.userId,
      sessionId: ctx.sessionId,
      username: ctx.username,
      branchName,
      autoCommitMessage: body.autoCommitMessage,
      discardDraft: body.discardDraft,
      resolutions: body.resolutions,
    });
    if (outcome.status === "conflict") {
      return NextResponse.json(
        {
          ok: false,
          errorCode: "MERGE_CONFLICT",
          message: "与最新 main 分支存在三方冲突，请先在弹窗中逐项解决",
          data: {
            mode: "sync-main",
            branchName,
            conflicts: outcome.conflicts,
            baseSnapshot: outcome.baseSnapshot,
            oursSnapshot: outcome.oursSnapshot,
            theirsSnapshot: outcome.theirsSnapshot,
          },
        },
        { status: 409 },
      );
    }
    const branchView = container.vcs.getEffectiveBranchView(ctx.userId, branchName);
    return NextResponse.json({
      ok: true,
      status: outcome.status,
      commit: outcome.commit ?? null,
      branchView,
      branches: container.vcs.listBranches(ctx.userId),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function handleDirectMergeToMain(
  request: Request,
  explicitBranchName?: string,
) {
  try {
    assertHasSessionCookie(request);
    const body = (await parseJsonBody(request)) as {
      branchName?: string;
      title?: string;
      reviewNote?: string;
      expectedMainHeadCommitId?: string;
      expectedSourceCommitId?: string;
      autoCommitMessage?: string;
      discardDraft?: boolean;
    };
    const ctx = requireRequestContext(request, {
      touchActivity: true,
      requireRole: "main_maintainer",
    });
    const branchName = (explicitBranchName ?? body.branchName ?? "").trim();
    if (!branchName) {
      return apiError(400, "VALIDATION_ERROR", "请指定要合入 main 的来源分支");
    }

    const container = getAppContainer();
    await container.ensureReady();
    const result = await container.vcs.mergeIntoMain({
      actorUserId: ctx.userId,
      sessionId: ctx.sessionId,
      actorUsername: ctx.username,
      sourceBranch: branchName,
      title: body.title,
      reviewNote: body.reviewNote,
      expectedMainHeadCommitId: body.expectedMainHeadCommitId,
      expectedSourceCommitId: body.expectedSourceCommitId,
      autoCommitMessage: body.autoCommitMessage,
      discardDraft: body.discardDraft,
    });

    return NextResponse.json({
      ok: true,
      ...result,
      branches: container.vcs.listBranches(ctx.userId),
      mergeRequests: container.vcs.listMergeRequests(),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
