import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { KnowledgeRepository } from '../../knowledge/interfaces/knowledge-repository.interface';
import type {
  KnowledgeBaseRecord,
  KnowledgeChunkRecord,
  KnowledgeHit,
  KnowledgeSourceKind,
  KnowledgeSourceRecord,
  KnowledgeSourceStatus,
} from '../../knowledge/knowledge.types';
import {
  cosineScore,
  summarizeSources,
} from '../../knowledge/knowledge-context';
import { EMBEDDING_DIMENSIONS } from '../../knowledge/embeddings';
import {
  KnowledgeBaseDocument,
  KnowledgeBaseEntity,
  KnowledgeChunkDocument,
  KnowledgeChunkEntity,
  KnowledgeSourceDocument,
  KnowledgeSourceEntity,
} from './schemas/knowledge.schema';

const VECTOR_INDEX = 'knowledge_chunks_vector';
/** Brute-force fallback ceiling (Mongo without Atlas Search). */
const FALLBACK_MAX_CHUNKS = 5_000;

/**
 * Atlas Vector Search over knowledge_chunks, filtered by owner and base in
 * the same query — tenant scoping is part of the search, not a post-filter.
 *
 * The vector index is created on boot when missing (one index for every
 * owner's chunks; M0 allows three search indexes). A deployment that isn't
 * Atlas has no $vectorSearch, so search there falls back to scoring the
 * owner's chunks in-process.
 */
