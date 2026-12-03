import type { Plugin } from "prettier";
import { pickSafeSentinelPrefix } from "@/lib/editor/variable-highlight";

export type MarkdownToolbarCommand =
  | "h1"
  | "h2"
  | "h3"
  | "bold"
  | "italic"
  | "code"
  | "codeblock"
  | "ul"
  | "ol"
  | "quote"
  | "table";

export interface TextEditResult {
  from: number;
  to: number;
  insert: string;
  selectionFrom: number;
  selectionTo: number;
}

export interface ProtectedVariablesResult {
  text: string;
  sentinelPrefix: string;
  tokens: string[];
}

export type MarkdownFormatResult =
  | { ok: true; text: string; changed: boolean }
  | { ok: false; code: "SENTINEL_MISMATCH" | "FORMAT_ERROR"; message: string };

const INLINE_COMMAND_CONFIG: Record<
  "bold" | "italic" | "code",
  { marker: string; placeholder: string }
> = {
  bold: { marker: "**", placeholder: "粗体文本" },
  italic: { marker: "*", placeholder: "斜体文本" },
  code: { marker: "`", placeholder: "代码" },
};

function countConsecutiveCharsLeft(str: string, index: number, ch: string): number {
  let count = 0;
  for (let i = index - 1; i >= 0 && str[i] === ch; i--) {
    count += 1;
  }
  return count;
}

function countConsecutiveCharsRight(str: string, index: number, ch: string): number {
  let count = 0;
  for (let i = index; i < str.length && str[i] === ch; i++) {
    count += 1;
  }
  return count;
}

function applyInlineCommand(
  doc: string,
  from: number,
  to: number,
  command: "bold" | "italic" | "code",
): TextEditResult {
  const { marker, placeholder } = INLINE_COMMAND_CONFIG[command];
  const mLen = marker.length;

  if (from === to) {
    const insert = `${marker}${placeholder}${marker}`;
    return {
      from,
      to,
      insert,
      selectionFrom: from + mLen,
      selectionTo: from + mLen + placeholder.length,
    };
  }

  const selected = doc.slice(from, to);

  if (command === "italic") {
    // Only unwrap single `*` when run count is odd (`*x*` or `***x***`), never strip bold `**x**`
    let innerStart = 0;
    while (innerStart < selected.length && selected[innerStart] === "*") {
      innerStart += 1;
    }
    let innerEnd = 0;
    while (innerEnd < selected.length - innerStart && selected[selected.length - 1 - innerEnd] === "*") {
      innerEnd += 1;
    }
    if (innerStart % 2 === 1 && innerEnd % 2 === 1 && selected.length > 2) {
      const inner = selected.slice(1, -1);
      return {
        from,
        to,
        insert: inner,
        selectionFrom: from,
        selectionTo: from + inner.length,
      };
    }

    const leftStars = countConsecutiveCharsLeft(doc, from, "*");
    const rightStars = countConsecutiveCharsRight(doc, to, "*");
    if (leftStars % 2 === 1 && rightStars % 2 === 1) {
      return {
        from: from - 1,
        to: to + 1,
        insert: selected,
        selectionFrom: from - 1,
        selectionTo: from - 1 + selected.length,
      };
    }
  } else {
    if (
      selected.length >= mLen * 2 &&
      selected.startsWith(marker) &&
      selected.endsWith(marker)
    ) {
      const inner = selected.slice(mLen, -mLen);
      return {
        from,
        to,
        insert: inner,
        selectionFrom: from,
        selectionTo: from + inner.length,
      };
    }

    if (
      from >= mLen &&
      doc.slice(from - mLen, from) === marker &&
      doc.slice(to, to + mLen) === marker
    ) {
      return {
        from: from - mLen,
        to: to + mLen,
        insert: selected,
        selectionFrom: from - mLen,
        selectionTo: from - mLen + selected.length,
      };
    }
  }

  const insert = `${marker}${selected}${marker}`;
  return {
    from,
    to,
    insert,
    selectionFrom: from + mLen,
    selectionTo: from + mLen + selected.length,
  };
}

function getLineSpan(doc: string, from: number, to: number): { lineStart: number; lineEnd: number } {
  const lineStart = from === 0 ? 0 : doc.lastIndexOf("\n", from - 1) + 1;
  const effectiveTo = to > from && doc[to - 1] === "\n" ? to - 1 : to;
  const nextNewline = doc.indexOf("\n", effectiveTo);
  const lineEnd = nextNewline === -1 ? doc.length : nextNewline;
  return { lineStart, lineEnd };
}

