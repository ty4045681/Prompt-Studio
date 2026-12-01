import { handleRouteError } from "@/lib/server/api-response";
import {
  decodeBranchParam,
  handleDraftDelete,
  handleDraftPut,
} from "@/lib/server/vcs-route-handlers";

export const runtime = "nodejs";

export async function PUT(
  request: Request,
  context: { params: Promise<{ name: string }> },
) {
  try {
    const { name } = await context.params;
    return await handleDraftPut(request, decodeBranchParam(name));
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ name: string }> },
) {
  try {
    const { name } = await context.params;
    return await handleDraftDelete(request, decodeBranchParam(name));
  } catch (err) {
    return handleRouteError(err);
  }
}
