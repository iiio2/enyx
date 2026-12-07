import { describe, expect, it } from "vitest";
import { readJsonBody } from "./body.ts";

async function* chunks(...parts: (string | Uint8Array)[]) {
  for (const p of parts) yield p;
}

describe("readJsonBody", () => {
  it("parses JSON split across chunks", async () => {
    expect(await readJsonBody(chunks('{"a":', "1}"), 100)).toEqual({ ok: true, value: { a: 1 } });
  });

  it.each([
    ["invalid JSON", ["{oops"], "not valid JSON"],
    ["an empty body", ["  "], "empty"],
    ["invalid UTF-8", [new Uint8Array([0x7b, 0xff, 0x7d])], "UTF-8"],
  ])("returns a typed BAD_REQUEST for %s", async (_, parts, text) => {
    const r = await readJsonBody(chunks(...parts), 100);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("BAD_REQUEST");
      expect(r.error.status).toBe(400);
      expect(r.error.message).toContain(text);
    }
  });

  it("returns a typed 413 MESSAGE_TOO_LONG past the byte limit, after draining the body", async () => {
    let drained = 0;
    async function* big() {
      for (let i = 0; i < 10; i++) {
        drained++;
        yield new Uint8Array(1024);
      }
    }
    const r = await readJsonBody(big(), 2048);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("MESSAGE_TOO_LONG");
      expect(r.error.status).toBe(413);
    }
    expect(drained).toBe(10);
  });

  it("counts bytes, not characters", async () => {
    const r = await readJsonBody(chunks(JSON.stringify({ t: "€".repeat(40) })), 100); // 40 × 3 bytes
    expect(r.ok).toBe(false);
  });
});
