import { describe, expect, it } from "vitest";
import { DEFAULT_SYSTEM_PROMPT, PROMPT_PRESETS } from "./prompts.ts";
import { prepareChat } from "./service.ts";
import { parseChatRequest } from "./validation.ts";

const limits = { maxMessageChars: 100 };
const base = { conversationId: "c-1", systemPrompt: "Be brief.", messages: [{ role: "user", content: "Hi" }], options: {} };

function codeOf(body: unknown) {
  const r = parseChatRequest(body, limits);
  return r.ok ? "OK" : r.error.code;
}

describe("parseChatRequest", () => {
  it("accepts a valid request", () => {
    const r = parseChatRequest(base, limits);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toEqual({ ...base, messages: [{ role: "user", content: "Hi" }] });
  });

  it.each([
    ["empty", ""],
    ["whitespace", "   \n\t "],
  ])("rejects an %s message with EMPTY_MESSAGE (400)", (_, content) => {
    const r = parseChatRequest({ ...base, messages: [{ role: "user", content }] }, limits);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("EMPTY_MESSAGE");
      expect(r.error.status).toBe(400);
    }
  });

  it("rejects an over-long message with MESSAGE_TOO_LONG (413)", () => {
    const r = parseChatRequest({ ...base, messages: [{ role: "user", content: "x".repeat(101) }] }, limits);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("MESSAGE_TOO_LONG");
      expect(r.error.status).toBe(413);
      expect(r.error.message).toContain("101");
    }
  });

  it.each([
    ["non-object body", "hello"],
    ["missing conversationId", { ...base, conversationId: undefined }],
    ["bad conversationId chars", { ...base, conversationId: "../etc" }],
    ["no messages", { ...base, messages: [] }],
    ["system role in messages", { ...base, messages: [{ role: "system", content: "x" }, { role: "user", content: "Hi" }] }],
    ["last message from assistant", { ...base, messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }] }],
    ["non-string content", { ...base, messages: [{ role: "user", content: 42 }] }],
    ["temperature out of range", { ...base, options: { temperature: 5 } }],
    ["fractional maxTokens", { ...base, options: { maxTokens: 1.5 } }],
  ])("rejects %s with BAD_REQUEST", (_, body) => {
    expect(codeOf(body)).toBe("BAD_REQUEST");
  });

  it("accepts very long histories (trimming is buildContext's job, not a hard cap)", () => {
    const history = Array.from({ length: 600 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `m${i}` }));
    expect(codeOf({ ...base, messages: [...history, { role: "user", content: "latest" }] })).toBe("OK");
  });

  it("forwards the message exactly as typed (indentation of pasted code survives)", () => {
    const code = "    def f():\n        return 1\n";
    const r = parseChatRequest({ ...base, systemPrompt: "  Be brief.\n", messages: [{ role: "user", content: code }] }, limits);
    expect(r.ok && r.value.messages.at(-1)?.content).toBe(code);
    expect(r.ok && r.value.systemPrompt).toBe("  Be brief.\n");
  });

  it("falls back to the default system prompt when it is blank", () => {
    const r = parseChatRequest({ ...base, systemPrompt: "  " }, limits);
    expect(r.ok && r.value.systemPrompt).toBe(DEFAULT_SYSTEM_PROMPT);
  });

  it("drops empty history entries (e.g. a stopped reply with no tokens)", () => {
    const r = parseChatRequest(
      { ...base, messages: [{ role: "user", content: "a" }, { role: "assistant", content: "" }, { role: "user", content: " b " }] },
      limits,
    );
    expect(r.ok && r.value.messages).toEqual([{ role: "user", content: "a" }, { role: "user", content: " b " }]);
  });
});

describe("prepareChat", () => {
  it("builds system + history + latest and reports context info", () => {
    const r = prepareChat(
      { ...base, messages: [{ role: "user", content: "I'm Sam" }, { role: "assistant", content: "Hi Sam" }, { role: "user", content: "Name?" }] },
      { numCtx: 4096, maxMessageChars: 100 },
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.modelMessages.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
      expect(r.value.context).toMatchObject({ trimmedCount: 0, tokenScale: 1 });
    }
  });

  it("returns MESSAGE_TOO_LONG when system prompt + message exceed the budget", () => {
    const r = prepareChat({ ...base, messages: [{ role: "user", content: "x".repeat(400) }] }, { numCtx: 100, maxMessageChars: 1000 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("MESSAGE_TOO_LONG");
  });
});

describe("prompt presets", () => {
  it("has at least 3 presets with unique ids", () => {
    expect(PROMPT_PRESETS.length).toBeGreaterThanOrEqual(3);
    expect(new Set(PROMPT_PRESETS.map((p) => p.id)).size).toBe(PROMPT_PRESETS.length);
  });
});
