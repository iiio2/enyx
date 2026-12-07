import type { NextApiRequest, NextApiResponse } from "next";
import { loadConfig } from "@/lib/config";
import { LlmError } from "@/lib/llm/errors";
import { readJsonBody, tooLargeError } from "@/lib/http/body";
import { encodeEvent, type ChatErrorBody, type ChatStreamEvent } from "@/lib/chat/protocol";
import { openChatStream, type OpenedChat } from "@/lib/chat/run";
import { prepareChat } from "@/lib/chat/service";

/**
 * Far above any real request: the client sends at most maxUsefulHistoryChars of history
 * (lib/chat/context.ts), and buildContext trims the rest. There is no message-count cap.
 */
const MAX_BODY_BYTES = 2 * 1024 * 1024;

export const config = {
  api: {
    // Parsed by readJsonBody so bad JSON / oversized bodies get the typed error shape, not plain text.
    bodyParser: false,
    responseLimit: false,
  },
};

function sendError(res: NextApiResponse, err: LlmError, conversationId?: string) {
  const body: ChatErrorBody = { type: "error", code: err.code, message: err.message, conversationId };
  res.status(err.status).json(body);
}

function logUnexpected(err: LlmError) {
  if (err.code === "LLM_ERROR") console.error("[api/chat]", err.message, err.cause);
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    const body: ChatErrorBody = { type: "error", code: "BAD_REQUEST", message: "Use POST." };
    return res.status(405).json(body);
  }

  if (Number(req.headers["content-length"]) > MAX_BODY_BYTES) {
    res.setHeader("Connection", "close");
    return sendError(res, tooLargeError(MAX_BODY_BYTES));
  }
  const body = await readJsonBody(req, MAX_BODY_BYTES);
  if (!body.ok) return sendError(res, body.error);

  const cfg = loadConfig();
  const prepared = prepareChat(body.value, cfg);
  if (!prepared.ok) return sendError(res, prepared.error);
  const { conversationId } = prepared.value.request;

  // Abort generation when the client goes away (Stop button, tab closed, switched chat).
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) controller.abort();
  });

  // Resolves once the first event arrives, so "server down" / "model missing" / timeout while
  // loading / context overflow still get a proper HTTP status.
  let opened: OpenedChat;
  try {
    opened = await openChatStream({ prepared: prepared.value, config: cfg, signal: controller.signal });
  } catch (e) {
    const err = e instanceof LlmError ? e : new LlmError("LLM_ERROR", "Something went wrong while generating a reply.", { cause: e });
    if (err.code === "ABORTED") return void res.end();
    logUnexpected(err);
    return sendError(res, err, conversationId);
  }
  const { context, first, events } = opened;

  res.writeHead(200, {
    "Content-Type": "application/x-ndjson; charset=utf-8",
    // no-transform keeps the compression middleware from buffering the stream.
    "Cache-Control": "no-store, no-transform",
    "X-Accel-Buffering": "no",
  });
  const write = (event: ChatStreamEvent) => {
    if (!res.writableEnded) res.write(encodeEvent(event));
  };

  write({ type: "start", conversationId, model: cfg.model, context });
  try {
    if (!first.done) write({ ...first.value, conversationId });
    for await (const event of events) write({ ...event, conversationId });
  } catch (e) {
    const err = e instanceof LlmError ? e : new LlmError("LLM_ERROR", "The reply stopped unexpectedly.", { cause: e });
    if (err.code !== "ABORTED") {
      logUnexpected(err);
      write({ type: "error", conversationId, code: err.code, message: err.message });
    }
  }
  res.end();
}
