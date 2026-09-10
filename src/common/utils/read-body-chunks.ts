/**
 * Reads a fetch Response body to completion, forwarding each chunk via
 * `onChunk` as it arrives (if the origin server streams progressively) and
 * returning the full concatenated buffer at the end regardless. Correct
 * either way: a server that buffers everything before responding just means
 * `onChunk` fires once with the whole payload — same total latency as
 * reading the full buffer up front, no regression, and a free win whenever
 * the origin does stream.
 *
 * `onChunk` is used to forward 16-bit PCM audio to playback (see
 * LivekitRtcService.enqueuePcm), so every chunk it receives is realigned to
 * an even byte count — a raw network read can split mid-sample at any byte
 * offset (TLS record boundaries, HTTP chunking, etc. have no notion of a
 * PCM frame), and forwarding an odd-length chunk directly would silently
 * truncate/desync every sample from that point on for the rest of the
 * stream. A 1-byte carry from a short read is held and prepended to the
 * next chunk rather than dropped. The accumulated return buffer is built
 * from the original, un-realigned reads, so its total length is unaffected.
 */
export async function readBodyChunks(
  body: ReadableStream<Uint8Array>,
  onChunk?: (chunk: Buffer) => void,
): Promise<Buffer> {
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let carry = Buffer.alloc(0);

  try {
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.length === 0) continue;
      const buf = Buffer.from(value);
      chunks.push(buf);

      if (onChunk) {
        const combined = carry.length ? Buffer.concat([carry, buf]) : buf;
        const evenLength = combined.length - (combined.length % 2);
        if (evenLength > 0) {
          onChunk(combined.subarray(0, evenLength));
        }
        carry = combined.subarray(evenLength);
      }
    }
    // A trailing single-byte carry at stream end is an incomplete final
    // sample with nothing left to align it to — dropped, matching the
    // truncation behavior a non-streaming full-buffer read already has for
    // a malformed odd-length payload.
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks);
}
