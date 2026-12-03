import { SearchQuery } from "@codemirror/search";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import {
  countSearchMatches,
  SEARCH_MATCH_COUNT_LIMIT,
} from "@/components/editor/editor-search-panel";

describe("editor-search-panel match counter", () => {
  it("counts matches accurately and identifies the active match index for current selection", () => {
    const doc = "alpha beta alpha gamma alpha";
    const secondFrom = doc.indexOf("alpha", 6);
    const secondTo = secondFrom + "alpha".length;
    const state = EditorState.create({
      doc,
      selection: { anchor: secondFrom, head: secondTo },
    });
    const query = new SearchQuery({ search: "alpha", caseSensitive: false });

    const counts = countSearchMatches(state, query);
    expect(counts).toEqual({
      total: 3,
      capped: false,
      activeIndex: 2,
    });
  });

  it("handles empty or invalid regex queries without throwing", () => {
    const state = EditorState.create({ doc: "abc [def] abc" });

    const emptyQuery = new SearchQuery({ search: "" });
    expect(countSearchMatches(state, emptyQuery)).toEqual({
      total: 0,
      capped: false,
      activeIndex: 0,
    });

    const invalidRegex = new SearchQuery({ search: "[abc", regexp: true });
    expect(invalidRegex.valid).toBe(false);
    expect(countSearchMatches(state, invalidRegex)).toEqual({
      total: 0,
      capped: false,
      activeIndex: 0,
    });
  });

  it("caps counting at the configured limit for very large match counts", () => {
    const doc = "x ".repeat(120);
    const state = EditorState.create({ doc });
    const query = new SearchQuery({ search: "x" });

    const limited = countSearchMatches(state, query, 50);
    expect(limited.total).toBe(50);
    expect(limited.capped).toBe(true);
    expect(SEARCH_MATCH_COUNT_LIMIT).toBe(5000);
  });
});
