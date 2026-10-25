import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { RequestUser } from '../auth/decorators/current-user.decorator';
import {
  AddKnowledgeSourceDto,
  KnowledgeBaseNameDto,
} from './dto/knowledge.dto';
import { KnowledgeService, MAX_UPLOAD_BYTES } from './knowledge.service';
import type { KnowledgeSourceRecord } from './knowledge.types';

/**
 * A source as the API returns it: without its stored text (up to 100K
 * characters each, only the pipeline reads it) or the internal owner id.
 */
function toView(source: KnowledgeSourceRecord) {
  const view: Partial<KnowledgeSourceRecord> = { ...source };
  delete view.text;
  delete view.ownerId;
  return view;
}

/** Owner-scoped throughout: another owner's base or source is a 404. */
@Controller('knowledge-bases')
export class KnowledgeController {
  constructor(private readonly knowledge: KnowledgeService) {}

  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.knowledge.listBases(user.userId);
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: KnowledgeBaseNameDto) {
    return this.knowledge.createBase(user.userId, dto.name);
  }

  @Get(':kbId')
  get(@CurrentUser() user: RequestUser, @Param('kbId') kbId: string) {
    return this.knowledge.getBase(user.userId, kbId);
  }

  @Patch(':kbId')
  rename(
    @CurrentUser() user: RequestUser,
    @Param('kbId') kbId: string,
    @Body() dto: KnowledgeBaseNameDto,
  ) {
    return this.knowledge.renameBase(user.userId, kbId, dto.name);
  }

  @Delete(':kbId')
  @HttpCode(204)
  remove(@CurrentUser() user: RequestUser, @Param('kbId') kbId: string) {
    return this.knowledge.deleteBase(user.userId, kbId);
  }

  @Get(':kbId/sources')
  async sources(@CurrentUser() user: RequestUser, @Param('kbId') kbId: string) {
    return (await this.knowledge.listSources(user.userId, kbId)).map(toView);
  }

  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @Post(':kbId/sources')
  async addSource(
    @CurrentUser() user: RequestUser,
    @Param('kbId') kbId: string,
    @Body() dto: AddKnowledgeSourceDto,
  ) {
    if (dto.kind === 'text') {
      if (!dto.text) throw new BadRequestException('text is required');
      return toView(
        await this.knowledge.addText(user.userId, kbId, dto.title, dto.text),
      );
    }
    if (dto.kind === 'faq') {
      if (!dto.faqs?.length) throw new BadRequestException('faqs is required');
      return toView(
        await this.knowledge.addFaqs(user.userId, kbId, dto.title, dto.faqs),
      );
    }
    if (!dto.url) throw new BadRequestException('url is required');
    return toView(
      await this.knowledge.addUrl(user.userId, kbId, dto.title, dto.url),
    );
  }

  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post(':kbId/sources/upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
    }),
  )
  async upload(
    @CurrentUser() user: RequestUser,
    @Param('kbId') kbId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    if (!file) throw new BadRequestException('Attach a file as "file"');
    return toView(await this.knowledge.addFile(user.userId, kbId, file));
  }

  /** Web pages only: fetch the page again (Re-fetch / Retry). */
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post(':kbId/sources/:sourceId/refetch')
  async refetch(
    @CurrentUser() user: RequestUser,
    @Param('kbId') kbId: string,
    @Param('sourceId') sourceId: string,
  ) {
    return toView(await this.knowledge.refetch(user.userId, kbId, sourceId));
  }

  @Delete(':kbId/sources/:sourceId')
  @HttpCode(204)
  removeSource(
    @CurrentUser() user: RequestUser,
    @Param('kbId') kbId: string,
    @Param('sourceId') sourceId: string,
  ) {
    return this.knowledge.deleteSource(user.userId, kbId, sourceId);
  }
}
