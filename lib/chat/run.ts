/**
 * Starts a generation for a prepared chat. If the server's tokenizer says the prompt does not fit
 * (ContextOverflowError, only possible because requests set `truncate: false`), the history is
 * re-trimmed using the server's exact count and the request is retried, so earlier turns are never
 * dropped silently and `context.trimmedCount` stays truthful.
 */
import type { LlmConfig } from "../config.ts";
import { streamChat, type StreamChatParams } from "../llm/client.ts";
import { ContextOverflowError, LlmError } from "../llm/errors.ts";
import type { StreamEvent } from "../llm/types.ts";
import type { ContextInfo } from "./protocol.ts";
import { planContext, type PreparedChat } from "./service.ts";

export interface OpenedChat {
  context: ContextInfo;
  /** First event, already received (so the caller can still pick an HTTP status before streaming). */
  first: IteratorResult<StreamEvent, void>;
  /** The rest of the stream. */
  events: AsyncGenerator<StreamEvent, void, undefined>;
}

export interface OpenChatParams {
  prepared: PreparedChat;
  config: LlmConfig;
  signal?: AbortSignal;
  /** Injectable for tests. */
  stream?: (params: StreamChatParams) => AsyncGenerator<StreamEvent, void, undefined>;
  maxAttempts?: number;
}

/** Extra headroom on top of the measured under-estimate, so one retry is normally enough. */
const RETRY_MARGIN = 1.1;

/** Throws LlmError. */
export async function openChatStream({
  prepared,
  config,
  signal,
  stream = streamChat,
  maxAttempts = 3,
}: OpenChatParams): Promise<OpenedChat> {
  let { modelMessages, context } = prepared;

  for (let attempt = 1; ; attempt++) {
    const events = stream({ config, messages: modelMessages, options: prepared.request.options, signal });
    try {
      return { context, first: await events.next(), events };
    } catch (e) {
      if (!(e instanceof ContextOverflowError) || attempt >= maxAttempts) {
        throw e instanceof LlmError ? e : new LlmError("LLM_ERROR", "Something went wrong while generating a reply.", { cause: e });
      }
      // The server counted more tokens than we estimated: scale our estimates by the real ratio.
      const ratio = e.promptTokens / Math.max(1, context.estimatedPromptTokens);
      const tokenScale = context.tokenScale * Math.max(ratio, 1) * RETRY_MARGIN;
      const plan = planContext(prepared.request, config.numCtx, tokenScale);
      if (!plan.ok) throw e; // even system prompt + latest message alone do not fit
      ({ modelMessages, context } = plan.value);
    }
  }
}
