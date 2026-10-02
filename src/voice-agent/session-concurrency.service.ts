import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Bounds how many concurrent voice sessions a single owner (account) may run,
 * and, within that, how many may be free calls on the operator's keys
 * (freeTier.maxConcurrentCalls). In-memory counters — correct for this
 * single-process deployment; swap the body of acquire/release for a
 * Redis-backed version if this ever runs multi-process (same seam dograh's
 * rate_limiter.py uses).
 */
@Injectable()
export class SessionConcurrencyService {
  private readonly counts = new Map<string, number>();
  private readonly freeCounts = new Map<string, number>();

  constructor(private readonly configService: ConfigService) {}

  /** Throws if the owner is at the limit, without taking a slot. */
  assertAvailable(ownerId: string, freeCall = false): void {
    const max =
      this.configService.get<number>('concurrency.maxSessionsPerOwner') ?? 10;
    if ((this.counts.get(ownerId) ?? 0) >= max) {
      throw new BadRequestException(
        `Too many concurrent calls (limit: ${max}). End an existing call before starting another.`,
      );
    }
    if (!freeCall) return;
    const maxFree =
      this.configService.get<number>('freeTier.maxConcurrentCalls') ?? 1;
    if ((this.freeCounts.get(ownerId) ?? 0) >= maxFree) {
      throw new BadRequestException(
        `Free calls run ${maxFree === 1 ? 'one at a time' : `${maxFree} at a time`}. ` +
          'End your current call, or add your own API keys in Settings for unlimited calls.',
      );
    }
  }

  acquire(ownerId: string, freeCall = false): void {
    this.assertAvailable(ownerId, freeCall);
    increment(this.counts, ownerId, 1);
    if (freeCall) increment(this.freeCounts, ownerId, 1);
  }

  release(ownerId: string, freeCall = false): void {
    increment(this.counts, ownerId, -1);
    if (freeCall) increment(this.freeCounts, ownerId, -1);
  }
}

function increment(map: Map<string, number>, key: string, by: number): void {
  const next = (map.get(key) ?? 0) + by;
  if (next <= 0) map.delete(key);
  else map.set(key, next);
}
