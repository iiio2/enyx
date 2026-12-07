import { describe, expect, it } from "vitest";
import { chatReducer, createConversation, type ChatState, type Conversation, type UiMessage } from "./conversation.ts";
import { mergeConversations, syncState } from "./sync.ts";

const conv = (id: string, title = id, updatedAt = 1): Conversation => ({ ...createConversation(id, 0), title, updatedAt });
const ids = (list: readonly Conversation[]) => list.map((c) => `${c.id}:${c.title}`);
const fallback = () => createConversation("fallback", 0);
const m = (id: string, status: UiMessage["status"] = "done"): UiMessage => ({ id, role: id.startsWith("u") ? "user" : "assistant", content: id, createdAt: 0, status });
const withMsgs = (c: Conversation, ...messages: UiMessage[]): Conversation => ({ ...c, messages });

describe("mergeConversations", () => {
  const a = conv("a");
  const b = conv("b");
  const base = [a, b];

  it("keeps chats created on either side", () => {
    expect(ids(mergeConversations(base, [a, b, conv("mine")], [a, b, conv("theirs")]))).toEqual(["a:a", "b:b", "mine:mine", "theirs:theirs"]);
  });

  it("takes the other tab's edit when this tab didn't touch the chat, and keeps local edits", () => {
    const merged = mergeConversations(base, [{ ...a, title: "local" }, b], [a, { ...b, title: "remote" }]);
    expect(ids(merged)).toEqual(["a:local", "b:remote"]);
  });

  it("keeps the local version when both tabs changed the same chat", () => {
    expect(ids(mergeConversations(base, [{ ...a, title: "local" }, b], [{ ...a, title: "remote" }, b]))).toEqual(["a:local", "b:b"]);
  });

  it("applies deletions from either side, even over changes the other side made", () => {
    expect(ids(mergeConversations(base, [b], [a, b]))).toEqual(["b:b"]); // deleted here
    expect(ids(mergeConversations(base, [a, b], [b]))).toEqual(["b:b"]); // deleted there
    expect(ids(mergeConversations(base, [{ ...a, title: "edited" }, b], [b]))).toEqual(["b:b"]);
    expect(ids(mergeConversations(base, [b], [{ ...a, title: "edited" }, b]))).toEqual(["b:b"]);
  });

  it("a clear in another tab wins over a reply still generating here (no old history comes back)", () => {
    const old = withMsgs(a, m("u1"), m("a1"));
    const generating = withMsgs(a, m("u1"), m("a1"), m("u2"), m("a2", "pending"));
    const cleared = { ...old, messages: [], title: "New chat" };
    expect(mergeConversations([old], [generating], [cleared])).toEqual([cleared]); // sync and save alike
    // Cleared here, then a new turn here: the other tab's old-history edits don't undo it.
    const fresh = withMsgs(a, m("u9"));
    const remoteAdded = withMsgs(a, m("u1"), m("a1"), m("u3"));
    expect(mergeConversations([old], [fresh], [remoteAdded])).toEqual([fresh]);
    expect(mergeConversations([old], [remoteAdded], [fresh])).toEqual([fresh]);
  });

  it("other edits made on both sides keep the local version", () => {
    const old = withMsgs(a, m("u1"));
    const local = withMsgs(a, m("u1"), m("a1"));
    const remote = { ...old, title: "renamed" };
    expect(mergeConversations([old], [local], [remote])).toEqual([local]);
  });

  it("compares by content, not object identity (remote copies are freshly parsed)", () => {
    const parsed = JSON.parse(JSON.stringify(base)) as Conversation[];
    expect(mergeConversations(parsed, [a, { ...b, title: "local" }], parsed).map((c) => c.title)).toEqual(["a", "local"]);
  });
});

describe("syncState / sync action", () => {
  const a = conv("a", "a", 1);
  const b = conv("b", "b", 2);
  const local: ChatState = { conversations: [a, b], activeId: "a" };

  it("returns the same state object when the other tab changed nothing new", () => {
    const copy = JSON.parse(JSON.stringify([a, b])) as Conversation[];
    expect(syncState(local, [a, b], copy, fallback())).toBe(local);
    expect(chatReducer(local, { type: "sync", base: [a, b], remote: copy, fallback: fallback() })).toBe(local);
  });

  it("adopts the other tab's new chat without leaving the active one", () => {
    const next = syncState(local, [a, b], [a, b, conv("c", "c", 3)], fallback());
    expect(next.activeId).toBe("a");
    expect(next.conversations.map((c) => c.id)).toEqual(["a", "b", "c"]);
  });

  it("moves to the most recent chat when the active one was deleted elsewhere, or to a fresh one when none is left", () => {
    expect(syncState(local, [a, b], [b], fallback())).toEqual({ conversations: [b], activeId: "b" });
    expect(syncState(local, [a, b], [], fallback())).toEqual({ conversations: [fallback()], activeId: "fallback" });
  });

  it("drops a chat another tab deleted even while a reply is generating in it here", () => {
    const generating = withMsgs(a, m("u1"), m("p", "pending"));
    const next = syncState({ conversations: [generating, b], activeId: "a" }, [a, b], [b], fallback());
    expect(next).toEqual({ conversations: [b], activeId: "b" });
  });
});
