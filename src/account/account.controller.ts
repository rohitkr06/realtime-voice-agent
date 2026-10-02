import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AccountService, PROVIDER_NAMES } from './account.service';
import { SaveKeyDto, UpdateKeysDto } from './dto/account.dto';
import { verifyProviderKey } from './key-verifier';
import { KEY_PROVIDERS } from '../tts/voice-catalog';
import { FreeTierService } from '../call-logs/free-tier.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { RequestUser } from '../auth/decorators/current-user.decorator';

function assertProvider(provider: string): string {
  if (!(PROVIDER_NAMES as readonly string[]).includes(provider)) {
    throw new NotFoundException(`Unknown provider "${provider}"`);
  }
  return KEY_PROVIDERS.find((p) => p.id === provider)?.label ?? provider;
}

@Controller('account')
export class AccountController {
  constructor(
    private readonly accountService: AccountService,
    private readonly freeTier: FreeTierService,
  ) {}

  /**
   * GET /account/usage — the caller's free minutes on the platform's keys
   * this month (see src/call-logs/free-tier.ts).
   */
  @Get('usage')
  async getUsage(@CurrentUser() user: RequestUser) {
    return { freeMinutes: await this.freeTier.usage(user.userId) };
  }

  /** GET /account/keys — masked view of the caller's configured provider keys. */
  @Get('keys')
  async getKeys(@CurrentUser() user: RequestUser) {
    return this.accountService.getMaskedKeys(user.userId);
  }

  /** PUT /account/keys — set/clear provider keys; returns the fresh masked view. */
  @Put('keys')
  async updateKeys(@CurrentUser() user: RequestUser, @Body() dto: UpdateKeysDto) {
    await this.accountService.updateKeys(user.userId, dto);
    return this.accountService.getMaskedKeys(user.userId);
  }

  /**
   * POST /account/keys/:provider — check the key with the provider, then store
   * it. Only a definite rejection blocks the save (see KeyCheck); `verified`
   * tells the UI whether it may say "Key verified". Throttled because each
   * call is an outbound request made on the caller's behalf.
   */
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post('keys/:provider')
  async saveKey(
    @CurrentUser() user: RequestUser,
    @Param('provider') provider: string,
    @Body() dto: SaveKeyDto,
  ) {
    const label = assertProvider(provider);
    const key = dto.key.trim();
    const check = await verifyProviderKey(provider, key);
    if (check === 'invalid') {
      throw new BadRequestException(`${label} rejected this key. Check it and try again.`);
    }
    await this.accountService.updateKeys(user.userId, { [provider]: key });
    return {
      keys: await this.accountService.getMaskedKeys(user.userId),
      verified: check === 'valid',
    };
  }

  /** POST /account/keys/:provider/test — re-check the stored key. */
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post('keys/:provider/test')
  async testKey(@CurrentUser() user: RequestUser, @Param('provider') provider: string) {
    assertProvider(provider);
    const key = (await this.accountService.getDecryptedKeys(user.userId))[provider];
    if (!key) throw new NotFoundException(`No ${provider} key is stored`);
    return { status: await verifyProviderKey(provider, key) };
  }
}
