import {
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { USER_REPOSITORY } from './interfaces/user-repository.interface';
import type { UserRepository } from './interfaces/user-repository.interface';

export interface AuthResult {
  token: string;
  user: { id: string; email: string };
}

/** How long the guard trusts a cached tokenVersion before re-reading the user. */
const TOKEN_VERSION_TTL_MS = 30_000;

@Injectable()
export class AuthService {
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
