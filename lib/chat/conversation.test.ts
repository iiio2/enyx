import { describe, expect, it } from "vitest";
import type { GenerationStats } from "../llm/types.ts";
import {
  buildChatRequest,
  chatReducer,
  createConversation,
  DEFAULT_TITLE,
  isPristine,
  retryableMessage,
  titleFrom,
  type ChatState,
  type Conversation,
  type UiMessage,
} from "./conversation.ts";
import { PROMPT_PRESETS } from "./prompts.ts";

const msg = (id: string, role: UiMessage["role"], content: string, status: UiMessage["status"] = "done"): UiMessage => ({
  id,
  role,
  content,
  createdAt: 0,
  status,
});

const stats: GenerationStats = {
  model: "llama3.2:3b",
  totalDurationNs: 1e9,
  loadDurationNs: 0,
  promptEvalCount: 10,
  promptEvalDurationNs: 1e8,
  evalCount: 20,
  evalDurationNs: 5e8,
  tokensPerSecond: 40,
  timeToFirstTokenMs: 120,
  wallTimeMs: 900,
  doneReason: "stop",
};

function stateWith(...conversations: Conversation[]): ChatState {
  return { conversations, activeId: conversations[0].id };
}

function withMessages(id: string, messages: UiMessage[], updatedAt = 0): Conversation {
  return { ...createConversation(id, 0), messages, updatedAt };
}

describe("createConversation / titleFrom", () => {
  it("starts empty with the default preset", () => {
    const c = createConversation("c1", 5);
    expect(c).toMatchObject({ id: "c1", title: DEFAULT_TITLE, createdAt: 5, messages: [], presetId: PROMPT_PRESETS[0].id });
    expect(c.systemPrompt).toBe(PROMPT_PRESETS[0].systemPrompt);
  });

  it("titles from the first message, collapsed and shortened", () => {
    expect(titleFrom("  hello\n\nthere  ")).toBe("hello there");
    expect(titleFrom("x".repeat(100))).toHaveLength(48);
    expect(titleFrom("x".repeat(100)).endsWith("…")).toBe(true);
    expect(titleFrom("   ")).toBe(DEFAULT_TITLE);
  });
});

