import { Injectable } from '@nestjs/common';
import type { KnowledgeRepository } from '../interfaces/knowledge-repository.interface';
import type {
  KnowledgeBaseRecord,
  KnowledgeChunkRecord,
  KnowledgeHit,
  KnowledgeSourceRecord,
} from '../knowledge.types';
import { cosineScore, summarizeSources } from '../knowledge-context';

/** Memory mode (local dev): brute-force cosine over every chunk. */
@Injectable()
export class InMemoryKnowledgeRepository implements KnowledgeRepository {
  private readonly bases = new Map<string, KnowledgeBaseRecord>();
  private readonly sources = new Map<string, KnowledgeSourceRecord>();
  private chunks: KnowledgeChunkRecord[] = [];

  async createBase(base: KnowledgeBaseRecord) {
    this.bases.set(base.kbId, { ...base });
    return { ...base };
  }

  async listBases(ownerId: string) {
    return [...this.bases.values()]
      .filter((b) => b.ownerId === ownerId)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async findBase(kbId: string, ownerId: string) {
    const base = this.bases.get(kbId);
    return base?.ownerId === ownerId ? { ...base } : null;
  }

  async renameBase(kbId: string, ownerId: string, name: string) {
    const base = this.bases.get(kbId);
    if (base?.ownerId !== ownerId) return null;
    Object.assign(base, { name, updatedAt: Date.now() });
    return { ...base };
  }

  async deleteBase(kbId: string, ownerId: string) {
    if (this.bases.get(kbId)?.ownerId !== ownerId) return false;
    this.bases.delete(kbId);
    for (const s of [...this.sources.values()]) {
      if (s.kbId === kbId) this.sources.delete(s.sourceId);
    }
    this.chunks = this.chunks.filter((c) => c.kbId !== kbId);
    return true;
  }

  async createSource(source: KnowledgeSourceRecord) {
    this.sources.set(source.sourceId, { ...source });
    return { ...source };
  }

  async updateSource(
    sourceId: string,
    ownerId: string,
    patch: Partial<KnowledgeSourceRecord>,
  ) {
    const source = this.sources.get(sourceId);
    if (source?.ownerId === ownerId)
      Object.assign(source, patch, { updatedAt: Date.now() });
  }

  async listSources(kbId: string, ownerId: string) {
    return [...this.sources.values()]
      .filter((s) => s.kbId === kbId && s.ownerId === ownerId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((s) => ({ ...s }));
  }

  async listReadySources(kbIds: string[], ownerId: string) {
    return [...this.sources.values()]
      .filter(
        (s) =>
          kbIds.includes(s.kbId) &&
          s.ownerId === ownerId &&
          s.status === 'ready',
      )
      .map((s) => ({ ...s }));
  }

  async findSource(sourceId: string, ownerId: string) {
    const source = this.sources.get(sourceId);
    return source?.ownerId === ownerId ? { ...source } : null;
  }

  async summarizeSources(ownerId: string) {
    return summarizeSources(
      [...this.sources.values()].filter((s) => s.ownerId === ownerId),
    );
  }

  async deleteSource(sourceId: string, ownerId: string) {
    if (this.sources.get(sourceId)?.ownerId !== ownerId) return false;
    this.sources.delete(sourceId);
    this.chunks = this.chunks.filter((c) => c.sourceId !== sourceId);
    return true;
  }

  async listProcessing() {
    return [...this.sources.values()].filter((s) => s.status === 'processing');
  }

  async replaceChunks(
    sourceId: string,
    ownerId: string,
    chunks: KnowledgeChunkRecord[],
  ) {
    this.chunks = this.chunks.filter(
      (c) => !(c.sourceId === sourceId && c.ownerId === ownerId),
    );
    this.chunks.push(...chunks);
  }

  async search(
    ownerId: string,
    kbIds: string[],
    queryVector: number[],
    topK: number,
  ) {
    return this.chunks
      .filter((c) => c.ownerId === ownerId && kbIds.includes(c.kbId))
      .map((c): KnowledgeHit => ({
        sourceId: c.sourceId,
        title: this.sources.get(c.sourceId)?.title ?? '',
        text: c.text,
        score: cosineScore(queryVector, c.embedding),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  }
}
