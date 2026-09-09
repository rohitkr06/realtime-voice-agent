import { readBodyChunks } from './read-body-chunks';

function streamOf(chunks: number[][]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(new Uint8Array(c));
      controller.close();
    },
  });
}

describe('readBodyChunks', () => {
  it('forwards each chunk via onChunk and returns the full concatenated buffer', async () => {
    const seen: Buffer[] = [];
    const body = streamOf([[1, 2, 3], [4, 5], [6]]);

    const result = await readBodyChunks(body, (chunk) => seen.push(chunk));

    expect(seen.map((b) => Array.from(b))).toEqual([[1, 2, 3], [4, 5], [6]]);
    expect(Array.from(result)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('works with no onChunk callback (buffer-only usage)', async () => {
    const body = streamOf([[9, 9], [8]]);
    const result = await readBodyChunks(body);
    expect(Array.from(result)).toEqual([9, 9, 8]);
  });

  it('handles a single-chunk (non-progressively-streamed) response the same way', async () => {
    const seen: Buffer[] = [];
    const body = streamOf([[1, 2, 3, 4, 5]]);
    const result = await readBodyChunks(body, (chunk) => seen.push(chunk));
    expect(seen.length).toBe(1);
    expect(Array.from(result)).toEqual([1, 2, 3, 4, 5]);
  });
});
