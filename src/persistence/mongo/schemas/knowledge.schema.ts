import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/** Knowledge bases, their sources and their chunks (src/knowledge). */

@Schema({ collection: 'knowledge_bases', timestamps: false })
export class KnowledgeBaseEntity {
  @Prop({ required: true, unique: true })
  kbId!: string;

  @Prop({ required: true, index: true })
  ownerId!: string;

  @Prop({ required: true })
  name!: string;

  @Prop({ required: true })
  createdAt!: number;

  @Prop({ required: true })
  updatedAt!: number;
}
export type KnowledgeBaseDocument = HydratedDocument<KnowledgeBaseEntity>;
export const KnowledgeBaseSchema =
  SchemaFactory.createForClass(KnowledgeBaseEntity);

@Schema({ collection: 'knowledge_sources', timestamps: false })
export class KnowledgeSourceEntity {
  @Prop({ required: true, unique: true })
  sourceId!: string;

  @Prop({ required: true })
  kbId!: string;

  @Prop({ required: true })
  ownerId!: string;

  @Prop({ required: true })
  kind!: string;

  @Prop({ required: true })
  title!: string;

  @Prop({ required: true, index: true })
  status!: string;

  @Prop()
  error?: string;

  @Prop()
  origin?: string;

  @Prop()
  text?: string;

  @Prop({ default: 0 })
  charCount!: number;

  @Prop({ default: 0 })
  chunkCount!: number;

  /** Uploaded file size, `file` sources only. */
  @Prop()
  byteSize?: number;

  @Prop({ required: true })
  createdAt!: number;

  @Prop({ required: true })
  updatedAt!: number;
}
export type KnowledgeSourceDocument = HydratedDocument<KnowledgeSourceEntity>;
export const KnowledgeSourceSchema = SchemaFactory.createForClass(
  KnowledgeSourceEntity,
);
KnowledgeSourceSchema.index({ ownerId: 1, kbId: 1, createdAt: -1 });

@Schema({ collection: 'knowledge_chunks', timestamps: false })
export class KnowledgeChunkEntity {
  @Prop({ required: true, unique: true })
  chunkId!: string;

  @Prop({ required: true, index: true })
  sourceId!: string;

  /** Filter fields of the Atlas vector index — see MongoKnowledgeRepository. */
  @Prop({ required: true })
  kbId!: string;

  @Prop({ required: true })
  ownerId!: string;

  @Prop({ required: true })
  position!: number;

  @Prop({ required: true })
  text!: string;

  /** 512 floats (embeddings.ts). Indexed by Atlas Vector Search, not by Mongoose. */
  @Prop({ type: [Number], required: true })
  embedding!: number[];
}
export type KnowledgeChunkDocument = HydratedDocument<KnowledgeChunkEntity>;
export const KnowledgeChunkSchema =
  SchemaFactory.createForClass(KnowledgeChunkEntity);
KnowledgeChunkSchema.index({ ownerId: 1, kbId: 1 });
