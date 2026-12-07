import Head from "next/head";
import { use, useRef, useState } from "react";
import { browser } from "react-dom";
import { useChat, type ChatLimits } from "@/hooks/useChat";
import { useHealth } from "@/hooks/useHealth";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { DEFAULT_TITLE } from "@/lib/chat/conversation";
import { getPreset } from "@/lib/chat/prompts";
import { LIMITS } from "@/lib/chat/validation";
import { Composer } from "./Composer";
import { ConfirmDialog } from "./ConfirmDialog";
import { MenuIcon, PlusIcon, SlidersIcon, TrashIcon } from "./icons";
import { MessageList } from "./MessageList";
import { SettingsPanel } from "./SettingsPanel";
import { Sidebar } from "./Sidebar";
import { HealthBanner, StatusBadge } from "./StatusBadge";
import { focusRing, ghostButton, iconButton } from "./ui";

/** Used until /api/health answers (same as the server defaults). */
const DEFAULT_LIMITS: ChatLimits = { maxMessageChars: 8000, numCtx: 4096 };

const STARTERS = [
  "Explain how a hash map works, with a short example.",
  "What are the pros and cons of running a language model locally?",
  "Write a haiku about a computer that works offline.",
];

/** The chat is fixed when the dialog opens: another tab can switch or delete the active one meanwhile. */
type Confirm = { kind: "clear" | "delete"; id: string } | null;

/** Tailwind's `lg`: below it the settings panel is a modal drawer over the chat. */
const WIDE_QUERY = "(min-width: 64rem)";

