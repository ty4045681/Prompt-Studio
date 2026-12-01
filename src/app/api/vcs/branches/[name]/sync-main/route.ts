import { handleRouteError } from "@/lib/server/api-response";
import { decodeBranchParam, handleSyncMain } from "@/lib/server/vcs-route-handlers";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  context: { params: Promise<{ name: string }> },
) {
  try {
    const { name } = await context.params;
    return await handleSyncMain(request, decodeBranchParam(name));
  } catch (err) {
    return handleRouteError(err);
  }
}
