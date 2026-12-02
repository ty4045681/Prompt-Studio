export const MANUAL_DOC_RELATIVE_PATH = ["docs", "user-manual.md"] as const;

export const ALLOWED_LINK_PROTOCOLS = ["#", "/", "https://", "http://"] as const;

const DEFAULT_MANUAL_TITLE = "车载推荐 Prompt Studio 使用手册";
const SNIPPET_BEFORE_CHARS = 36;
const SNIPPET_AFTER_CHARS = 90;

export type ManualInline =
  | { type: "text"; text: string }
  | { type: "strong"; text: string }
  | { type: "code"; text: string }
  | { type: "link"; text: string; href: string };

export type ManualBlock =
  | { type: "paragraph"; inlines: ManualInline[] }
  | { type: "heading"; headingLevel: 4 | 5 | 6; inlines: ManualInline[] }
  | { type: "list"; ordered: boolean; items: ManualInline[][] }
  | { type: "table"; headers: ManualInline[][]; rows: ManualInline[][][] }
  | { type: "code"; language: string; code: string }
  | { type: "blockquote"; tone: "default" | "tip" | "warning"; quoteBlocks: ManualInline[][] }
  | { type: "hr" };

export interface ManualSection {
  id: string;
  level: 2 | 3;
  title: string;
  rawMarkdown: string;
  blocks: ManualBlock[];
  children: ManualSection[];
  plainText: string;
}

export interface ManualDocument {
  title: string;
  introRawMarkdown: string;
  introBlocks: ManualBlock[];
  sections: ManualSection[];
  allAnchors: string[];
}

export interface ManualSearchMatch {
  sectionId: string;
  parentId: string;
  title: string;
  level: 2 | 3;
  snippet: string;
}

const ASCII_PUNCTUATION_RE = /^[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]$/;
const EXPLICIT_ANCHOR_LINE_RE = /^\s*<a\s+id="([a-z0-9-]+)">\s*<\/a>\s*$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const HORIZONTAL_RULE_RE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;

function unescapeAsciiPunctuation(text: string): string {
  return text.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, "$1");
}

function pushTextNode(nodes: ManualInline[], chunk: string): void {
  if (!chunk) return;
  const last = nodes[nodes.length - 1];
  if (last && last.type === "text") {
    last.text += chunk;
    return;
  }
  nodes.push({ type: "text", text: chunk });
}

/**
 * Validates and normalizes link href against ALLOWED_LINK_PROTOCOLS (`#`, `/`, `https://`, `http://`).
 * Returns `null` for unsafe or malformed targets so callers degrade links to plain text.
 */
export function sanitizeManualHref(rawHref: string): string | null {
  const trimmed = rawHref.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) {
    return null;
  }

  const lower = trimmed.toLowerCase();
  for (const protocol of ALLOWED_LINK_PROTOCOLS) {
    if (protocol === "/" && (trimmed.startsWith("//") || trimmed.startsWith("/\\"))) {
      return null;
    }
    if (lower.startsWith(protocol)) {
      return trimmed;
    }
  }

  return null;
}

function countBackticksAt(text: string, index: number): number {
  let count = 0;
  while (index + count < text.length && text[index + count] === "`") {
    count += 1;
  }
  return count;
}

function findClosingInlineCode(text: string, fromIndex: number, tickCount: number): number {
  let cursor = fromIndex;
  while (cursor < text.length) {
    if (text[cursor] === "`") {
      const runLength = countBackticksAt(text, cursor);
      if (runLength === tickCount) {
        return cursor;
      }
      cursor += runLength;
      continue;
    }
    cursor += 1;
  }
  return -1;
}

function findClosingStrong(text: string, fromIndex: number): number {
  let cursor = fromIndex;
  while (cursor < text.length - 1) {
    if (text[cursor] === "\\") {
      cursor += 2;
      continue;
    }
    if (text[cursor] === "`") {
      const tickCount = countBackticksAt(text, cursor);
      const closeCode = findClosingInlineCode(text, cursor + tickCount, tickCount);
      cursor = closeCode !== -1 ? closeCode + tickCount : cursor + tickCount;
      continue;
    }
    if (text[cursor] === "*" && text[cursor + 1] === "*") {
      if (cursor > fromIndex) {
        return cursor;
      }
      return -1;
    }
    cursor += 1;
  }
  return -1;
}

