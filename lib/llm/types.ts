export type ChatRole = "system" | "user" | "assistant";

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface GenerationOptions {
  temperature?: number;
  /** Max tokens to generate (Ollama `num_predict`). */
  maxTokens?: number;
}

/** Timings reported by Ollama (durations in nanoseconds) plus our own wall-clock measurements. */
export interface GenerationStats {
  model: string;
  totalDurationNs: number;
  loadDurationNs: number;
  promptEvalCount: number;
  promptEvalDurationNs: number;
  evalCount: number;
  evalDurationNs: number;
  /** evalCount / (evalDurationNs / 1e9); 0 when the server reported no eval time. */
  tokensPerSecond: number;
  /** Server-side wall clock from request start to first token, ms (performance.now()). */
  timeToFirstTokenMs: number | null;
  /** Server-side wall clock for the whole generation, ms. */
  wallTimeMs: number;
  doneReason: string | null;
}

export const LLM_ERROR_CODES = [
  "EMPTY_MESSAGE",
  "MESSAGE_TOO_LONG",
  "BAD_REQUEST",
  "LLM_UNREACHABLE",
  "MODEL_NOT_FOUND",
  "LLM_TIMEOUT",
  "ABORTED",
  "LLM_ERROR",
] as const;

export type LlmErrorCode = (typeof LLM_ERROR_CODES)[number];

/** Events yielded by the client's stream; /api/chat serialises them as NDJSON lines. */
export type StreamEvent =
  | { type: "token"; text: string }
  | { type: "done"; stats: GenerationStats }
  | { type: "error"; code: LlmErrorCode; message: string };

export interface HealthStatus {
  server: "up" | "down";
  model: string;
  modelInstalled: boolean;
  installedModels: string[];
}
