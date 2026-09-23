import { readBodyChunks } from './read-body-chunks';
import { readSseLines } from './read-sse-lines';

function streamOf(chunks: number[][]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(new Uint8Array(c));
      controller.close();
    },
  });
}

describe('readBodyChunks', () => {
  it('forwards each chunk via onChunk and returns the full concatenated buffer (already-aligned chunks)', async () => {
    const seen: Buffer[] = [];
    const body = streamOf([[1, 2, 3, 4], [5, 6], [7, 8]]);

    const result = await readBodyChunks(body, (chunk) => seen.push(chunk));

    expect(seen.map((b) => Array.from(b))).toEqual([[1, 2, 3, 4], [5, 6], [7, 8]]);
    expect(Array.from(result)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('works with no onChunk callback (buffer-only usage)', async () => {
    const body = streamOf([[9, 9], [8]]);
    const result = await readBodyChunks(body);
    expect(Array.from(result)).toEqual([9, 9, 8]);
  });

  it('handles a single-chunk (non-progressively-streamed) response the same way', async () => {
    const seen: Buffer[] = [];
    const body = streamOf([[1, 2, 3, 4, 5, 6]]);
    const result = await readBodyChunks(body, (chunk) => seen.push(chunk));
    expect(seen.length).toBe(1);
    expect(Array.from(result)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('realigns odd-length network chunks to even byte boundaries instead of corrupting 16-bit PCM samples', async () => {
    // A network read can split anywhere — here byte 3 (0x03) and byte 4
    // (0x04) belong to the SAME 16-bit sample but land in different reads.
    // Naively converting each raw chunk to Int16 independently (as the old
    // behavior did) would drop byte 3 as a trailing odd byte, then
    // misinterpret every subsequent byte pair — corrupting/desyncing the
    // rest of the audio. The fix carries the odd byte forward instead.
    const seen: Buffer[] = [];
    const body = streamOf([
      [1, 2, 3], // 3 bytes: one full sample (1,2) + a lone leading byte of the next (3)
      [4, 5, 6], // byte 4 completes the carried sample; 5,6 is another full sample
      [7, 8], // one more full sample
    ]);

    const result = await readBodyChunks(body, (chunk) => seen.push(chunk));

    // Every chunk handed to onChunk has an even length.
    for (const chunk of seen) {
      expect(chunk.length % 2).toBe(0);
    }
    // No bytes lost or reordered — concatenating what onChunk received
    // reproduces the exact original byte stream.
    expect(Buffer.concat(seen).equals(Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]))).toBe(true);
    // The returned full buffer (built from raw reads) is unaffected either way.
    expect(Array.from(result)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('drops a trailing single-byte carry at stream end (incomplete final sample, nothing to align to)', async () => {
    const seen: Buffer[] = [];
    const body = streamOf([[1, 2, 3]]);

    await readBodyChunks(body, (chunk) => seen.push(chunk));

    expect(Buffer.concat(seen).equals(Buffer.from([1, 2]))).toBe(true);
  });
});

/** Sends the given chunks, then goes silent without ever closing. */
function stallingStreamOf(chunks: number[][]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(new Uint8Array(c));
    },
  });
}

describe('stream idle timeout', () => {
  it('rejects a body that stalls mid-stream instead of hanging forever', async () => {
    const seen: Buffer[] = [];
    await expect(
      readBodyChunks(stallingStreamOf([[1, 2]]), (c) => seen.push(c), 50),
    ).rejects.toThrow(/stalled/);
    // What arrived before the stall was still forwarded.
    expect(seen).toHaveLength(1);
  });

  it('rejects a stalled SSE stream too', async () => {
    const body = stallingStreamOf([Array.from(Buffer.from('data: {"x":1}\n'))]);
    const lines: string[] = [];
    await expect(
      (async () => {
        for await (const line of readSseLines(body, 50)) lines.push(line);
      })(),
    ).rejects.toThrow(/stalled/);
    expect(lines).toEqual(['data: {"x":1}']);
  });
});
