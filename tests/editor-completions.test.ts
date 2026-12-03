import { CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { STAGE1_VARIABLES, STAGE2_VARIABLES } from "@/lib/constants";
import {
  computeVariableCompletionReplaceTo,
  createJsonCompletionSource,
  createMarkdownSnippetCompletionSource,
  createPromptVariableCompletionSource,
  extractJsonDocumentKeys,
  MAX_JSON_KEY_SCAN_BYTES,
} from "@/lib/editor/completion-sources";

function runCompletion(
  sourceFn: ReturnType<typeof createPromptVariableCompletionSource>,
  doc: string,
  pos: number,
  explicit = false,
): CompletionResult | null {
  const state = EditorState.create({ doc });
  const ctx = new CompletionContext(state, pos, explicit);
  return sourceFn(ctx) as CompletionResult | null;
}

describe("completion-sources", () => {
  it("suggests Stage 1 and Stage 2 variables with Chinese labels when typing {{ or {", () => {
    const stage1Source = createPromptVariableCompletionSource(STAGE1_VARIABLES);
    const res1 = runCompletion(stage1Source, "参考 {{", 5);
    expect(res1).not.toBeNull();
    expect(res1!.options.map((o) => o.label)).toContain("{{fence_data}}");
    expect(res1!.options.find((o) => o.label === "{{fence_data}}")?.detail).toBe("围栏数据");
    expect(res1!.options.map((o) => o.label)).not.toContain("{{stage1_result}}");

    const resSingleBrace = runCompletion(stage1Source, "参考 {fen", 7);
    expect(resSingleBrace).not.toBeNull();
    expect(resSingleBrace!.from).toBe(3);

    const stage2Source = createPromptVariableCompletionSource(STAGE2_VARIABLES);
    const res2 = runCompletion(stage2Source, "{{sk", 4);
    expect(res2).not.toBeNull();
    expect(res2!.options.map((o) => o.label)).toContain("{{skill_doc}}");
    expect(res2!.options.map((o) => o.label)).toContain("{{stage1_result}}");
  });

  it("consumes existing right-hand } or }} to avoid producing duplicate closing braces", () => {
    expect(computeVariableCompletionReplaceTo("{{fen}}", 5)).toBe(7);
    expect(computeVariableCompletionReplaceTo("{{fen}", 5)).toBe(6);
    expect(computeVariableCompletionReplaceTo("{{fen", 5)).toBe(5);
    expect(computeVariableCompletionReplaceTo("{{fen} abc", 5)).toBe(6);

    const stage1Source = createPromptVariableCompletionSource(STAGE1_VARIABLES);
    const doc = "请看 {{fen}} 数据";
    const pos = doc.indexOf("}}");
    const result = runCompletion(stage1Source, doc, pos);
    expect(result).not.toBeNull();

    const fenceOpt = result!.options.find((o) => o.label === "{{fence_data}}");
    expect(fenceOpt).toBeDefined();
    expect(typeof fenceOpt!.apply).toBe("function");

    // Simulate EditorView.dispatch when applying completion
    let dispatchedSpec: unknown = null;
    const fakeView = {
      state: EditorState.create({ doc }),
      dispatch(spec: unknown) {
        dispatchedSpec = spec;
      },
    };
    if (typeof fenceOpt!.apply === "function") {
      fenceOpt!.apply(fakeView as never, fenceOpt!, result!.from, result!.to ?? pos);
    }
    expect(dispatchedSpec).not.toBeNull();
    const changes = (dispatchedSpec as { changes: { from: number; to: number; insert: string } }).changes;
    const nextDoc = doc.slice(0, changes.from) + changes.insert + doc.slice(changes.to);
    expect(nextDoc).toBe("请看 {{fence_data}} 数据");
  });

  it("provides Markdown slash snippets at line start or explicit Ctrl+Space, and stays quiet in normal prose", () => {
    const mdSource = createMarkdownSnippetCompletionSource();

    const slashRes = runCompletion(mdSource, "/", 1);
    expect(slashRes).not.toBeNull();
    expect(slashRes!.options.length).toBeGreaterThanOrEqual(6);
    expect(slashRes!.options.map((o) => o.label)).toEqual(
      expect.arrayContaining(["/h2", "/json", "/code", "/table", "/todo", "/quote"]),
    );

    const explicitRes = runCompletion(mdSource, "说明文字\n", 5, true);
    expect(explicitRes).not.toBeNull();
    expect(explicitRes!.options.length).toBeGreaterThanOrEqual(6);

    const proseRes = runCompletion(mdSource, "这是正常中文输入", 8, false);
    expect(proseRes).toBeNull();

    // /table snippet must use distinct placeholders for column 1 and column 2
    const tableOpt = slashRes!.options.find((o) => o.label === "/table");
    expect(tableOpt).toBeDefined();
    let nextTableDoc = "";
    const tableState = EditorState.create({ doc: "/" });
    const fakeTableView = {
      state: tableState,
      dispatch(spec: unknown) {
        nextTableDoc = tableState.update(spec as never).state.doc.toString();
      },
    };
    if (typeof tableOpt!.apply === "function") {
      tableOpt!.apply(fakeTableView as never, tableOpt!, slashRes!.from, slashRes!.to ?? 1);
    }
    expect(nextTableDoc).toContain("| 内容 1 | 内容 2 |");
  });

  it("provides JSON keyword completions and existing document key suggestions while skipping strings, values, and oversized docs", () => {
    const jsonSource = createJsonCompletionSource();
    const doc = '{\n  "fence_id": "F1",\n  "fence_type": "commute",\n  "active": t\n}';
    const pos = doc.lastIndexOf("t") + 1;
    const kwRes = runCompletion(jsonSource, doc, pos);
    expect(kwRes).not.toBeNull();
    expect(kwRes!.options.map((o) => o.label)).toContain("true");

    // Must not suggest keywords inside a JSON string value
    const insideStringDoc = '{\n  "note": "请检查 t"\n}';
    const insideStringPos = insideStringDoc.indexOf('t"') + 1;
    expect(runCompletion(jsonSource, insideStringDoc, insideStringPos)).toBeNull();

    // Must not suggest object keys inside a string value after a colon
    const valueAfterColonDoc = '{\n  "fence_id": "F1",\n  "station_name": "fen"\n}';
    const valueAfterColonPos = valueAfterColonDoc.indexOf('fen"') + 3;
    expect(runCompletion(jsonSource, valueAfterColonDoc, valueAfterColonPos)).toBeNull();

    // Handles escaped quotes properly when checking string context
    const escapedQuoteDoc = '{\n  "label": "a \\"b\\"",\n  "active": t\n}';
    const escapedPos = escapedQuoteDoc.lastIndexOf("t") + 1;
    const escapedKwRes = runCompletion(jsonSource, escapedQuoteDoc, escapedPos);
    expect(escapedKwRes).not.toBeNull();
    expect(escapedKwRes!.options.map((o) => o.label)).toContain("true");

    const keyDoc = '{\n  "fence_id": "F1",\n  "fence_type": "commute",\n  "fen\n}';
    const keyPos = keyDoc.lastIndexOf("fen") + 3;
    const keyRes = runCompletion(jsonSource, keyDoc, keyPos);
    expect(keyRes).not.toBeNull();
    expect(keyRes!.options.map((o) => o.label)).toEqual(
      expect.arrayContaining(["fence_id", "fence_type"]),
    );

    const huge = '{"a": 1, ' + " ".repeat(MAX_JSON_KEY_SCAN_BYTES + 10) + '"b": 2}';
    expect(extractJsonDocumentKeys(huge)).toEqual([]);
  });
});
