import type { Conversation } from "@/lib/chat/conversation";
import { AlertIcon, ChatIcon, CloseIcon, PlusIcon, TrashIcon } from "./icons";
import { focusRing, iconButton, secondaryButton } from "./ui";

export function Sidebar({
  conversations,
  activeId,
  open,
  storageError,
  onClose,
  onNew,
  onSelect,
  onDelete,
}: {
  conversations: Conversation[];
  activeId: string;
  /** Drawer state on small screens; always visible from md up. */
  open: boolean;
  storageError: string | null;
  onClose: () => void;
  onNew: () => void;
  onSelect: (id: string) => void;
  onDelete: (c: Conversation) => void;
}) {
  return (
    <>
      {open ? <div className="fixed inset-0 z-20 bg-black/40 md:hidden" onClick={onClose} aria-hidden="true" /> : null}
      <nav
        aria-label="Conversations"
        className={`fixed inset-y-0 left-0 z-30 flex w-72 flex-col border-r border-zinc-200 bg-zinc-50 transition-[translate,visibility] duration-200 dark:border-zinc-800 dark:bg-zinc-900 md:visible md:static md:translate-x-0 ${
          // invisible (not just off-screen) so a closed drawer can't take keyboard focus
          open ? "translate-x-0" : "invisible -translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-4">
          <p className="flex items-center gap-2 text-lg font-semibold tracking-tight">
            <span className="inline-flex size-7 items-center justify-center rounded-lg bg-zinc-900 text-sm text-white dark:bg-zinc-100 dark:text-zinc-900" aria-hidden="true">
              E
            </span>
            Enyx
          </p>
          <button type="button" onClick={onClose} className={`${iconButton} md:hidden`} aria-label="Close conversation list">
            <CloseIcon />
          </button>
        </div>

        <div className="px-3 pb-3">
          <button type="button" onClick={onNew} className={`${secondaryButton} w-full justify-start`}>
            <PlusIcon />
            New chat
          </button>
        </div>

        <ul className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
          {conversations.map((c) => {
            const active = c.id === activeId;
            return (
              <li key={c.id} className="group relative">
                <button
                  type="button"
                  onClick={() => onSelect(c.id)}
                  aria-current={active ? "page" : undefined}
                  className={`flex w-full items-center gap-2 rounded-lg py-2 pl-3 pr-10 text-left text-sm ${focusRing} ${
                    active
                      ? "bg-zinc-200/80 font-medium text-zinc-900 dark:bg-zinc-800 dark:text-zinc-50"
                      : "text-zinc-700 hover:bg-zinc-200/50 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
                  }`}
                >
                  <ChatIcon width={15} height={15} className="shrink-0 opacity-60" />
                  <span className="truncate">{c.title}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(c)}
                  aria-label={`Delete chat “${c.title}”`}
                  className={`${iconButton} absolute right-1 top-1/2 size-7 -translate-y-1/2 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 ${
                    active ? "opacity-100" : ""
                  }`}
                >
                  <TrashIcon width={15} height={15} />
                </button>
              </li>
            );
          })}
        </ul>

        <div className="space-y-2 border-t border-zinc-200 px-4 py-3 text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
          {storageError ? (
            <p role="alert" className="flex gap-1.5 text-amber-700 dark:text-amber-400">
              <AlertIcon width={14} height={14} className="mt-px shrink-0" />
              {storageError}
            </p>
          ) : null}
          <p>Runs on this computer. Chats are saved in this browser only.</p>
        </div>
      </nav>
    </>
  );
}
