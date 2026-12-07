/**
 * History window / token budgeting. Pure: no I/O, no framework imports.
 *
 * Policy: always keep the system prompt and the latest user message, then add earlier
 * turns newest-first while the estimate stays within `budgetRatio` of the context window
 * (the rest is left for the reply). Turns are dropped whole, never split.
 */
import type { ChatMessage } from "../llm/types.ts";

/** Rough per-message overhead for role markers / chat template tokens. */
const MESSAGE_OVERHEAD_TOKENS = 4;
export const DEFAULT_BUDGET_RATIO = 0.75;

/**
 * Per-character token weights, fitted to real llama3.2:3b token counts (Ollama `prompt_eval_count`)
 * for English, code, JSON, numbers, Chinese, Bengali, Hindi, Russian, French, Arabic, emoji and
 * dense strings (base64, hex, UUIDs, hashes, random IDs, URLs, minified JS).
 * Deliberately conservative: the estimate is >= the real count on every sample (English is ~1.5x over),
 * because underestimating lets the prompt overflow the context window. The measured samples live in
 * lib/chat/token-samples.fixture.ts and are enforced by context.test.ts.
 */
const TOKEN_WEIGHTS = {
  /** ASCII letters and whitespace: ~4 chars per token. */
  asciiText: 0.25,
  /** ASCII digits: llama3 splits numbers into groups of <= 3 digits. */
  asciiDigit: 0.75,
  /** ASCII punctuation/symbols: code and JSON are punctuation-dense. */
  asciiPunct: 0.75,
  /** U+0080–U+07FF (accented Latin, Cyrillic, Greek, Arabic, Hebrew): 2 UTF-8 bytes. */
  twoByte: 0.5,
  /** U+0800–U+FFFF (CJK, Indic scripts, Thai, …): 3 UTF-8 bytes; Bengali measured ~1.3 tokens/char. */
  threeByte: 1.5,
  /** Astral plane (emoji, rare CJK): 4 UTF-8 bytes. */
  fourByte: 3,
} as const;

/**
 * Random-looking ASCII strings (base64 0.71, random IDs 0.71, UUIDs 0.64, hex 0.57 tokens/char measured)
 * defeat BPE merges, so they cost far more than words. Detected per whitespace-separated word.
 */
const DENSE = {
  tokensPerChar: 0.8,
  minLength: 12,
  /** Share of the word that must be ASCII letters/digits. */
  minAlnumShare: 0.7,
  /** (short letter fragments + digit/letter switches / 2) / pieces at or above this = dense. */
  minScore: 0.5,
} as const;

const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;
const isLower = (c: number) => c >= 0x61 && c <= 0x7a;
const isDigit = (c: number) => c >= 0x30 && c <= 0x39;
const isAsciiAlnum = (c: number) => isUpper(c) || isLower(c) || isDigit(c);

function charWeight(cp: number): number {
  if (cp < 0x80) {
    if (isUpper(cp) || isLower(cp) || cp === 0x20 || (cp >= 0x09 && cp <= 0x0d)) return TOKEN_WEIGHTS.asciiText;
    if (isDigit(cp)) return TOKEN_WEIGHTS.asciiDigit;
    return TOKEN_WEIGHTS.asciiPunct;
  }
  if (cp < 0x800) return TOKEN_WEIGHTS.twoByte;
  if (cp < 0x10000) return TOKEN_WEIGHTS.threeByte;
  return TOKEN_WEIGHTS.fourByte;
}

/** Letter fragments the way camelCase splits them: "getUserById" → get, User, By, Id. */
const LETTER_FRAGMENT = /[A-Z]?[a-z]+|[A-Z]+(?![a-z])/g;

/**
 * Words and camelCase identifiers split into fragments of 3+ letters; random strings split into
 * many 1–2 letter fragments and switch between digits and letters constantly.
 */
export function isDenseWord(word: string): boolean {
  if (word.length < DENSE.minLength) return false;
  let alnum = 0;
  let switches = 0;
  let digitRuns = 0;
  for (let i = 0; i < word.length; i++) {
    const c = word.charCodeAt(i);
    if (!isAsciiAlnum(c)) continue;
    alnum++;
    const prev = i > 0 ? word.charCodeAt(i - 1) : -1;
    if (isDigit(c) && !isDigit(prev)) digitRuns++;
    if (isAsciiAlnum(prev) && isDigit(prev) !== isDigit(c)) switches++;
  }
  if (alnum < word.length * DENSE.minAlnumShare) return false;
  const fragments = word.match(LETTER_FRAGMENT) ?? [];
  const pieces = fragments.length + digitRuns;
  if (pieces === 0) return false;
  const short = fragments.filter((f) => f.length <= 2).length;
  return (short + switches / 2) / pieces >= DENSE.minScore;
}

/** Lowest per-char weight of any text: no text can cost fewer tokens per char than this. */
const MIN_TOKENS_PER_CHAR = Math.min(...Object.values(TOKEN_WEIGHTS), DENSE.tokensPerChar);

