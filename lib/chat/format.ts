/** Display formatting for generation stats. Pure. */
import type { GenerationStats } from "../llm/types.ts";
import type { ClientErrorCode } from "./api-client.ts";

export function formatSeconds(ms: number): string {
  const s = ms / 1000;
  return s < 10 ? `${s.toFixed(1)} s` : `${Math.round(s)} s`;
}

export function formatRate(tokensPerSecond: number): string {
  return tokensPerSecond >= 10 ? String(Math.round(tokensPerSecond)) : tokensPerSecond.toFixed(1);
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One line under an assistant message, e.g. `1.8 s · 42 tok/s · 76 tokens`. */
export function formatStats(stats: GenerationStats): string {
  const parts = [formatSeconds(stats.wallTimeMs)];
  if (stats.tokensPerSecond > 0) parts.push(`${formatRate(stats.tokensPerSecond)} tok/s`);
  parts.push(plural(stats.evalCount, "token"));
  return parts.join(" · ");
}

export interface StatRow {
  label: string;
  value: string;
}

/** The full breakdown shown when the stats line is expanded. Durations from Ollama are nanoseconds. */
export function statDetails(stats: GenerationStats): StatRow[] {
  const ms = (ns: number) => ns / 1e6;
  const promptRate = stats.promptEvalDurationNs > 0 ? stats.promptEvalCount / (stats.promptEvalDurationNs / 1e9) : 0;
  const rows: StatRow[] = [
    { label: "Model", value: stats.model },
    { label: "Time to first token", value: stats.timeToFirstTokenMs === null ? "not measured" : formatSeconds(stats.timeToFirstTokenMs) },
    { label: "Total (server wall clock)", value: formatSeconds(stats.wallTimeMs) },
    { label: "Model load", value: formatSeconds(ms(stats.loadDurationNs)) },
    {
      label: "Prompt",
      value: `${plural(stats.promptEvalCount, "token")} in ${formatSeconds(ms(stats.promptEvalDurationNs))}` + (promptRate > 0 ? ` (${formatRate(promptRate)} tok/s)` : ""),
    },
    {
      label: "Reply",
      value: `${plural(stats.evalCount, "token")} in ${formatSeconds(ms(stats.evalDurationNs))}` + (stats.tokensPerSecond > 0 ? ` (${formatRate(stats.tokensPerSecond)} tok/s)` : ""),
    },
  ];
  if (stats.doneReason === "length") rows.push({ label: "Stopped because", value: "max reply length reached" });
  return rows;
}

const ERROR_TITLES: Record<ClientErrorCode, string> = {
  EMPTY_MESSAGE: "Empty message",
  MESSAGE_TOO_LONG: "Message too long",
  BAD_REQUEST: "Request rejected",
  LLM_UNREACHABLE: "Model server not running",
  MODEL_NOT_FOUND: "Model not installed",
  LLM_TIMEOUT: "Timed out",
  ABORTED: "Stopped",
  LLM_ERROR: "Model error",
  NETWORK_ERROR: "Can't reach Enyx",
  INCOMPLETE_STREAM: "Reply incomplete",
};

/** Short heading for an error notice; the server's message gives the details and the fix. */
export function errorTitle(code: ClientErrorCode): string {
  return ERROR_TITLES[code];
}
