import { apiError } from "@/lib/server/api-response";
import {
  buildPromptBundle,
  formatComparisonCsv,
  getExperimentRepository,
} from "@/lib/server/experiment-repository";
import { resolveRequestContext } from "@/lib/server/request-context";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const ctx = resolveRequestContext(request);
  const url = new URL(request.url);
  const groupHash = url.searchParams.get("groupHash")?.trim() ?? "";
  const format = (url.searchParams.get("format") ?? "csv").toLowerCase();

  if (!groupHash) {
    return apiError(400, "MISSING_GROUP_HASH", "请指定要导出的对比组 groupHash");
  }

  const group = await getExperimentRepository().getGroup(ctx.tenantId, groupHash);
  if (!group) {
    return apiError(404, "GROUP_NOT_FOUND", "未找到对应的对比组");
  }

  const safeSlug = groupHash.slice(0, 12);

  if (format === "json") {
    const bundle = buildPromptBundle(group);
    return new Response(JSON.stringify(bundle, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="comparison-${safeSlug}.json"`,
      },
    });
  }

  const csv = formatComparisonCsv(group);
  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="comparison-${safeSlug}.csv"`,
    },
  });
}
