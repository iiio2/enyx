import { describe, expect, it } from "vitest";
import type { GenerationStats } from "../llm/types.ts";
import { formatStats, statDetails } from "./format.ts";

const base: GenerationStats = {
  model: "llama3.2:3b",
  totalDurationNs: 1.9e9,
  loadDurationNs: 2.5e8,
  promptEvalCount: 30,
  promptEvalDurationNs: 1e8,
  evalCount: 76,
  evalDurationNs: 1.8e9,
  tokensPerSecond: 42.2,
  timeToFirstTokenMs: 310,
  wallTimeMs: 1830,
  doneReason: "stop",
};

describe("formatStats", () => {
  it("formats time, rate and token count", () => {
    expect(formatStats(base)).toBe("1.8 s · 42 tok/s · 76 tokens");
    expect(formatStats({ ...base, wallTimeMs: 12_400, tokensPerSecond: 7.25, evalCount: 1 })).toBe("12 s · 7.3 tok/s · 1 token");
  });

  it("omits the rate when the server reported no eval time", () => {
    expect(formatStats({ ...base, tokensPerSecond: 0 })).toBe("1.8 s · 76 tokens");
  });
});

describe("statDetails", () => {
  it("lists the server timings and flags a length cut-off", () => {
    const rows = Object.fromEntries(statDetails({ ...base, doneReason: "length" }).map((r) => [r.label, r.value]));
    expect(rows["Time to first token"]).toBe("0.3 s");
    expect(rows["Model load"]).toBe("0.3 s");
    expect(rows["Prompt"]).toBe("30 tokens in 0.1 s (300 tok/s)");
    expect(rows["Stopped because"]).toMatch(/max reply length/);
    expect(Object.fromEntries(statDetails({ ...base, timeToFirstTokenMs: null }).map((r) => [r.label, r.value]))["Time to first token"]).toBe("not measured");
  });
});
