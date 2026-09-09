/**
 * Reads a fetch Response body as newline-delimited SSE lines, buffering
 * across chunk boundaries. Yields raw trimmed non-empty lines (e.g.
 * `data: {...}`, `event: message_start`) — callers interpret them.
 */
export async function* readSseLines(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let newlineIndex: number;
      while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newlineIndex).trim();
        buffer = buffer.slice(newlineIndex + 1);
        if (line) yield line;
      }
    }
    const last = buffer.trim();
    if (last) yield last;
  } finally {
    reader.releaseLock();
  }
}
