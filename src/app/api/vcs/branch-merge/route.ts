import { handleDirectMergeToMain } from "@/lib/server/vcs-route-handlers";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handleDirectMergeToMain(request);
}
