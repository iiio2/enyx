import type { NextApiRequest, NextApiResponse } from "next";
import { loadConfig } from "@/lib/config";
import { checkHealth } from "@/lib/llm/client";
import type { ChatErrorBody, HealthResponse } from "@/lib/chat/protocol";
import { LIMITS } from "@/lib/chat/validation";

export default async function handler(req: NextApiRequest, res: NextApiResponse<HealthResponse | ChatErrorBody>) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ type: "error", code: "BAD_REQUEST", message: "Use GET." });
  }
  const cfg = loadConfig();
  const health = await checkHealth(cfg);
  res.setHeader("Cache-Control", "no-store");
  return res.status(200).json({
    ...health,
    limits: { maxMessageChars: cfg.maxMessageChars, numCtx: cfg.numCtx, systemPromptMaxChars: LIMITS.systemPromptMaxChars },
  });
}
