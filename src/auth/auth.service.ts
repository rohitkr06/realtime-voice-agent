import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHmac } from 'crypto';
import * as bcrypt from 'bcryptjs';
import { USER_REPOSITORY } from './interfaces/user-repository.interface';
import type { UserRepository } from './interfaces/user-repository.interface';
import { emailSettings, sendResetEmail } from './reset-email';

export interface AuthResult {
  token: string;
  user: { id: string; email: string };
}

/** How long the guard trusts a cached tokenVersion before re-reading the user. */
const TOKEN_VERSION_TTL_MS = 30_000;

const EXPIRED_LINK = 'This link no longer works. Ask for a new one.';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  /**
   * userId → current tokenVersion, so every authenticated request isn't also a
   * user read. logout() writes through, so a revocation is immediate here.
   * ponytail: per-process cache; another replica would honour a revoked token
   * for up to the TTL. Single api replica today (KNOWN_ISSUES S1).
   */
  private readonly tokenVersions = new Map<string, { version: number; at: number }>();

  constructor(
    @Inject(USER_REPOSITORY) private readonly userRepository: UserRepository,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async signup(email: string, password: string): Promise<AuthResult> {
    const existing = await this.userRepository.findByEmail(email);
    if (existing) {
      throw new ConflictException('An account with that email already exists');
    }
    const passwordHash = await bcrypt.hash(password, 10);
    const user = await this.userRepository.create(email, passwordHash);
    return this.toResult(user.userId, user.email, user.tokenVersion);
  }

  async login(email: string, password: string): Promise<AuthResult> {
    const user = await this.userRepository.findByEmail(email);
    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }
    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Invalid email or password');
    }
    return this.toResult(user.userId, user.email, user.tokenVersion);
  }

  /**
   * Revokes every token this user holds, on every device: a JWT can't be
   * un-issued, so the guard rejects any whose `tv` is behind the user's.
   */
  async logout(userId: string): Promise<void> {
    const version = await this.userRepository.bumpTokenVersion(userId);
    if (version !== null) this.tokenVersions.set(userId, { version, at: Date.now() });
  }

  /**
   * Emails a reset link. Says nothing about whether the account exists: the
   * send isn't awaited, so neither the answer nor its timing gives it away.
   */
  async requestPasswordReset(email: string): Promise<void> {
    const settings = emailSettings(this.configService);
    if (!settings) {
      throw new ServiceUnavailableException(
        "Password reset by email isn't set up. Contact the site owner.",
      );
    }
    const user = await this.userRepository.findByEmail(email);
    if (!user) return;
    const token = this.jwtService.sign(
      { sub: user.userId, tv: user.tokenVersion },
      { secret: this.resetSecret(), expiresIn: '1h' },
    );
    sendResetEmail(settings, user.email, token).catch((err: Error) =>
      this.logger.error(
        `Password reset email failed for user ${user.userId}: ${err.message}`,
      ),
    );
  }

  /** Also ends every session. The version check makes the link single-use. */
  async resetPassword(token: string, password: string): Promise<void> {
    let payload: { sub: string; tv: number };
    try {
      payload = this.jwtService.verify(token, { secret: this.resetSecret() });
    } catch {
      throw new BadRequestException(EXPIRED_LINK);
    }
    const passwordHash = await bcrypt.hash(password, 10);
    const version = await this.userRepository.resetPassword(
      payload.sub,
      payload.tv,
      passwordHash,
    );
    if (version === null) throw new BadRequestException(EXPIRED_LINK);
    this.tokenVersions.set(payload.sub, { version, at: Date.now() });
  }

  /** Its own key, so a session token can't reset and a reset link can't log in. */
  private resetSecret(): string {
    return createHmac(
      'sha256',
      this.configService.get<string>('auth.jwtSecret') ?? '',
    )
      .update('password-reset')
      .digest('hex');
  }

  /** False when the user is gone or the token predates a logout. */
  async isTokenCurrent(userId: string, tokenVersion: number): Promise<boolean> {
    let cached = this.tokenVersions.get(userId);
    if (!cached || Date.now() - cached.at > TOKEN_VERSION_TTL_MS) {
      const user = await this.userRepository.findById(userId);
      if (!user) {
        this.tokenVersions.delete(userId);
        return false;
      }
      cached = { version: user.tokenVersion, at: Date.now() };
      this.tokenVersions.set(userId, cached);
    }
    return tokenVersion === cached.version;
  }

  async me(userId: string): Promise<{ id: string; email: string }> {
    const user = await this.userRepository.findById(userId);
    if (!user) {
      throw new UnauthorizedException('User no longer exists');
    }
    return { id: user.userId, email: user.email };
  }

  private toResult(userId: string, email: string, tokenVersion: number): AuthResult {
    const token = this.jwtService.sign({ sub: userId, email, tv: tokenVersion });
    return { token, user: { id: userId, email } };
  }
}
