import { ConfigService } from '@nestjs/config';
import { BadRequestException } from '@nestjs/common';
import { SessionConcurrencyService } from './session-concurrency.service';

describe('SessionConcurrencyService', () => {
  const makeService = (max: number) =>
    new SessionConcurrencyService({
      get: () => max,
    } as unknown as ConfigService);

  it('allows sessions up to the per-owner limit', () => {
    const svc = makeService(2);
    svc.acquire('owner-a');
    svc.acquire('owner-a');
    expect(() => svc.acquire('owner-a')).toThrow(BadRequestException);
  });

  it('tracks owners independently', () => {
    const svc = makeService(1);
    svc.acquire('owner-a');
    expect(() => svc.acquire('owner-b')).not.toThrow();
  });

  it('release frees a slot for reuse', () => {
    const svc = makeService(1);
    svc.acquire('owner-a');
    svc.release('owner-a');
    expect(() => svc.acquire('owner-a')).not.toThrow();
  });
});
