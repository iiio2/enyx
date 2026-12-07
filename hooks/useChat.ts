import { useEffect, useReducer, useRef, useState } from "react";
import { ChatClientError, postChat, type ClientErrorCode } from "@/lib/chat/api-client";
import { maxUsefulHistoryChars } from "@/lib/chat/context";
import {
  buildChatRequest,
  chatReducer,
  createConversation,
  isGenerating,
  retryableMessage,
  type ChatState,
  type Conversation,
  type MessageError,
  type UiMessage,
} from "@/lib/chat/conversation";
import { newId } from "@/lib/chat/ids";
import type { GenerationOptions } from "@/lib/llm/types";
import { loadState, parseStoredState, saveState, stateFromRead, STORAGE_KEY, type StorageLike } from "@/lib/chat/storage";

export interface ChatLimits {
  maxMessageChars: number;
  numCtx: number;
}

/** Errors that mean the model server state changed, so the status badge should re-check. */
const HEALTH_CODES: ReadonlySet<ClientErrorCode> = new Set(["LLM_UNREACHABLE", "MODEL_NOT_FOUND", "NETWORK_ERROR"]);

interface Inflight {
  controller: AbortController;
  conversationId: string;
  /** The assistant placeholder this request fills. */
  messageId: string;
}

function browserStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null; // access itself can throw when storage is blocked
  }
}

function freshState(): ChatState {
  const c = createConversation(newId(), Date.now());
  return { conversations: [c], activeId: c.id };
}

interface Initial {
  state: ChatState;
  /** The stored conversations this tab last read or wrote; saves and other tabs' changes merge against it. */
  base: Conversation[];
}

function readInitial(): Initial {
  const storage = browserStorage();
  const read = storage ? loadState(storage) : null;
  return { state: (read && stateFromRead(read)) ?? freshState(), base: read?.conversations ?? [] };
}

const UNAVAILABLE = "Chats can't be saved in this browser (storage is unavailable).";

function backupNotice(key: string): string {
  return `Some saved chats couldn't be read by this version. The original data was kept in browser storage under "${key}".`;
}

function placeholder(now: number): UiMessage {
  return { id: newId(), role: "assistant", content: "", createdAt: now, status: "pending" };
}

/**
 * All conversation state and the request lifecycle. Browser-only (reads localStorage on init).
 * One generation at a time: starting a chat, switching, clearing or deleting aborts the
 * in-flight request, and events from a superseded request are dropped.
 * Other tabs' saves are merged in (storage event), and saves merge with what they stored.
 */
