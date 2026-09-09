/**
 * Reads a fetch Response body to completion, forwarding each chunk via
 * `onChunk` as it arrives (if the origin server streams progressively) and
 * returning the full concatenated buffer at the end regardless. Correct
 * either way: a server that buffers everything before responding just means
 * `onChunk` fires once with the whole payload — same total latency as
 * reading the full buffer up front, no regression, and a free win whenever
 * the origin does stream.
 */
export async function readBodyChunks(
  body: ReadableStream<Uint8Array>,
  onChunk?: (chunk: Buffer) => void,
): Promise<Buffer> {
  const reader = body.getReader();
  const chunks: Buffer[] = [];

  try {
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.length === 0) continue;
      const buf = Buffer.from(value);
      chunks.push(buf);
      onChunk?.(buf);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks);
}
