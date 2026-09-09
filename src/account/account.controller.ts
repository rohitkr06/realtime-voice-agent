import { Body, Controller, Get, Put } from '@nestjs/common';
import { AccountService } from './account.service';
import { UpdateKeysDto } from './dto/account.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { RequestUser } from '../auth/decorators/current-user.decorator';

@Controller('account')
export class AccountController {
  constructor(private readonly accountService: AccountService) {}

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
}
