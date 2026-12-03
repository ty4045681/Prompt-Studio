export interface EditorVariableSpec {
  readonly key: string;
  readonly label: string;
}

export interface TemplateVariableMatch {
  key: string;
  from: number;
  to: number;
  status: "valid" | "unknown";
}

const TEMPLATE_VAR_REGEX = /\{\{([a-zA-Z0-9_]+)\}\}/g;

/**
 * Scan all `{{var}}` occurrences in text and classify whether each is in `allowedKeys`.
 */
export function scanTemplateVariables(
  text: string,
  allowedKeys?: ReadonlySet<string>,
): TemplateVariableMatch[] {
  const matches: TemplateVariableMatch[] = [];
  TEMPLATE_VAR_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TEMPLATE_VAR_REGEX.exec(text)) !== null) {
    const key = match[1] ?? "";
    const from = match.index;
    const to = from + match[0].length;
    const status = !allowedKeys || allowedKeys.has(key) ? "valid" : "unknown";
    matches.push({ key, from, to, status });
  }
  return matches;
}

/**
 * Pick an underscore-free, Markdown-neutral sentinel prefix that never collides with `source`.
 */
export function pickSafeSentinelPrefix(source: string, base = "CVAR"): string {
  let index = 0;
  while (true) {
    const candidate = `@@${base}${index}:`;
    if (!source.includes(candidate)) {
      return candidate;
    }
    index += 1;
  }
}

function findExactBacktickClose(line: string, start: number, tickCount: number): number {
  let i = start;
  while (i < line.length) {
    if (line[i] === "`") {
      let run = 1;
      while (i + run < line.length && line[i + run] === "`") {
        run += 1;
      }
      if (run === tickCount) {
        return i;
      }
      i += run;
    } else {
      i += 1;
    }
  }
  return -1;
}

function replaceVariablesInProseLine(
  line: string,
  sentinelPrefix: string,
  keys: string[],
): string {
  let out = "";
  let i = 0;

  while (i < line.length) {
    if (line[i] === "\\") {
      out += line.slice(i, i + 2);
      i += 2;
      continue;
    }

    // Preserve inline code spans verbatim so literal `{{var}}` stays unreplaced
    if (line[i] === "`") {
      let tickCount = 1;
      while (i + tickCount < line.length && line[i + tickCount] === "`") {
        tickCount += 1;
      }
      const fence = "`".repeat(tickCount);
      const closeIndex = findExactBacktickClose(line, i + tickCount, tickCount);
      if (closeIndex !== -1) {
        out += line.slice(i, closeIndex + tickCount);
        i = closeIndex + tickCount;
        continue;
      }
      out += fence;
      i += tickCount;
      continue;
    }

    if (line[i] === "{" && line[i + 1] === "{") {
      const rest = line.slice(i);
      const varMatch = /^\{\{([a-zA-Z0-9_]+)\}\}/.exec(rest);
      if (varMatch) {
        const key = varMatch[1] ?? "";
        const idx = keys.length;
        keys.push(key);
        out += `${sentinelPrefix}${idx}ZZ`;
        i += varMatch[0].length;
        continue;
      }
    }

    out += line[i];
    i += 1;
  }

  return out;
}

/**
 * Replace prose `{{var}}` tokens with backtick-free, underscore-free sentinels before CommonMark
 * parses emphasis, preventing snake_case variables from turning into `<em>` tags.
 */
export function prepareMarkdownForPreview(source: string): {
  markdown: string;
  sentinelPrefix: string;
  keys: string[];
} {
  const sentinelPrefix = pickSafeSentinelPrefix(source, "CVAR");
  const normalized = source.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const output: string[] = [];
  const keys: string[] = [];

  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;

  for (const line of lines) {
    if (fenceChar === null) {
      const openMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
      if (openMatch) {
        const marker = openMatch[1];
        const ch = marker[0] as "`" | "~";
        const info = line.slice(openMatch[0].length);
        if (ch === "~" || !info.includes("`")) {
          fenceChar = ch;
          fenceLen = marker.length;
          output.push(line);
          continue;
        }
      }
      output.push(replaceVariablesInProseLine(line, sentinelPrefix, keys));
    } else {
      const closeRe = new RegExp(`^\\s{0,3}${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(line)) {
        fenceChar = null;
        fenceLen = 0;
      }
      output.push(line);
    }
  }

  return {
    markdown: output.join("\n"),
    sentinelPrefix,
    keys,
  };
}

interface MdastNode {
  type: string;
  value?: string;
  url?: string;
  children?: MdastNode[];
  data?: Record<string, unknown>;
}

/**
 * Create a lightweight remark plugin that converts sentinel markers in mdast text nodes
 * into custom `<span data-prompt-var="...">` nodes and restores sentinels inside URLs/code.
 */
export function createRemarkPromptVariablesPlugin(
  sentinelPrefix: string,
  keys: readonly string[],
) {
  const escapedPrefix = sentinelPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const sentinelRegex = new RegExp(`${escapedPrefix}(\\d+)ZZ`, "g");

  const restoreString = (input: string): string =>
    input.replace(sentinelRegex, (full, idxStr: string) => {
      const key = keys[Number(idxStr)];
      return key !== undefined ? `{{${key}}}` : full;
    });

  const transformNode = (node: MdastNode): void => {
    if (typeof node.url === "string") {
      node.url = restoreString(node.url);
    }
    if (
      (node.type === "code" || node.type === "inlineCode" || node.type === "html") &&
      typeof node.value === "string"
    ) {
      node.value = restoreString(node.value);
    }
    if (!Array.isArray(node.children)) {
      return;
    }

    const nextChildren: MdastNode[] = [];
    for (const child of node.children) {
      if (child.type === "text" && typeof child.value === "string") {
        sentinelRegex.lastIndex = 0;
        let lastIndex = 0;
        let match: RegExpExecArray | null;
        let hasMatch = false;

        while ((match = sentinelRegex.exec(child.value)) !== null) {
          const idx = Number(match[1]);
          const key = keys[idx];
          if (key === undefined) {
            continue;
          }
          hasMatch = true;
          if (match.index > lastIndex) {
            nextChildren.push({
              type: "text",
              value: child.value.slice(lastIndex, match.index),
            });
          }
          nextChildren.push({
            type: "promptVariable",
            data: {
              hName: "span",
              hProperties: {
                "data-prompt-var": key,
              },
            },
            children: [{ type: "text", value: `{{${key}}}` }],
          });
          lastIndex = match.index + match[0].length;
        }

        if (!hasMatch) {
          nextChildren.push(child);
        } else if (lastIndex < child.value.length) {
          nextChildren.push({
            type: "text",
            value: child.value.slice(lastIndex),
          });
        }
      } else {
        transformNode(child);
        nextChildren.push(child);
      }
    }
    node.children = nextChildren;
  };

  return () => (tree: MdastNode) => {
    if (keys.length === 0) return;
    transformNode(tree);
  };
}

/**
 * Allow only safe protocols (`https://`, `http://`) and non-protocol-relative paths (`/` excluding `//`, `/\`, and `#`).
 */
export function sanitizePreviewUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return "";
  }
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("https://") || lower.startsWith("http://") || lower.startsWith("#")) {
    return trimmed;
  }
  if (lower.startsWith("/")) {
    if (lower.startsWith("//") || lower.startsWith("/\\")) {
      return "";
    }
    return trimmed;
  }
  return "";
}
