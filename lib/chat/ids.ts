/** Random id matching the server's conversationId pattern (`[A-Za-z0-9_-]+`). */
export function newId(): string {
  const c = globalThis.crypto;
  // randomUUID only exists in secure contexts (https or localhost); getRandomValues works everywhere.
  if (typeof c.randomUUID === "function") return c.randomUUID();
  const bytes = c.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
