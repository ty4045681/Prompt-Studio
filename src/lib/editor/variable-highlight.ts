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
const ALLOWED_URL_PROTOCOLS = ["#", "/", "https://", "http://"] as const;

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

function replaceVariablesInProseLine(line: string, sentinelPrefix: string): string {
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
        const key = varMatch[1];
        out += `\`${sentinelPrefix}${key}@@\``;
        i += varMatch[0].length;
        continue;
      }
    }

    out += line[i];
    i += 1;
  }

  return out;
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

/**
 * Wrap prose `{{var}}` tokens in sentinel inline-code markers before `react-markdown` parses
 * CommonMark emphasis, preventing multiple snake_case variables on one line from turning into `<em>`.
 */
export function prepareMarkdownForPreview(source: string): {
  markdown: string;
  sentinelPrefix: string;
} {
  const sentinelPrefix = pickSafeSentinelPrefix(source, "CVAR");
  const normalized = source.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const output: string[] = [];

  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;

  for (const line of lines) {
    if (fenceChar === null) {
      const openMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
      if (openMatch) {
        const marker = openMatch[1];
        const ch = marker[0] as "`" | "~";
        // Backtick info strings cannot contain another backtick per CommonMark
        const info = line.slice(openMatch[0].length);
        if (ch === "~" || !info.includes("`")) {
          fenceChar = ch;
          fenceLen = marker.length;
          output.push(line);
          continue;
        }
      }
      output.push(replaceVariablesInProseLine(line, sentinelPrefix));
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
  };
}

/**
 * Extract the variable key if `codeText` is a sentinel inline-code marker produced by `prepareMarkdownForPreview`.
 */
export function extractPreviewVariableKey(
  codeText: string,
  sentinelPrefix: string,
): string | null {
  if (!codeText.startsWith(sentinelPrefix) || !codeText.endsWith("@@")) {
    return null;
  }
  const key = codeText.slice(sentinelPrefix.length, -2);
  return /^[a-zA-Z0-9_]+$/.test(key) ? key : null;
}

/**
 * Allow only safe protocols (`https://`, `http://`) and relative/hash links (`/` or `#`).
 */
export function sanitizePreviewUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return "";
  }
  const lower = trimmed.toLowerCase();
  const isAllowed = ALLOWED_URL_PROTOCOLS.some((prefix) => lower.startsWith(prefix));
  return isAllowed ? trimmed : "";
}
