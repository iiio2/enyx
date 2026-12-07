import { describe, expect, it } from "vitest";
import { createConversation, type ChatState } from "./conversation.ts";
import {
  BACKUP_KEY_PREFIX,
  loadState,
  parseStoredState,
  saveState,
  serializeState,
  stateFromRead,
  STORAGE_KEY,
  type StorageLike,
} from "./storage.ts";

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => data[k] ?? null,
    setItem: (k, v) => {
      data[k] = v;
    },
  };
}

const sample = (): ChatState => {
  const c = createConversation("c1", 1);
  c.title = "Hello";
  c.options = { temperature: 0.3 };
  c.messages = [
    { id: "u", role: "user", content: "Hello", createdAt: 1, status: "done" },
    { id: "a", role: "assistant", content: "Hi!", createdAt: 2, status: "done", trimmedCount: 0 },
  ];
  const c2 = { ...createConversation("c2", 2), title: "Second", updatedAt: 3, messages: [{ id: "x", role: "user" as const, content: "Hey", createdAt: 3, status: "done" as const }] };
  return { conversations: [c, c2], activeId: "c1" };
};

const load = (raw: string | null) => stateFromRead(parseStoredState(raw));

describe("storage", () => {
  it("round-trips the state with a schema version", () => {
    const storage = memoryStorage();
    const state = sample();
    expect(saveState(storage, [], state)).toMatchObject({ ok: true, remote: null, backupKey: null });
    expect(JSON.parse(storage.data[STORAGE_KEY]).version).toBe(1);
    expect(stateFromRead(loadState(storage))).toEqual(state);
  });

  it("restores nothing from missing, corrupt or unknown-version data, flagging the unreadable ones", () => {
    expect(parseStoredState(null)).toEqual({ conversations: null, activeId: null, damaged: false });
    expect(parseStoredState("{not json")).toMatchObject({ conversations: null, damaged: true });
    expect(parseStoredState(JSON.stringify({ version: 99, activeId: "x", conversations: [] }))).toMatchObject({ damaged: true });
    expect(parseStoredState(JSON.stringify({ version: 1, activeId: "x", conversations: [] }))).toEqual({ conversations: [], activeId: null, damaged: false });
    expect(load(JSON.stringify({ version: 1, activeId: "x", conversations: [] }))).toBeNull();
  });

  it("skips invalid conversations and messages instead of failing, and flags the data as damaged", () => {
    const raw = JSON.parse(serializeState(sample()));
    raw.conversations.push({ id: 5 });
    raw.conversations[0].messages.push({ id: "bad", role: "system", content: "x", createdAt: 0, status: "done" });
    const read = parseStoredState(JSON.stringify(raw));
    expect(read.damaged).toBe(true);
    expect(read.conversations?.map((c) => c.id)).toEqual(["c1", "c2"]);
    expect(read.conversations?.[0].messages).toHaveLength(2);
    expect(parseStoredState(serializeState(sample())).damaged).toBe(false);
  });

  it("backs up unreadable data before overwriting it", () => {
    const old = JSON.stringify({ version: 2, chats: ["from a newer version"] });
    const storage = memoryStorage({ [STORAGE_KEY]: old });
    const res = saveState(storage, [], sample());
    expect(res.ok && res.backupKey).toMatch(new RegExp("^" + BACKUP_KEY_PREFIX.replace(/\./g, "\\.")));
    const key = res.ok ? res.backupKey! : "";
    expect(storage.data[key]).toBe(old);
    expect(stateFromRead(loadState(storage))).toEqual(sample());
    // The same data maps to the same key: backing up twice doesn't pile up copies.
    storage.data[STORAGE_KEY] = old;
    expect(saveState(storage, [], sample())).toMatchObject({ ok: true, backupKey: key });
  });

  it("writes nothing when unreadable data can't be backed up", () => {
    const old = "{corrupt";
    const data: Record<string, string> = { [STORAGE_KEY]: old };
    const storage: StorageLike = {
      getItem: (k) => data[k] ?? null,
      setItem: () => {
        throw new DOMException("exceeded", "QuotaExceededError");
      },
    };
    const res = saveState(storage, [], sample());
    expect(res.ok).toBe(false);
    expect(!res.ok && res.message).toMatch(/back them up/);
    expect(data[STORAGE_KEY]).toBe(old);
  });

  it("merges with what another tab stored instead of overwriting it", () => {
    const storage = memoryStorage();
    const tabA = sample();
    expect(saveState(storage, [], tabA).ok).toBe(true);
    const base = parseStoredState(storage.data[STORAGE_KEY]).conversations!;

    // Tab B (same base) adds a chat and saves.
    const added = { ...createConversation("b-new", 10), title: "From B", updatedAt: 11 };
    saveState(storage, base, { conversations: [...base, added], activeId: "b-new" });

    // Tab A, still on the old base, edits c1 and saves: B's chat survives.
    const edited = { ...tabA.conversations[0], title: "Renamed in A" };
    const res = saveState(storage, base, { conversations: [edited, tabA.conversations[1]], activeId: "c1" });
    expect(res.ok && res.remote?.map((c) => c.id)).toEqual(["c1", "c2", "b-new"]);
    const stored = parseStoredState(storage.data[STORAGE_KEY]).conversations!;
    expect(stored.map((c) => [c.id, c.title])).toEqual([
      ["c1", "Renamed in A"],
      ["c2", "Second"],
      ["b-new", "From B"],
    ]);
  });

  it("does not store chats that were never used", () => {
    const storage = memoryStorage();
    const s = sample();
    saveState(storage, [], { conversations: [createConversation("blank", 9), ...s.conversations], activeId: "blank" });
    const read = parseStoredState(storage.data[STORAGE_KEY]);
    expect(read.conversations?.map((c) => c.id)).toEqual(["c1", "c2"]);
    expect(stateFromRead(read)?.activeId).toBe("c2"); // the blank active chat isn't stored: most recent instead
  });

  it("marks replies that were still generating when the page closed", () => {
    const s = sample();
    s.conversations[0].messages.push(
      { id: "p", role: "assistant", content: "half", createdAt: 3, status: "streaming" },
      { id: "q", role: "assistant", content: "", createdAt: 4, status: "pending" },
    );
    const loaded = load(serializeState(s));
    const [p, q] = loaded!.conversations[0].messages.slice(-2);
    expect(p).toMatchObject({ status: "incomplete", content: "half", error: { code: "INCOMPLETE_STREAM" } });
    expect(q.status).toBe("stopped");
  });

  it("falls back to the most recent conversation when activeId is unknown", () => {
    const raw = JSON.parse(serializeState(sample()));
    raw.activeId = "gone";
    expect(load(JSON.stringify(raw))?.activeId).toBe("c2");
  });

  it("reports a full or unavailable storage instead of throwing", () => {
    const full: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException("exceeded", "QuotaExceededError");
      },
    };
    const res = saveState(full, [], sample());
    expect(res.ok).toBe(false);
    expect(!res.ok && res.message).toMatch(/full/);
    const broken: StorageLike = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => undefined,
    };
    expect(loadState(broken).conversations).toBeNull();
    expect(saveState(broken, [], sample()).ok).toBe(false);
  });
});
