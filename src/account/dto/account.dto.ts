import { IsOptional, IsString } from 'class-validator';

export class UpdateKeysDto {
  @IsOptional()
  @IsString()
  openai?: string | null;

  @IsOptional()
  @IsString()
  claude?: string | null;

  @IsOptional()
  @IsString()
  elevenlabs?: string | null;

  @IsOptional()
  @IsString()
  cartesia?: string | null;

  @IsOptional()
  @IsString()
  deepgram?: string | null;

  @IsOptional()
  @IsString()
  pyai?: string | null;

  @IsOptional()
  @IsString()
  rumik?: string | null;

  @IsOptional()
  @IsString()
  openrouter?: string | null;
}
