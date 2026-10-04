import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/** POST /account/keys/:provider — one key, verified before it's stored. */
export class SaveKeyDto {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  key!: string;
}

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

  @IsOptional()
  @IsString()
  groq?: string | null;

  @IsOptional()
  @IsString()
  sarvam?: string | null;
}
