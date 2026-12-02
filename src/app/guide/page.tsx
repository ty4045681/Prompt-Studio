import type { Metadata } from "next";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ManualReader } from "@/components/manual/manual-reader";
import {
  MANUAL_DOC_RELATIVE_PATH,
  parseManualMarkdown,
  type ManualDocument,
} from "@/lib/manual-markdown";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "使用手册 - 车载推荐 Prompt Studio",
  description: "车载推荐 Prompt Studio 两阶段调优、多模型对比与团队协作使用手册",
};

export default async function GuidePage() {
  let document: ManualDocument | null = null;
  let loadError: string | null = null;

  try {
    const [manualDir, manualFile] = MANUAL_DOC_RELATIVE_PATH;
    const filePath =
      manualDir === "docs"
        ? path.join(process.cwd(), "docs", manualFile)
        : path.join(/*turbopackIgnore: true*/ process.cwd(), ...MANUAL_DOC_RELATIVE_PATH);
    const raw = await readFile(filePath, "utf8");
    document = parseManualMarkdown(raw);
  } catch (error) {
    console.error("[guide] Failed to read user manual:", error);
    const errorCode =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof (error as { code?: unknown }).code === "string"
        ? (error as { code: string }).code
        : null;
    loadError = errorCode
      ? `无法读取手册文件（${MANUAL_DOC_RELATIVE_PATH.join("/")}，错误码：${errorCode}），请确认文件存在且可读。`
      : `无法读取手册文件（${MANUAL_DOC_RELATIVE_PATH.join("/")}），请稍后重试。`;
  }

  return <ManualReader document={document} loadError={loadError} />;
}