describe("chatReducer", () => {
  it("new: activates a fresh conversation and drops other empty ones", () => {
    const empty = createConversation("empty", 0);
    const used = withMessages("used", [msg("u", "user", "hi")]);
    const next = chatReducer({ conversations: [empty, used], activeId: "empty" }, { type: "new", conversation: createConversation("fresh", 1) });
    expect(next.activeId).toBe("fresh");
    expect(next.conversations.map((c) => c.id)).toEqual(["fresh", "used"]);
    expect(next.conversations[0].messages).toEqual([]);
  });

  it("select: switches and removes the empty chat being left", () => {
    const empty = createConversation("empty", 0);
    const used = withMessages("used", [msg("u", "user", "hi")]);
    const next = chatReducer({ conversations: [empty, used], activeId: "empty" }, { type: "select", id: "used" });
    expect(next).toEqual({ conversations: [used], activeId: "used" });
    expect(chatReducer(next, { type: "select", id: "missing" })).toBe(next);
  });

  it("leaving a cleared chat or one with edited settings keeps it", () => {
    const used = withMessages("used", [msg("u", "user", "hi")], 5);
    const cleared = chatReducer(stateWith(used, withMessages("other", [msg("v", "user", "yo")])), { type: "clear", id: "used" });
    expect(chatReducer(cleared, { type: "select", id: "other" }).conversations.map((c) => c.id)).toEqual(["used", "other"]);

    const prompted = chatReducer(stateWith(createConversation("p", 0)), {
      type: "setSystemPrompt",
      id: "p",
      systemPrompt: "Answer like a pirate.",
      presetId: "custom",
    });
    const tuned = chatReducer(stateWith(createConversation("t", 0)), { type: "setOptions", id: "t", options: { temperature: 0.1 } });
    for (const s of [prompted, tuned]) {
      const next = chatReducer(s, { type: "new", conversation: createConversation("fresh", 1) });
      expect(next.conversations).toHaveLength(2);
    }
  });

  it("isPristine: only a never-used chat on default settings", () => {
    expect(isPristine(createConversation("c", 0))).toBe(true);
    expect(isPristine({ ...createConversation("c", 0), updatedAt: 1 })).toBe(false); // was used, then cleared
    expect(isPristine({ ...createConversation("c", 0), options: { maxTokens: 50 } })).toBe(false);
    expect(isPristine({ ...createConversation("c", 0), options: { temperature: undefined } })).toBe(true);
    expect(isPristine(createConversation("c", 0, PROMPT_PRESETS[1].id))).toBe(false);
  });

  it("send: appends the pair and titles the chat from the first message", () => {
    const s = stateWith(createConversation("c", 0));
    const next = chatReducer(s, { type: "send", id: "c", user: msg("u1", "user", "What is Rust?"), assistant: msg("a1", "assistant", "", "pending"), now: 9 });
    const c = next.conversations[0];
    expect(c.title).toBe("What is Rust?");
    expect(c.updatedAt).toBe(9);
    expect(c.messages.map((m) => m.id)).toEqual(["u1", "a1"]);
  });

  it("streams tokens, records start info, then finishes with stats", () => {
    let s = stateWith(withMessages("c", [msg("u1", "user", "hi"), msg("a1", "assistant", "", "pending")]));
    s = chatReducer(s, { type: "start", id: "c", messageId: "a1", model: "llama3.2:3b", trimmedCount: 2 });
    s = chatReducer(s, { type: "token", id: "c", messageId: "a1", text: "Hel" });
    s = chatReducer(s, { type: "token", id: "c", messageId: "a1", text: "lo" });
    expect(s.conversations[0].messages[1]).toMatchObject({ status: "streaming", content: "Hello", trimmedCount: 2 });
    s = chatReducer(s, { type: "done", id: "c", messageId: "a1", stats });
    expect(s.conversations[0].messages[1]).toMatchObject({ status: "done", content: "Hello", stats });
    // Late tokens after done are ignored.
    expect(chatReducer(s, { type: "token", id: "c", messageId: "a1", text: "!" })).toBe(s);
  });

  it("fail: keeps partial text as incomplete, empty reply as error, user stop as stopped", () => {
    const err = { code: "LLM_UNREACHABLE" as const, message: "down" };
    const partial = stateWith(withMessages("c", [msg("u", "user", "hi"), msg("a", "assistant", "Hal", "streaming")]));
    expect(chatReducer(partial, { type: "fail", id: "c", messageId: "a", error: err }).conversations[0].messages[1]).toMatchObject({
      status: "incomplete",
      content: "Hal",
      error: err,
    });
    const empty = stateWith(withMessages("c", [msg("u", "user", "hi"), msg("a", "assistant", "", "pending")]));
    expect(chatReducer(empty, { type: "fail", id: "c", messageId: "a", error: err }).conversations[0].messages[1].status).toBe("error");
    const stopped = chatReducer(partial, { type: "fail", id: "c", messageId: "a", error: null }).conversations[0].messages[1];
    expect(stopped).toMatchObject({ status: "stopped", content: "Hal" });
    expect(stopped.error).toBeUndefined();
  });

  it("events for a message that no longer exists (chat cleared) change nothing", () => {
    const s = stateWith(withMessages("c", []));
    expect(chatReducer(s, { type: "token", id: "c", messageId: "gone", text: "x" })).toBe(s);
    expect(chatReducer(s, { type: "fail", id: "c", messageId: "gone", error: null })).toBe(s);
  });

  it("only touches the conversation named in the action (isolation)", () => {
    const a = withMessages("a", [msg("u", "user", "A"), msg("x", "assistant", "", "pending")]);
    const b = withMessages("b", [msg("u", "user", "B"), msg("x", "assistant", "", "pending")]);
    const next = chatReducer({ conversations: [a, b], activeId: "b" }, { type: "token", id: "a", messageId: "x", text: "only-a" });
    expect(next.conversations[0].messages[1].content).toBe("only-a");
    expect(next.conversations[1]).toBe(b);
  });

  it("clear: wipes messages and resets the title, keeping the id and prompt", () => {
    const c = { ...withMessages("c", [msg("u", "user", "hi")]), title: "hi", systemPrompt: "custom" };
    const next = chatReducer(stateWith(c), { type: "clear", id: "c" }).conversations[0];
    expect(next).toMatchObject({ id: "c", messages: [], title: DEFAULT_TITLE, systemPrompt: "custom" });
  });

  it("delete: falls back to the most recent chat, or a fresh one when none is left", () => {
    const older = withMessages("older", [msg("u", "user", "1")], 1);
    const newer = withMessages("newer", [msg("u", "user", "2")], 2);
    const active = withMessages("active", [msg("u", "user", "3")], 3);
    const s = { conversations: [active, older, newer], activeId: "active" };
    expect(chatReducer(s, { type: "delete", id: "active", fallback: createConversation("f", 0) }).activeId).toBe("newer");
    const last = chatReducer(stateWith(active), { type: "delete", id: "active", fallback: createConversation("f", 0) });
    expect(last.activeId).toBe("f");
    expect(last.conversations).toHaveLength(1);
  });

  it("retry: replaces only the last finished assistant message", () => {
    const c = withMessages("c", [msg("u", "user", "hi"), { ...msg("a", "assistant", "", "error"), error: { code: "LLM_TIMEOUT", message: "t" } }]);
    const next = chatReducer(stateWith(c), { type: "retry", id: "c", replaceId: "a", assistant: msg("a2", "assistant", "", "pending") });
    expect(next.conversations[0].messages.map((m) => m.id)).toEqual(["u", "a2"]);
    const s = stateWith(c);
    expect(chatReducer(s, { type: "retry", id: "c", replaceId: "u", assistant: msg("x", "assistant", "", "pending") })).toBe(s);
  });
});

