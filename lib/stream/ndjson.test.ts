import { describe, expect, it, vi } from "vitest";
import { isChatStreamEvent } from "../chat/protocol.ts";
import { NdjsonParseError, readNdjson } from "./ndjson.ts";

function byteStream(parts: (string | Uint8Array)[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const p of parts) c.enqueue(typeof p === "string" ? enc.encode(p) : p);
      c.close();
    },
  });
}

async function all(src: ReadableStream<Uint8Array>): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const v of readNdjson(src)) out.push(v);
  return out;
}

describe("readNdjson", () => {
  it("parses lines split across chunk boundaries", async () => {
    expect(await all(byteStream(['{"a":', '1}\n{"b"', ":2}\n"]))).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("handles a final line without a trailing newline, CRLF and blank lines", async () => {
    expect(await all(byteStream(['{"a":1}\r\n\n', '{"b":2}']))).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("keeps multi-byte characters split across chunks intact", async () => {
    const bytes = new TextEncoder().encode('{"t":"héllo 👋"}\n');
    expect(await all(byteStream([bytes.slice(0, 8), bytes.slice(8)]))).toEqual([{ t: "héllo 👋" }]);
  });

  it("throws NdjsonParseError on a malformed line after yielding the good ones", async () => {
    const seen: unknown[] = [];
    await expect(async () => {
      for await (const v of readNdjson(byteStream(['{"ok":1}\n{oops\n']))) seen.push(v);
    }).rejects.toBeInstanceOf(NdjsonParseError);
    expect(seen).toEqual([{ ok: 1 }]);
  });
});

describe("readNdjson cancellation", () => {
  function trackedStream(parts: string[]) {
    const cancel = vi.fn();
    const enc = new TextEncoder();
    // Never closes on its own, like a server still generating.
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (const p of parts) c.enqueue(enc.encode(p));
      },
      cancel,
    });
    return { stream, cancel };
  }

  it("cancels the body when a malformed line stops parsing", async () => {
    const { stream, cancel } = trackedStream(['{"ok":1}\n', "{oops\n"]);
    await expect(async () => {
      for await (const v of readNdjson(stream)) void v;
    }).rejects.toBeInstanceOf(NdjsonParseError);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("cancels the body when the consumer breaks out early", async () => {
    const { stream, cancel } = trackedStream(['{"a":1}\n{"b":2}\n']);
    for await (const v of readNdjson(stream)) {
      void v;
      break;
    }
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("does not cancel a stream that ended normally", async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode('{"a":1}\n'));
        c.close();
      },
      cancel,
    });
    expect(await all(stream)).toEqual([{ a: 1 }]);
    expect(cancel).not.toHaveBeenCalled();
  });
});

const STATS = {
  model: "llama3.2:3b",
  totalDurationNs: 1,
  loadDurationNs: 1,
  promptEvalCount: 1,
  promptEvalDurationNs: 1,
  evalCount: 1,
  evalDurationNs: 1,
  tokensPerSecond: 1,
  timeToFirstTokenMs: null,
  wallTimeMs: 1,
  doneReason: "stop",
};
const CONTEXT = { trimmedCount: 0, estimatedPromptTokens: 10, budgetTokens: 3072, tokenScale: 1 };

describe("isChatStreamEvent", () => {
  it("accepts well-formed events", () => {
    expect(isChatStreamEvent({ type: "token", conversationId: "c", text: "hi" })).toBe(true);
    expect(isChatStreamEvent({ type: "error", conversationId: "c", code: "LLM_TIMEOUT", message: "x" })).toBe(true);
    expect(isChatStreamEvent({ type: "start", conversationId: "c", model: "m", context: CONTEXT })).toBe(true);
    expect(isChatStreamEvent({ type: "done", conversationId: "c", stats: STATS })).toBe(true);
  });

  it("rejects unknown types and missing top-level fields", () => {
    expect(isChatStreamEvent({ type: "token", text: "hi" })).toBe(false);
    expect(isChatStreamEvent({ type: "bogus", conversationId: "c" })).toBe(false);
    expect(isChatStreamEvent(null)).toBe(false);
  });

  it.each([
    ["done with empty stats", { type: "done", conversationId: "c", stats: {} }],
    ["done with a string count", { type: "done", conversationId: "c", stats: { ...STATS, evalCount: "42" } }],
    ["done with NaN tok/s", { type: "done", conversationId: "c", stats: { ...STATS, tokensPerSecond: NaN } }],
    ["start with empty context", { type: "start", conversationId: "c", model: "m", context: {} }],
    ["start with negative trimmedCount", { type: "start", conversationId: "c", model: "m", context: { ...CONTEXT, trimmedCount: -1 } }],
    ["error with an unknown code", { type: "error", conversationId: "c", code: "WHATEVER", message: "x" }],
  ])("rejects a malformed nested payload: %s", (_, ev) => {
    expect(isChatStreamEvent(ev)).toBe(false);
  });
});
