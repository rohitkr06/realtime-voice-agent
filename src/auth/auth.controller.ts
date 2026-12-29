import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import {
  ForgotPasswordDto,
  LoginDto,
  ResetPasswordDto,
  SignupDto,
} from './dto/auth.dto';
import { Public } from './decorators/public.decorator';
import { CurrentUser } from './decorators/current-user.decorator';
import type { RequestUser } from './decorators/current-user.decorator';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /**
   * Unauthenticated and therefore the two routes that most need a limit.
   *
   * Signup: uncapped account creation defeats the per-owner session
   * concurrency cap, and a tenant with no BYOK key spends the OPERATOR's
   * provider credits — so free accounts are free money out.
   * Login: no lockout or failed-attempt counter exists, so this is the only
   * thing standing between an attacker and unlimited password guesses.
   */
  @Public()
  @Throttle({ default: { ttl: 3_600_000, limit: 5 } }) // 5/hour per IP
  @Post('signup')
  signup(@Body() dto: SignupDto) {
    return this.authService.signup(dto.email, dto.password);
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 10 } }) // 10/minute per IP
  @Post('login')
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto.email, dto.password);
  }

  @Public()
  @Throttle({ default: { ttl: 3_600_000, limit: 5 } }) // 5/hour per IP: each one can send an email
  @HttpCode(200)
  @Post('forgot-password')
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    await this.authService.requestPasswordReset(dto.email);
    return { ok: true };
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 10 } }) // 10/minute per IP
  @HttpCode(200)
  @Post('reset-password')
  async resetPassword(@Body() dto: ResetPasswordDto) {
    await this.authService.resetPassword(dto.token, dto.password);
    return { ok: true };
  }

  @Post('logout')
  async logout(@CurrentUser() user: RequestUser) {
    await this.authService.logout(user.userId);
    return { ok: true };
  }

  @Get('me')
  me(@CurrentUser() user: RequestUser) {
    return this.authService.me(user.userId);
  }
}
