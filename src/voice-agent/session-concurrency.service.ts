import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Bounds how many concurrent voice sessions a single owner (account) may run.
 * In-memory counter — correct for this single-process deployment; swap the
 * body of acquire/release for a Redis-backed version if this ever runs
 * multi-process (same seam dograh's rate_limiter.py uses).
 */
@Injectable()
export class SessionConcurrencyService {
  private readonly counts = new Map<string, number>();

  constructor(private readonly configService: ConfigService) {}

  /** Throws if the owner is at the limit, without taking a slot. */
  assertAvailable(ownerId: string): void {
    const max =
      this.configService.get<number>('concurrency.maxSessionsPerOwner') ?? 10;
    if ((this.counts.get(ownerId) ?? 0) >= max) {
      throw new BadRequestException(
        `Too many concurrent calls (limit: ${max}). End an existing call before starting another.`,
      );
    }
  }

  acquire(ownerId: string): void {
    this.assertAvailable(ownerId);
    this.counts.set(ownerId, (this.counts.get(ownerId) ?? 0) + 1);
  }

  release(ownerId: string): void {
    const current = this.counts.get(ownerId) ?? 0;
    if (current <= 1) {
      this.counts.delete(ownerId);
    } else {
      this.counts.set(ownerId, current - 1);
    }
  }
}
