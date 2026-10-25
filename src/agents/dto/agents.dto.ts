import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  REPLY_LENGTHS,
  RESPONSIVENESS_LEVELS,
  type ReplyLength,
  type Responsiveness,
} from '../../common/types/voice-agent.types';
import {
  ANALYSIS_FIELD_TYPES,
  type AnalysisFieldType,
} from '../../common/types/call-log.types';

/** One custom post-call field. Its description is LLM-facing, so it is bounded. */
export class AnalysisFieldDto {
  @IsString()
  @Matches(/^[a-z][a-z0-9_]{0,39}$/, {
    message: 'field name must be lowercase letters, digits or underscores (max 40), starting with a letter',
  })
  name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  description!: string;

  @IsIn(ANALYSIS_FIELD_TYPES)
  type!: AnalysisFieldType;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  options?: string[];
}

export class AgentProvidersDto {
  @IsOptional()
  @IsString()
  stt?: string;

  @IsOptional()
  @IsString()
  llm?: string;

  /** @deprecated Send `voice.provider` instead. Still accepted for older clients. */
  @IsOptional()
  @IsString()
  tts?: string;
}

/**
 * Shape-only validation. Which provider/model/voice combinations are actually
 * legal is decided in AgentsService against the voice catalog, because that
 * check needs the agent's language too.
 */
export class VoiceConfigDto {
  @IsString()
  provider!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  voiceId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  model?: string;

  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(4.0)
  speed?: number;

  @IsOptional()
  @IsObject()
  options?: Record<string, number | string | boolean>;
}

export class CreateAgentDto {
  /** Optional — derived from `name` when omitted, which is the normal path. */
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(64)
  agentId?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(8000)
  systemPrompt?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => AgentProvidersDto)
  defaultProviders?: AgentProvidersDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => VoiceConfigDto)
  voice?: VoiceConfigDto;

  /** @deprecated Send `voice.voiceId`. */
  @IsOptional()
  @IsString()
  voiceId?: string;

  /** @deprecated Send `voice.speed`. */
  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(2.0)
  voiceSpeed?: number;

  @IsOptional()
  @IsString()
  language?: string;

  /** Topics this agent must never discuss — enforced by GuardrailService. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  disallowedTopics?: string[];

  /** `{{name}}` fallbacks. Names and sizes are checked by assertValidVariables in AgentsService. */
  @IsOptional()
  @IsObject()
  variableDefaults?: Record<string, string>;

  /** 0-1, higher = interrupts the agent faster/more readily. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  interruptionSensitivity?: number;

  /**
   * Owner opt-in to adult (18+) romantic/sensual conversation. Deliberately
   * not on the per-call AgentConfigDto: only the agent's owner can enable it.
   */
  @IsOptional()
  @IsBoolean()
  matureContent?: boolean;
  
  /** LLM temperature 0–1. null clears it back to the provider default. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  llmTemperature?: number | null;
  
  /** Terms the STT should boost (brand names, product words). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  sttKeywords?: string[];

  /** Deepgram model id (nova-2 / nova-3). Unknown ids fall back per language at call time. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  sttModel?: string;

  /** LLM model id from the voice catalog. '' = the provider's default; unknown ids fall back to it. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  llmModel?: string;

  @IsOptional()
  @IsIn(REPLY_LENGTHS)
  replyLength?: ReplyLength;

  /** Minutes, 1–240. null clears it back to the global cap. */
  @IsOptional()
  @ValidateIf((o: { maxCallMinutes?: number | null }) => o.maxCallMinutes !== null)
  @IsInt()
  @Min(1)
  @Max(240)
  maxCallMinutes?: number | null;

  /** Seconds of quiet before a reminder, 0 = off, null = default (15). */
  @IsOptional()
  @ValidateIf((o: { idleReminderSeconds?: number | null }) => o.idleReminderSeconds !== null)
  @IsInt()
  @Min(0)
  @Max(300)
  idleReminderSeconds?: number | null;

  /** Seconds without the caller before hanging up, 0 = off, null = default (60). */
  @IsOptional()
  @ValidateIf((o: { idleHangupSeconds?: number | null }) => o.idleHangupSeconds !== null)
  @IsInt()
  @Min(0)
  @Max(1800)
  idleHangupSeconds?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  idleReminderText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  idleHangupText?: string;

  /** Custom post-call fields, replaced whole. Names must be unique (checked in AgentsService). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => AnalysisFieldDto)
  analysisFields?: AnalysisFieldDto[];

  @IsOptional()
  @IsIn(RESPONSIVENESS_LEVELS)
  responsiveness?: Responsiveness;

  /** false = calls aren't recorded. */
  @IsOptional()
  @IsBoolean()
  recordingEnabled?: boolean;

  /** The owner's knowledge bases this agent answers from; another owner's ids simply match nothing. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  knowledgeBaseIds?: string[];

  /**
   * Where call events are POSTed. HTTPS only ('' turns webhooks off); the
   * private-address / allowed-host check runs again on every delivery.
   */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Matches(/^(https:\/\/\S+)?$/, { message: 'webhookUrl must be an https:// URL' })
  webhookUrl?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\+[1-9]\d{6,14}$/, {
    message: 'phoneNumber must be E.164 format, e.g. +15551234567',
  })
  phoneNumber?: string;
}

