import { describe, expect, it } from "vitest";
import type { GenerationStats } from "../llm/types.ts";
import { ChatClientError, postChat } from "./api-client.ts";
import type { ChatRequest, ChatStreamEvent } from "./protocol.ts";

const request: ChatRequest = { conversationId: "c1", systemPrompt: "", messages: [{ role: "user", content: "hi" }], options: {} };

const stats: GenerationStats = {
  model: "m",
  totalDurationNs: 1,
  loadDurationNs: 0,
  promptEvalCount: 1,
  promptEvalDurationNs: 1,
  evalCount: 2,
  evalDurationNs: 1,
  tokensPerSecond: 2e9,
  timeToFirstTokenMs: 1,
  wallTimeMs: 2,
  doneReason: "stop",
};

const start: ChatStreamEvent = {
  type: "start",
  conversationId: "c1",
  model: "m",
  context: { trimmedCount: 0, estimatedPromptTokens: 5, budgetTokens: 3072, tokenScale: 1 },
};

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
}

const ndjson = (...events: unknown[]) => events.map((e) => JSON.stringify(e) + "\n").join("");
const okFetch = (body: string | ReadableStream<Uint8Array>): typeof fetch => async () =>
  new Response(typeof body === "string" ? streamOf([body]) : body, { status: 200, headers: { "Content-Type": "application/x-ndjson" } });

async function collect(gen: AsyncGenerator<ChatStreamEvent>) {
  const events: ChatStreamEvent[] = [];
  try {
    for await (const e of gen) events.push(e);
    return { events, error: null };
  } catch (e) {
    return { events, error: e as ChatClientError };
  }
}

describe("postChat", () => {
  it("posts the request as JSON and yields start, tokens and done", async () => {
    let sent: RequestInit | undefined;
    const fetchImpl: typeof fetch = async (_url, init) => {
      sent = init;
      return okFetch(ndjson(start, { type: "token", conversationId: "c1", text: "Hel" }, { type: "token", conversationId: "c1", text: "lo" }, { type: "done", conversationId: "c1", stats }))("");
    };
    const { events, error } = await collect(postChat(request, { fetchImpl }));
    expect(error).toBeNull();
    expect(events.map((e) => e.type)).toEqual(["start", "token", "token", "done"]);
    expect(sent?.method).toBe("POST");
    expect(JSON.parse(String(sent?.body))).toEqual(request);
  });

  it("handles events split across chunk boundaries", async () => {
    const text = ndjson(start, { type: "token", conversationId: "c1", text: "héllo" }, { type: "done", conversationId: "c1", stats });
    const bytes = new TextEncoder().encode(text);
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7));
        c.close();
      },
    });
    const { events } = await collect(postChat(request, { fetchImpl: okFetch(body) }));
    expect(events.find((e) => e.type === "token")).toMatchObject({ text: "héllo" });
  });

  it("drops events that belong to another conversation", async () => {
    const body = ndjson(start, { type: "token", conversationId: "other", text: "leak" }, { type: "token", conversationId: "c1", text: "ok" }, { type: "done", conversationId: "c1", stats });
    const { events } = await collect(postChat(request, { fetchImpl: okFetch(body) }));
    expect(events.filter((e) => e.type === "token").map((e) => (e as { text: string }).text)).toEqual(["ok"]);
  });

  it("throws the typed error from a non-2xx JSON body", async () => {
    const fetchImpl: typeof fetch = async () =>
      Response.json({ type: "error", code: "MODEL_NOT_FOUND", message: "Run: ollama pull x" }, { status: 503 });
    const { error } = await collect(postChat(request, { fetchImpl }));
    expect(error).toBeInstanceOf(ChatClientError);
    expect(error).toMatchObject({ code: "MODEL_NOT_FOUND", message: "Run: ollama pull x", status: 503 });
  });

  it("maps a non-JSON error page to LLM_ERROR", async () => {
    const fetchImpl: typeof fetch = async () => new Response("<html>bad gateway</html>", { status: 502 });
    const { error } = await collect(postChat(request, { fetchImpl }));
    expect(error).toMatchObject({ code: "LLM_ERROR", status: 502 });
  });

  it("maps a failed fetch to NETWORK_ERROR", async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new TypeError("Failed to fetch");
    };
    const { error } = await collect(postChat(request, { fetchImpl }));
    expect(error?.code).toBe("NETWORK_ERROR");
  });

  it("throws a mid-stream server error after the tokens already yielded", async () => {
    const body = ndjson(start, { type: "token", conversationId: "c1", text: "par" }, { type: "error", conversationId: "c1", code: "LLM_TIMEOUT", message: "too slow" });
    const { events, error } = await collect(postChat(request, { fetchImpl: okFetch(body) }));
    expect(events.map((e) => e.type)).toEqual(["start", "token"]);
    expect(error).toMatchObject({ code: "LLM_TIMEOUT", message: "too slow" });
  });

  it("treats a stream without done as incomplete", async () => {
    const { events, error } = await collect(postChat(request, { fetchImpl: okFetch(ndjson(start, { type: "token", conversationId: "c1", text: "x" })) }));
    expect(events).toHaveLength(2);
    expect(error?.code).toBe("INCOMPLETE_STREAM");
  });

  it("treats malformed lines and unknown event shapes as incomplete", async () => {
    const malformed = await collect(postChat(request, { fetchImpl: okFetch(ndjson(start) + "{oops\n") }));
    expect(malformed.error?.code).toBe("INCOMPLETE_STREAM");
    const unknown = await collect(postChat(request, { fetchImpl: okFetch(ndjson(start, { type: "token", conversationId: "c1" })) }));
    expect(unknown.error?.code).toBe("INCOMPLETE_STREAM");
  });

  it("reports a user abort as ABORTED, not as a failure", async () => {
    const controller = new AbortController();
    const fetchImpl: typeof fetch = async (_url, init) =>
      new Promise((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    const pending = collect(postChat(request, { fetchImpl, signal: controller.signal }));
    controller.abort();
    expect((await pending).error?.code).toBe("ABORTED");
  });
});
