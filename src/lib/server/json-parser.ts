import { Stage1OutputSchema, Stage2OutputSchema, type Stage1Output, type Stage2Output } from "@/types/studio";

export class ParseModelOutputError extends Error {
  readonly code = "PARSE_ERROR";
  readonly rawContent: string;

  constructor(message: string, rawContent: string) {
    super(message);
    this.name = "ParseModelOutputError";
    this.rawContent = rawContent;
  }
}

function extractBalancedJsonObject(text: string): string | null {
  const start = text.indexOf("{");
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (!inString) {
      if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) {
          return text.slice(start, i + 1);
        }
      }
    }
  }
  return null;
}

function parseJsonObjectLenient(rawContent: string): Record<string, unknown> {
  const trimmed = rawContent.trim();
  if (!trimmed) {
    throw new ParseModelOutputError("模型返回内容为空，无法解析 JSON", rawContent);
  }

  const candidates: string[] = [trimmed];

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    candidates.push(fenceMatch[1].trim());
  }

  const balanced = extractBalancedJsonObject(trimmed);
  if (balanced) {
    candidates.push(balanced);
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // try next extraction candidate
    }
  }

  throw new ParseModelOutputError("模型输出未包含合法的 JSON 对象", rawContent);
}

function normalizeStringField(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeCardButtons(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === "string" ? item.trim() : String(item ?? "").trim()))
      .filter(Boolean);
  }
  if (typeof value === "string") {
    return value
      .split(/[,，、|]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

export function parseStage1Output(rawContent: string, reasoningContent?: string): Stage1Output {
  const obj = parseJsonObjectLenient(rawContent);
  const thinking =
    normalizeStringField(obj.thinking_process) ||
    normalizeStringField(reasoningContent);

  const candidate = {
    thinking_process: thinking,
    recommended_scene: normalizeStringField(obj.recommended_scene),
    recommended_domain: normalizeStringField(obj.recommended_domain),
  };

  const validated = Stage1OutputSchema.safeParse(candidate);
  if (!validated.success) {
    const issueMsg = validated.error.issues.map((i) => i.message).join("；");
    throw new ParseModelOutputError(`Stage 1 输出缺少必要字段：${issueMsg}`, rawContent);
  }
  return validated.data;
}

export function parseStage2Output(rawContent: string, reasoningContent?: string): Stage2Output {
  const obj = parseJsonObjectLenient(rawContent);
  const thinking =
    normalizeStringField(obj.thinking_process) ||
    normalizeStringField(reasoningContent);

  const candidate = {
    thinking_process: thinking,
    selected_tool: normalizeStringField(obj.selected_tool),
    card_title: normalizeStringField(obj.card_title),
    card_body: normalizeStringField(obj.card_body),
    card_buttons: normalizeCardButtons(obj.card_buttons),
    broadcast_text: normalizeStringField(obj.broadcast_text),
    urgency_level: normalizeStringField(obj.urgency_level),
    reminder_level: normalizeStringField(obj.reminder_level),
  };

  const validated = Stage2OutputSchema.safeParse(candidate);
  if (!validated.success) {
    const issueMsg = validated.error.issues.map((i) => i.message).join("；");
    throw new ParseModelOutputError(`Stage 2 输出缺少必要字段：${issueMsg}`, rawContent);
  }
  return validated.data;
}
