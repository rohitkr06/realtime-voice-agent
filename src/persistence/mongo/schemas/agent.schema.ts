import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type AgentDocument = HydratedDocument<AgentEntity>;

@Schema({
  collection: 'agents',
  timestamps: false,
})
export class AgentEntity {
  @Prop({ required: true, index: true })
  ownerId!: string;

  // ponytail: agentId is globally unique across owners, not per-owner — fine until
  // two users want the same slug; switch to a compound (ownerId, agentId) key if
  // that becomes a real complaint
  @Prop({ required: true, unique: true, index: true })
  agentId!: string;

  @Prop({ required: true })
  name!: string;

  @Prop()
  systemPrompt?: string;

  @Prop()
  greeting?: string;

  @Prop({ type: Object })
  defaultProviders?: {
    stt?: string;
    llm?: string;
    tts?: string;
  };

  @Prop()
  voiceId?: string;

  @Prop()
  voiceSpeed?: number;

  @Prop()
  language?: string;

  @Prop({ type: [String] })
  disallowedTopics?: string[];

  @Prop()
  interruptionSensitivity?: number;

  /** Twilio DID in E.164. Sparse unique index — many agents may have none. */
  @Prop({ sparse: true, unique: true, index: true })
  phoneNumber?: string;

  @Prop({ required: true })
  createdAt!: number;

  @Prop({ required: true })
  updatedAt!: number;
}

export const AgentSchema = SchemaFactory.createForClass(AgentEntity);
