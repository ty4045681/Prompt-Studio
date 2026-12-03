export interface JsonDiagnostic {
  offset: number;
  line: number;
  column: number;
  message: string;
  rawMessage: string;
}

function offsetToLineCol(text: string, offset: number): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < clamped; i++) {
    if (text[i] === "\n") {
      line += 1;
      lastNewline = i;
    }
  }
  return { line, column: clamped - lastNewline };
}

function lineColToOffset(text: string, targetLine: number, targetCol: number): number {
  const lines = text.split("\n");
  const safeLine = Math.max(1, Math.min(targetLine, lines.length));
  let offset = 0;
  for (let i = 0; i < safeLine - 1; i++) {
    offset += (lines[i]?.length ?? 0) + 1;
  }
  const lineLen = lines[safeLine - 1]?.length ?? 0;
  const safeCol = Math.max(1, Math.min(targetCol, lineLen + 1));
  return Math.max(0, Math.min(offset + safeCol - 1, text.length));
}

function translateJsonErrorMessage(raw: string): string {
  if (/unterminated string/i.test(raw)) {
    return "字符串缺少闭合引号";
  }
  if (/expected ',' or '\}'|expected ',' or '\]'/i.test(raw)) {
    return "缺少逗号或闭合括号";
  }
  if (/expected ':'/i.test(raw)) {
    return "对象键名后缺少冒号";
  }
  if (/expected double-quoted property name/i.test(raw)) {
    return "对象属性名需使用双引号（或存在多余逗号）";
  }
  if (/unexpected end of json input/i.test(raw)) {
    return "JSON 结构未完整闭合";
  }
  if (/unexpected token|is not valid json/i.test(raw)) {
    return "存在非法字符或语法格式错误";
  }
  return "JSON 语法格式错误";
}

/**
 * Parse JSON text and return 1-based line/column + clamped offset when invalid; empty/valid returns `null`.
 */
export function parseJsonDiagnostic(text: string): JsonDiagnostic | null {
  if (text.trim().length === 0) {
    return null;
  }

  try {
    JSON.parse(text);
    return null;
  } catch (err) {
    const rawMessage = err instanceof Error ? err.message : String(err);
    const posMatch = /position\s+(\d+)/i.exec(rawMessage);
    const lineColMatch = /line\s+(\d+)\s+column\s+(\d+)/i.exec(rawMessage);

    let offset = text.length;
    let line = 1;
    let column = 1;

    if (posMatch) {
      offset = Math.max(0, Math.min(Number(posMatch[1]), text.length));
      const lc = offsetToLineCol(text, offset);
      line = lc.line;
      column = lc.column;
    } else if (lineColMatch) {
      line = Math.max(1, Number(lineColMatch[1]));
      column = Math.max(1, Number(lineColMatch[2]));
      offset = lineColToOffset(text, line, column);
    } else {
      const lc = offsetToLineCol(text, offset);
      line = lc.line;
      column = lc.column;
    }

    return {
      offset,
      line,
      column,
      message: translateJsonErrorMessage(rawMessage),
      rawMessage,
    };
  }
}

/**
 * Format valid JSON with 2-space indentation, or return the parsed diagnostic when invalid.
 */
export function formatJsonText(
  text: string,
): { ok: true; text: string } | { ok: false; diagnostic: JsonDiagnostic } {
  const diagnostic = parseJsonDiagnostic(text);
  if (diagnostic) {
    return { ok: false, diagnostic };
  }
  if (text.trim().length === 0) {
    return { ok: true, text: "" };
  }
  const parsed = JSON.parse(text);
  return { ok: true, text: JSON.stringify(parsed, null, 2) };
}
