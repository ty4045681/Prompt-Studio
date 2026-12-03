import { describe, expect, it } from "vitest";
import {
  applyMarkdownCommand,
  formatMarkdownWithPrettier,
  protectTemplateVariables,
  restoreTemplateVariables,
  type MarkdownToolbarCommand,
} from "@/lib/editor/markdown-formatter";

function applyResult(doc: string, from: number, to: number, cmd: MarkdownToolbarCommand) {
  const res = applyMarkdownCommand(doc, from, to, cmd);
  const nextDoc = doc.slice(0, res.from) + res.insert + doc.slice(res.to);
  return { ...res, nextDoc };
}

describe("markdown-formatter", () => {
  it("toggles inline formatting (bold, italic, code) on selection and inserts placeholder on empty selection", () => {
    const boldWrap = applyResult("hello world", 6, 11, "bold");
    expect(boldWrap.nextDoc).toBe("hello **world**");
    expect(boldWrap.nextDoc.slice(boldWrap.selectionFrom, boldWrap.selectionTo)).toBe("world");

    const boldUnwrap = applyResult(boldWrap.nextDoc, boldWrap.selectionFrom, boldWrap.selectionTo, "bold");
    expect(boldUnwrap.nextDoc).toBe("hello world");

    const italicEmpty = applyResult("abc", 3, 3, "italic");
    expect(italicEmpty.nextDoc).toBe("abc*斜体文本*");
    expect(italicEmpty.nextDoc.slice(italicEmpty.selectionFrom, italicEmpty.selectionTo)).toBe("斜体文本");

    const codeWrap = applyResult("use foo now", 4, 7, "code");
    expect(codeWrap.nextDoc).toBe("use `foo` now");
    const codeUnwrap = applyResult(codeWrap.nextDoc, codeWrap.selectionFrom, codeWrap.selectionTo, "code");
    expect(codeUnwrap.nextDoc).toBe("use foo now");
  });

  it("toggles line-level formatting (h1, h2, h3, quote, ul, ol) across single and multiple lines", () => {
    const h1 = applyResult("文档标题", 0, 0, "h1");
    expect(h1.nextDoc).toBe("# 文档标题");
    const h1Off = applyResult(h1.nextDoc, 2, 2, "h1");
    expect(h1Off.nextDoc).toBe("文档标题");

    const h2ToH1 = applyResult("## 二级", 0, 0, "h1");
    expect(h2ToH1.nextDoc).toBe("# 二级");

    const h1ToH2 = applyResult("# 一级", 0, 0, "h2");
    expect(h1ToH2.nextDoc).toBe("## 一级");

    const h1Multi = applyResult("第一行\n第二行", 0, 7, "h1");
    expect(h1Multi.nextDoc).toBe("# 第一行\n# 第二行");

    const h2 = applyResult("背景说明", 0, 0, "h2");
    expect(h2.nextDoc).toBe("## 背景说明");
    const h2Off = applyResult(h2.nextDoc, 3, 3, "h2");
    expect(h2Off.nextDoc).toBe("背景说明");

    const h3 = applyResult("子标题", 1, 1, "h3");
    expect(h3.nextDoc).toBe("### 子标题");

    const quote = applyResult("第一条\n第二条", 0, 7, "quote");
    expect(quote.nextDoc).toBe("> 第一条\n> 第二条");
    const quoteOff = applyResult(quote.nextDoc, 0, quote.nextDoc.length, "quote");
    expect(quoteOff.nextDoc).toBe("第一条\n第二条");

    const ul = applyResult("苹果\n香蕉", 0, 5, "ul");
    expect(ul.nextDoc).toBe("- 苹果\n- 香蕉");

    const ol = applyResult("步骤一\n步骤二", 0, 7, "ol");
    expect(ol.nextDoc).toBe("1. 步骤一\n2. 步骤二");
    const olOff = applyResult(ol.nextDoc, 0, ol.nextDoc.length, "ol");
    expect(olOff.nextDoc).toBe("步骤一\n步骤二");
  });

  it("wraps codeblock and inserts GFM table template", () => {
    const cb = applyResult('{"a":1}', 0, 7, "codeblock");
    expect(cb.nextDoc).toBe('```\n{"a":1}\n```');

    const tbl = applyResult("说明：", 3, 3, "table");
    expect(tbl.nextDoc).toContain("| 列 1 | 列 2 |");
    expect(tbl.nextDoc).toContain("| --- | --- |");
  });

  it("formats markdown tables/lists via real Prettier standalone and preserves multi-underscore variables intact", async () => {
    const messy = [
      "#  测试标题",
      "",
      "* 结合 {{fence_data}} 和 {{data_snapshot}} 判断",
      "*   第二项",
      "",
      "|字段|说明|",
      "|---|---|",
      "|a|b|",
    ].join("\n");

    const res = await formatMarkdownWithPrettier(messy);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.changed).toBe(true);
      expect(res.text).toContain("{{fence_data}}");
      expect(res.text).toContain("{{data_snapshot}}");
      expect(res.text).not.toContain("\\_");
      expect(res.text).toContain("| 字段 | 说明 |");

      // Calling again on already-formatted markdown yields changed: false
      const second = await formatMarkdownWithPrettier(res.text);
      expect(second).toEqual({ ok: true, text: res.text, changed: false });
    }
  });

  it("avoids sentinel collision when source text already contains @@CVAR0:", async () => {
    const source = "保留字面 @@CVAR0: 与变量 {{fence_data}} 和 {{data_snapshot}}。";
    const protectedData = protectTemplateVariables(source);
    expect(protectedData.sentinelPrefix).toBe("@@CVAR1:");
    const restored = restoreTemplateVariables(protectedData.text, protectedData);
    expect(restored).toEqual({ ok: true, text: source });

    const res = await formatMarkdownWithPrettier(source);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.text).toContain("@@CVAR0:");
      expect(res.text).toContain("{{fence_data}}");
      expect(res.text).toContain("{{data_snapshot}}");
    }
  });

  it("aborts formatting safely on sentinel mismatch or formatter error", async () => {
    const source = "请检查 {{fence_data}}";
    const mismatch = await formatMarkdownWithPrettier(source, async () => "丢失了占位符");
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) {
      expect(mismatch.code).toBe("SENTINEL_MISMATCH");
    }

    const errored = await formatMarkdownWithPrettier(source, async () => {
      throw new Error("parser crash");
    });
    expect(errored.ok).toBe(false);
    if (!errored.ok) {
      expect(errored.code).toBe("FORMAT_ERROR");
      expect(errored.message).toBe("格式化失败，已保留原文");
    }
  });

  it("handles leading newline at position 0 without inverted range and composes italic inside bold", () => {
    const leadingNewlineEdit = applyMarkdownCommand("\nhello", 0, 0, "h2");
    expect(leadingNewlineEdit.from).toBe(0);
    expect(leadingNewlineEdit.to).toBe(0);
    expect(leadingNewlineEdit.from).toBeLessThanOrEqual(leadingNewlineEdit.to);
    expect(applyResult("\nhello", 0, 0, "h2").nextDoc).toBe("## \nhello");

    const boldThenItalic = applyResult("**hello**", 2, 7, "italic");
    expect(boldThenItalic.nextDoc).toBe("***hello***");
    const unwrapItalic = applyResult(
      boldThenItalic.nextDoc,
      boldThenItalic.selectionFrom,
      boldThenItalic.selectionTo,
      "italic",
    );
    expect(unwrapItalic.nextDoc).toBe("**hello**");
  });
});
