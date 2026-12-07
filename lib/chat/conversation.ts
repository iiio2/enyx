/**
 * Client-side conversation state: types, a pure reducer and request building.
 * Ids and timestamps arrive in actions so the reducer stays pure and testable.
 */
import type { GenerationOptions, GenerationStats } from "../llm/types.ts";
import type { ClientErrorCode } from "./api-client.ts";
import { limitHistoryForRequest } from "./context.ts";
import { DEFAULT_PRESET_ID, getPreset } from "./prompts.ts";
import type { ChatRequest } from "./protocol.ts";
import { syncState } from "./sync.ts";

export interface MessageError {
  code: ClientErrorCode;
  message: string;
}

/**
 * pending: sent, no token yet · streaming: tokens arriving · done: finished normally ·
 * stopped: the user stopped it · incomplete: broke partway (partial text kept) · error: failed with no text.
 */
export type MessageStatus = "pending" | "streaming" | "done" | "stopped" | "incomplete" | "error";

export interface UiMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: number;
  status: MessageStatus;
  model?: string;
  stats?: GenerationStats;
  /** Earlier messages that were not sent to the model for this reply (context budget). */
  trimmedCount?: number;
  error?: MessageError;
}

export const CUSTOM_PRESET_ID = "custom";

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  systemPrompt: string;
  /** A preset id from prompts.ts, or CUSTOM_PRESET_ID once the prompt was edited. */
  presetId: string;
  options: GenerationOptions;
  messages: UiMessage[];
}

export interface ChatState {
  conversations: Conversation[];
  activeId: string;
}

export const DEFAULT_TITLE = "New chat";
const TITLE_MAX = 48;

export function isGenerating(m: UiMessage): boolean {
  return m.status === "pending" || m.status === "streaming";
}

export function createConversation(id: string, now: number, presetId = DEFAULT_PRESET_ID): Conversation {
  const preset = getPreset(presetId) ?? getPreset(DEFAULT_PRESET_ID);
  return {
    id,
    title: DEFAULT_TITLE,
    createdAt: now,
    updatedAt: now,
    systemPrompt: preset?.systemPrompt ?? "",
    presetId: preset?.id ?? CUSTOM_PRESET_ID,
    options: {},
    messages: [],
  };
}

/**
 * A chat that was never used: no messages, nothing ever sent (a cleared chat was) and the default
 * prompt and options. Only these are dropped when left, and they are not persisted.
 */
export function isPristine(c: Conversation): boolean {
  return (
    c.messages.length === 0 &&
    c.updatedAt === c.createdAt &&
    c.presetId === DEFAULT_PRESET_ID &&
    c.systemPrompt === getPreset(DEFAULT_PRESET_ID)?.systemPrompt &&
    Object.values(c.options).every((v) => v === undefined)
  );
}

export function titleFrom(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return DEFAULT_TITLE;
  return flat.length > TITLE_MAX ? flat.slice(0, TITLE_MAX - 1).trimEnd() + "…" : flat;
}

export type ChatAction =
  | { type: "new"; conversation: Conversation }
  | { type: "select"; id: string }
  | { type: "delete"; id: string; fallback: Conversation }
  | { type: "clear"; id: string }
  | { type: "setSystemPrompt"; id: string; systemPrompt: string; presetId: string }
  | { type: "setOptions"; id: string; options: GenerationOptions }
  | { type: "send"; id: string; user: UiMessage; assistant: UiMessage; now: number }
  | { type: "retry"; id: string; replaceId: string; assistant: UiMessage }
  | { type: "start"; id: string; messageId: string; model: string; trimmedCount: number }
  | { type: "token"; id: string; messageId: string; text: string }
  | { type: "done"; id: string; messageId: string; stats: GenerationStats }
  /** error null = stopped by the user (or by switching chats): not an error. */
  | { type: "fail"; id: string; messageId: string; error: MessageError | null }
  /** Another tab saved `remote`; `base` is what this tab last read or wrote (see sync.ts). */
  | { type: "sync"; base: readonly Conversation[]; remote: readonly Conversation[]; fallback: Conversation };

function updateConversation(state: ChatState, id: string, fn: (c: Conversation) => Conversation): ChatState {
  let changed = false;
  const conversations = state.conversations.map((c) => {
    if (c.id !== id) return c;
    const next = fn(c);
    if (next !== c) changed = true;
    return next;
  });
  return changed ? { ...state, conversations } : state;
}

