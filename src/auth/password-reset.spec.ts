import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';

jest.mock('@nestjs/jwt', () => ({ JwtService: class {} }));
import { AuthService } from './auth.service';
import type {
  UserRecord,
  UserRepository,
} from './interfaces/user-repository.interface';

const SESSION_SECRET = 's'.repeat(32);

/** Signs by naming the secret, so a token only verifies with its own. */
const jwt = {
  sign: (payload: object, opts?: { secret?: string; expiresIn?: string }) =>
    Buffer.from(
      JSON.stringify({ payload, secret: SESSION_SECRET, ...opts }),
    ).toString('base64url'),
  verify: (token: string, opts?: { secret?: string }) => {
    const t = JSON.parse(Buffer.from(token, 'base64url').toString()) as {
      payload: object;
      secret: string;
    };
    if (t.secret !== (opts?.secret ?? SESSION_SECRET)) throw new Error('bad');
    return t.payload;
  },
} as unknown as JwtService;

function setup(settings: Record<string, string> = {}) {
  const user: UserRecord = {
    userId: 'u1',
    email: 'a@b.co',
    passwordHash: bcrypt.hashSync('old password', 4),
    providerKeys: {},
    tokenVersion: 0,
    createdAt: 0,
    updatedAt: 0,
  };
  const repo = {
    findByEmail: (email: string) =>
      Promise.resolve(email === user.email ? { ...user } : null),
    findById: () => Promise.resolve({ ...user }),
    resetPassword: (_id: string, version: number, passwordHash: string) => {
      if (version !== user.tokenVersion) return Promise.resolve(null);
      user.passwordHash = passwordHash;
      return Promise.resolve(++user.tokenVersion);
    },
  } as unknown as UserRepository;
  const config: Record<string, string> = {
    'auth.jwtSecret': SESSION_SECRET,
    'email.resendApiKey': 're_test',
    'email.from': 'Yumi <hi@example.com>',
    'email.appUrl': 'https://app.example.com/',
    ...settings,
  };
  const auth = new AuthService(repo, jwt, {
    get: (key: string) => config[key],
  } as unknown as ConfigService);
  return { auth };
}

describe('password reset', () => {
  let sent: { to: string[]; text: string }[];
  let realFetch: typeof fetch;

  beforeEach(() => {
    sent = [];
    realFetch = global.fetch;
    global.fetch = jest.fn((_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body) as (typeof sent)[number]);
      return Promise.resolve({ ok: true });
    }) as unknown as typeof fetch;
  });
  afterEach(() => {
    global.fetch = realFetch;
  });

  const tokenFrom = (text: string) =>
    /https:\/\/app\.example\.com\/reset-password#token=(\S+)/.exec(text)![1];

  it('emails a link that sets the password once and signs out every session', async () => {
    const { auth } = setup();
    const { token: session } = await auth.login('a@b.co', 'old password');
    await expect(auth.isTokenCurrent('u1', 0)).resolves.toBe(true);

    await auth.requestPasswordReset('a@b.co');
    expect(sent[0].to).toEqual(['a@b.co']);
    const token = tokenFrom(sent[0].text);
    await auth.resetPassword(token, 'new password');

    await expect(auth.login('a@b.co', 'old password')).rejects.toThrow();
    await auth.login('a@b.co', 'new password');
    await expect(auth.isTokenCurrent('u1', 0)).resolves.toBe(false);
    await expect(auth.resetPassword(token, 'again')).rejects.toThrow(
      'no longer works',
    );
    // A stolen session must not be able to change the password...
    await expect(auth.resetPassword(session, 'stolen')).rejects.toThrow();
    // ...and a reset link must not work as a session.
    expect(() => {
      jwt.verify(token);
    }).toThrow();
  });

  it('expires the link after an hour', async () => {
    const { auth } = setup();
    await auth.requestPasswordReset('a@b.co');
    const raw = Buffer.from(tokenFrom(sent[0].text), 'base64url').toString();
    expect(JSON.parse(raw)).toMatchObject({ expiresIn: '1h' });
  });

  it('answers the same for an unknown address, and sends nothing', async () => {
    const { auth } = setup();
    await expect(
      auth.requestPasswordReset('nobody@b.co'),
    ).resolves.toBeUndefined();
    expect(sent).toEqual([]);
  });

  it('does not reveal a failed send', async () => {
    global.fetch = jest.fn(() => Promise.reject(new Error('down')));
    const { auth } = setup();
    await expect(auth.requestPasswordReset('a@b.co')).resolves.toBeUndefined();
  });

  it('says so when email is not set up', async () => {
    const { auth } = setup({ 'email.resendApiKey': '' });
    await expect(auth.requestPasswordReset('a@b.co')).rejects.toThrow(
      'site owner',
    );
  });
});
