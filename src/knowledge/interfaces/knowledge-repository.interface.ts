import type {
  KnowledgeBaseRecord,
  KnowledgeChunkRecord,
  KnowledgeHit,
  KnowledgeSourceRecord,
  KnowledgeSourceSummary,
} from '../knowledge.types';

export const KNOWLEDGE_REPOSITORY = Symbol('KNOWLEDGE_REPOSITORY');

/** Every method is owner-scoped: a foreign id behaves exactly like a missing one. */
export interface KnowledgeRepository {
  createBase(base: KnowledgeBaseRecord): Promise<KnowledgeBaseRecord>;
  listBases(ownerId: string): Promise<KnowledgeBaseRecord[]>;
  findBase(kbId: string, ownerId: string): Promise<KnowledgeBaseRecord | null>;
  renameBase(
    kbId: string,
    ownerId: string,
    name: string,
  ): Promise<KnowledgeBaseRecord | null>;
  /** Removes the base with its sources and chunks. */
  deleteBase(kbId: string, ownerId: string): Promise<boolean>;

  createSource(source: KnowledgeSourceRecord): Promise<KnowledgeSourceRecord>;
  updateSource(
    sourceId: string,
    ownerId: string,
    patch: Partial<
      Pick<
        KnowledgeSourceRecord,
        'status' | 'error' | 'text' | 'charCount' | 'chunkCount'
      >
    >,
  ): Promise<void>;
  listSources(kbId: string, ownerId: string): Promise<KnowledgeSourceRecord[]>;
  /** Ready sources across several bases (call start: inline or retrieve). */
  listReadySources(
    kbIds: string[],
    ownerId: string,
  ): Promise<KnowledgeSourceRecord[]>;
  findSource(
    sourceId: string,
    ownerId: string,
  ): Promise<KnowledgeSourceRecord | null>;
  /** Removes the source with its chunks. */
  deleteSource(sourceId: string, ownerId: string): Promise<boolean>;
  /** Sources left 'processing' by a restart (every owner). */
  listProcessing(): Promise<KnowledgeSourceRecord[]>;
  /** Per-base counts for the owner's knowledge-base list, keyed by kbId. */
  summarizeSources(
    ownerId: string,
  ): Promise<Map<string, KnowledgeSourceSummary>>;

  /** Replaces the source's chunks. */
  replaceChunks(
    sourceId: string,
    ownerId: string,
    chunks: KnowledgeChunkRecord[],
  ): Promise<void>;
  search(
    ownerId: string,
    kbIds: string[],
    queryVector: number[],
    topK: number,
  ): Promise<KnowledgeHit[]>;
}
