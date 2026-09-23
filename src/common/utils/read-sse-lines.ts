import {
  readWithIdleTimeout,
  STREAM_IDLE_TIMEOUT_MS,
} from './read-body-chunks';

/**
 * Reads a fetch Response body as newline-delimited SSE lines, buffering
 * across chunk boundaries. Yields raw trimmed non-empty lines (e.g.
 * `data: {...}`, `event: message_start`) — callers interpret them. Rejects
 * if the stream goes quiet for `idleTimeoutMs` (see STREAM_IDLE_TIMEOUT_MS).
 */
export async function* readSseLines(
  body: ReadableStream<Uint8Array>,
  idleTimeoutMs = STREAM_IDLE_TIMEOUT_MS,
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const { done, value } = await readWithIdleTimeout(reader, idleTimeoutMs);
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
