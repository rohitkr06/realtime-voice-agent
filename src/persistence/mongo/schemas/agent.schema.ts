import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import type { VoiceConfig } from '../../../common/types/voice-config.types';
import type { AnalysisField } from '../../../common/types/call-log.types';

export type AgentDocument = HydratedDocument<AgentEntity>;

@Schema({
  collection: 'agents',
  timestamps: false,
})
export class AgentEntity {
  @Prop({ required: true, index: true })
  ownerId!: string;

  /**
   * Unique per owner, not globally — see the compound index below.
   *
   * It used to be globally unique. Slugs derive from the display name, so the
   * first tenant to create "Support" owned `support` platform-wide: every
   * later tenant's create hit a duplicate-key error the owner-scoped
   * disambiguation loop could not see, surfacing as a 500 and leaking which
   * slugs existed elsewhere.
   */
  @Prop({ required: true, index: true })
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
    /** @deprecated Superseded by `voice.provider`; still read for legacy docs. */
    tts?: string;
  };

  /** Provider + voice + model + tuning, reconciled against the voice catalog. */
  @Prop({ type: Object })
  voice?: VoiceConfig;

  /**
   * @deprecated Pre-catalog flat fields. Still read (see toRecord) so agents
   * created before the voice-config redesign keep working; writes only emit
   * `voice`. Safe to drop once no document lacks `voice`.
   */
  @Prop()
  voiceId?: string;

  /** @deprecated See `voiceId`. */
  @Prop()
  voiceSpeed?: number;

  @Prop()
  language?: string;

  @Prop({ type: [String] })
  disallowedTopics?: string[];

  @Prop({ type: Object })
  variableDefaults?: Record<string, string>;

  @Prop()
  interruptionSensitivity?: number;

  /** Owner opt-in to adult (18+) romantic/sensual conversation. */
  @Prop()
  matureContent?: boolean;
  
  @Prop({ type: Number })
  llmTemperature?: number | null;
  
  @Prop({ type: [String] })
  sttKeywords?: string[];

  /** Deepgram model (nova-2 / nova-3); unset = cheapest that speaks the language. */
  @Prop()
  sttModel?: string;

  /** LLM model id from the voice catalog; unset/'' = the provider's default. */
  @Prop()
  llmModel?: string;

  /** 'short' | 'medium' | 'long'; unset = medium. */
  @Prop()
  replyLength?: string;

  /** Per-agent call cap (minutes); null/unset = the global cap. */
  @Prop({ type: Number })
  maxCallMinutes?: number | null;

  /** Silence handling (idle-policy.ts): seconds; null/unset = default, 0 = off. */
  @Prop({ type: Number })
  idleReminderSeconds?: number | null;

  @Prop({ type: Number })
  idleHangupSeconds?: number | null;

  @Prop()
  idleReminderText?: string;

  @Prop()
  idleHangupText?: string;

  /** Custom post-call fields: { name, description, type, options? }[]. */
  @Prop({ type: [Object] })
  analysisFields?: AnalysisField[];

  /** 'patient' | 'normal' | 'snappy'; unset = normal. */
  @Prop()
  responsiveness?: string;

  /** false = calls aren't recorded; unset = recorded. */
  @Prop()
  recordingEnabled?: boolean;

  /** Owner's knowledge bases (knowledge_bases.kbId) this agent answers from. */
  @Prop({ type: [String], default: undefined })
  knowledgeBaseIds?: string[];

  /** HTTPS endpoint for call events; unset/'' = off. */
  @Prop()
  webhookUrl?: string;

  /**
   * Signs webhook bodies. Plain like custom-tool headers (KNOWN_ISSUES X3);
   * it only authenticates our requests to the owner's own endpoint.
   */
  @Prop()
  webhookSecret?: string;

  /** Twilio DID in E.164. Sparse unique index — many agents may have none. */
  @Prop({ sparse: true, unique: true, index: true })
  phoneNumber?: string;

  @Prop({ required: true })
  createdAt!: number;

  @Prop({ required: true })
  updatedAt!: number;
}

export const AgentSchema = SchemaFactory.createForClass(AgentEntity);

// Replaces the old global unique index on agentId. That index still exists on
// any database created before this change and MUST be dropped, or per-owner
// slugs will keep colliding — see scripts/migrate-agent-scoping.mjs.
AgentSchema.index({ ownerId: 1, agentId: 1 }, { unique: true });
