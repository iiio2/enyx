import { describe, expect, it } from "vitest";
import type { ChatMessage } from "../llm/types.ts";
import {
  buildContext,
  estimateMessageTokens,
  estimateTokens,
  groupTurns,
  limitHistoryForRequest,
  maxUsefulHistoryChars,
} from "./context.ts";
import { MEASURED_TOKEN_SAMPLES } from "./token-samples.fixture.ts";

const u = (content: string): ChatMessage => ({ role: "user", content });
const a = (content: string): ChatMessage => ({ role: "assistant", content });
/** A message that costs exactly `tokens` estimated tokens including overhead. */
const sized = (role: "user" | "assistant", tokens: number): ChatMessage => ({ role, content: "x".repeat((tokens - 4) * 4) });

describe("estimateTokens", () => {
  it("uses ~4 chars per token, rounding up", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("abcd")).toBe(1);
    expect(estimateTokens("abcde")).toBe(2);
    expect(estimateMessageTokens(sized("user", 10))).toBe(10);
  });

  it("weights digits, punctuation and non-ASCII scripts higher than English letters", () => {
    expect(estimateTokens("1234")).toBe(3);
    expect(estimateTokens("{};:")).toBe(3);
    expect(estimateTokens("привет")).toBe(3); // 2-byte chars
    expect(estimateTokens("中文")).toBe(3); // 3-byte chars
    expect(estimateTokens("👋")).toBe(3); // astral plane, counted once (not per UTF-16 unit)
  });

  it.each(MEASURED_TOKEN_SAMPLES.map((s) => [s.name, s] as const))(
    "never underestimates the real llama3.2 token count: %s",
    (_, sample) => {
      const est = estimateTokens(sample.text);
      expect(est).toBeGreaterThanOrEqual(sample.tokens);
      expect(est).toBeLessThanOrEqual(sample.tokens * 3); // conservative, but not absurdly so
    },
  );
});

describe("groupTurns", () => {
  it("pairs each user message with the replies that follow it", () => {
    expect(groupTurns([u("1"), a("1"), u("2"), a("2")])).toEqual([[u("1"), a("1")], [u("2"), a("2")]]);
  });
  it("handles a user message with no reply and a leading assistant message", () => {
    expect(groupTurns([a("hi"), u("1"), u("2"), a("2")])).toEqual([[a("hi")], [u("1")], [u("2"), a("2")]]);
  });
});

describe("buildContext", () => {
  it("keeps everything when it fits", () => {
    const msgs = [u("My name is Sam."), a("Hi Sam!"), u("What's my name?")];
    const r = buildContext({ systemPrompt: "Be nice.", messages: msgs, numCtx: 4096 });
    expect(r.messages).toEqual([{ role: "system", content: "Be nice." }, ...msgs]);
    expect(r.trimmedCount).toBe(0);
    expect(r.budgetTokens).toBe(3072);
    expect(r.overBudget).toBe(false);
  });

  it("drops the oldest whole turns first and never splits a pair", () => {
    // budget = 75% of 100 = 75. system 10 + latest 10 = 20; each turn costs 20 → 2 turns fit (60), a 3rd would be 80.
    const turns = [1, 2, 3].flatMap(() => [sized("user", 10), sized("assistant", 10)]);
    const latest = u("newest question");
    const r = buildContext({ systemPrompt: "x".repeat(24), messages: [...turns, latest], numCtx: 100 });
    expect(r.trimmedCount).toBe(2);
    expect(r.messages).toHaveLength(1 + 4 + 1);
    expect(r.messages[0].role).toBe("system");
    expect(r.messages[1].role).toBe("user");
    expect(r.messages.at(-1)).toEqual(latest);
    expect(r.estimatedTokens).toBeLessThanOrEqual(r.budgetTokens);
  });

  it("stops at the first turn that does not fit, keeping history contiguous", () => {
    const small = [sized("user", 5), sized("assistant", 5)];
    const huge = [sized("user", 60), sized("assistant", 60)];
    const r = buildContext({ systemPrompt: "", messages: [...small, ...huge, u("q")], numCtx: 100 });
    // The huge turn does not fit; the older small turn must not be kept alone.
    expect(r.trimmedCount).toBe(4);
    expect(r.messages).toEqual([{ role: "system", content: "" }, u("q")]);
  });

  it("always keeps the system prompt and latest message, flagging over-budget", () => {
    const r = buildContext({ systemPrompt: "s", messages: [u("hi"), a("yo"), sized("user", 200)], numCtx: 100 });
    expect(r.messages.map((m) => m.role)).toEqual(["system", "user"]);
    expect(r.trimmedCount).toBe(2);
    expect(r.overBudget).toBe(true);
  });
});

describe("limitHistoryForRequest", () => {
  it("bounds request size for very long conversations", () => {
    const long = Array.from({ length: 1000 }, (_, i) => [u(`question ${i} ` + "x".repeat(100)), a("answer " + "y".repeat(400))]).flat();
    const r = limitHistoryForRequest([...long, u("latest")], maxUsefulHistoryChars(4096));
    expect(r.messages.at(-1)).toEqual(u("latest"));
    expect(r.messages[0].role).toBe("user");
    expect(r.messages.reduce((n, m) => n + m.content.length, 0)).toBeLessThanOrEqual(maxUsefulHistoryChars(4096) + 6);
    expect(r.droppedCount + r.messages.length).toBe(long.length + 1);
  });

  it("never drops a turn the server-side budget could have kept", () => {
    const msgs = [u("a".repeat(2000)), a("b".repeat(2000)), u("c".repeat(4000)), a("d".repeat(4000)), u("q")];
    const limited = limitHistoryForRequest(msgs, maxUsefulHistoryChars(4096));
    const serverOnAll = buildContext({ systemPrompt: "", messages: msgs, numCtx: 4096 });
    const serverOnLimited = buildContext({ systemPrompt: "", messages: limited.messages, numCtx: 4096 });
    expect(serverOnLimited.messages).toEqual(serverOnAll.messages);
  });

  it("is a no-op for short conversations", () => {
    const msgs = [u("hi"), a("hello"), u("bye")];
    expect(limitHistoryForRequest(msgs, 12_288)).toEqual({ messages: msgs, droppedCount: 0 });
  });

  it("maxUsefulHistoryChars is budget / cheapest char weight", () => {
    expect(maxUsefulHistoryChars(4096)).toBe(12_288);
  });
});
