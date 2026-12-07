import { useEffect, useState } from "react";
import { isHealthResponse, type HealthResponse } from "@/lib/chat/protocol";

export type HealthStatus = "checking" | "ready" | "model-missing" | "server-down" | "app-unreachable";

export interface HealthState {
  status: HealthStatus;
  /** Last good response, kept while re-checking so the limits stay known. */
  data: HealthResponse | null;
}

const POLL_MS = 15_000;

function statusOf(h: HealthResponse): HealthStatus {
  if (h.server === "down") return "server-down";
  return h.modelInstalled ? "ready" : "model-missing";
}

/** Polls GET /api/health while the tab is visible; `refresh()` re-checks now (e.g. after a failed reply). */
export function useHealth(): HealthState & { refresh: () => void } {
  const [state, setState] = useState<HealthState>({ status: "checking", data: null });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;

    async function check() {
      window.clearTimeout(timer);
      if (document.visibilityState === "visible") {
        try {
          const res = await fetch("/api/health", { signal: controller.signal, cache: "no-store" });
          const body: unknown = await res.json();
          if (!isHealthResponse(body)) throw new Error("Unexpected /api/health response");
          setState({ status: statusOf(body), data: body });
        } catch {
          if (controller.signal.aborted) return;
          setState((s) => ({ status: "app-unreachable", data: s.data }));
        }
      }
      if (!controller.signal.aborted) timer = window.setTimeout(check, POLL_MS);
    }

    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    void check();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [nonce]);

  function refresh() {
    setState((s) => ({ status: "checking", data: s.data }));
    setNonce((n) => n + 1);
  }

  return { ...state, refresh };
}
