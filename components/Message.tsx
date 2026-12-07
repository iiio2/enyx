import type { ReactNode } from "react";
import type { UiMessage } from "@/lib/chat/conversation";
import { errorTitle, formatStats, statDetails } from "@/lib/chat/format";
import { CopyButton } from "./CopyButton";
import { AlertIcon, InfoIcon, RetryIcon } from "./icons";
import { Markdown } from "./Markdown";
import { ghostButton } from "./ui";

/** Wraps `ollama …` commands inside server messages in <code> so they are easy to spot and copy. */
function WithCommands({ text }: { text: string }) {
  const parts = text.split(/(ollama (?:serve|pull \S+))/);
  return parts.map((p, i) =>
    i % 2 === 1 ? (
      <code key={i} className="rounded bg-black/5 px-1 py-0.5 font-mono text-[0.9em] dark:bg-white/10">
        {p}
      </code>
    ) : (
      p
    ),
  );
}

function Thinking() {
  return (
    <div className="flex items-center gap-2 py-1 text-sm text-zinc-500 dark:text-zinc-400">
      <span className="flex gap-1" aria-hidden="true">
        {[0, 150, 300].map((delay) => (
          <span key={delay} className="size-1.5 rounded-full bg-current motion-safe:animate-bounce" style={{ animationDelay: `${delay}ms` }} />
        ))}
      </span>
      <span>Thinking…</span>
    </div>
  );
}

function Stats({ message }: { message: UiMessage }) {
  if (!message.stats) return null;
  return (
    <details className="group text-xs text-zinc-500 dark:text-zinc-400">
      <summary className="cursor-pointer list-none rounded-md px-1.5 py-1 tabular-nums hover:bg-zinc-200/70 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 [&::-webkit-details-marker]:hidden">
        <span className="sr-only">Generation stats: </span>
        {formatStats(message.stats)}
      </summary>
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 rounded-lg border border-zinc-200 p-2 dark:border-zinc-800">
        {statDetails(message.stats).map((row) => (
          <div key={row.label} className="contents">
            <dt>{row.label}</dt>
            <dd className="tabular-nums text-zinc-700 dark:text-zinc-300">{row.value}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function Notice({ tone, title, children, onRetry }: { tone: "error" | "warn" | "info"; title: string; children?: ReactNode; onRetry?: () => void }) {
  const styles = {
    error: "border-red-200 bg-red-50 text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200",
    warn: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200",
    info: "border-zinc-200 bg-zinc-50 text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300",
  }[tone];
  return (
    <div role={tone === "error" ? "alert" : undefined} className={`flex flex-wrap items-start gap-x-3 gap-y-2 rounded-lg border px-3 py-2 text-sm ${styles}`}>
      <div className="flex min-w-0 flex-1 gap-2">
        {tone === "info" ? <InfoIcon className="mt-0.5 shrink-0" /> : <AlertIcon className="mt-0.5 shrink-0" />}
        <div className="min-w-0">
          <p className="font-medium">{title}</p>
          {children ? <p className="mt-0.5 break-words opacity-90">{children}</p> : null}
        </div>
      </div>
      {onRetry ? (
        <button type="button" onClick={onRetry} className={`${ghostButton} -my-0.5 border border-current/20`}>
          <RetryIcon width={15} height={15} />
          Retry
        </button>
      ) : null}
    </div>
  );
}

export function Message({ message, onRetry }: { message: UiMessage; onRetry?: () => void }) {
  if (message.role === "user") {
    return (
      <article aria-label="You" className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-zinc-100 px-4 py-2.5 dark:bg-zinc-800">{message.content}</div>
      </article>
    );
  }

  const { status, error } = message;
  const trimmed = message.trimmedCount ?? 0;
  return (
    <article aria-label="Enyx" className="space-y-2">
      {trimmed > 0 ? (
        <Notice tone="info" title="Older messages trimmed">
          {trimmed} earlier {trimmed === 1 ? "message was" : "messages were"} not sent to the model so the conversation fits its context window. It
          may not remember them.
        </Notice>
      ) : null}

      {message.content ? (
        <div className="leading-relaxed">
          <Markdown text={message.content} />
          {status === "streaming" ? <span aria-hidden="true" className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 bg-current motion-safe:animate-pulse" /> : null}
        </div>
      ) : null}

      {status === "pending" ? <Thinking /> : null}

      {status === "error" && error ? (
        <Notice tone="error" title={errorTitle(error.code)} onRetry={onRetry}>
          <WithCommands text={error.message} />
        </Notice>
      ) : null}
      {status === "incomplete" ? (
        <Notice tone="warn" title="Reply incomplete" onRetry={onRetry}>
          {error ? <WithCommands text={error.message} /> : null}
        </Notice>
      ) : null}
      {status === "stopped" ? (
        <Notice tone="info" title={message.content ? "Stopped" : "Stopped before the model replied"} onRetry={onRetry} />
      ) : null}

      {status === "done" ? (
        <div className="flex flex-wrap items-start gap-1">
          <CopyButton text={message.content} />
          <Stats message={message} />
        </div>
      ) : null}
    </article>
  );
}
