import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';

// @nestjs/jwt is ESM-only and unit jest doesn't transpile it; only the
// revocation logic is under test here.
jest.mock('@nestjs/jwt', () => ({ JwtService: class {} }));
import { AuthService } from './auth.service';
import type {
  UserRecord,
  UserRepository,
} from './interfaces/user-repository.interface';

describe('AuthService token revocation', () => {
  const user: UserRecord = {
    userId: 'u1',
    email: 'a@b.co',
    passwordHash: 'x',
    providerKeys: {},
    tokenVersion: 0,
    createdAt: 0,
    updatedAt: 0,
  };
  const repo = {
    findById: jest.fn((id: string) =>
      Promise.resolve(id === 'u1' ? { ...user } : null),
    ),
    bumpTokenVersion: jest.fn(() => Promise.resolve(++user.tokenVersion)),
  } as unknown as UserRepository;
  const auth = new AuthService(repo, {} as JwtService, {} as ConfigService);

  it('accepts a current token, then rejects it after logout', async () => {
    await expect(auth.isTokenCurrent('u1', 0)).resolves.toBe(true);
    await auth.logout('u1');
    await expect(auth.isTokenCurrent('u1', 0)).resolves.toBe(false);
    await expect(auth.isTokenCurrent('u1', 1)).resolves.toBe(true);
  });

  it('rejects a token for a deleted user', async () => {
    await expect(auth.isTokenCurrent('gone', 0)).resolves.toBe(false);
  });
});
