/**
 * localStorage persistence of conversations. The stored JSON carries a schema version; anything
 * that does not validate is skipped rather than crashing the app, and the stored data is copied to
 * a backup key before it is overwritten, so nothing this version can't read is lost.
 * Several tabs share the key: saves merge with what other tabs stored (see sync.ts).
 */
import type { GenerationOptions } from "../llm/types.ts";
import { isPristine, type ChatState, type Conversation, type MessageError, type MessageStatus, type UiMessage } from "./conversation.ts";
import { isGenerationStats } from "./protocol.ts";
import { mergeConversations } from "./sync.ts";

export const STORAGE_KEY = "enyx.chat";
export const STORAGE_VERSION = 1;
/** Prefix of the keys that keep stored data this version could not read. */
export const BACKUP_KEY_PREFIX = `${STORAGE_KEY}.unreadable.`;

export interface StoredStateV1 {
  version: 1;
  activeId: string;
  conversations: Conversation[];
}

/** The subset of the Web Storage API used here (injectable for tests). */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

const STATUSES: ReadonlySet<string> = new Set<MessageStatus>(["pending", "streaming", "done", "stopped", "incomplete", "error"]);

function parseError(v: unknown): MessageError | undefined {
  return isObj(v) && isStr(v.code) && isStr(v.message) ? ({ code: v.code, message: v.message } as MessageError) : undefined;
}

function parseOptions(v: unknown): GenerationOptions {
  if (!isObj(v)) return {};
  const out: GenerationOptions = {};
  if (isNum(v.temperature)) out.temperature = v.temperature;
  if (isNum(v.maxTokens)) out.maxTokens = v.maxTokens;
  return out;
}

function parseMessage(v: unknown): UiMessage | null {
  if (!isObj(v) || !isStr(v.id) || !isStr(v.content) || !isNum(v.createdAt)) return null;
  if (v.role !== "user" && v.role !== "assistant") return null;
  if (!isStr(v.status) || !STATUSES.has(v.status)) return null;

  const m: UiMessage = { id: v.id, role: v.role, content: v.content, createdAt: v.createdAt, status: v.status as MessageStatus };
  if (isStr(v.model)) m.model = v.model;
  if (isGenerationStats(v.stats)) m.stats = v.stats;
  if (isNum(v.trimmedCount)) m.trimmedCount = v.trimmedCount;
  const error = parseError(v.error);
  if (error) m.error = error;

  // The page closed while this reply was generating: it can never finish now.
  if (m.status === "pending" || m.status === "streaming") {
    if (m.content) {
      m.status = "incomplete";
      m.error = { code: "INCOMPLETE_STREAM", message: "The page was closed before this reply finished." };
    } else {
      m.status = "stopped";
    }
  }
  return m;
}

interface ParseContext {
  damaged: boolean;
}

function parseConversation(v: unknown, ctx: ParseContext): Conversation | null {
  if (!isObj(v) || !isStr(v.id) || !isStr(v.title) || !isNum(v.createdAt) || !isNum(v.updatedAt)) return null;
  if (!isStr(v.systemPrompt) || !isStr(v.presetId) || !Array.isArray(v.messages)) return null;
  const messages = v.messages.map(parseMessage).filter((m): m is UiMessage => m !== null);
  if (messages.length !== v.messages.length) ctx.damaged = true;
  return {
    id: v.id,
    title: v.title,
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
    systemPrompt: v.systemPrompt,
    presetId: v.presetId,
    options: parseOptions(v.options),
    messages,
  };
}

export interface StoredRead {
  /** The conversations that could be read; null when nothing is stored or nothing was readable. */
  conversations: Conversation[] | null;
  /** The stored activeId, when it names one of `conversations`. */
  activeId: string | null;
  /** Some or all of the stored data could not be read (corrupt JSON, unknown version, invalid entries). */
  damaged: boolean;
}

const NOTHING_STORED: StoredRead = { conversations: null, activeId: null, damaged: false };
const UNREADABLE: StoredRead = { conversations: null, activeId: null, damaged: true };

