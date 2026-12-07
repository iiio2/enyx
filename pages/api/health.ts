import type { NextApiRequest, NextApiResponse } from "next";
import { loadConfig } from "@/lib/config";
import { checkHealth } from "@/lib/llm/client";
import type { HealthStatus } from "@/lib/llm/types";

export default async function handler(req: NextApiRequest, res: NextApiResponse<HealthStatus | { error: string }>) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const health = await checkHealth(loadConfig());
  res.setHeader("Cache-Control", "no-store");
  return res.status(200).json(health);
}