function EmptyState({ model, presetName, onPick }: { model: string | null; presetName: string; onPick: (text: string) => void }) {
  return (
    <div className="flex flex-col items-center py-10 text-center sm:py-20">
      <h2 className="text-2xl font-semibold tracking-tight">How can I help?</h2>
      <p className="mt-2 max-w-md text-sm text-zinc-500 dark:text-zinc-400">
        Answers come from {model ? <span className="font-mono">{model}</span> : "a model"} running on this computer. Nothing you type leaves your
        machine.
      </p>
      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">Style: {presetName}</p>
      <ul className="mt-8 grid w-full max-w-xl gap-2 text-left">
        {STARTERS.map((s) => (
          <li key={s}>
            <button
              type="button"
              onClick={() => onPick(s)}
              className={`w-full rounded-xl border border-zinc-200 px-4 py-3 text-sm text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900 ${focusRing}`}
            >
              {s}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function ChatApp() {
  // Conversations live in localStorage, so the first render has to happen in the browser.
  use(browser("Conversations are stored in this browser's localStorage."));

  const health = useHealth();
  const limits = health.data?.limits ?? DEFAULT_LIMITS;
  const chat = useChat({ limits, onServerError: health.refresh });
  const { active } = chat;

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  /** Unsent text per conversation, so a draft never follows the user into another chat. */
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const wide = useMediaQuery(WIDE_QUERY);
  const settingsModal = settingsOpen && !wide;

  // The dialog closes by itself if its chat disappears (deleted in another tab).
  const confirmTarget = confirm ? chat.conversations.find((c) => c.id === confirm.id) : undefined;

  const model = health.data?.model ?? null;
  const presetName = getPreset(active.presetId)?.name ?? "Custom prompt";

  function focusComposer() {
    window.requestAnimationFrame(() => composerRef.current?.focus());
  }

  function newChat() {
    chat.newChat();
    setSidebarOpen(false);
    focusComposer();
  }

  function select(id: string) {
    chat.select(id);
    setSidebarOpen(false);
    focusComposer();
  }

  function confirmAction() {
    if (confirm && confirmTarget) {
      if (confirm.kind === "clear") chat.clear(confirmTarget.id);
      else chat.remove(confirmTarget.id);
    }
    setConfirm(null);
    focusComposer();
  }

  function setDraft(id: string, text: string) {
    setDrafts((d) => {
      const next = { ...d };
      if (text) next[id] = text;
      else delete next[id];
      return next;
    });
  }

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-white text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <Head>
        <title>{active.title === DEFAULT_TITLE ? "Enyx" : `${active.title} · Enyx`}</title>
      </Head>

      {/* While the settings drawer is modal, everything behind it is inert (no focus, no clicks). */}
      <div className="contents" inert={settingsModal}>
        <Sidebar
          conversations={chat.conversations}
          activeId={active.id}
          open={sidebarOpen}
          storageError={chat.storageError}
          onClose={() => setSidebarOpen(false)}
          onNew={newChat}
          onSelect={select}
          onDelete={(conversation) => setConfirm({ kind: "delete", id: conversation.id })}
        />

        <main className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center gap-2 border-b border-zinc-200 px-3 py-2 dark:border-zinc-800 sm:px-4">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className={`${iconButton} md:hidden`}
              aria-label="Open conversation list"
              aria-expanded={sidebarOpen}
            >
              <MenuIcon />
            </button>
            <h1 className="min-w-0 flex-1 truncate text-sm font-medium">{active.title}</h1>
            <StatusBadge health={health} onRefresh={health.refresh} />
            <button type="button" onClick={newChat} className={`${iconButton} md:hidden`} aria-label="New chat">
              <PlusIcon />
            </button>
            <button
              type="button"
              onClick={() => setConfirm({ kind: "clear", id: active.id })}
              disabled={active.messages.length === 0}
              className={ghostButton}
              title="Delete all messages in this chat"
            >
              <TrashIcon width={16} height={16} />
              <span className="hidden sm:inline">Clear history</span>
              <span className="sr-only sm:hidden">Clear history</span>
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen((o) => !o)}
              className={ghostButton}
              aria-expanded={settingsOpen}
              aria-controls="settings-panel"
            >
              <SlidersIcon width={16} height={16} />
              <span className="hidden sm:inline">Settings</span>
              <span className="sr-only sm:hidden">Settings</span>
            </button>
          </header>

          <HealthBanner health={health} onRefresh={health.refresh} />

          <MessageList
            conversationId={active.id}
            messages={active.messages}
            busy={chat.busy}
            onRetry={chat.canRetry && !chat.busy ? chat.retry : undefined}
            empty={<EmptyState model={model} presetName={presetName} onPick={(text) => chat.send(text)} />}
          />

          <Composer
            key={active.id}
            text={drafts[active.id] ?? ""}
            onTextChange={(text) => setDraft(active.id, text)}
            busy={chat.busy}
            maxChars={limits.maxMessageChars}
            onSend={chat.send}
            onStop={chat.stop}
            inputRef={composerRef}
            model={model}
          />
        </main>
      </div>

      {settingsOpen ? (
        <div id="settings-panel" className="contents">
          <SettingsPanel
            conversation={active}
            modal={settingsModal}
            systemPromptMaxChars={health.data?.limits.systemPromptMaxChars ?? LIMITS.systemPromptMaxChars}
            onChangePrompt={chat.setSystemPrompt}
            onChangeOptions={chat.setOptions}
            onClose={() => setSettingsOpen(false)}
          />
        </div>
      ) : null}

      <ConfirmDialog
        open={confirmTarget !== undefined}
        title={confirm?.kind === "delete" ? "Delete this chat?" : "Clear this chat's history?"}
        confirmLabel={confirm?.kind === "delete" ? "Delete chat" : "Clear history"}
        onConfirm={confirmAction}
        onCancel={() => setConfirm(null)}
      >
        {confirm?.kind === "delete" ? (
          <>
            “{confirmTarget?.title}” and all its messages will be removed from this browser. This can&apos;t be undone.
          </>
        ) : (
          <>
            All {confirmTarget?.messages.length ?? 0} messages in “{confirmTarget?.title}” will be deleted, and the model will forget them. This
            can&apos;t be undone.
          </>
        )}
      </ConfirmDialog>
    </div>
  );
}

export function ChatAppFallback() {
  return (
    <div className="flex h-dvh w-full items-center justify-center bg-white text-sm text-zinc-500 dark:bg-zinc-950 dark:text-zinc-400" aria-busy="true">
      Loading chats…
    </div>
  );
}
