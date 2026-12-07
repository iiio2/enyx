/**
 * Browser side of POST /api/chat: sends a ChatRequest and yields the validated NDJSON events.
 * Every failure is thrown as a ChatClientError with a typed code, never a raw error.
 */
import { LLM_ERROR_CODES, type LlmErrorCode } from "../llm/types.ts";
import { readNdjson } from "../stream/ndjson.ts";
import { isChatStreamEvent, type ChatRequest, type ChatStreamEvent } from "./protocol.ts";

/** Server codes plus two that only the browser can observe. */
export type ClientErrorCode = LlmErrorCode | "NETWORK_ERROR" | "INCOMPLETE_STREAM";

export class ChatClientError extends Error {
  readonly code: ClientErrorCode;
  readonly status: number | null;

  constructor(code: ClientErrorCode, message: string, options?: { status?: number; cause?: unknown }) {
    super(message, { cause: options?.cause });
    this.name = "ChatClientError";
    this.code = code;
    this.status = options?.status ?? null;
  }
}

const SERVER_CODES: ReadonlySet<string> = new Set(LLM_ERROR_CODES);

function isServerCode(v: unknown): v is LlmErrorCode {
  return typeof v === "string" && SERVER_CODES.has(v);
}

async function errorFromResponse(res: Response): Promise<ChatClientError> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // Not JSON (e.g. a proxy error page): fall through to the generic message.
  }
  if (typeof body === "object" && body !== null) {
    const { code, message } = body as { code?: unknown; message?: unknown };
    if (isServerCode(code) && typeof message === "string") return new ChatClientError(code, message, { status: res.status });
  }
  return new ChatClientError("LLM_ERROR", `The server returned an unexpected error (HTTP ${res.status}).`, { status: res.status });
}

export interface PostChatOptions {
  signal?: AbortSignal;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
  endpoint?: string;
}

const aborted = (cause?: unknown) => new ChatClientError("ABORTED", "Generation stopped.", { cause });

/**
 * Yields `start`, `token` and `done` events for this conversation only (events carrying another
 * conversationId are dropped). A server `error` event is thrown as a ChatClientError, and a stream
 * that ends without `done` throws INCOMPLETE_STREAM so the caller can keep the partial text.
 */
export async function* postChat(request: ChatRequest, options: PostChatOptions = {}): AsyncGenerator<ChatStreamEvent, void, undefined> {
  const { signal, fetchImpl = fetch, endpoint = "/api/chat" } = options;

  let res: Response;
  try {
    res = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
      body: JSON.stringify(request),
      signal,
    });
  } catch (e) {
    if (signal?.aborted) throw aborted(e);
    throw new ChatClientError("NETWORK_ERROR", "Can't reach the Enyx server. Check that it is still running (pnpm dev or pnpm start).", { cause: e });
  }

  if (!res.ok) throw await errorFromResponse(res);
  if (!res.body) throw new ChatClientError("INCOMPLETE_STREAM", "The server sent an empty reply.", { status: res.status });

  try {
    for await (const raw of readNdjson(res.body)) {
      if (!isChatStreamEvent(raw)) {
        throw new ChatClientError("INCOMPLETE_STREAM", "The reply stream contained data the app could not read.");
      }
      if (raw.conversationId !== request.conversationId) continue;
      if (raw.type === "error") throw new ChatClientError(raw.code, raw.message);
      yield raw;
      if (raw.type === "done") return;
    }
  } catch (e) {
    if (signal?.aborted) throw aborted(e);
    if (e instanceof ChatClientError) throw e;
    throw new ChatClientError("INCOMPLETE_STREAM", "The connection dropped before the reply finished.", { cause: e });
  }
  if (signal?.aborted) throw aborted();
  throw new ChatClientError("INCOMPLETE_STREAM", "The reply ended before it was complete.");
}
