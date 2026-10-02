import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CallLogsModule } from '../call-logs/call-logs.module';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';

@Module({
  imports: [AuthModule, CallLogsModule],
  controllers: [AccountController],
  providers: [AccountService],
  exports: [AccountService],
})
export class AccountModule {}
