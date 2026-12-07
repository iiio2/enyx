/**
 * The only module that talks to the local inference server.
 * Generation goes through LangChain's ChatOllama; the health check uses Ollama's /api/tags directly.
 */
import { ChatOllama } from "@langchain/ollama";
import { AIMessage, HumanMessage, SystemMessage, type BaseMessage } from "@langchain/core/messages";
import type { LlmConfig } from "../config.ts";
import { LlmError, toLlmError } from "./errors.ts";
import type { ChatMessage, GenerationOptions, GenerationStats, HealthStatus, StreamEvent } from "./types.ts";

type Clock = () => number;

export interface StreamChatParams {
  config: LlmConfig;
  messages: ChatMessage[];
  options?: GenerationOptions;
  /** Aborted by the caller when the HTTP client disconnects or the user presses Stop. */
  signal?: AbortSignal;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
  now?: Clock;
}

/**
 * ChatOllama with `truncate: false`: when the prompt exceeds num_ctx, Ollama returns a 400 with the
 * exact token count instead of silently dropping the oldest messages (system prompt included).
 * LangChain has no option for this field; ollama-js forwards the request object as-is.
 */
class StrictChatOllama extends ChatOllama {
  override invocationParams(
    options?: Parameters<ChatOllama["invocationParams"]>[0],
  ): ReturnType<ChatOllama["invocationParams"]> & { truncate: false } {
    return { ...super.invocationParams(options), truncate: false };
  }
}

export function toLangChainMessages(messages: ChatMessage[]): BaseMessage[] {
  return messages.map((m) => {
    switch (m.role) {
      case "system":
        return new SystemMessage(m.content);
      case "user":
        return new HumanMessage(m.content);
      case "assistant":
        return new AIMessage(m.content);
    }
  });
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

export function statsFromMetadata(
  meta: Record<string, unknown>,
  fallbackModel: string,
  timing: { timeToFirstTokenMs: number | null; wallTimeMs: number },
): GenerationStats {
  const evalCount = num(meta.eval_count);
  const evalDurationNs = num(meta.eval_duration);
  return {
    model: typeof meta.model === "string" ? meta.model : fallbackModel,
    totalDurationNs: num(meta.total_duration),
    loadDurationNs: num(meta.load_duration),
    promptEvalCount: num(meta.prompt_eval_count),
    promptEvalDurationNs: num(meta.prompt_eval_duration),
    evalCount,
    evalDurationNs,
    tokensPerSecond: evalDurationNs > 0 ? evalCount / (evalDurationNs / 1e9) : 0,
    timeToFirstTokenMs: timing.timeToFirstTokenMs,
    wallTimeMs: timing.wallTimeMs,
    doneReason: typeof meta.done_reason === "string" ? meta.done_reason : null,
  };
}

/**
 * Stream a reply. Yields token events, then exactly one `done` event with server-reported stats.
 * Throws LlmError (never a raw error) on failure, including code "ABORTED" for a user stop.
 * Throws LLM_ERROR if the stream ends without the final metadata chunk (caller marks the reply incomplete).
 */
export async function* streamChat(params: StreamChatParams): AsyncGenerator<StreamEvent, void, undefined> {
  const { config, messages, options, signal } = params;
  const now = params.now ?? (() => performance.now());
  const baseFetch = params.fetchImpl ?? fetch;
  const timeout = AbortSignal.timeout(config.timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

  // Pass our signal into every HTTP request ChatOllama makes, so an abort also
  // interrupts a model that is still loading (before the first chunk arrives).
  const fetchWithSignal: typeof fetch = (input, init) =>
    baseFetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, combined]) : combined });

  // One instance per request: ChatOllama's abort() cancels every request on its client.
  const model = new StrictChatOllama({
    baseUrl: config.baseUrl,
    model: config.model,
    numCtx: config.numCtx,
    keepAlive: config.keepAlive,
    temperature: options?.temperature,
    numPredict: options?.maxTokens,
    fetch: fetchWithSignal,
  });

  const start = now();
  let firstTokenAt: number | null = null;
  let metadata: Record<string, unknown> | null = null;

  try {
    const stream = await model.stream(toLangChainMessages(messages), { signal: combined });
    for await (const chunk of stream) {
      const text = typeof chunk.content === "string" ? chunk.content : "";
      if (text) {
        firstTokenAt ??= now();
        yield { type: "token", text };
      }
      const meta = chunk.response_metadata as Record<string, unknown> | undefined;
      if (meta && meta.done === true) metadata = meta;
    }
  } catch (e) {
    throw toLlmError(e, {
      model: config.model,
      timeoutMs: config.timeoutMs,
      timedOut: timeout.aborted,
      userAborted: signal?.aborted ?? false,
    });
  }

  if (signal?.aborted) throw new LlmError("ABORTED", "Generation stopped.");
  if (timeout.aborted) throw toLlmError(null, { model: config.model, timeoutMs: config.timeoutMs, timedOut: true, userAborted: false });
  if (!metadata) throw new LlmError("LLM_ERROR", "The reply ended unexpectedly and may be incomplete.");

  const end = now();
  yield {
    type: "done",
    stats: statsFromMetadata(metadata, config.model, {
      timeToFirstTokenMs: firstTokenAt === null ? null : firstTokenAt - start,
      wallTimeMs: end - start,
    }),
  };
}

interface TagsResponse {
  models?: { name?: string; model?: string }[];
}

/** Is the server reachable, and is the configured model installed? Never throws. */
export async function checkHealth(config: LlmConfig, fetchImpl: typeof fetch = fetch): Promise<HealthStatus> {
  try {
    const res = await fetchImpl(`${config.baseUrl}/api/tags`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return { server: "down", model: config.model, modelInstalled: false, installedModels: [] };
    const body = (await res.json()) as TagsResponse;
    const installedModels = (body.models ?? [])
      .map((m) => m.name ?? m.model)
      .filter((n): n is string => typeof n === "string");
    const wanted = config.model.includes(":") ? config.model : `${config.model}:latest`;
    return { server: "up", model: config.model, modelInstalled: installedModels.includes(wanted), installedModels };
  } catch {
    return { server: "down", model: config.model, modelInstalled: false, installedModels: [] };
  }
}
