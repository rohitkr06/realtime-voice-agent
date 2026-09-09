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

@Injectable()
export class AuthService {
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
    return this.toResult(user.userId, user.email);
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
    return this.toResult(user.userId, user.email);
  }

  async me(userId: string): Promise<{ id: string; email: string }> {
    const user = await this.userRepository.findById(userId);
    if (!user) {
      throw new UnauthorizedException('User no longer exists');
    }
    return { id: user.userId, email: user.email };
  }

  private toResult(userId: string, email: string): AuthResult {
    const token = this.jwtService.sign({ sub: userId, email });
    return { token, user: { id: userId, email } };
  }
}
