import { NotFoundException } from '@nestjs/common';
import { KnowledgeService } from './knowledge.service';
import { InMemoryKnowledgeRepository } from './repositories/in-memory-knowledge.repository';
import { DEFAULT_RETRIEVAL_BUDGET_MS } from './knowledge-context';

/** Fake OpenAI embeddings: a fixed 2-d vector per keyword, so search is predictable. */
function embeddingsFetch() {
  return jest.fn(async (_url: string, init: RequestInit) => {
    const { input } = JSON.parse(init.body as string) as { input: string[] };
    const vec = (t: string) => (/price|cost|999/i.test(t) ? [1, 0] : [0, 1]);
    return new Response(
      JSON.stringify({
        data: input.map((t, index) => ({ index, embedding: vec(t) })),
      }),
      { status: 200 },
    );
  });
}

async function waitFor(check: () => Promise<boolean>) {
  for (let i = 0; i < 50; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('timed out');
}

describe('KnowledgeService', () => {
  const originalFetch = global.fetch;
  let repo: InMemoryKnowledgeRepository;
  let service: KnowledgeService;

  beforeEach(() => {
    repo = new InMemoryKnowledgeRepository();
    service = new KnowledgeService(repo, { get: () => 'platform-key' } as any);
    global.fetch = embeddingsFetch() as any;
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('ingests typed text to ready chunks and retrieves the closest passage', async () => {
    const kb = await service.createBase('alice', 'Support');
    const source = await service.addText(
      'alice',
      kb.kbId,
      'Pricing',
      'Pro costs 999 a month.\n\nWe deliver across Noida.',
    );
    expect(source.status).toBe('processing');

    await waitFor(
      async () =>
        (await repo.findSource(source.sourceId, 'alice'))?.status === 'ready',
    );
    const hits = await service.retrieve(
      { mode: 'retrieve', ownerId: 'alice', kbIds: [kb.kbId] },
      'what is the price',
      undefined,
    );
    expect(hits[0]).toMatchObject({ title: 'Pricing' });
    expect(hits[0].text).toContain('999');
  });

  it('keeps tenants apart: another owner gets 404s and finds nothing', async () => {
    const kb = await service.createBase('alice', 'Support');
    const source = await service.addText(
      'alice',
      kb.kbId,
      'Pricing',
      'Pro costs 999.',
    );
    await waitFor(
      async () =>
        (await repo.findSource(source.sourceId, 'alice'))?.status === 'ready',
    );

    await expect(
      service.listSources('mallory', kb.kbId),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.deleteBase('mallory', kb.kbId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      service.addText('mallory', kb.kbId, 'x', 'y'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(
      await service.retrieve(
        { mode: 'retrieve', ownerId: 'mallory', kbIds: [kb.kbId] },
        'price',
        undefined,
      ),
    ).toEqual([]);
    expect(await service.prepareForCall('mallory', [kb.kbId])).toEqual({
      mode: 'none',
    });
  });

  it('chooses inline mode for a small base', async () => {
    const kb = await service.createBase('alice', 'Support');
    const source = await service.addFaqs('alice', kb.kbId, undefined, [
      { question: 'Do you deliver?', answer: 'Yes, across Noida.' },
    ]);
    await waitFor(
      async () =>
        (await repo.findSource(source.sourceId, 'alice'))?.status === 'ready',
    );
    const knowledge = await service.prepareForCall('alice', [kb.kbId]);
    expect(knowledge.mode).toBe('inline');
    expect(knowledge.mode === 'inline' && knowledge.block).toContain(
      'Q: Do you deliver?',
    );
  });

  it('lists bases with their source, passage and processing counts', async () => {
    const empty = await service.createBase('alice', 'Empty');
    const kb = await service.createBase('alice', 'Support');
    const source = await service.addText('alice', kb.kbId, 'Pricing', 'Pro costs 999.');
    await waitFor(async () => (await repo.findSource(source.sourceId, 'alice'))?.status === 'ready');

    const list = await service.listBases('alice');
    expect(list.find((b) => b.kbId === kb.kbId)).toMatchObject({
      sourceCount: 1,
      chunkCount: 1,
      processingCount: 0,
    });
    expect(list.find((b) => b.kbId === empty.kbId)).toMatchObject({ sourceCount: 0, chunkCount: 0 });
    expect(await service.listBases('mallory')).toEqual([]);
  });

  it('re-fetches web pages only', async () => {
    const kb = await service.createBase('alice', 'Support');
    const text = await service.addText('alice', kb.kbId, 'Pricing', 'Pro costs 999.');
    await expect(service.refetch('alice', kb.kbId, text.sourceId)).rejects.toThrow(
      'Only web pages can be fetched again',
    );
    await expect(service.refetch('mallory', kb.kbId, text.sourceId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('records why an ingest failed', async () => {
    global.fetch = jest.fn(
      async () => new Response('bad key', { status: 401 }),
    ) as any;
    const kb = await service.createBase('alice', 'Support');
    const source = await service.addText(
      'alice',
      kb.kbId,
      'Pricing',
      'Pro costs 999.',
    );
    await waitFor(
      async () =>
        (await repo.findSource(source.sourceId, 'alice'))?.status === 'failed',
    );
    expect((await repo.findSource(source.sourceId, 'alice'))?.error).toContain(
      '401',
    );
  });

  it('gives up within the retrieval budget instead of holding the turn', async () => {
    const kb = await service.createBase('alice', 'Support');
    // Embeddings that never answer until aborted.
    global.fetch = jest.fn(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) =>
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          ),
        ),
    ) as any;
    const started = Date.now();
    const hits = await service.retrieve(
      { mode: 'retrieve', ownerId: 'alice', kbIds: [kb.kbId] },
      'price',
      undefined,
    );
    expect(hits).toEqual([]);
    expect(Date.now() - started).toBeLessThan(DEFAULT_RETRIEVAL_BUDGET_MS + 200);
  });
});