function applyLinePrefixCommand(
  doc: string,
  from: number,
  to: number,
  command: "h1" | "h2" | "h3" | "quote" | "ul" | "ol",
): TextEditResult {
  const { lineStart, lineEnd } = getLineSpan(doc, from, to);
  const block = doc.slice(lineStart, lineEnd);
  const lines = block.split("\n");

  let nextLines: string[];
  if (command === "h1" || command === "h2" || command === "h3") {
    const prefix = command === "h1" ? "# " : command === "h2" ? "## " : "### ";
    const allHaveTarget = lines.every((line) => line.startsWith(prefix));
    nextLines = lines.map((line) => {
      if (allHaveTarget) {
        return line.slice(prefix.length);
      }
      const stripped = line.replace(/^#{1,6}\s+/, "");
      return `${prefix}${stripped}`;
    });
  } else if (command === "ol") {
    const allOrdered = lines.every((line) => /^\d+\.\s+/.test(line));
    nextLines = lines.map((line, idx) =>
      allOrdered ? line.replace(/^\d+\.\s+/, "") : `${idx + 1}. ${line}`,
    );
  } else {
    const prefix = command === "quote" ? "> " : "- ";
    const allPrefixed = lines.every((line) => line.startsWith(prefix));
    nextLines = lines.map((line) => (allPrefixed ? line.slice(prefix.length) : `${prefix}${line}`));
  }

  const insert = nextLines.join("\n");
  return {
    from: lineStart,
    to: lineEnd,
    insert,
    selectionFrom: lineStart,
    selectionTo: lineStart + insert.length,
  };
}

/**
 * Compute an atomic text replacement + selection update for a Markdown toolbar command.
 */
export function applyMarkdownCommand(
  doc: string,
  from: number,
  to: number,
  command: MarkdownToolbarCommand,
): TextEditResult {
  const safeFrom = Math.max(0, Math.min(from, doc.length));
  const safeTo = Math.max(safeFrom, Math.min(to, doc.length));

  if (command === "bold" || command === "italic" || command === "code") {
    return applyInlineCommand(doc, safeFrom, safeTo, command);
  }

  if (
    command === "h1" ||
    command === "h2" ||
    command === "h3" ||
    command === "quote" ||
    command === "ul" ||
    command === "ol"
  ) {
    return applyLinePrefixCommand(doc, safeFrom, safeTo, command);
  }

  if (command === "codeblock") {
    const selected = doc.slice(safeFrom, safeTo);
    const body = selected || "在此输入代码或 JSON";
    const insert = `\`\`\`\n${body}\n\`\`\``;
    return {
      from: safeFrom,
      to: safeTo,
      insert,
      selectionFrom: safeFrom + 4,
      selectionTo: safeFrom + 4 + body.length,
    };
  }

  // table
  const atLineStart = safeFrom === 0 || doc[safeFrom - 1] === "\n";
  const prefix = atLineStart ? "" : "\n";
  const template = `${prefix}| 列 1 | 列 2 |\n| --- | --- |\n| 内容 | 内容 |\n`;
  const firstCellOffset = prefix.length + 2;
  return {
    from: safeFrom,
    to: safeTo,
    insert: template,
    selectionFrom: safeFrom + firstCellOffset,
    selectionTo: safeFrom + firstCellOffset + 3,
  };
}

/**
 * Replace all `{{var}}` placeholders with underscore-free sentinel tokens before Prettier parses Markdown.
 */
export function protectTemplateVariables(source: string): ProtectedVariablesResult {
  const sentinelPrefix = pickSafeSentinelPrefix(source, "CVAR");
  const tokens: string[] = [];
  const text = source.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (fullMatch) => {
    const idx = tokens.length;
    tokens.push(fullMatch);
    return `${sentinelPrefix}${idx}ZZ`;
  });
  return { text, sentinelPrefix, tokens };
}

/**
 * Verify every sentinel token survived formatting exactly once and restore original `{{var}}` placeholders.
 */
export function restoreTemplateVariables(
  formatted: string,
  protectedData: ProtectedVariablesResult,
): { ok: true; text: string } | { ok: false; reason: string } {
  const { sentinelPrefix, tokens } = protectedData;
  if (tokens.length === 0) {
    return { ok: true, text: formatted };
  }

  const escapedPrefix = sentinelPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const sentinelPattern = new RegExp(`${escapedPrefix}(\\d+)ZZ`, "g");
  const foundCounts = new Array<number>(tokens.length).fill(0);
  let totalFound = 0;

  let match: RegExpExecArray | null;
  while ((match = sentinelPattern.exec(formatted)) !== null) {
    const idx = Number(match[1]);
    if (!Number.isInteger(idx) || idx < 0 || idx >= tokens.length) {
      return { ok: false, reason: "Unexpected variable sentinel index after formatting" };
    }
    foundCounts[idx] += 1;
    totalFound += 1;
  }

  if (totalFound !== tokens.length || foundCounts.some((c) => c !== 1)) {
    return { ok: false, reason: "Template variable sentinels mismatched after formatting" };
  }

  const restored = formatted.replace(sentinelPattern, (_, idxStr: string) => {
    const idx = Number(idxStr);
    return tokens[idx] ?? "";
  });

  return { ok: true, text: restored };
}

/**
 * Format Markdown source using lazily loaded `prettier/standalone` while safeguarding `{{variable}}` tokens.
 */
export async function formatMarkdownWithPrettier(
  source: string,
  customFormatter?: (text: string) => Promise<string>,
): Promise<MarkdownFormatResult> {
  const protectedData = protectTemplateVariables(source);

  let formattedProtected: string;
  try {
    if (customFormatter) {
      formattedProtected = await customFormatter(protectedData.text);
    } else {
      const [prettierStandalone, markdownPluginMod] = await Promise.all([
        import("prettier/standalone"),
        import("prettier/plugins/markdown"),
      ]);
      const plugin = (
        (markdownPluginMod as { default?: Plugin }).default ?? markdownPluginMod
      ) as Plugin;
      formattedProtected = await prettierStandalone.format(protectedData.text, {
        parser: "markdown",
        plugins: [plugin],
        proseWrap: "preserve",
        tabWidth: 2,
      });
    }
  } catch {
    return {
      ok: false,
      code: "FORMAT_ERROR",
      message: "格式化失败，已保留原文",
    };
  }

  const restored = restoreTemplateVariables(formattedProtected, protectedData);
  if (!restored.ok) {
    return {
      ok: false,
      code: "SENTINEL_MISMATCH",
      message: "检测到变量占位符可能受损，已取消格式化",
    };
  }

  return {
    ok: true,
    text: restored.text,
    changed: restored.text !== source,
  };
}
