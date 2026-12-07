import type { LlmErrorCode } from "./types.ts";

export const HTTP_STATUS: Record<LlmErrorCode, number> = {
  EMPTY_MESSAGE: 400,
  BAD_REQUEST: 400,
  MESSAGE_TOO_LONG: 413,
  LLM_UNREACHABLE: 503,
  MODEL_NOT_FOUND: 503,
  LLM_TIMEOUT: 504,
  ABORTED: 499,
  LLM_ERROR: 502,
};

export class LlmError extends Error {
  readonly code: LlmErrorCode;
  readonly status: number;

  constructor(code: LlmErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "LlmError";
    this.code = code;
    this.status = HTTP_STATUS[code];
  }
}

/**
 * The prompt did not fit the model's context window. Only raised because requests set
 * `truncate: false`; without it Ollama silently drops the oldest messages instead.
 * `promptTokens` is the server tokenizer's exact count, used to re-trim and retry.
 */
export class ContextOverflowError extends LlmError {
  readonly promptTokens: number;
  readonly contextTokens: number;

  constructor(promptTokens: number, contextTokens: number, options?: { cause?: unknown }) {
    super(
      "MESSAGE_TOO_LONG",
      `The conversation is ${promptTokens} tokens, more than the model's ${contextTokens}-token context window. Shorten the message or start a new chat.`,
      options,
    );
    this.name = "ContextOverflowError";
    this.promptTokens = promptTokens;
    this.contextTokens = contextTokens;
  }
}

/** Ollama: `request (2930 tokens) exceeds the available context size (256 tokens), try increasing it` */
const CONTEXT_OVERFLOW = /request \((\d+) tokens\) exceeds the available context size \((\d+) tokens\)/i;

function hasStatusCode(e: unknown): e is { status_code: number; message: string } {
  return typeof e === "object" && e !== null && typeof (e as { status_code?: unknown }).status_code === "number";
}

function causeCode(e: unknown): string | undefined {
  let cur: unknown = e;
  for (let i = 0; i < 5 && typeof cur === "object" && cur !== null; i++) {
    const code = (cur as { code?: unknown }).code;
    if (typeof code === "string") return code;
    cur = (cur as { cause?: unknown }).cause;
  }
  return undefined;
}

/**
 * Map anything thrown while talking to the inference server to a typed LlmError.
 * `timedOut` / `userAborted` come from the caller's own signals, which is the only
 * reliable way to tell a timeout from a user abort (both surface as AbortError).
 */
export function toLlmError(
  e: unknown,
  ctx: { model: string; timeoutMs: number; timedOut: boolean; userAborted: boolean },
): LlmError {
  if (e instanceof LlmError) return e;
  if (ctx.userAborted) return new LlmError("ABORTED", "Generation stopped.", { cause: e });
  if (ctx.timedOut) {
    return new LlmError("LLM_TIMEOUT", `The model took longer than ${Math.round(ctx.timeoutMs / 1000)} s and was stopped.`, {
      cause: e,
    });
  }
  if (hasStatusCode(e)) {
    const overflow = CONTEXT_OVERFLOW.exec(e.message);
    if (overflow) return new ContextOverflowError(Number(overflow[1]), Number(overflow[2]), { cause: e });
    if (e.status_code === 404 || /not found/i.test(e.message)) {
      return new LlmError("MODEL_NOT_FOUND", `Model "${ctx.model}" is not installed. Run: ollama pull ${ctx.model}`, { cause: e });
    }
    return new LlmError("LLM_ERROR", `The model server returned an error (${e.status_code}).`, { cause: e });
  }
  const code = causeCode(e);
  const msg = e instanceof Error ? e.message : String(e);
  if (code === "ECONNREFUSED" || code === "ENOTFOUND" || code === "EHOSTUNREACH" || /fetch failed/i.test(msg)) {
    return new LlmError("LLM_UNREACHABLE", "The model server is not running. Start it with: ollama serve", { cause: e });
  }
  return new LlmError("LLM_ERROR", "Something went wrong while generating a reply.", { cause: e });
}
