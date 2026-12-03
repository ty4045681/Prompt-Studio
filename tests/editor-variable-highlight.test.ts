import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownPreview } from "@/components/editor/markdown-preview";
import { STAGE1_VARIABLES } from "@/lib/constants";
import {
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

  it("replaces prose variables with backtick-free sentinels while keeping code fences/inline code literal", () => {
    const source = [
      "结合 {{fence_data}} 和 {{data_snapshot}} 判断",
      "",
      "行内示例 `{{fence_data}}` 保留原文。",
      "",
      "```json",
      '{ "tpl": "{{knowledge_base}}" }',
      "```",
      "",
      "~~~md",
      "{{candidate_domains}}",
      "~~~",
    ].join("\n");

    const { markdown, sentinelPrefix, keys } = prepareMarkdownForPreview(source);
    const firstLine = markdown.split("\n")[0] ?? "";
    expect(keys).toEqual(["fence_data", "data_snapshot"]);
    expect(firstLine).toBe(`结合 ${sentinelPrefix}0ZZ 和 ${sentinelPrefix}1ZZ 判断`);
    expect(firstLine).not.toContain("`");

    // Inline code and fenced code blocks remain literal
    expect(markdown).toContain("行内示例 `{{fence_data}}` 保留原文。");
    expect(markdown).toContain('{ "tpl": "{{knowledge_base}}" }');
    expect(markdown).toContain("{{candidate_domains}}");
  });

  it("renders adjacent, backtick-adjacent, unclosed-backtick, and link-URL variables cleanly without leaking sentinels", () => {
    const md = [
      "{{fence_data}}{{data_snapshot}}",
      "`foo`{{fence_data}} 与 {{data_snapshot}}`bar`",
      "未闭合反引号 `{{fence_data}}",
      "[查看](https://example.com/{{fence_data}})",
    ].join("\n\n");

    const html = renderToStaticMarkup(
      React.createElement(MarkdownPreview, {
        value: md,
        variables: STAGE1_VARIABLES,
        accent: "stage1",
      }),
    );

    expect(html).not.toContain("@@CVAR");
    expect(html).toContain('data-prompt-var="fence_data"');
    expect(html).toContain('data-prompt-var="data_snapshot"');
    expect(html).toContain('href="https://example.com/%7B%7Bfence_data%7D%7D"');
  });

  it("does not turn {{var}} into variable badges when variables prop is omitted", () => {
    const html = renderToStaticMarkup(
      React.createElement(MarkdownPreview, {
        value: "普通知识库中的 {{fence_data}} 文本",
      }),
    );

    expect(html).not.toContain("data-prompt-var");
    expect(html).not.toContain("@@CVAR");
    expect(html).toContain("{{fence_data}}");
  });

  it("sanitizes preview URLs to allow only safe protocols and non-protocol-relative paths", () => {
    expect(sanitizePreviewUrl("https://example.com/docs")).toBe("https://example.com/docs");
    expect(sanitizePreviewUrl("http://localhost:3000/guide")).toBe("http://localhost:3000/guide");
    expect(sanitizePreviewUrl("/guide#stage1")).toBe("/guide#stage1");
    expect(sanitizePreviewUrl("#section-1")).toBe("#section-1");
    expect(sanitizePreviewUrl("  HTTPS://example.com  ")).toBe("HTTPS://example.com");

    expect(sanitizePreviewUrl("//evil.com/phish")).toBe("");
    expect(sanitizePreviewUrl("/\\evil.com/phish")).toBe("");
    expect(sanitizePreviewUrl("  JavaScript:alert(1)")).toBe("");
    expect(sanitizePreviewUrl("DATA:text/html,<script>alert(1)</script>")).toBe("");
    expect(sanitizePreviewUrl("vbscript:msgbox(1)")).toBe("");
    expect(sanitizePreviewUrl("")).toBe("");

    const unsafeHtml = renderToStaticMarkup(
      React.createElement(MarkdownPreview, {
        value: "[bad](//evil.com) [xss](javascript:alert(1)) <script>alert(1)</script>",
      }),
    );
    expect(unsafeHtml).not.toContain('href="//evil.com"');
    expect(unsafeHtml).not.toContain("javascript:");
    expect(unsafeHtml).not.toContain("<script>");
  });
});