function findClosingBracket(text: string, openIndex: number): number {
  let depth = 1;
  let cursor = openIndex + 1;
  while (cursor < text.length) {
    const ch = text[cursor];
    if (ch === "\\") {
      cursor += 2;
      continue;
    }
    if (ch === "[") {
      depth += 1;
    } else if (ch === "]") {
      depth -= 1;
      if (depth === 0) {
        return cursor;
      }
    }
    cursor += 1;
  }
  return -1;
}

function findClosingParen(text: string, openIndex: number): number {
  let depth = 1;
  let cursor = openIndex + 1;
  while (cursor < text.length) {
    const ch = text[cursor];
    if (ch === "\\") {
      cursor += 2;
      continue;
    }
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        return cursor;
      }
    }
    cursor += 1;
  }
  return -1;
}

/**
 * Parses inline Markdown spans in precedence order: backslash escapes, inline code,
 * strong emphasis (`**`), and sanitized links (`[label](href)`).
 */
export function parseManualInlines(text: string): ManualInline[] {
  const nodes: ManualInline[] = [];
  let i = 0;

  while (i < text.length) {
    const ch = text[i];

    // 1. Backslash escape for ASCII punctuation
    if (ch === "\\") {
      if (i + 1 < text.length && ASCII_PUNCTUATION_RE.test(text[i + 1])) {
        pushTextNode(nodes, text[i + 1]);
        i += 2;
      } else {
        pushTextNode(nodes, "\\");
        i += 1;
      }
      continue;
    }

    // 2. Inline code span
    if (ch === "`") {
      const tickCount = countBackticksAt(text, i);
      const closeIndex = findClosingInlineCode(text, i + tickCount, tickCount);
      if (closeIndex !== -1) {
        nodes.push({ type: "code", text: text.slice(i + tickCount, closeIndex) });
        i = closeIndex + tickCount;
      } else {
        pushTextNode(nodes, text.slice(i, i + tickCount));
        i += tickCount;
      }
      continue;
    }

    // 3. Bold strong span
    if (ch === "*" && text[i + 1] === "*") {
      const closeIndex = findClosingStrong(text, i + 2);
      if (closeIndex !== -1) {
        const strongText = unescapeAsciiPunctuation(text.slice(i + 2, closeIndex));
        nodes.push({ type: "strong", text: strongText });
        i = closeIndex + 2;
      } else {
        pushTextNode(nodes, "**");
        i += 2;
      }
      continue;
    }

    // 4. Sanitized Markdown link
    if (ch === "[") {
      const closeBracket = findClosingBracket(text, i);
      if (closeBracket !== -1 && text[closeBracket + 1] === "(") {
        const closeParen = findClosingParen(text, closeBracket + 1);
        if (closeParen !== -1) {
          const label = unescapeAsciiPunctuation(text.slice(i + 1, closeBracket));
          const rawHref = text.slice(closeBracket + 2, closeParen);
          const safeHref = sanitizeManualHref(rawHref);
          if (safeHref !== null) {
            nodes.push({ type: "link", text: label, href: safeHref });
          } else {
            pushTextNode(nodes, label);
          }
          i = closeParen + 1;
          continue;
        }
      }
      pushTextNode(nodes, "[");
      i += 1;
      continue;
    }

    // Consume contiguous plain characters until next potential inline marker
    let nextSpecial = i + 1;
    while (nextSpecial < text.length) {
      const nextCh = text[nextSpecial];
      if (
        nextCh === "\\" ||
        nextCh === "`" ||
        nextCh === "[" ||
        (nextCh === "*" && text[nextSpecial + 1] === "*")
      ) {
        break;
      }
      nextSpecial += 1;
    }
    pushTextNode(nodes, text.slice(i, nextSpecial));
    i = nextSpecial;
  }

  return nodes;
}

