import { useEffect, useRef, useState, type ReactNode } from "react";
import type { UiMessage } from "@/lib/chat/conversation";
import { ChevronDownIcon } from "./icons";
import { Message } from "./Message";
import { focusRing } from "./ui";

/** How close to the bottom (px) still counts as "following" the stream. */
const STICK_PX = 80;

export function MessageList({
  conversationId,
  messages,
  busy,
  onRetry,
  empty,
}: {
  conversationId: string;
  messages: UiMessage[];
  busy: boolean;
  onRetry?: () => void;
  empty: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const lastCount = useRef(0);
  const [atBottom, setAtBottom] = useState(true);

  // A switched chat or a newly sent message jumps to the bottom; streaming tokens only
  // keep it there if the user hasn't scrolled up to read.
  useEffect(() => {
    following.current = true;
    lastCount.current = 0;
  }, [conversationId]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (messages.length > lastCount.current) following.current = true;
    lastCount.current = messages.length;
    if (following.current) el.scrollTop = el.scrollHeight;
  }, [messages, conversationId]);

  function onScroll() {
    const el = scroller.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX;
    following.current = bottom;
    setAtBottom(bottom);
  }

  function jumpToLatest() {
    const el = scroller.current;
    if (!el) return;
    following.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }

  const lastId = messages.at(-1)?.id;

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scroller} onScroll={onScroll} className="h-full overflow-y-auto overscroll-contain">
        {/* role=log announces new messages politely; aria-busy holds announcements until a reply finishes. */}
        <div
          role="log"
          aria-live="polite"
          aria-busy={busy}
          aria-label="Conversation"
          className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6 sm:px-6"
        >
          {messages.length === 0 ? empty : messages.map((m) => <Message key={m.id} message={m} onRetry={m.id === lastId ? onRetry : undefined} />)}
        </div>
      </div>
      {!atBottom && messages.length > 0 ? (
        <button
          type="button"
          onClick={jumpToLatest}
          className={`absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 shadow-sm hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 ${focusRing}`}
        >
          <ChevronDownIcon width={14} height={14} />
          Latest
        </button>
      ) : null}
    </div>
  );
}
