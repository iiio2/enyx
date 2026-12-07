/** Turns a raw request body into exactly what is sent to the model. Pure: no I/O. */
import type { LlmConfig } from "../config.ts";
import { LlmError } from "../llm/errors.ts";
import type { ChatMessage } from "../llm/types.ts";
import { buildContext } from "./context.ts";
import type { ChatRequest, ContextInfo } from "./protocol.ts";
import { parseChatRequest } from "./validation.ts";

export interface ContextPlan {
  /** System prompt + trimmed history + latest user message. */
  modelMessages: ChatMessage[];
  context: ContextInfo;
}

export interface PreparedChat extends ContextPlan {
  request: ChatRequest;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: LlmError };

/** Fit a validated request into the context budget. `tokenScale` > 1 corrects an underestimate. */
export function planContext(request: ChatRequest, numCtx: number, tokenScale = 1): Result<ContextPlan> {
  const ctx = buildContext({ systemPrompt: request.systemPrompt, messages: request.messages, numCtx, tokenScale });
  if (ctx.overBudget) {
    return {
      ok: false,
      error: new LlmError(
        "MESSAGE_TOO_LONG",
        `This message plus the system prompt is about ${ctx.estimatedTokens} tokens, more than the ${ctx.budgetTokens}-token budget of the ${numCtx}-token context window. Shorten the message or the system prompt.`,
      ),
    };
  }
  return {
    ok: true,
    value: {
      modelMessages: ctx.messages,
      context: {
        trimmedCount: ctx.trimmedCount,
        estimatedPromptTokens: ctx.estimatedTokens,
        budgetTokens: ctx.budgetTokens,
        tokenScale,
      },
    },
  };
}

export function prepareChat(body: unknown, config: Pick<LlmConfig, "numCtx" | "maxMessageChars">): Result<PreparedChat> {
  const parsed = parseChatRequest(body, { maxMessageChars: config.maxMessageChars });
  if (!parsed.ok) return parsed;
  const plan = planContext(parsed.value, config.numCtx);
  if (!plan.ok) return plan;
  return { ok: true, value: { request: parsed.value, ...plan.value } };
}