const WORD_OR_SPACE = /\S+|\s+/g;

/** Conservative token estimate (no tokenizer needed). */
export function estimateTokens(text: string): number {
  let total = 0;
  for (const [piece] of text.matchAll(WORD_OR_SPACE)) {
    let base = 0;
    let length = 0;
    for (const ch of piece) {
      base += charWeight(ch.codePointAt(0) ?? 0);
      length++;
    }
    total += isDenseWord(piece) ? Math.max(base, DENSE.tokensPerChar * length) : base;
  }
  return Math.ceil(total);
}

export function estimateMessageTokens(m: ChatMessage): number {
  return estimateTokens(m.content) + MESSAGE_OVERHEAD_TOKENS;
}

/**
 * Group history into turns: a user message plus the assistant replies after it.
 * Assistant messages with no preceding user message form their own turn.
 */
export function groupTurns(history: ChatMessage[]): ChatMessage[][] {
  const turns: ChatMessage[][] = [];
  for (const m of history) {
    const current = turns.at(-1);
    if (m.role === "user" || !current) turns.push([m]);
    else current.push(m);
  }
  return turns;
}

export interface BuildContextInput {
  systemPrompt: string;
  /** Conversation without the system prompt; the last entry must be the new user message. */
  messages: ChatMessage[];
  numCtx: number;
  budgetRatio?: number;
  /**
   * Multiplier on every estimate (default 1). Set > 1 after the server reports that the real
   * prompt was larger than estimated, so the retry trims enough.
   */
  tokenScale?: number;
}

export interface ContextResult {
  /** What goes to the model: system prompt first, then the kept history, then the latest user message. */
  messages: ChatMessage[];
  /** Number of earlier messages left out. */
  trimmedCount: number;
  estimatedTokens: number;
  budgetTokens: number;
  /** True when even the system prompt + latest message do not fit the budget. */
  overBudget: boolean;
}

export function buildContext({
  systemPrompt,
  messages,
  numCtx,
  budgetRatio = DEFAULT_BUDGET_RATIO,
  tokenScale = 1,
}: BuildContextInput): ContextResult {
  const budgetTokens = Math.floor(numCtx * budgetRatio);
  const cost = (m: ChatMessage) => Math.ceil(estimateMessageTokens(m) * tokenScale);
  const system: ChatMessage = { role: "system", content: systemPrompt };
  const latest = messages.at(-1);
  if (!latest) {
    return { messages: [system], trimmedCount: 0, estimatedTokens: cost(system), budgetTokens, overBudget: false };
  }

  let used = cost(system) + cost(latest);
  const turns = groupTurns(messages.slice(0, -1));
  const kept: ChatMessage[][] = [];

  for (let i = turns.length - 1; i >= 0; i--) {
    const turnCost = turns[i].reduce((sum, m) => sum + cost(m), 0);
    // Stop at the first turn that does not fit, so the kept history stays contiguous.
    if (used + turnCost > budgetTokens) break;
    used += turnCost;
    kept.unshift(turns[i]);
  }

  const keptHistory = kept.flat();
  return {
    messages: [system, ...keptHistory, latest],
    trimmedCount: messages.length - 1 - keptHistory.length,
    estimatedTokens: used,
    budgetTokens,
    overBudget: used > budgetTokens,
  };
}

/**
 * Upper bound on how many characters of earlier history could ever fit the server's budget
 * (every char costs at least MIN_TOKENS_PER_CHAR tokens). History beyond this is always trimmed.
 */
export function maxUsefulHistoryChars(numCtx: number, budgetRatio = DEFAULT_BUDGET_RATIO): number {
  return Math.ceil((numCtx * budgetRatio) / MIN_TOKENS_PER_CHAR);
}

export interface LimitedHistory {
  messages: ChatMessage[];
  /** Earlier messages left out of the request; add to the server's `trimmedCount` for the notice. */
  droppedCount: number;
}

/**
 * Client-side transport bound: keep the latest message plus the newest whole turns whose total
 * length stays within `maxChars` (use maxUsefulHistoryChars). It never drops a turn that buildContext
 * could have kept, so the request body stays small no matter how long the conversation gets.
 */
export function limitHistoryForRequest(messages: ChatMessage[], maxChars: number): LimitedHistory {
  const latest = messages.at(-1);
  if (!latest) return { messages: [], droppedCount: 0 };
  const turns = groupTurns(messages.slice(0, -1));
  const kept: ChatMessage[][] = [];
  let chars = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    const len = turns[i].reduce((sum, m) => sum + m.content.length, 0);
    if (chars + len > maxChars) break;
    chars += len;
    kept.unshift(turns[i]);
  }
  const keptHistory = kept.flat();
  return { messages: [...keptHistory, latest], droppedCount: messages.length - 1 - keptHistory.length };
}
