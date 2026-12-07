/**
 * Read and parse a JSON request body with a size limit, returning typed errors instead of the
 * framework's plain-text ones. Framework-free: takes any async iterable of byte chunks
 * (a Node IncomingMessage is one).
 */
import { LlmError } from "../llm/errors.ts";

export type BodyResult = { ok: true; value: unknown } | { ok: false; error: LlmError };

function formatBytes(n: number): string {
  return n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(n % (1024 * 1024) ? 1 : 0)} MB` : `${Math.round(n / 1024)} KB`;
}

export function tooLargeError(maxBytes: number): LlmError {
  return new LlmError("MESSAGE_TOO_LONG", `The request is larger than ${formatBytes(maxBytes)}. Start a new chat or send a shorter message.`);
}

export async function readJsonBody(source: AsyncIterable<Uint8Array | string>, maxBytes: number): Promise<BodyResult> {
  const chunks: Uint8Array[] = [];
  const encoder = new TextEncoder();
  let size = 0;
  let tooLarge = false;

  // Keep draining after the limit (without buffering): stopping early would destroy the
  // socket in Node and the client would never see the 413.
  for await (const raw of source) {
    const chunk = typeof raw === "string" ? encoder.encode(raw) : raw;
    size += chunk.byteLength;
    if (size > maxBytes) tooLarge = true;
    if (!tooLarge) chunks.push(chunk);
  }
  if (tooLarge) return { ok: false, error: tooLargeError(maxBytes) };

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, error: new LlmError("BAD_REQUEST", "The request body is not valid UTF-8.") };
  }
  if (text.trim() === "") return { ok: false, error: new LlmError("BAD_REQUEST", "The request body is empty.") };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, error: new LlmError("BAD_REQUEST", "The request body is not valid JSON.") };
  }
}