describe("buildChatRequest", () => {
  it("sends the conversation's own history, prompt and options, skipping empty assistant entries", () => {
    const conv = { ...createConversation("c", 0), systemPrompt: "Be brief.", options: { temperature: 0.2 } };
    const history = [
      msg("1", "user", "My name is Ada."),
      msg("2", "assistant", "Hi Ada!"),
      msg("3", "user", "fail me"),
      msg("4", "assistant", "", "error"),
      msg("5", "user", "What's my name?"),
    ];
    const { request, droppedCount } = buildChatRequest(conv, history, 100_000);
    expect(droppedCount).toBe(0);
    expect(request).toEqual({
      conversationId: "c",
      systemPrompt: "Be brief.",
      options: { temperature: 0.2 },
      messages: [
        { role: "user", content: "My name is Ada." },
        { role: "assistant", content: "Hi Ada!" },
        { role: "user", content: "fail me" },
        { role: "user", content: "What's my name?" },
      ],
    });
  });

  it("drops the oldest whole turns beyond the character bound", () => {
    const history = [msg("1", "user", "a".repeat(50)), msg("2", "assistant", "b".repeat(50)), msg("3", "user", "c".repeat(10)), msg("4", "assistant", "d"), msg("5", "user", "latest")];
    const { request, droppedCount } = buildChatRequest(createConversation("c", 0), history, 20);
    expect(droppedCount).toBe(2);
    expect(request.messages.map((m) => m.content)).toEqual(["c".repeat(10), "d", "latest"]);
  });
});

describe("retryableMessage", () => {
  it("offers retry for a failed, stopped or incomplete last reply only", () => {
    expect(retryableMessage(withMessages("c", [msg("u", "user", "hi"), msg("a", "assistant", "", "error")]))?.id).toBe("a");
    expect(retryableMessage(withMessages("c", [msg("u", "user", "hi"), msg("a", "assistant", "x", "incomplete")]))?.id).toBe("a");
    expect(retryableMessage(withMessages("c", [msg("u", "user", "hi"), msg("a", "assistant", "x", "done")]))).toBeNull();
    expect(retryableMessage(withMessages("c", [msg("u", "user", "hi"), msg("a", "assistant", "", "pending")]))).toBeNull();
    expect(retryableMessage(withMessages("c", []))).toBeNull();
  });
});
