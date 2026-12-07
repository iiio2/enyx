/**
 * Server-side configuration read from process.env.
 * Never import this from client components: none of these values are NEXT_PUBLIC_.
 */
export interface LlmConfig {
  baseUrl: string;
  model: string;
  numCtx: number;
  timeoutMs: number;
  keepAlive: string;
}

export const DEFAULT_CONFIG: LlmConfig = {
  baseUrl: "http://127.0.0.1:11434",
  model: "llama3.2:3b",
  numCtx: 4096,
  timeoutMs: 120_000,
  keepAlive: "30m",
};

function positiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function nonEmpty(raw: string | undefined, fallback: string): string {
  const v = raw?.trim();
  return v ? v : fallback;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): LlmConfig {
  return {
    baseUrl: nonEmpty(env.LLM_BASE_URL, DEFAULT_CONFIG.baseUrl).replace(/\/+$/, ""),
    model: nonEmpty(env.LLM_MODEL, DEFAULT_CONFIG.model),
    numCtx: positiveInt(env.LLM_NUM_CTX, DEFAULT_CONFIG.numCtx),
    timeoutMs: positiveInt(env.LLM_TIMEOUT_MS, DEFAULT_CONFIG.timeoutMs),
    keepAlive: nonEmpty(env.LLM_KEEP_ALIVE, DEFAULT_CONFIG.keepAlive),
  };
}
