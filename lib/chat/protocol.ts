/**
 * Wire format of POST /api/chat.
 *
 * Request: JSON `ChatRequest`.
 * Success: 200 `application/x-ndjson`, one `ChatStreamEvent` per line:
 *   start → token* → done          (normal)
 *   start → token* → error         (failure mid-stream; keep the partial text, mark it incomplete)
 * Failure before streaming: non-2xx JSON body `ChatErrorBody`.
 * Every event carries `conversationId` so the client can drop late chunks from another chat.
 */
import { LLM_ERROR_CODES, type ChatMessage, type GenerationOptions, type GenerationStats, type HealthStatus, type LlmErrorCode } from "../llm/types.ts";

export interface ChatRequest {
  conversationId: string;
  systemPrompt: string;
  /** user/assistant history; the last item is the new user message. */
  messages: ChatMessage[];
  options: GenerationOptions;
}

export interface ContextInfo {
  /** Earlier messages not sent to the model because of the context budget. */
  trimmedCount: number;
  estimatedPromptTokens: number;
  budgetTokens: number;
  /** 1 normally; > 1 when the server's tokenizer showed our estimate was low and the history was re-trimmed. */
  tokenScale: number;
}

export type ChatStreamEvent =
  | { type: "start"; conversationId: string; model: string; context: ContextInfo }
  | { type: "token"; conversationId: string; text: string }
  | { type: "done"; conversationId: string; stats: GenerationStats }
  | { type: "error"; conversationId: string; code: LlmErrorCode; message: string };

export interface ChatErrorBody {
  type: "error";
  code: LlmErrorCode;
  message: string;
  conversationId?: string;
}

export function encodeEvent(event: ChatStreamEvent): string {
  return JSON.stringify(event) + "\n";
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const isNumOrNull = (v: unknown) => v === null || isNum(v);
const isStrOrNull = (v: unknown) => v === null || typeof v === "string";
const ERROR_CODES: ReadonlySet<string> = new Set(LLM_ERROR_CODES);

const STATS_NUMBER_FIELDS = [
  "totalDurationNs",
  "loadDurationNs",
  "promptEvalCount",
  "promptEvalDurationNs",
  "evalCount",
  "evalDurationNs",
  "tokensPerSecond",
  "wallTimeMs",
] as const satisfies readonly (keyof GenerationStats)[];

export function isGenerationStats(v: unknown): v is GenerationStats {
  return (
    isObj(v) &&
    typeof v.model === "string" &&
    STATS_NUMBER_FIELDS.every((k) => isNum(v[k])) &&
    isNumOrNull(v.timeToFirstTokenMs) &&
    isStrOrNull(v.doneReason)
  );
}

export function isContextInfo(v: unknown): v is ContextInfo {
  return isObj(v) && isNum(v.trimmedCount) && isNum(v.estimatedPromptTokens) && isNum(v.budgetTokens) && isNum(v.tokenScale);
}

/**
 * Full shape check for events read back from the stream (client side). Anything that fails it
 * should be treated like a broken stream: keep the partial text and mark the reply incomplete.
 */
export function isChatStreamEvent(v: unknown): v is ChatStreamEvent {
  if (!isObj(v) || typeof v.conversationId !== "string") return false;
  switch (v.type) {
    case "start":
      return typeof v.model === "string" && isContextInfo(v.context);
    case "token":
      return typeof v.text === "string";
    case "done":
      return isGenerationStats(v.stats);
    case "error":
      return typeof v.code === "string" && ERROR_CODES.has(v.code) && typeof v.message === "string";
    default:
      return false;
  }
}

/** GET /api/health body: server/model status plus the limits the UI should enforce before sending. */
export interface HealthResponse extends HealthStatus {
  limits: { maxMessageChars: number; numCtx: number; systemPromptMaxChars: number };
}

export function isHealthResponse(v: unknown): v is HealthResponse {
  if (!isObj(v) || !isObj(v.limits)) return false;
  const { limits } = v;
  return (
    (v.server === "up" || v.server === "down") &&
    typeof v.model === "string" &&
    typeof v.modelInstalled === "boolean" &&
    Array.isArray(v.installedModels) &&
    v.installedModels.every((m) => typeof m === "string") &&
    isNum(limits.maxMessageChars) &&
    isNum(limits.numCtx) &&
    isNum(limits.systemPromptMaxChars)
  );
}