@Injectable()
export class MongoKnowledgeRepository
  implements KnowledgeRepository, OnModuleInit
{
  private readonly logger = new Logger(MongoKnowledgeRepository.name);
  /** False once the deployment has shown it has no Atlas Search. */
  private vectorSearchAvailable = true;

  constructor(
    @InjectModel(KnowledgeBaseEntity.name)
    private readonly baseModel: Model<KnowledgeBaseDocument>,
    @InjectModel(KnowledgeSourceEntity.name)
    private readonly sourceModel: Model<KnowledgeSourceDocument>,
    @InjectModel(KnowledgeChunkEntity.name)
    private readonly chunkModel: Model<KnowledgeChunkDocument>,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      const existing = (await this.chunkModel.collection
        .listSearchIndexes(VECTOR_INDEX)
        .toArray()) as {
        name: string;
      }[];
      if (existing.length > 0) return;
      await this.chunkModel.collection.createSearchIndex({
        name: VECTOR_INDEX,
        type: 'vectorSearch',
        definition: {
          fields: [
            {
              type: 'vector',
              path: 'embedding',
              numDimensions: EMBEDDING_DIMENSIONS,
              similarity: 'cosine',
            },
            { type: 'filter', path: 'ownerId' },
            { type: 'filter', path: 'kbId' },
          ],
        },
      });
      this.logger.log(
        `Created Atlas vector index "${VECTOR_INDEX}" (builds in the background)`,
      );
    } catch (err) {
      this.vectorSearchAvailable = false;
      this.logger.warn(
        `Atlas Vector Search unavailable (${(err as Error).message}); knowledge search will score chunks in-process`,
      );
    }
  }

  async createBase(base: KnowledgeBaseRecord) {
    await this.baseModel.create(base);
    return base;
  }

  async listBases(ownerId: string) {
    const docs = await this.baseModel
      .find({ ownerId })
      .sort({ createdAt: -1 })
      .lean()
      .exec();
    return docs.map(toBase);
  }

  async findBase(kbId: string, ownerId: string) {
    const doc = await this.baseModel.findOne({ kbId, ownerId }).lean().exec();
    return doc ? toBase(doc) : null;
  }

  async renameBase(kbId: string, ownerId: string, name: string) {
    const doc = await this.baseModel
      .findOneAndUpdate(
        { kbId, ownerId },
        { $set: { name, updatedAt: Date.now() } },
        { new: true },
      )
      .lean()
      .exec();
    return doc ? toBase(doc) : null;
  }

  async deleteBase(kbId: string, ownerId: string) {
    const { deletedCount } = await this.baseModel
      .deleteOne({ kbId, ownerId })
      .exec();
    if (!deletedCount) return false;
    await this.sourceModel.deleteMany({ kbId, ownerId }).exec();
    await this.chunkModel.deleteMany({ kbId, ownerId }).exec();
    return true;
  }

  async createSource(source: KnowledgeSourceRecord) {
    await this.sourceModel.create(source);
    return source;
  }

  async updateSource(
    sourceId: string,
    ownerId: string,
    patch: Partial<KnowledgeSourceRecord>,
  ) {
    await this.sourceModel
      .updateOne(
        { sourceId, ownerId },
        { $set: { ...patch, updatedAt: Date.now() } },
      )
      .exec();
  }

  async listSources(kbId: string, ownerId: string) {
    const docs = await this.sourceModel
      .find({ kbId, ownerId })
      .select('-text')
      .sort({ createdAt: -1 })
      .lean()
      .exec();
    return docs.map(toSource);
  }

  async listReadySources(kbIds: string[], ownerId: string) {
    const docs = await this.sourceModel
      .find({ kbId: { $in: kbIds }, ownerId, status: 'ready' })
      .lean()
      .exec();
    return docs.map(toSource);
  }

  async findSource(sourceId: string, ownerId: string) {
    const doc = await this.sourceModel
      .findOne({ sourceId, ownerId })
      .lean()
      .exec();
    return doc ? toSource(doc) : null;
  }

  async deleteSource(sourceId: string, ownerId: string) {
    const { deletedCount } = await this.sourceModel
      .deleteOne({ sourceId, ownerId })
      .exec();
    if (!deletedCount) return false;
    await this.chunkModel.deleteMany({ sourceId, ownerId }).exec();
    return true;
  }

  /**
   * ponytail: reads the owner's source rows (four small fields) and counts in
   * process; an aggregation if an owner ever has thousands of sources.
   */
  async summarizeSources(ownerId: string) {
    const rows = await this.sourceModel
      .find({ ownerId })
      .select('kbId status chunkCount updatedAt')
      .lean()
      .exec();
    return summarizeSources(
      rows.map((r) => ({
        kbId: r.kbId,
        status: r.status as KnowledgeSourceStatus,
        chunkCount: r.chunkCount ?? 0,
        updatedAt: r.updatedAt,
      })),
    );
  }

  async listProcessing() {
    const docs = await this.sourceModel
      .find({ status: 'processing' })
      .lean()
      .exec();
    return docs.map(toSource);
  }

  async replaceChunks(
    sourceId: string,
    ownerId: string,
    chunks: KnowledgeChunkRecord[],
  ) {
    await this.chunkModel.deleteMany({ sourceId, ownerId }).exec();
    if (chunks.length)
      await this.chunkModel.insertMany(chunks, { ordered: false });
  }

  async search(
    ownerId: string,
    kbIds: string[],
    queryVector: number[],
    topK: number,
  ) {
    if (kbIds.length === 0) return [];
    const rows = this.vectorSearchAvailable
      ? await this.atlasSearch(ownerId, kbIds, queryVector, topK).catch(
          (err: Error) => {
            this.logger.warn(
              `$vectorSearch failed (${err.message}); scoring in-process this time`,
            );
            return this.scanSearch(ownerId, kbIds, queryVector, topK);
          },
        )
      : await this.scanSearch(ownerId, kbIds, queryVector, topK);
    if (rows.length === 0) return [];

    const titles = new Map(
      (
        await this.sourceModel
          .find({
            sourceId: { $in: [...new Set(rows.map((r) => r.sourceId))] },
            ownerId,
          })
          .select('sourceId title')
          .lean()
          .exec()
      ).map((s) => [s.sourceId, s.title]),
    );
    return rows.map((r): KnowledgeHit => ({
      ...r,
      title: titles.get(r.sourceId) ?? '',
    }));
  }

  private async atlasSearch(
    ownerId: string,
    kbIds: string[],
    queryVector: number[],
    topK: number,
  ) {
    return this.chunkModel
      .aggregate<{ sourceId: string; text: string; score: number }>([
        {
          $vectorSearch: {
            index: VECTOR_INDEX,
            path: 'embedding',
            queryVector,
            numCandidates: Math.max(100, topK * 25),
            limit: topK,
            filter: { ownerId: { $eq: ownerId }, kbId: { $in: kbIds } },
          },
        },
        {
          $project: {
            _id: 0,
            sourceId: 1,
            text: 1,
            score: { $meta: 'vectorSearchScore' },
          },
        },
      ])
      .exec();
  }

  /**
   * ponytail: loads up to FALLBACK_MAX_CHUNKS of the owner's chunks and scores
   * them here. Fine for local Mongo and small bases; use Atlas (or Mongo 8.2+
   * with mongot) for anything real.
   */
  private async scanSearch(
    ownerId: string,
    kbIds: string[],
    queryVector: number[],
    topK: number,
  ) {
    const chunks = await this.chunkModel
      .find({ ownerId, kbId: { $in: kbIds } })
      .select('sourceId text embedding')
      .limit(FALLBACK_MAX_CHUNKS)
      .lean()
      .exec();
    return chunks
      .map((c) => ({
        sourceId: c.sourceId,
        text: c.text,
        score: cosineScore(queryVector, c.embedding),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  }
}

function toBase(doc: KnowledgeBaseEntity): KnowledgeBaseRecord {
  return {
    kbId: doc.kbId,
    ownerId: doc.ownerId,
    name: doc.name,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function toSource(doc: KnowledgeSourceEntity): KnowledgeSourceRecord {
  return {
    sourceId: doc.sourceId,
    kbId: doc.kbId,
    ownerId: doc.ownerId,
    kind: doc.kind as KnowledgeSourceKind,
    title: doc.title,
    status: doc.status as KnowledgeSourceStatus,
    error: doc.error,
    origin: doc.origin,
    text: doc.text,
    charCount: doc.charCount ?? 0,
    chunkCount: doc.chunkCount ?? 0,
    byteSize: doc.byteSize,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}
