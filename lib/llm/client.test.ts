import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG, loadConfig } from "../config.ts";
import { checkHealth, statsFromMetadata, streamChat } from "./client.ts";
import { ContextOverflowError, LlmError } from "./errors.ts";
import type { StreamEvent } from "./types.ts";

const config = { ...DEFAULT_CONFIG, timeoutMs: 5_000 };

function ndjsonResponse(lines: object[]): Response {
  const body = lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
  return new Response(body, { status: 200, headers: { "Content-Type": "application/x-ndjson" } });
}

async function collect(gen: AsyncGenerator<StreamEvent>): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}

async function catchLlmError(p: Promise<unknown>): Promise<LlmError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(LlmError);
    return e as LlmError;
  }
  throw new Error("expected an LlmError");
}

const DONE = {
  model: "llama3.2:3b",
  message: { role: "assistant", content: "" },
  done: true,
  done_reason: "stop",
  total_duration: 2_000_000_000,
  load_duration: 100_000_000,
  prompt_eval_count: 20,
  prompt_eval_duration: 200_000_000,
  eval_count: 50,
  eval_duration: 1_000_000_000,
};

describe("loadConfig", () => {
  it("uses defaults and ignores invalid numbers", () => {
    expect(loadConfig({ LLM_NUM_CTX: "abc", LLM_TIMEOUT_MS: "-1" })).toEqual(DEFAULT_CONFIG);
  });
  it("reads overrides and strips a trailing slash", () => {
    const c = loadConfig({ LLM_BASE_URL: "http://localhost:1234/", LLM_MODEL: "qwen2.5:3b", LLM_NUM_CTX: "2048" });
    expect(c).toMatchObject({ baseUrl: "http://localhost:1234", model: "qwen2.5:3b", numCtx: 2048 });
  });
});

describe("statsFromMetadata", () => {
  it("computes tokens/s from nanosecond durations", () => {
    const s = statsFromMetadata(DONE, "x", { timeToFirstTokenMs: 120, wallTimeMs: 2100 });
    expect(s.tokensPerSecond).toBe(50);
    expect(s.evalCount).toBe(50);
    expect(s.model).toBe("llama3.2:3b");
  });
  it("reports 0 tok/s when eval_duration is missing", () => {
    expect(statsFromMetadata({}, "m", { timeToFirstTokenMs: null, wallTimeMs: 1 }).tokensPerSecond).toBe(0);
  });
});

describe("streamChat", () => {
  it("yields tokens then a done event with server stats", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      ndjsonResponse([
        { model: "llama3.2:3b", message: { role: "assistant", content: "Hel" }, done: false },
        { model: "llama3.2:3b", message: { role: "assistant", content: "lo" }, done: false },
        DONE,
      ]),
    );
    const events = await collect(streamChat({ config, messages: [{ role: "user", content: "hi" }], fetchImpl }));
    const text = events.flatMap((e) => (e.type === "token" ? [e.text] : [])).join("");
    expect(text).toBe("Hello");
    const done = events.at(-1);
    expect(done?.type).toBe("done");
    if (done?.type === "done") expect(done.stats.tokensPerSecond).toBe(50);

    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toBe("http://127.0.0.1:11434/api/chat");
    const sent = JSON.parse(String(init?.body));
    expect(sent.model).toBe("llama3.2:3b");
    expect(sent.options.num_ctx).toBe(4096);
    expect(sent.messages).toEqual([{ role: "user", content: "hi" }]);
    expect(sent.truncate).toBe(false);
  });

  it("maps a refused connection to LLM_UNREACHABLE", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed", { cause: Object.assign(new Error("connect"), { code: "ECONNREFUSED" }) });
    });
    const err = await catchLlmError(collect(streamChat({ config, messages: [{ role: "user", content: "hi" }], fetchImpl })));
    expect(err.code).toBe("LLM_UNREACHABLE");
    expect(err.status).toBe(503);
  });

  it("maps a 404 from the server to MODEL_NOT_FOUND", async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ error: "model 'nope' not found" }), { status: 404 }),
    );
    const err = await catchLlmError(
      collect(streamChat({ config: { ...config, model: "nope" }, messages: [{ role: "user", content: "hi" }], fetchImpl })),
    );
    expect(err.code).toBe("MODEL_NOT_FOUND");
    expect(err.message).toContain("ollama pull nope");
  });

  it("maps Ollama's context-overflow 400 to ContextOverflowError with the exact token count", async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ error: "request (2930 tokens) exceeds the available context size (4096 tokens), try increasing it" }), {
          status: 400,
        }),
    );
    const err = await catchLlmError(collect(streamChat({ config, messages: [{ role: "user", content: "hi" }], fetchImpl })));
    expect(err).toBeInstanceOf(ContextOverflowError);
    expect(err.code).toBe("MESSAGE_TOO_LONG");
    expect((err as ContextOverflowError).promptTokens).toBe(2930);
  });

  it("flags a stream that ends without the final done chunk", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      ndjsonResponse([{ model: "llama3.2:3b", message: { role: "assistant", content: "partial" }, done: false }]),
    );
    const err = await catchLlmError(collect(streamChat({ config, messages: [{ role: "user", content: "hi" }], fetchImpl })));
    expect(err.code).toBe("LLM_ERROR");
  });

  it("reports a user abort as ABORTED, not as a failure", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = vi.fn<typeof fetch>(async (_u, init) => {
      init?.signal?.throwIfAborted();
      return ndjsonResponse([DONE]);
    });
    const err = await catchLlmError(
      collect(streamChat({ config, messages: [{ role: "user", content: "hi" }], fetchImpl, signal: controller.signal })),
    );
    expect(err.code).toBe("ABORTED");
  });
});

describe("checkHealth", () => {
  it("reports up + installed", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ models: [{ name: "llama3.2:3b" }] }));
    expect(await checkHealth(config, fetchImpl)).toMatchObject({ server: "up", modelInstalled: true });
  });
  it("reports up + missing model", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ models: [{ name: "qwen2.5:3b" }] }));
    expect(await checkHealth(config, fetchImpl)).toMatchObject({ server: "up", modelInstalled: false });
  });
  it("reports down when the server is unreachable", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await checkHealth(config, fetchImpl)).toMatchObject({ server: "down", modelInstalled: false });
  });
});
