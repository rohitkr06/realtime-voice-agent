import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Body,
} from '@nestjs/common';
import { IsOptional, IsString, Matches } from 'class-validator';
import { TwilioService } from './twilio.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

type AuthUser = { userId: string; email: string };

class PurchaseNumberDto {
  @IsString()
  @Matches(/^\+[1-9]\d{6,14}$/, {
    message: 'phoneNumber must be E.164 format, e.g. +15551234567',
  })
  phoneNumber!: string;
}

class SearchQueryDto {
  @IsOptional()
  @IsString()
  country?: string;

  @IsOptional()
  @IsString()
  areaCode?: string;
}

@Controller('twilio/numbers')
export class TwilioController {
  constructor(private readonly twilioService: TwilioService) {}

  @Get('available')
  searchAvailable(@Query() query: SearchQueryDto) {
    const country = query.country?.toUpperCase() ?? 'US';
    return this.twilioService.searchAvailable(country, query.areaCode);
  }

  @Get('owned')
  listOwned(@CurrentUser() user: AuthUser) {
    return this.twilioService.listOwned(user.userId);
  }

  @Post('purchase')
  @HttpCode(201)
  purchase(@CurrentUser() user: AuthUser, @Body() dto: PurchaseNumberDto) {
    return this.twilioService.purchaseAndAttach(dto.phoneNumber, user.userId);
  }

  @Delete(':sid')
  @HttpCode(204)
  async release(@CurrentUser() user: AuthUser, @Param('sid') sid: string) {
    await this.twilioService.release(sid, user.userId);
  }
}
