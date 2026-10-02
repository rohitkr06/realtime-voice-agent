import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CALL_LOGS_REPOSITORY,
  type CallLogsRepository,
} from './interfaces/call-logs-repository.interface';
import {
  freeUsage,
  monthStartUtc,
  type FreeTierLimits,
  type FreeUsage,
} from './free-tier';

/** Reads an account's free-call allowance from its call records. See free-tier.ts. */
@Injectable()
export class FreeTierService {
  constructor(
    private readonly configService: ConfigService,
    @Inject(CALL_LOGS_REPOSITORY)
    private readonly repository: CallLogsRepository,
  ) {}

  limits(): FreeTierLimits {
    return {
      minutesPerMonth:
        this.configService.get<number>('freeTier.minutesPerMonth') ?? 30,
      maxCallMinutes:
        this.configService.get<number>('freeTier.maxCallMinutes') ?? 5,
      maxConcurrentCalls:
        this.configService.get<number>('freeTier.maxConcurrentCalls') ?? 1,
      byokOnlyProviders:
        this.configService.get<string[]>('freeTier.byokOnlyProviders') ?? [],
    };
  }

  async usage(ownerId: string, now = Date.now()): Promise<FreeUsage> {
    const usedMs = await this.repository.sumPlatformKeyDurationMs(
      ownerId,
      monthStartUtc(now),
    );
    return freeUsage(usedMs, this.limits(), now);
  }
}
