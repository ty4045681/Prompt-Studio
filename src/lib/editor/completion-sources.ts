import {
  pickedCompletion,
  snippetCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSource,
} from "@codemirror/autocomplete";
import type { EditorVariableSpec } from "@/lib/editor/variable-highlight";

export const MAX_JSON_KEY_SCAN_BYTES = 204_800;
const MAX_EXTRACTED_JSON_KEYS = 100;

/**
 * Compute the replacement end offset so accepting a `{{var}}` completion inside `{{fen}}` or `{{fen}`
 * consumes trailing closing braces instead of creating `{{fence_data}}}}`.
 */
export function computeVariableCompletionReplaceTo(doc: string, pos: number): number {
  if (doc.slice(pos, pos + 2) === "}}") {
    return pos + 2;
  }
  if (doc.slice(pos, pos + 1) === "}") {
    return pos + 1;
  }
  return pos;
}

/**
 * Create a CodeMirror completion source for Prompt `{{variable}}` tokens scoped to a specific Stage.
 */
export function createPromptVariableCompletionSource(
  variables: readonly EditorVariableSpec[],
): CompletionSource {
  return (context: CompletionContext): CompletionResult | null => {
    if (variables.length === 0) {
      return null;
    }

    const braceMatch = context.matchBefore(/(?:\{\{|\{)[a-zA-Z0-9_]*$/);
    if (!braceMatch && !context.explicit) {
      return null;
    }

    const from = braceMatch ? braceMatch.from : context.pos;
    const options: Completion[] = variables.map((v, idx) => {
      const insertText = `{{${v.key}}}`;
      return {
        label: insertText,
        detail: v.label,
        info: `插入模板变量 {{${v.key}}}（${v.label}）`,
        type: "variable",
        boost: 20 - idx,
        apply(view, _completion, applyFrom, applyTo) {
          const docStr = view.state.doc.toString();
          const replaceTo = computeVariableCompletionReplaceTo(docStr, applyTo);
          view.dispatch({
            changes: { from: applyFrom, to: replaceTo, insert: insertText },
            selection: { anchor: applyFrom + insertText.length },
            annotations: pickedCompletion.of(_completion),
          });
        },
      };
    });

    return {
      from,
      to: context.pos,
      options,
      validFor: braceMatch ? /^(?:\{\{|\{)[a-zA-Z0-9_]*$/ : undefined,
    };
  };
}

const MARKDOWN_SNIPPETS: readonly Completion[] = [
  snippetCompletion("## ${标题}", {
    label: "/h2",
    detail: "二级标题",
    info: "插入 Markdown 二级标题",
    type: "keyword",
  }),
  snippetCompletion("### ${子标题}", {
    label: "/h3",
    detail: "三级标题",
    info: "插入 Markdown 三级标题",
    type: "keyword",
  }),
  snippetCompletion("```json\n${}\n```", {
    label: "/json",
    detail: "JSON 代码块",
    info: "插入带 json 语言标记的代码块",
    type: "text",
  }),
  snippetCompletion("```${lang}\n${代码}\n```", {
    label: "/code",
    detail: "代码块",
    info: "插入通用围栏代码块",
    type: "text",
  }),
  snippetCompletion("| ${列 1} | ${列 2} |\n| --- | --- |\n| ${内容 1} | ${内容 2} |\n", {
    label: "/table",
    detail: "Markdown 表格",
    info: "插入 2 列 GFM 表格模板",
    type: "text",
  }),
  snippetCompletion("- [ ] ${待办事项}", {
    label: "/todo",
    detail: "任务列表",
    info: "插入 GFM 复选框列表项",
    type: "text",
  }),
  snippetCompletion("> ${引用内容}", {
    label: "/quote",
    detail: "引用块",
    info: "插入 Markdown 引用块",
    type: "text",
  }),
  snippetCompletion("---\n", {
    label: "/hr",
    detail: "分割线",
    info: "插入水平分割线",
    type: "text",
  }),
];

/**
 * Create a completion source offering Markdown structure snippets on `/` commands or explicit Ctrl+Space.
 */
export function createMarkdownSnippetCompletionSource(): CompletionSource {
  return (context: CompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos);
    const beforeInLine = line.text.slice(0, context.pos - line.from);
    const slashMatch = /(?:^|\s)(\/[a-z0-9]*)$/.exec(beforeInLine);

    if (slashMatch) {
      const token = slashMatch[1] ?? "/";
      return {
        from: context.pos - token.length,
        options: [...MARKDOWN_SNIPPETS],
        validFor: /^\/[a-z0-9]*$/,
      };
    }

    if (context.explicit) {
      return {
        from: context.pos,
        options: [...MARKDOWN_SNIPPETS],
      };
    }

    return null;
  };
}

/**
 * Extract unique property keys from a JSON document, returning `[]` above `MAX_JSON_KEY_SCAN_BYTES`.
 */
export function extractJsonDocumentKeys(text: string): string[] {
  if (text.length > MAX_JSON_KEY_SCAN_BYTES) {
    return [];
  }
  const seen = new Set<string>();
  const keyRe = /"([a-zA-Z0-9_.-]{1,64})"\s*:/g;
  let match: RegExpExecArray | null;
  while ((match = keyRe.exec(text)) !== null) {
    const key = match[1];
    if (key) {
      seen.add(key);
      if (seen.size >= MAX_EXTRACTED_JSON_KEYS) {
        break;
      }
    }
  }
  return Array.from(seen);
}

const JSON_KEYWORD_COMPLETIONS: readonly Completion[] = [
  { label: "true", detail: "布尔真", type: "keyword" },
  { label: "false", detail: "布尔假", type: "keyword" },
  { label: "null", detail: "空值", type: "keyword" },
];

type JsonLineContext =
  | { inString: true; prefix: string; prevNonSpace: string }
  | { inString: false };

function analyzeJsonLineContext(beforeInLine: string): JsonLineContext {
  let inString = false;
  let openQuoteIdx = -1;
  let i = 0;

  while (i < beforeInLine.length) {
    const ch = beforeInLine[i];
    if (ch === "\\" && inString) {
      i += 2;
      continue;
    }
    if (ch === '"') {
      if (!inString) {
        inString = true;
        openQuoteIdx = i;
      } else {
        inString = false;
        openQuoteIdx = -1;
      }
    }
    i += 1;
  }

  if (!inString || openQuoteIdx === -1) {
    return { inString: false };
  }

  const prefix = beforeInLine.slice(openQuoteIdx + 1);
  let prevNonSpace = "";
  for (let j = openQuoteIdx - 1; j >= 0; j--) {
    const ch = beforeInLine[j];
    if (ch && !/\s/.test(ch)) {
      prevNonSpace = ch;
      break;
    }
  }
  return { inString: true, prefix, prevNonSpace };
}

/**
 * Create a completion source for JSON boolean/null literals and document-existing property keys.
 */
export function createJsonCompletionSource(): CompletionSource {
  return (context: CompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos);
    const beforeInLine = line.text.slice(0, context.pos - line.from);
    const lineCtx = analyzeJsonLineContext(beforeInLine);

    if (lineCtx.inString) {
      // Only suggest object property keys when the opening quote starts a key position (not after `:`)
      const isKeyPosition =
        lineCtx.prevNonSpace === "" ||
        lineCtx.prevNonSpace === "{" ||
        lineCtx.prevNonSpace === ",";
      if (!isKeyPosition || !/^[a-zA-Z0-9_.-]*$/.test(lineCtx.prefix)) {
        return null;
      }
      const keys = extractJsonDocumentKeys(context.state.doc.toString());
      const options: Completion[] = keys
        .filter((k) => k !== lineCtx.prefix)
        .map((k) => ({
          label: k,
          detail: "已有字段名",
          type: "property",
        }));
      if (options.length === 0) {
        return null;
      }
      return {
        from: context.pos - lineCtx.prefix.length,
        options,
        validFor: /^[a-zA-Z0-9_.-]*$/,
      };
    }

    const wordMatch = context.matchBefore(/[a-zA-Z]+$/);
    if (wordMatch) {
      return {
        from: wordMatch.from,
        options: [...JSON_KEYWORD_COMPLETIONS],
        validFor: /^[a-zA-Z]*$/,
      };
    }

    if (context.explicit) {
      return {
        from: context.pos,
        options: [...JSON_KEYWORD_COMPLETIONS],
      };
    }

    return null;
  };
}