function parseFenceOpen(line: string): { fenceLen: number; language: string } | null {
  const match = line.match(/^\s*(`{3,})(.*)$/);
  if (!match) return null;
  const info = match[2] ?? "";
  if (info.includes("`")) return null;
  const language = info.trim().split(/\s+/)[0] ?? "";
  return { fenceLen: match[1].length, language };
}

function isFenceClose(line: string, fenceLen: number): boolean {
  const match = line.match(/^\s*(`{3,})\s*$/);
  return Boolean(match && match[1].length >= fenceLen);
}

function parseSubHeading(line: string): { headingLevel: 4 | 5 | 6; text: string } | null {
  const match = line.match(/^\s*(#{4,6})\s+(.+?)\s*$/);
  if (!match) return null;
  const headingLevel = match[1].length as 4 | 5 | 6;
  const text = match[2].replace(/\s+#+$/, "").trim();
  return { headingLevel, text };
}

function parseBlockquoteLine(line: string): string | null {
  const match = line.match(/^\s*>\s?(.*)$/);
  return match ? match[1] : null;
}

function detectBlockquoteTone(rawLines: string[]): "default" | "tip" | "warning" {
  const firstNonEmpty = rawLines.find((line) => line.trim().length > 0)?.trim() ?? "";
  if (/^(?:\*\*)?(?:提示|建议|小贴士|Tip)(?:\*\*)?\s*[：:]/i.test(firstNonEmpty)) {
    return "tip";
  }
  if (/^(?:\*\*)?(?:注意|警告|警示|Warning|Caution)(?:\*\*)?\s*[：:]/i.test(firstNonEmpty)) {
    return "warning";
  }
  return "default";
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  const cells: string[] = [];
  let current = "";
  let inCodeTicks = 0;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === "\\" && i + 1 < trimmed.length && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (ch === "`") {
      const tickRun = countBackticksAt(trimmed, i);
      if (inCodeTicks === 0) {
        inCodeTicks = tickRun;
      } else if (inCodeTicks === tickRun) {
        inCodeTicks = 0;
      }
      current += trimmed.slice(i, i + tickRun);
      i += tickRun - 1;
      continue;
    }
    if (ch === "|" && inCodeTicks === 0) {
      cells.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current);

  if (trimmed.startsWith("|") && cells.length > 0 && cells[0].trim() === "") {
    cells.shift();
  }
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|") && cells.length > 0 && cells[cells.length - 1].trim() === "") {
    cells.pop();
  }

  return cells.map((cell) => cell.trim());
}

function parseTableSeparator(line: string): string[] | null {
  if (!line.includes("|")) return null;
  const cells = splitTableRow(line);
  if (cells.length === 0) return null;
  return cells.every((cell) => /^:?-{1,}:?$/.test(cell)) ? cells : null;
}

function parseListLine(line: string): { ordered: boolean; content: string } | null {
  const unordered = line.match(/^\s*[-*+]\s+(.+)$/);
  if (unordered) {
    return { ordered: false, content: unordered[1] };
  }
  const ordered = line.match(/^\s*\d+\.\s+(.+)$/);
  if (ordered) {
    return { ordered: true, content: ordered[1] };
  }
  return null;
}

function joinWrappedParagraphLines(lines: string[]): string {
  let result = "";
  for (const rawLine of lines) {
    const piece = rawLine.trim();
    if (!piece) continue;
    if (!result) {
      result = piece;
      continue;
    }
    const prevEndsAscii = /[A-Za-z0-9.,;:!?)]$/.test(result);
    const nextStartsAscii = /^[A-Za-z0-9([]/.test(piece);
    result += prevEndsAscii && nextStartsAscii ? ` ${piece}` : piece;
  }
  return result;
}

function isTableStartAt(lines: string[], index: number): boolean {
  if (index + 1 >= lines.length || !lines[index].includes("|")) {
    return false;
  }
  const headers = splitTableRow(lines[index]);
  const separator = parseTableSeparator(lines[index + 1]);
  return Boolean(separator && headers.length > 0 && headers.length === separator.length);
}

function isBlockBoundaryLine(lines: string[], index: number): boolean {
  const line = lines[index];
  return (
    /^\s*$/.test(line) ||
    parseFenceOpen(line) !== null ||
    parseSubHeading(line) !== null ||
    HORIZONTAL_RULE_RE.test(line) ||
    parseBlockquoteLine(line) !== null ||
    parseListLine(line) !== null ||
    isTableStartAt(lines, index)
  );
}

function parseMarkdownBlocks(lines: string[]): ManualBlock[] {
  const blocks: ManualBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (/^\s*$/.test(line)) {
      i += 1;
      continue;
    }

    const fence = parseFenceOpen(line);
    if (fence) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !isFenceClose(lines[i], fence.fenceLen)) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && isFenceClose(lines[i], fence.fenceLen)) {
        i += 1;
      }
      blocks.push({ type: "code", language: fence.language, code: codeLines.join("\n") });
      continue;
    }

    const subHeading = parseSubHeading(line);
    if (subHeading) {
      blocks.push({
        type: "heading",
        headingLevel: subHeading.headingLevel,
        inlines: parseManualInlines(subHeading.text),
      });
      i += 1;
      continue;
    }

    if (HORIZONTAL_RULE_RE.test(line)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    if (parseBlockquoteLine(line) !== null) {
      const rawQuoteLines: string[] = [];
      while (i < lines.length) {
        const qLine = parseBlockquoteLine(lines[i]);
        if (qLine === null) break;
        rawQuoteLines.push(qLine);
        i += 1;
      }
      const tone = detectBlockquoteTone(rawQuoteLines);
      const quoteBlocks = rawQuoteLines
        .map((q) => q.trim())
        .filter((q) => q.length > 0)
        .map((q) => parseManualInlines(q));
      blocks.push({
        type: "blockquote",
        tone,
        quoteBlocks: quoteBlocks.length > 0 ? quoteBlocks : [[]],
      });
      continue;
    }

    if (isTableStartAt(lines, i)) {
      const headerCells = splitTableRow(lines[i]);
      i += 2; // skip header & separator rows
      const rows: ManualInline[][][] = [];
      while (i < lines.length) {
        const rowLine = lines[i];
        if (
          /^\s*$/.test(rowLine) ||
          !rowLine.includes("|") ||
          parseFenceOpen(rowLine) !== null ||
          parseSubHeading(rowLine) !== null ||
          HORIZONTAL_RULE_RE.test(rowLine) ||
          parseBlockquoteLine(rowLine) !== null ||
          parseListLine(rowLine) !== null
        ) {
          break;
        }
        const cells = splitTableRow(rowLine);
        const normalizedCells = headerCells.map((_, colIdx) => cells[colIdx] ?? "");
        rows.push(normalizedCells.map((cell) => parseManualInlines(cell)));
        i += 1;
      }
      blocks.push({
        type: "table",
        headers: headerCells.map((cell) => parseManualInlines(cell)),
        rows,
      });
      continue;
    }

    const firstListItem = parseListLine(line);
    if (firstListItem) {
      const ordered = firstListItem.ordered;
      const rawItems: string[] = [firstListItem.content];
      i += 1;
      while (i < lines.length) {
        const nextItem = parseListLine(lines[i]);
        if (nextItem && nextItem.ordered === ordered) {
          rawItems.push(nextItem.content);
          i += 1;
          continue;
        }
        if (/^\s{2,}\S/.test(lines[i]) && !isBlockBoundaryLine(lines, i)) {
          rawItems[rawItems.length - 1] = joinWrappedParagraphLines([
            rawItems[rawItems.length - 1],
            lines[i],
          ]);
          i += 1;
          continue;
        }
        break;
      }
      blocks.push({
        type: "list",
        ordered,
        items: rawItems.map((item) => parseManualInlines(item.trim())),
      });
      continue;
    }

    const paragraphLines: string[] = [line];
    i += 1;
    while (i < lines.length && !isBlockBoundaryLine(lines, i)) {
      paragraphLines.push(lines[i]);
      i += 1;
    }
    const joined = joinWrappedParagraphLines(paragraphLines);
    if (joined) {
      blocks.push({ type: "paragraph", inlines: parseManualInlines(joined) });
    }
  }

  return blocks;
}

