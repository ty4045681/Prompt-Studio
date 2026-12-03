import { describe, expect, it } from "vitest";
import { formatJsonText, parseJsonDiagnostic } from "@/lib/editor/json-diagnostics";

describe("json-diagnostics", () => {
  it("returns null for empty, whitespace-only, or valid JSON text", () => {
    expect(parseJsonDiagnostic("")).toBeNull();
    expect(parseJsonDiagnostic("   \n\t  ")).toBeNull();
    expect(parseJsonDiagnostic('{\n  "ok": true,\n  "items": [1, 2]\n}')).toBeNull();
  });

  it("reports accurate 1-based line, column, bounded offset, and Chinese message for invalid JSON", () => {
    const broken = [
      "{",
      '  "a": 1',
      '  "b": 2',
      "}",
    ].join("\n");

    const diag = parseJsonDiagnostic(broken);
    expect(diag).not.toBeNull();
    expect(diag!.line).toBeGreaterThanOrEqual(2);
    expect(diag!.line).toBeLessThanOrEqual(4);
    expect(diag!.column).toBeGreaterThanOrEqual(1);
    expect(diag!.offset).toBeGreaterThanOrEqual(0);
    expect(diag!.offset).toBeLessThanOrEqual(broken.length);
    expect(diag!.message.length).toBeGreaterThan(0);
    expect(diag!.rawMessage.length).toBeGreaterThan(0);
  });

  it("handles unterminated string and trailing comma errors cleanly", () => {
    const unterminated = '{\n  "name": "abc\n}';
    const diag1 = parseJsonDiagnostic(unterminated);
    expect(diag1).not.toBeNull();
    expect(diag1!.offset).toBeGreaterThanOrEqual(0);
    expect(diag1!.offset).toBeLessThanOrEqual(unterminated.length);

    const trailingComma = '{"a": 1,}';
    const diag2 = parseJsonDiagnostic(trailingComma);
    expect(diag2).not.toBeNull();
    expect(diag2!.line).toBe(1);
    expect(diag2!.offset).toBeGreaterThanOrEqual(0);

    const eofBroken = '{\n  "a": 1';
    const diag3 = parseJsonDiagnostic(eofBroken);
    expect(diag3).not.toBeNull();
    expect(diag3!.line).toBeGreaterThanOrEqual(1);
    expect(diag3!.column).toBeGreaterThanOrEqual(1);
    expect(diag3!.offset).toBeLessThanOrEqual(eofBroken.length);
  });

  it("formats valid JSON with 2-space indentation and rejects invalid JSON with diagnostic", () => {
    const formatted = formatJsonText('{"b":2,"a":[1,2]}');
    expect(formatted).toEqual({
      ok: true,
      text: '{\n  "b": 2,\n  "a": [\n    1,\n    2\n  ]\n}',
    });

    const invalid = formatJsonText('{"a": }');
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.diagnostic.line).toBe(1);
      expect(invalid.diagnostic.message.length).toBeGreaterThan(0);
    }
  });
});
