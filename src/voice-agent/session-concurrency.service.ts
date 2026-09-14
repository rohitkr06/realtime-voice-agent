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

  acquire(ownerId: string): void {
    const max =
      this.configService.get<number>('concurrency.maxSessionsPerOwner') ?? 10;
    const current = this.counts.get(ownerId) ?? 0;
    if (current >= max) {
      throw new BadRequestException(
        `Too many concurrent calls (limit: ${max}). End an existing call before starting another.`,
      );
    }
    this.counts.set(ownerId, current + 1);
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
