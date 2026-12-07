/** Request-body validation for POST /api/chat. Hand-written guards: no schema library needed for one shape. */
import { LlmError } from "../llm/errors.ts";
import type { ChatMessage, GenerationOptions } from "../llm/types.ts";
import { DEFAULT_SYSTEM_PROMPT } from "./prompts.ts";
import type { ChatRequest } from "./protocol.ts";

export const LIMITS = {
  conversationIdMax: 128,
  systemPromptMaxChars: 4000,
  temperatureMax: 2,
  maxTokensMax: 8192,
} as const;

const ID_PATTERN = /^[A-Za-z0-9_-]+$/;

export type ValidationResult = { ok: true; value: ChatRequest } | { ok: false; error: LlmError };

const bad = (message: string): ValidationResult => ({ ok: false, error: new LlmError("BAD_REQUEST", message) });

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function parseMessage(v: unknown): ChatMessage | null {
  if (!isRecord(v)) return null;
  if ((v.role !== "user" && v.role !== "assistant") || typeof v.content !== "string") return null;
  return { role: v.role, content: v.content };
}

function parseOptions(v: unknown): GenerationOptions | string {
  if (v === undefined || v === null) return {};
  if (!isRecord(v)) return "options must be an object";
  const out: GenerationOptions = {};
  if (v.temperature !== undefined) {
    const t = v.temperature;
    if (typeof t !== "number" || !Number.isFinite(t) || t < 0 || t > LIMITS.temperatureMax) {
      return `options.temperature must be a number between 0 and ${LIMITS.temperatureMax}`;
    }
    out.temperature = t;
  }
  if (v.maxTokens !== undefined) {
    const m = v.maxTokens;
    if (typeof m !== "number" || !Number.isInteger(m) || m < 1 || m > LIMITS.maxTokensMax) {
      return `options.maxTokens must be an integer between 1 and ${LIMITS.maxTokensMax}`;
    }
    out.maxTokens = m;
  }
  return out;
}

export function parseChatRequest(body: unknown, limits: { maxMessageChars: number }): ValidationResult {
  if (!isRecord(body)) return bad("Request body must be a JSON object.");

  const { conversationId, systemPrompt, messages, options } = body;
  if (typeof conversationId !== "string" || conversationId.length === 0 || conversationId.length > LIMITS.conversationIdMax || !ID_PATTERN.test(conversationId)) {
    return bad("conversationId must be a non-empty id of letters, digits, '-' or '_'.");
  }

  if (systemPrompt !== undefined && typeof systemPrompt !== "string") return bad("systemPrompt must be a string.");
  if (typeof systemPrompt === "string" && systemPrompt.length > LIMITS.systemPromptMaxChars) {
    return { ok: false, error: new LlmError("MESSAGE_TOO_LONG", `The system prompt is longer than ${LIMITS.systemPromptMaxChars} characters.`) };
  }

  if (!Array.isArray(messages) || messages.length === 0) return bad("messages must be a non-empty array.");
  const parsed: ChatMessage[] = [];
  for (const m of messages) {
    const pm = parseMessage(m);
    if (!pm) return bad("Each message needs role 'user' or 'assistant' and string content.");
    parsed.push(pm);
  }

  const latest = parsed[parsed.length - 1];
  if (latest.role !== "user") return bad("The last message must be from the user.");
  if (latest.content.trim().length === 0) {
    return { ok: false, error: new LlmError("EMPTY_MESSAGE", "Type a message before sending.") };
  }
  if (latest.content.length > limits.maxMessageChars) {
    return {
      ok: false,
      error: new LlmError(
        "MESSAGE_TOO_LONG",
        `Your message is ${latest.content.length.toLocaleString("en-US")} characters; the limit is ${limits.maxMessageChars.toLocaleString("en-US")}. Shorten it or split it into parts.`,
      ),
    };
  }

  const parsedOptions = parseOptions(options);
  if (typeof parsedOptions === "string") return bad(parsedOptions);

  // trim() only decides whether text is blank; what is forwarded is exactly what the user typed
  // (leading indentation matters for pasted code).
  const hasSystemPrompt = typeof systemPrompt === "string" && systemPrompt.trim().length > 0;
  return {
    ok: true,
    value: {
      conversationId,
      systemPrompt: hasSystemPrompt ? systemPrompt : DEFAULT_SYSTEM_PROMPT,
      // Drop empty history entries (e.g. an assistant reply that was stopped before any token).
      messages: [...parsed.slice(0, -1).filter((m) => m.content.trim().length > 0), latest],
      options: parsedOptions,
    },
  };
}