/** Parse stored JSON, keeping whatever validates and reporting anything that did not. */
export function parseStoredState(raw: string | null): StoredRead {
  if (raw === null) return NOTHING_STORED;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return UNREADABLE;
  }
  // Future schema versions get a migration step here before validation.
  if (!isObj(data) || data.version !== STORAGE_VERSION || !Array.isArray(data.conversations)) return UNREADABLE;

  const ctx: ParseContext = { damaged: false };
  const seen = new Set<string>();
  const conversations: Conversation[] = [];
  for (const item of data.conversations) {
    const c = parseConversation(item, ctx);
    if (c && !seen.has(c.id)) {
      seen.add(c.id);
      conversations.push(c);
    } else {
      ctx.damaged = true;
    }
  }
  const activeId = isStr(data.activeId) && seen.has(data.activeId) ? data.activeId : null;
  return { conversations, activeId, damaged: ctx.damaged };
}

/** The state to start from, or null when there is no conversation to restore. */
export function stateFromRead(read: StoredRead): ChatState | null {
  const { conversations } = read;
  if (!conversations || conversations.length === 0) return null;
  const activeId = read.activeId ?? conversations.reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a)).id;
  return { conversations, activeId };
}

export function serializeState(state: ChatState): string {
  const stored: StoredStateV1 = { version: STORAGE_VERSION, activeId: state.activeId, conversations: state.conversations };
  return JSON.stringify(stored);
}

export function loadState(storage: StorageLike): StoredRead {
  try {
    return parseStoredState(storage.getItem(STORAGE_KEY));
  } catch {
    return NOTHING_STORED; // storage disabled (privacy mode, blocked cookies)
  }
}

/** FNV-1a, so the same unreadable data always maps to the same backup key. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Copy unreadable stored data to its own key. Doing it twice is harmless. Throws if storage refuses. */
export function backupUnreadable(storage: StorageLike, raw: string): string {
  const key = BACKUP_KEY_PREFIX + hash(raw);
  if (storage.getItem(key) !== raw) storage.setItem(key, raw);
  return key;
}

export type SaveResult =
  | {
      ok: true;
      /** What is stored now: this tab's new base. */
      stored: Conversation[];
      /** What another tab had stored (null if nothing readable), to merge into this tab's state. */
      remote: Conversation[] | null;
      /** Where unreadable stored data was copied before it was overwritten, if that happened. */
      backupKey: string | null;
    }
  | { ok: false; message: string };

const UNAVAILABLE = "Chats can't be saved in this browser (storage is unavailable).";

function storageFailure(e: unknown): string {
  const quota = e instanceof Error && /quota/i.test(e.name + e.message);
  return quota ? "Browser storage is full: new messages are not being saved. Delete old chats to free space." : UNAVAILABLE;
}

/**
 * Save `local` without undoing what other tabs saved since `base` (the conversations this tab last
 * read or wrote). Chats that were never used stay out of storage. Stored data this version cannot
 * read is backed up first; if that backup fails, nothing is written.
 */
export function saveState(storage: StorageLike, base: readonly Conversation[], local: ChatState): SaveResult {
  let raw: string | null;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return { ok: false, message: UNAVAILABLE };
  }
  const read = parseStoredState(raw);

  let backupKey: string | null = null;
  if (read.damaged && raw !== null) {
    try {
      backupKey = backupUnreadable(storage, raw);
    } catch {
      return {
        ok: false,
        message: "Some saved chats can't be read by this version and there is no room to back them up, so changes are not being saved.",
      };
    }
  }

  // Damaged data (now backed up) can't say what another tab deleted: a missing entry may just be unreadable.
  const remote = read.damaged ? null : read.conversations;
  const mine = local.conversations.filter((c) => !isPristine(c));
  const stored = remote === null ? mine : mergeConversations(base, mine, remote);
  try {
    const text = serializeState({ conversations: stored, activeId: local.activeId });
    if (text !== raw) storage.setItem(STORAGE_KEY, text);
  } catch (e) {
    return { ok: false, message: storageFailure(e) };
  }
  return { ok: true, stored, remote, backupKey };
}