export class UpdateAgentDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(8000)
  systemPrompt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  greeting?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => AgentProvidersDto)
  defaultProviders?: AgentProvidersDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => VoiceConfigDto)
  voice?: VoiceConfigDto;

  /** @deprecated Send `voice.voiceId`. */
  @IsOptional()
  @IsString()
  voiceId?: string;

  /** @deprecated Send `voice.speed`. */
  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(2.0)
  voiceSpeed?: number;

  @IsOptional()
  @IsString()
  language?: string;

  /** Topics this agent must never discuss — enforced by GuardrailService. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  disallowedTopics?: string[];

  /** `{{name}}` fallbacks. Names and sizes are checked by assertValidVariables in AgentsService. */
  @IsOptional()
  @IsObject()
  variableDefaults?: Record<string, string>;

  /** 0-1, higher = interrupts the agent faster/more readily. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  interruptionSensitivity?: number;

  /**
   * Owner opt-in to adult (18+) romantic/sensual conversation. Deliberately
   * not on the per-call AgentConfigDto: only the agent's owner can enable it.
   */
  @IsOptional()
  @IsBoolean()
  matureContent?: boolean;
  
  /** LLM temperature 0–1. null clears it back to the provider default. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  llmTemperature?: number | null;
  
  /** Terms the STT should boost (brand names, product words). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  sttKeywords?: string[];

  /** Deepgram model id (nova-2 / nova-3). Unknown ids fall back per language at call time. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  sttModel?: string;

  /** LLM model id from the voice catalog. '' = the provider's default; unknown ids fall back to it. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  llmModel?: string;

  @IsOptional()
  @IsIn(REPLY_LENGTHS)
  replyLength?: ReplyLength;

  /** Minutes, 1–240. null clears it back to the global cap. */
  @IsOptional()
  @ValidateIf((o: { maxCallMinutes?: number | null }) => o.maxCallMinutes !== null)
  @IsInt()
  @Min(1)
  @Max(240)
  maxCallMinutes?: number | null;

  /** Seconds of quiet before a reminder, 0 = off, null = default (15). */
  @IsOptional()
  @ValidateIf((o: { idleReminderSeconds?: number | null }) => o.idleReminderSeconds !== null)
  @IsInt()
  @Min(0)
  @Max(300)
  idleReminderSeconds?: number | null;

  /** Seconds without the caller before hanging up, 0 = off, null = default (60). */
  @IsOptional()
  @ValidateIf((o: { idleHangupSeconds?: number | null }) => o.idleHangupSeconds !== null)
  @IsInt()
  @Min(0)
  @Max(1800)
  idleHangupSeconds?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  idleReminderText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  idleHangupText?: string;

  /** Custom post-call fields, replaced whole. Names must be unique (checked in AgentsService). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => AnalysisFieldDto)
  analysisFields?: AnalysisFieldDto[];

  @IsOptional()
  @IsIn(RESPONSIVENESS_LEVELS)
  responsiveness?: Responsiveness;

  /** false = calls aren't recorded. */
  @IsOptional()
  @IsBoolean()
  recordingEnabled?: boolean;

  /** The owner's knowledge bases this agent answers from; another owner's ids simply match nothing. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  knowledgeBaseIds?: string[];

  /**
   * Where call events are POSTed. HTTPS only ('' turns webhooks off); the
   * private-address / allowed-host check runs again on every delivery.
   */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Matches(/^(https:\/\/\S+)?$/, { message: 'webhookUrl must be an https:// URL' })
  webhookUrl?: string;

  /** true issues a new webhook signing secret; the old one stops verifying. */
  @IsOptional()
  @IsBoolean()
  rotateWebhookSecret?: boolean;

  /**
   * E.164 phone number to assign to this agent.
   * Pass null to clear a previously assigned number.
   */
  @IsOptional()
  @ValidateIf((o: UpdateAgentDto) => o.phoneNumber !== null)
  @IsString()
  @Matches(/^\+[1-9]\d{6,14}$/, {
    message: 'phoneNumber must be E.164 format, e.g. +15551234567',
  })
  phoneNumber?: string | null;
}

/** Synthesize a short sample with a (possibly unsaved) voice config. */
export class VoicePreviewDto {
  @ValidateNested()
  @Type(() => VoiceConfigDto)
  voice!: VoiceConfigDto;

  @IsOptional()
  @IsString()
  @MaxLength(16)
  language?: string;

  /** What to say — usually the agent's greeting. Server default when omitted. */
  @IsOptional()
  @IsString()
  @MaxLength(300)
  text?: string;
}

export class UpsertAgentToolDto {
  @IsString()
  toolName!: string;

  @IsBoolean()
  enabled!: boolean;

  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;
}

export class UpsertAgentToolsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpsertAgentToolDto)
  tools!: UpsertAgentToolDto[];
}

export class TestAgentToolDto {
  @IsOptional()
  @IsObject()
  args?: Record<string, unknown>;
}

/** Test a custom HTTP tool definition before assigning it to an agent. */
export class TestCustomToolDto {
  @IsObject()
  definition!: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  args?: Record<string, unknown>;
}