function inlinesToPlainText(inlines: ManualInline[]): string {
  return inlines.map((node) => node.text).join("");
}

function blocksToPlainText(blocks: ManualBlock[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    switch (block.type) {
      case "paragraph":
      case "heading":
        parts.push(inlinesToPlainText(block.inlines));
        break;
      case "list":
        for (const item of block.items) {
          parts.push(inlinesToPlainText(item));
        }
        break;
      case "table":
        for (const header of block.headers) {
          parts.push(inlinesToPlainText(header));
        }
        for (const row of block.rows) {
          for (const cell of row) {
            parts.push(inlinesToPlainText(cell));
          }
        }
        break;
      case "code":
        parts.push(block.code);
        break;
      case "blockquote":
        for (const line of block.quoteBlocks) {
          parts.push(inlinesToPlainText(line));
        }
        break;
      case "hr":
        break;
    }
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

interface RawSection {
  id: string;
  level: 2 | 3;
  title: string;
  lines: string[];
  children: RawSection[];
}

function finalizeSection(raw: RawSection): ManualSection {
  const blocks = parseMarkdownBlocks(raw.lines);
  const bodyPlainText = blocksToPlainText(blocks);
  const plainText = [raw.title, bodyPlainText].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();

  return {
    id: raw.id,
    level: raw.level,
    title: raw.title,
    rawMarkdown: raw.lines.join("\n").trim(),
    blocks,
    children: raw.children.map(finalizeSection),
    plainText,
  };
}

/**
 * Parses a GFM manual Markdown string into a structured `ManualDocument` tree,
 * extracting explicit `<a id="slug"></a>` anchors and preserving `rawMarkdown` slices
 * for downstream renderer compatibility.
 */
export function parseManualMarkdown(markdown: string): ManualDocument {
  const normalized = markdown.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");

  let title = "";
  let hasSeenH1 = false;
  let pendingAnchor: string | null = null;
  let blankLinesSinceAnchor = 0;
  let activeFenceLen: number | null = null;

  const introLines: string[] = [];
  const topSections: RawSection[] = [];
  let currentH2: RawSection | null = null;
  let currentTarget: "intro" | RawSection = "intro";

  const allAnchors: string[] = [];
  const usedAnchors = new Set<string>();
  let fallbackAnchorSeq = 0;

  const pushContentLine = (line: string): void => {
    if (currentTarget === "intro") {
      introLines.push(line);
    } else {
      currentTarget.lines.push(line);
    }
  };

  const allocateAnchor = (explicitAnchor: string | null, headingTitle: string): string => {
    let base: string;
    if (explicitAnchor !== null) {
      base = explicitAnchor;
    } else {
      const asciiSlug = headingTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
      if (asciiSlug.length > 0) {
        base = asciiSlug;
      } else {
        fallbackAnchorSeq += 1;
        base = `sec-${fallbackAnchorSeq}`;
      }
    }

    let candidate = base;
    let suffix = 2;
    while (usedAnchors.has(candidate)) {
      candidate = `${base}-${suffix}`;
      suffix += 1;
    }
    usedAnchors.add(candidate);
    allAnchors.push(candidate);
    return candidate;
  };

  for (const line of lines) {
    if (activeFenceLen !== null) {
      if (isFenceClose(line, activeFenceLen)) {
        activeFenceLen = null;
      }
      pushContentLine(line);
      continue;
    }

    const anchorMatch = line.match(EXPLICIT_ANCHOR_LINE_RE);
    if (anchorMatch) {
      pendingAnchor = anchorMatch[1];
      blankLinesSinceAnchor = 0;
      continue;
    }

    if (/^\s*$/.test(line)) {
      if (pendingAnchor !== null) {
        blankLinesSinceAnchor += 1;
        if (blankLinesSinceAnchor >= 2) {
          pendingAnchor = null;
        }
      }
      pushContentLine(line);
      continue;
    }

    const fenceOpen = parseFenceOpen(line);
    if (fenceOpen) {
      pendingAnchor = null;
      blankLinesSinceAnchor = 0;
      activeFenceLen = fenceOpen.fenceLen;
      pushContentLine(line);
      continue;
    }

    const h1Match = line.match(/^#\s+(.+?)\s*$/);
    if (h1Match && !hasSeenH1 && currentTarget === "intro") {
      hasSeenH1 = true;
      title = h1Match[1].replace(/\s+#+$/, "").trim();
      pendingAnchor = null;
      blankLinesSinceAnchor = 0;
      continue;
    }

    const sectionMatch = line.match(/^(#{2,3})\s+(.+?)\s*$/);
    if (sectionMatch) {
      const level = sectionMatch[1].length as 2 | 3;
      const headingTitle = sectionMatch[2].replace(/\s+#+$/, "").trim();
      const id = allocateAnchor(pendingAnchor, headingTitle);
      pendingAnchor = null;
      blankLinesSinceAnchor = 0;

      const section: RawSection = {
        id,
        level,
        title: headingTitle,
        lines: [],
        children: [],
      };
      if (level === 2) {
        topSections.push(section);
        currentH2 = section;
      } else if (currentH2) {
        currentH2.children.push(section);
      } else {
        topSections.push(section);
      }
      currentTarget = section;
      continue;
    }

    pendingAnchor = null;
    blankLinesSinceAnchor = 0;
    pushContentLine(line);
  }

  return {
    title: title || DEFAULT_MANUAL_TITLE,
    introRawMarkdown: introLines.join("\n").trim(),
    introBlocks: parseMarkdownBlocks(introLines),
    sections: topSections.map(finalizeSection),
    allAnchors,
  };
}

function buildSnippetWindow(source: string, matchIndex: number, matchLength: number): string {
  const start = Math.max(0, matchIndex - SNIPPET_BEFORE_CHARS);
  const end = Math.min(source.length, matchIndex + matchLength + SNIPPET_AFTER_CHARS);
  const prefix = start > 0 ? "..." : "";
  const suffix = end < source.length ? "..." : "";
  return `${prefix}${source.slice(start, end).trim()}${suffix}`;
}

function buildSearchSnippet(section: ManualSection, normalizedQuery: string): string {
  const bodyPlain = blocksToPlainText(section.blocks);
  const bodyIdx = bodyPlain.toLowerCase().indexOf(normalizedQuery);
  if (bodyIdx !== -1) {
    return buildSnippetWindow(bodyPlain, bodyIdx, normalizedQuery.length);
  }
  const fullIdx = section.plainText.toLowerCase().indexOf(normalizedQuery);
  if (fullIdx !== -1) {
    return buildSnippetWindow(section.plainText, fullIdx, normalizedQuery.length);
  }
  return section.title;
}

/**
 * Case-insensitively searches top-level (`##`) and child (`###`) sections in `ManualDocument`.
 */
export function searchManualDocument(doc: ManualDocument, query: string): ManualSearchMatch[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return [];
  }

  const matches: ManualSearchMatch[] = [];
  for (const section of doc.sections) {
    if (section.plainText.toLowerCase().includes(normalized)) {
      matches.push({
        sectionId: section.id,
        parentId: section.id,
        title: section.title,
        level: section.level,
        snippet: buildSearchSnippet(section, normalized),
      });
    }
    for (const child of section.children) {
      if (child.plainText.toLowerCase().includes(normalized)) {
        matches.push({
          sectionId: child.id,
          parentId: section.id,
          title: child.title,
          level: child.level,
          snippet: buildSearchSnippet(child, normalized),
        });
      }
    }
  }

  return matches;
}

/**
 * Safely resolves a URL hash fragment against `doc.allAnchors` and reports whether
 * an active search filter must be cleared before scrolling to the target section.
 */
export function resolveManualTargetAnchor(
  doc: ManualDocument,
  rawHash: string,
  hasActiveQuery: boolean,
): { anchorId: string | null; shouldClearSearch: boolean } {
  const stripped = rawHash.trim().replace(/^#/, "");
  if (!stripped) {
    return { anchorId: null, shouldClearSearch: false };
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(stripped);
  } catch {
    return { anchorId: null, shouldClearSearch: false };
  }

  if (!doc.allAnchors.includes(decoded)) {
    return { anchorId: null, shouldClearSearch: false };
  }

  return {
    anchorId: decoded,
    shouldClearSearch: hasActiveQuery,
  };
}