function updateMessage(state: ChatState, id: string, messageId: string, fn: (m: UiMessage) => UiMessage): ChatState {
  return updateConversation(state, id, (c) => {
    const i = c.messages.findIndex((m) => m.id === messageId);
    if (i === -1) return c;
    const next = fn(c.messages[i]);
    if (next === c.messages[i]) return c;
    const messages = c.messages.slice();
    messages[i] = next;
    return { ...c, messages };
  });
}

/** Leaving an unused chat removes it, so "New chat" clicks don't pile up blank entries. */
function dropPristineExcept(conversations: Conversation[], keepId: string): Conversation[] {
  return conversations.filter((c) => c.id === keepId || !isPristine(c));
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "new":
      return {
        conversations: [action.conversation, ...dropPristineExcept(state.conversations, action.conversation.id)],
        activeId: action.conversation.id,
      };

    case "select":
      if (action.id === state.activeId || !state.conversations.some((c) => c.id === action.id)) return state;
      return { conversations: dropPristineExcept(state.conversations, action.id), activeId: action.id };

    case "delete": {
      const rest = state.conversations.filter((c) => c.id !== action.id);
      if (rest.length === state.conversations.length) return state;
      if (rest.length === 0) return { conversations: [action.fallback], activeId: action.fallback.id };
      if (action.id !== state.activeId) return { ...state, conversations: rest };
      const next = rest.reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a));
      return { conversations: rest, activeId: next.id };
    }

    case "clear":
      return updateConversation(state, action.id, (c) => (c.messages.length === 0 ? c : { ...c, messages: [], title: DEFAULT_TITLE }));

    case "setSystemPrompt":
      return updateConversation(state, action.id, (c) => ({ ...c, systemPrompt: action.systemPrompt, presetId: action.presetId }));

    case "setOptions":
      return updateConversation(state, action.id, (c) => ({ ...c, options: action.options }));

    case "send":
      return updateConversation(state, action.id, (c) => ({
        ...c,
        title: c.messages.length === 0 ? titleFrom(action.user.content) : c.title,
        updatedAt: action.now,
        messages: [...c.messages, action.user, action.assistant],
      }));

    case "retry":
      return updateConversation(state, action.id, (c) => {
        const last = c.messages.at(-1);
        if (!last || last.id !== action.replaceId || last.role !== "assistant" || isGenerating(last)) return c;
        return { ...c, messages: [...c.messages.slice(0, -1), action.assistant] };
      });

    case "start":
      return updateMessage(state, action.id, action.messageId, (m) => ({ ...m, model: action.model, trimmedCount: action.trimmedCount }));

    case "token":
      return updateMessage(state, action.id, action.messageId, (m) =>
        isGenerating(m) ? { ...m, status: "streaming", content: m.content + action.text } : m,
      );

    case "done":
      return updateMessage(state, action.id, action.messageId, (m) =>
        isGenerating(m) ? { ...m, status: "done", stats: action.stats, model: action.stats.model } : m,
      );

    case "fail":
      return updateMessage(state, action.id, action.messageId, (m) => {
        if (!isGenerating(m)) return m;
        if (!action.error) return { ...m, status: "stopped" };
        return { ...m, status: m.content ? "incomplete" : "error", error: action.error };
      });

    case "sync":
      return syncState(state, action.base, action.remote, action.fallback);
  }
}

/**
 * The request body for a reply to the last user message in `history`. Assistant entries with no
 * text (failed or stopped before the first token) are left out; the oldest turns beyond
 * `maxHistoryChars` are dropped here and counted in `droppedCount` (the server trims the rest).
 */
export function buildChatRequest(
  conversation: Pick<Conversation, "id" | "systemPrompt" | "options">,
  history: readonly UiMessage[],
  maxHistoryChars: number,
): { request: ChatRequest; droppedCount: number } {
  const messages = history
    .filter((m) => m.role === "user" || m.content.trim().length > 0)
    .map(({ role, content }) => ({ role, content }));
  const limited = limitHistoryForRequest(messages, maxHistoryChars);
  return {
    request: {
      conversationId: conversation.id,
      systemPrompt: conversation.systemPrompt,
      messages: limited.messages,
      options: conversation.options,
    },
    droppedCount: limited.droppedCount,
  };
}

/** The last message, if it is an assistant reply that can be generated again. */
export function retryableMessage(conversation: Conversation): UiMessage | null {
  const last = conversation.messages.at(-1);
  if (!last || last.role !== "assistant" || isGenerating(last)) return null;
  return last.status === "done" ? null : last;
}
