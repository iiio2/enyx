/**
 * Keeping chat state consistent across browser tabs that share one localStorage key.
 *
 * Each tab remembers `base`: the stored conversations it last read or wrote. Merging compares
 * both sides with that base per conversation, so a tab only overwrites conversations it changed
 * itself. Destructive actions win over concurrent changes, so deleted or cleared history never
 * comes back: a deletion on either side always sticks, and if one side dropped messages that the
 * other still has (Clear history, or a retried reply), the dropping side's version is kept. That
 * discards a reply still generating on the other side; useChat aborts its request. Any other
 * conversation changed in both tabs keeps the local version.
 */
import type { ChatState, Conversation } from "./conversation.ts";

// Conversations are immutable, so each object's serialization can be cached.
const serialized = new WeakMap<Conversation, string>();

function contentOf(c: Conversation): string {
  let s = serialized.get(c);
  if (s === undefined) {
    s = JSON.stringify(c);
    serialized.set(c, s);
  }
  return s;
}

export function sameConversation(a: Conversation | undefined, b: Conversation | undefined): boolean {
  return a === b || (a !== undefined && b !== undefined && contentOf(a) === contentOf(b));
}

const byId = (list: readonly Conversation[]) => new Map(list.map((c) => [c.id, c]));

/** `from` dropped some of `base`'s messages that `other` still has: `other` builds on history `from` removed. */
function droppedHistoryOf(base: Conversation, from: Conversation, other: Conversation): boolean {
  const kept = new Set(from.messages.map((m) => m.id));
  const otherIds = new Set(other.messages.map((m) => m.id));
  return base.messages.some((m) => !kept.has(m.id) && otherIds.has(m.id));
}

/** Local order first, then conversations that only exist remotely. */
export function mergeConversations(
  base: readonly Conversation[],
  local: readonly Conversation[],
  remote: readonly Conversation[],
): Conversation[] {
  const baseById = byId(base);
  const remoteById = byId(remote);
  const localIds = new Set(local.map((c) => c.id));
  const out: Conversation[] = [];

  for (const l of local) {
    const b = baseById.get(l.id);
    const r = remoteById.get(l.id);
    if (!r) {
      if (!b) out.push(l); // new here; otherwise another tab deleted it
    } else if (!b) {
      out.push(l); // saved by another tab but not yet in this tab's base: keep ours
    } else if (sameConversation(l, b)) {
      out.push(r); // unchanged here: take theirs
    } else if (sameConversation(r, b)) {
      out.push(l); // changed only here
    } else {
      out.push(droppedHistoryOf(b, r, l) ? r : l); // changed on both sides
    }
  }
  for (const r of remote) {
    if (!localIds.has(r.id) && !baseById.has(r.id)) out.push(r); // new there; otherwise this tab deleted it
  }
  return out;
}

function mostRecent(list: readonly Conversation[]): Conversation {
  return list.reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a));
}

/**
 * Bring another tab's saved conversations into this tab's state. Returns `local` itself when
 * nothing changes. The active chat stays active unless another tab deleted it.
 */
export function syncState(
  local: ChatState,
  base: readonly Conversation[],
  remote: readonly Conversation[],
  fallback: Conversation,
): ChatState {
  const conversations = mergeConversations(base, local.conversations, remote);
  const unchanged =
    conversations.length === local.conversations.length && conversations.every((c, i) => sameConversation(c, local.conversations[i]));
  if (unchanged) return local;
  if (conversations.length === 0) return { conversations: [fallback], activeId: fallback.id };
  const activeId = conversations.some((c) => c.id === local.activeId) ? local.activeId : mostRecent(conversations).id;
  return { conversations, activeId };
}
