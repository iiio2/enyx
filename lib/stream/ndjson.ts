/** Newline-delimited JSON reader. Works in the browser and in Node (web streams). */

export class NdjsonParseError extends Error {
  readonly line: string;
  constructor(line: string, options?: { cause?: unknown }) {
    super("Malformed NDJSON line", options);
    this.name = "NdjsonParseError";
    this.line = line;
  }
}

/** Split text chunks into complete lines, buffering partial lines across chunk boundaries. */
export async function* splitLines(chunks: AsyncIterable<string>): AsyncGenerator<string, void, undefined> {
  let buffer = "";
  for await (const chunk of chunks) {
    buffer += chunk;
    let nl = buffer.indexOf("\n");
    while (nl !== -1) {
      const line = buffer.slice(0, nl).replace(/\r$/, "");
      buffer = buffer.slice(nl + 1);
      if (line.trim()) yield line;
      nl = buffer.indexOf("\n");
    }
  }
  if (buffer.trim()) yield buffer;
}

async function* decode(stream: ReadableStream<Uint8Array>): AsyncGenerator<string, void, undefined> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        const rest = decoder.decode();
        if (rest) yield rest;
        return;
      }
      // stream: true keeps multi-byte characters split across chunks intact.
      yield decoder.decode(value, { stream: true });
    }
  } finally {
    // Consumer stopped early (parse error, break, return): cancel the body so the HTTP
    // connection closes and the server stops generating instead of running to its timeout.
    if (!finished) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** Parse each line as JSON. Throws NdjsonParseError on the first malformed line. */
export async function* readNdjson(source: ReadableStream<Uint8Array> | AsyncIterable<string>): AsyncGenerator<unknown, void, undefined> {
  const chunks = source instanceof ReadableStream ? decode(source) : source;
  for await (const line of splitLines(chunks)) {
    try {
      yield JSON.parse(line) as unknown;
    } catch (e) {
      throw new NdjsonParseError(line, { cause: e });
    }
  }
}
