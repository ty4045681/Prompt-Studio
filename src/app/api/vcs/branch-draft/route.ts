import { handleDraftDelete, handleDraftPut } from "@/lib/server/vcs-route-handlers";

export const runtime = "nodejs";

export async function PUT(request: Request) {
  return handleDraftPut(request);
}

export async function DELETE(request: Request) {
  return handleDraftDelete(request);
}
