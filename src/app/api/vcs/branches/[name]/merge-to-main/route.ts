import { handleDirectMergeToMain } from "@/lib/server/vcs-route-handlers";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  context: { params: Promise<{ name: string }> },
) {
  const { name } = await context.params;
  return handleDirectMergeToMain(request, decodeURIComponent(name));
}
