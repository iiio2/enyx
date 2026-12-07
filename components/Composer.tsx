import { useLayoutEffect, useState, type KeyboardEvent, type RefObject } from "react";
import { SendIcon, StopIcon } from "./icons";
import { primaryButton, secondaryButton } from "./ui";

const MAX_HEIGHT_PX = 240;

function autosize(el: HTMLTextAreaElement) {
  el.style.height = "auto";
  el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT_PX)}px`;
}

/** Controlled: the parent keeps one draft per conversation and keys this by conversation id. */
export function Composer({
  text,
  onTextChange,
  busy,
  maxChars,
  onSend,
  onStop,
  inputRef,
  model,
}: {
  text: string;
  onTextChange: (text: string) => void;
  busy: boolean;
  maxChars: number;
  /** Returns false if the message was not sent. */
  onSend: (text: string) => boolean;
  onStop: () => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  model: string | null;
}) {
  const [triedEmpty, setTriedEmpty] = useState(false);

  // Fit a restored draft when switching back to a chat (mounts once per conversation).
  useLayoutEffect(() => {
    if (inputRef.current) autosize(inputRef.current);
  }, [inputRef]);

  const length = text.length;
  const empty = text.trim().length === 0;
  const tooLong = length > maxChars;
  const showCount = length > maxChars * 0.8;
  const canSend = !busy && !empty && !tooLong;

  function submit() {
    if (empty) {
      setTriedEmpty(true);
      return;
    }
    if (!canSend) return;
    if (onSend(text)) {
      onTextChange("");
      setTriedEmpty(false);
      if (inputRef.current) inputRef.current.style.height = "";
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape" && busy) {
      e.preventDefault();
      onStop();
    }
  }

  const problem = tooLong
    ? `Too long by ${(length - maxChars).toLocaleString("en-US")} characters. Shorten it or split it into parts.`
    : triedEmpty && empty
      ? "Type a message before sending."
      : null;

  return (
    <div className="border-t border-zinc-200 bg-white/90 px-4 pb-4 pt-3 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/90 sm:px-6">
      <form
        className="mx-auto w-full max-w-3xl"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div
          className={`flex items-end gap-2 rounded-2xl border bg-white p-2 shadow-sm focus-within:ring-2 focus-within:ring-sky-600/50 dark:bg-zinc-900 dark:focus-within:ring-sky-400/50 ${
            tooLong ? "border-red-400 dark:border-red-700" : "border-zinc-300 dark:border-zinc-700"
          }`}
        >
          <label htmlFor="composer" className="sr-only">
            Message
          </label>
          <textarea
            id="composer"
            ref={inputRef}
            rows={1}
            value={text}
            placeholder="Message Enyx…"
            autoFocus
            aria-invalid={tooLong || undefined}
            aria-describedby="composer-help"
            onChange={(e) => {
              onTextChange(e.target.value);
              autosize(e.target);
            }}
            onKeyDown={onKeyDown}
            className="max-h-60 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 leading-6 outline-none placeholder:text-zinc-400 dark:placeholder:text-zinc-500"
          />
          {busy ? (
            <button type="button" onClick={onStop} className={`${secondaryButton} h-10`} aria-keyshortcuts="Escape">
              <StopIcon width={14} height={14} />
              Stop
            </button>
          ) : null}
          <button type="submit" disabled={!canSend} className={`${primaryButton} size-10 px-0`} aria-label="Send message">
            <SendIcon />
          </button>
        </div>
        <div id="composer-help" className="mt-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1 text-xs text-zinc-500 dark:text-zinc-400">
          <p aria-live="polite" className={problem ? "text-red-700 dark:text-red-400" : ""}>
            {problem ?? (busy ? "Generating… press Esc or Stop to cancel." : "Enter to send · Shift+Enter for a new line")}
          </p>
          <p className="flex items-center gap-3">
            {showCount ? (
              <span className={`tabular-nums ${tooLong ? "font-medium text-red-700 dark:text-red-400" : ""}`}>
                {length.toLocaleString("en-US")} / {maxChars.toLocaleString("en-US")}
              </span>
            ) : null}
            {model ? <span>Runs locally · {model}</span> : null}
          </p>
        </div>
      </form>
    </div>
  );
}
