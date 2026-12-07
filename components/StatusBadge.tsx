import type { ReactNode } from "react";
import type { HealthState } from "@/hooks/useHealth";
import { AlertIcon, RetryIcon } from "./icons";
import { focusRing, secondaryButton } from "./ui";

const BADGE = {
  checking: { dot: "bg-zinc-400", label: "Checking…" },
  ready: { dot: "bg-emerald-500", label: "Ready" },
  "model-missing": { dot: "bg-amber-500", label: "Model missing" },
  "server-down": { dot: "bg-red-500", label: "Server down" },
  "app-unreachable": { dot: "bg-red-500", label: "Offline" },
} as const;

/** Green: ready · amber: model not installed · red: model server (or this app's server) down. Click to re-check. */
export function StatusBadge({ health, onRefresh }: { health: HealthState; onRefresh: () => void }) {
  const { dot, label } = BADGE[health.status];
  const model = health.data?.model;
  return (
    <button
      type="button"
      onClick={onRefresh}
      title="Re-check the model server"
      className={`inline-flex items-center gap-2 rounded-full border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900 ${focusRing}`}
    >
      <span className={`size-2 rounded-full ${dot} ${health.status === "checking" ? "motion-safe:animate-pulse" : ""}`} aria-hidden="true" />
      <span role="status">
        {label}
        {model && health.status === "ready" ? <span className="hidden font-normal text-zinc-500 sm:inline dark:text-zinc-400"> · {model}</span> : null}
      </span>
    </button>
  );
}

const cmd = "rounded bg-black/5 px-1 py-0.5 font-mono dark:bg-white/10";

/** Explains how to fix a server/model problem. Hidden when everything is ready. */
export function HealthBanner({ health, onRefresh }: { health: HealthState; onRefresh: () => void }) {
  const model = health.data?.model ?? "the model";
  let body: ReactNode;
  switch (health.status) {
    case "server-down":
      body = (
        <>
          The model server isn&apos;t running. Start it with <code className={cmd}>ollama serve</code>, then re-check.
        </>
      );
      break;
    case "model-missing":
      body = (
        <>
          <span className="font-mono">{model}</span> isn&apos;t installed. Download it once with <code className={cmd}>ollama pull {model}</code>; after
          that it works offline.
        </>
      );
      break;
    case "app-unreachable":
      body = <>Can&apos;t reach the Enyx server. Check that it is still running (pnpm dev or pnpm start).</>;
      break;
    default:
      return null;
  }
  const tone =
    health.status === "model-missing"
      ? "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
      : "border-red-200 bg-red-50 text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200";
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2 text-sm sm:px-6 ${tone}`}>
      <AlertIcon className="shrink-0" />
      <p className="min-w-0 flex-1">{body}</p>
      <button type="button" onClick={onRefresh} className={`${secondaryButton} py-1`}>
        <RetryIcon width={15} height={15} />
        Re-check
      </button>
    </div>
  );
}
