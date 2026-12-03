import { describe, expect, it } from "vitest";
import { STAGE1_VARIABLES } from "@/lib/constants";
import {
  extractPreviewVariableKey,
  pickSafeSentinelPrefix,
  prepareMarkdownForPreview,
  sanitizePreviewUrl,
  scanTemplateVariables,
} from "@/lib/editor/variable-highlight";

describe("variable-highlight & preview preprocessor", () => {
  it("scans declared and unknown template variables with exact offsets", () => {
    const allowed = new Set(STAGE1_VARIABLES.map((v) => v.key));
    const source = "请结合 {{fence_data}} 与 {{typo_var}} 和 {{data_snapshot}} 判断。";
    const matches = scanTemplateVariables(source, allowed);

    expect(matches).toEqual([
      {
        key: "fence_data",
        from: source.indexOf("{{fence_data}}"),
        to: source.indexOf("{{fence_data}}") + "{{fence_data}}".length,
        status: "valid",
      },
      {
        key: "typo_var",
        from: source.indexOf("{{typo_var}}"),
        to: source.indexOf("{{typo_var}}") + "{{typo_var}}".length,
        status: "unknown",
      },
      {
        key: "data_snapshot",
        from: source.indexOf("{{data_snapshot}}"),
        to: source.indexOf("{{data_snapshot}}") + "{{data_snapshot}}".length,
        status: "valid",
      },
    ]);
  });

  it("treats all variables as valid when allowedKeys is omitted", () => {
    const matches = scanTemplateVariables("Hello {{any_var}}");
    expect(matches).toHaveLength(1);
    expect(matches[0]?.status).toBe("valid");
  });

  it("picks collision-free sentinel prefix without underscores", () => {
    const p1 = pickSafeSentinelPrefix("normal text");
    expect(p1).toBe("@@CVAR0:");
    expect(p1).not.toContain("_");

    const p2 = pickSafeSentinelPrefix("contains @@CVAR0: and @@CVAR1: inside");
    expect(p2).toBe("@@CVAR2:");
    expect(p2).not.toContain("_");
  });

  it("protects multi-underscore variables on the same line from italic emphasis while keeping code fences/inline code untouched", () => {
    const source = [
      "结合 {{fence_data}} 和 {{data_snapshot}} 判断",
      "",
      "行内示例 `{{fence_data}}` 保留原文。",
      "",
      "```json",
      "{ \"tpl\": \"{{knowledge_base}}\" }",
      "```",
      "",
      "~~~md",
      "{{candidate_domains}}",
      "~~~",
    ].join("\n");

    const { markdown, sentinelPrefix } = prepareMarkdownForPreview(source);
    const firstLine = markdown.split("\n")[0] ?? "";
    expect(firstLine).toContain(`\`${sentinelPrefix}fence_data@@\``);
    expect(firstLine).toContain(`\`${sentinelPrefix}data_snapshot@@\``);
    // Original raw underscores in plain prose variables should be wrapped inside inline code sentinels
    expect(firstLine).not.toContain("{{fence_data}}");
    expect(firstLine).not.toContain("{{data_snapshot}}");

    // Inline code and fenced code blocks remain literal
    expect(markdown).toContain("行内示例 `{{fence_data}}` 保留原文。");
    expect(markdown).toContain('{ "tpl": "{{knowledge_base}}" }');
    expect(markdown).toContain("{{candidate_domains}}");

    expect(extractPreviewVariableKey(`${sentinelPrefix}fence_data@@`, sentinelPrefix)).toBe(
      "fence_data",
    );
    expect(extractPreviewVariableKey("{{fence_data}}", sentinelPrefix)).toBeNull();
    expect(extractPreviewVariableKey("plainCode()", sentinelPrefix)).toBeNull();
  });

  it("sanitizes preview URLs to allow only safe protocols and relative anchors", () => {
    expect(sanitizePreviewUrl("https://example.com/docs")).toBe("https://example.com/docs");
    expect(sanitizePreviewUrl("http://localhost:3000/guide")).toBe("http://localhost:3000/guide");
    expect(sanitizePreviewUrl("/guide#stage1")).toBe("/guide#stage1");
    expect(sanitizePreviewUrl("#section-1")).toBe("#section-1");
    expect(sanitizePreviewUrl("  HTTPS://example.com  ")).toBe("HTTPS://example.com");

    expect(sanitizePreviewUrl("  JavaScript:alert(1)")).toBe("");
    expect(sanitizePreviewUrl("DATA:text/html,<script>alert(1)</script>")).toBe("");
    expect(sanitizePreviewUrl("vbscript:msgbox(1)")).toBe("");
    expect(sanitizePreviewUrl("")).toBe("");
  });
});
