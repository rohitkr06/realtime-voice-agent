/**
 * OpenAI text-embedding-3-small at 512 dimensions (Matryoshka-truncated:
 * a third of the storage of 1536 for a small recall cost). Raw fetch, per
 * the provider convention. The Atlas vector index is built for exactly this
 * model and size — changing either means re-embedding every chunk.
 * ponytail: OpenAI only. A multilingual model (BGE-M3) if Hindi/Hinglish
 * recall proves weak on real content (ROADMAP phase 3).
 */
export const EMBEDDING_MODEL = 'text-embedding-3-small';
export const EMBEDDING_DIMENSIONS = 512;
const BATCH_SIZE = 96;
const URL = 'https://api.openai.com/v1/embeddings';

export async function embedTexts(
  texts: string[],
  apiKey: string,
  signal?: AbortSignal,
): Promise<number[][]> {
  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    const batch = texts.slice(i, i + BATCH_SIZE);
    const res = await fetch(URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: EMBEDDING_MODEL,
        input: batch,
        dimensions: EMBEDDING_DIMENSIONS,
      }),
      signal: signal ?? AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      throw new Error(
        `OpenAI embeddings error (${res.status}): ${(await res.text()).slice(0, 300)}`,
      );
    }
    const body = (await res.json()) as {
      data: { index: number; embedding: number[] }[];
    };
    for (const row of [...body.data].sort((a, b) => a.index - b.index)) {
      vectors.push(row.embedding);
    }
  }
  return vectors;
}
