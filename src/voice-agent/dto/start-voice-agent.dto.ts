import { Type } from 'class-transformer';
import {
  IsArray,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { AgentConfig } from '../../common/types/voice-agent.types';
import { VoiceConfigDto } from '../../agents/dto/agents.dto';

export class AgentConfigDto implements AgentConfig {
  @IsOptional()
  @IsString()
  systemPrompt?: string;

  @IsOptional()
  @IsString()
  sttProvider?: string;

  @IsOptional()
  @IsString()
  llmProvider?: string;

  /**
   * Overrides the agent's voice for this session. Replaced whole, never
   * merged: half this object plus half the agent's would be exactly the
   * provider/voice mismatch VoiceConfig exists to prevent.
   */
  @IsOptional()
  @ValidateNested()
  @Type(() => VoiceConfigDto)
  voice?: VoiceConfigDto;

  @IsOptional()
  @IsString()
  language?: string;

  @IsOptional()
  @IsNumber()
  turnSilenceMs?: number;

  @IsOptional()
  @IsString()
  agentId?: string;

  @IsOptional()
  @IsObject()
  dynamicVariables?: Record<string, string>;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  enabledTools?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  disallowedTopics?: string[];

  @IsOptional()
  @IsNumber()
  interruptionSensitivity?: number;
}
