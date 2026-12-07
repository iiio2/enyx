import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "../config.ts";
import type { StreamChatParams } from "../llm/client.ts";
import { ContextOverflowError, LlmError } from "../llm/errors.ts";
import type { ChatMessage, StreamEvent } from "../llm/types.ts";
import { openChatStream } from "./run.ts";
import { prepareChat } from "./service.ts";

const u = (content: string): ChatMessage => ({ role: "user", content });
const a = (content: string): ChatMessage => ({ role: "assistant", content });

/**
 * Fake model server: "real" tokens are 3x our estimate (like base64), and it rejects any prompt
 * over num_ctx the way Ollama does with truncate:false.
 */
function fakeServer(realTokensPerChar: number, numCtx: number) {
  const calls: ChatMessage[][] = [];
  const stream = vi.fn(async function* (p: StreamChatParams): AsyncGenerator<StreamEvent, void, undefined> {
    calls.push(p.messages);
    const real = Math.ceil(p.messages.reduce((n, m) => n + m.content.length * realTokensPerChar + 4, 0));
    if (real > numCtx) throw new ContextOverflowError(real, numCtx);
    yield { type: "token", text: "ok" };
  });
  return { stream, calls };
}

function prepared(messages: ChatMessage[], numCtx = 4096) {
  const r = prepareChat({ conversationId: "c", systemPrompt: "Be brief.", messages }, { numCtx, maxMessageChars: 8000 });
  if (!r.ok) throw r.error;
  return r.value;
}

describe("openChatStream", () => {
  it("passes straight through when the prompt fits", async () => {
    const { stream } = fakeServer(0.25, 4096);
    const opened = await openChatStream({ prepared: prepared([u("hi")]), config: DEFAULT_CONFIG, stream });
    expect(stream).toHaveBeenCalledOnce();
    expect(opened.first).toEqual({ done: false, value: { type: "token", text: "ok" } });
    expect(opened.context).toMatchObject({ trimmedCount: 0, tokenScale: 1 });
  });

  it("re-trims with the server's exact count after an overflow and reports what was dropped", async () => {
    // 0.75 real tokens/char vs our 0.25 estimate for plain letters: 3x under.
    const { stream, calls } = fakeServer(0.75, 4096);
    const history = [u("a".repeat(5000)), a("b".repeat(100)), u("c".repeat(1000)), a("d".repeat(100))];
    const p = prepared([...history, u("question")]);
    expect(p.context.trimmedCount).toBe(0); // the estimate alone thinks everything fits

    const opened = await openChatStream({ prepared: p, config: DEFAULT_CONFIG, stream });
    expect(stream).toHaveBeenCalledTimes(2);
    expect(opened.context.tokenScale).toBeGreaterThan(1);
    expect(opened.context.trimmedCount).toBe(2); // the 5000-char turn, dropped whole and reported
    expect(calls[1].map((m) => m.content[0])).toEqual(["B", "c", "d", "q"]);
  });

  it("gives up with MESSAGE_TOO_LONG when even the latest message cannot fit", async () => {
    const { stream } = fakeServer(5, 4096);
    const err = await openChatStream({ prepared: prepared([u("x".repeat(2000))]), config: DEFAULT_CONFIG, stream }).catch((e) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).code).toBe("MESSAGE_TOO_LONG");
  });

  it("does not retry other errors", async () => {
    const stream = vi.fn(async function* (): AsyncGenerator<StreamEvent, void, undefined> {
      yield* [];
      throw new LlmError("LLM_UNREACHABLE", "down");
    });
    const err = await openChatStream({ prepared: prepared([u("hi")]), config: DEFAULT_CONFIG, stream }).catch((e) => e);
    expect((err as LlmError).code).toBe("LLM_UNREACHABLE");
    expect(stream).toHaveBeenCalledOnce();
  });
});