export function useChat({ limits, onServerError }: { limits: ChatLimits; onServerError?: () => void }) {
  const [initial] = useState(readInitial);
  const [state, dispatch] = useReducer(chatReducer, initial.state);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);
  const inflight = useRef<Inflight | null>(null);
  const latest = useRef(state);
  const base = useRef(initial.base);

  const active = state.conversations.find((c) => c.id === state.activeId) ?? state.conversations[0];
  const generating = state.conversations.some((c) => c.messages.some(isGenerating));
  const busy = active.messages.some(isGenerating);

  // Persist after each change, but not per token while streaming: the finished reply is saved
  // once it is done, and pagehide flushes whatever is on screen if the tab closes mid-reply.
  useEffect(() => {
    latest.current = state;
    if (generating) return;
    const timer = window.setTimeout(() => {
      const storage = browserStorage();
      if (!storage) {
        setStorageError(UNAVAILABLE);
        return;
      }
      const previousBase = base.current;
      const result = saveState(storage, previousBase, state);
      if (!result.ok) {
        setStorageError(result.message);
        return;
      }
      base.current = result.stored;
      setStorageError(null);
      if (result.backupKey) setStorageNotice(backupNotice(result.backupKey));
      // Changes another tab stored that this tab hasn't seen yet (no-op when there are none).
      if (result.remote) {
        dispatch({ type: "sync", base: previousBase, remote: result.remote, fallback: createConversation(newId(), Date.now()) });
      }
    }, 200);
    return () => window.clearTimeout(timer);
  }, [state, generating]);

  // A reply whose placeholder is gone (another tab cleared or deleted the chat) can't land anywhere,
  // and its request must not outlive it.
  useEffect(() => {
    const current = inflight.current;
    if (!current) return;
    const conversation = state.conversations.find((c) => c.id === current.conversationId);
    if (conversation?.messages.some((m) => m.id === current.messageId)) return;
    inflight.current = null;
    current.controller.abort();
  }, [state]);

  useEffect(() => {
    const flush = () => {
      const storage = browserStorage();
      if (!storage) return;
      const result = saveState(storage, base.current, latest.current);
      if (result.ok) base.current = result.stored;
    };
    // Another tab saved: merge its changes in. Clearing storage elsewhere (newValue null) leaves this
    // tab's chats, which are saved again on the next change. Data from another app version is left to
    // saveState, which backs it up before writing.
    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY || e.newValue === null || e.storageArea !== browserStorage()) return;
      const read = parseStoredState(e.newValue);
      if (read.damaged || read.conversations === null) return;
      dispatch({ type: "sync", base: base.current, remote: read.conversations, fallback: createConversation(newId(), Date.now()) });
      base.current = read.conversations;
    };
    window.addEventListener("pagehide", flush);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("storage", onStorage);
      inflight.current?.controller.abort();
    };
  }, []);

  function abortInflight(conversationId?: string) {
    const current = inflight.current;
    if (!current || (conversationId !== undefined && current.conversationId !== conversationId)) return;
    inflight.current = null;
    current.controller.abort();
  }

  async function generate(conversation: Conversation, history: UiMessage[], messageId: string) {
    abortInflight();
    const ticket: Inflight = { controller: new AbortController(), conversationId: conversation.id, messageId };
    inflight.current = ticket;
    const id = conversation.id;
    const { request, droppedCount } = buildChatRequest(conversation, history, maxUsefulHistoryChars(limits.numCtx));

    let finished = false;
    let error: MessageError | null = null;
    try {
      for await (const event of postChat(request, { signal: ticket.controller.signal })) {
        // Superseded (stopped, switched chat, cleared): drop late events.
        if (inflight.current !== ticket || event.conversationId !== id) break;
        if (event.type === "start") {
          dispatch({ type: "start", id, messageId, model: event.model, trimmedCount: event.context.trimmedCount + droppedCount });
        } else if (event.type === "token") {
          dispatch({ type: "token", id, messageId, text: event.text });
        } else if (event.type === "done") {
          dispatch({ type: "done", id, messageId, stats: event.stats });
          finished = true;
        }
      }
    } catch (e) {
      const err = e instanceof ChatClientError ? e : new ChatClientError("LLM_ERROR", "Something went wrong while generating a reply.");
      if (err.code !== "ABORTED") {
        error = { code: err.code, message: err.message };
        if (HEALTH_CODES.has(err.code)) onServerError?.();
      }
    } finally {
      if (inflight.current === ticket) inflight.current = null;
    }
    if (!finished) dispatch({ type: "fail", id, messageId, error });
  }

  /** Returns false (and sends nothing) for an empty or too-long message, or while a reply is generating. */
  function send(text: string): boolean {
    if (busy || !text.trim() || text.length > limits.maxMessageChars) return false;
    const now = Date.now();
    const user: UiMessage = { id: newId(), role: "user", content: text, createdAt: now, status: "done" };
    const assistant = placeholder(now);
    dispatch({ type: "send", id: active.id, user, assistant, now });
    void generate(active, [...active.messages, user], assistant.id);
    return true;
  }

  function retry() {
    const target = retryableMessage(active);
    if (!target || busy) return;
    const assistant = placeholder(Date.now());
    dispatch({ type: "retry", id: active.id, replaceId: target.id, assistant });
    void generate(active, active.messages.slice(0, -1), assistant.id);
  }

  function stop() {
    abortInflight();
  }

  function newChat() {
    abortInflight();
    dispatch({ type: "new", conversation: createConversation(newId(), Date.now()) });
  }

  function select(id: string) {
    if (id === state.activeId) return;
    abortInflight();
    dispatch({ type: "select", id });
  }

  /** Takes the id the user confirmed for, not the active chat: another tab can change that meanwhile. */
  function clear(id: string) {
    abortInflight(id);
    dispatch({ type: "clear", id });
  }

  function remove(id: string) {
    abortInflight(id);
    dispatch({ type: "delete", id, fallback: createConversation(newId(), Date.now()) });
  }

  function setSystemPrompt(systemPrompt: string, presetId: string) {
    dispatch({ type: "setSystemPrompt", id: active.id, systemPrompt, presetId });
  }

  function setOptions(options: GenerationOptions) {
    dispatch({ type: "setOptions", id: active.id, options });
  }

  const conversations = state.conversations.slice().sort((a, b) => b.updatedAt - a.updatedAt);

  return {
    conversations,
    active,
    busy,
    canRetry: retryableMessage(active) !== null,
    storageError: storageError ?? storageNotice,
    send,
    retry,
    stop,
    newChat,
    select,
    clear,
    remove,
    setSystemPrompt,
    setOptions,
  };
}
