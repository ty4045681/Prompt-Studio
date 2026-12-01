import { handleDraftDelete, handleDraftPut } from "@/lib/server/vcs-route-handlers";

export const runtime = "nodejs";

export async function PUT(
  request: Request,
  context: { params: Promise<{ name: string }> },
) {
  const { name } = await context.params;
  return handleDraftPut(request, decodeURIComponent(name));
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ name: string }> },
) {
  const { name } = await context.params;
  return handleDraftDelete(request, decodeURIComponent(name));
}
