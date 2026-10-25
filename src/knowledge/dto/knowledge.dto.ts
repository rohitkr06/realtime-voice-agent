import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class KnowledgeBaseNameDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;
}

export class FaqPairDto {
  @IsString()
  @MaxLength(500)
  question!: string;

  @IsString()
  @MaxLength(4000)
  answer!: string;
}

/** A typed source. Files go through the upload route instead. */
export class AddKnowledgeSourceDto {
  @IsIn(['text', 'faq', 'url'])
  kind!: 'text' | 'faq' | 'url';

  @IsOptional()
  @IsString()
  @MaxLength(120)
  title?: string;

  /** kind = text. */
  @IsOptional()
  @IsString()
  @MaxLength(100_000)
  text?: string;

  /** kind = faq. */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => FaqPairDto)
  faqs?: FaqPairDto[];

  /** kind = url. */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  url?: string;
}
