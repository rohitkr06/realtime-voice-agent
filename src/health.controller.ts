import {
  Controller,
  Get,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { SkipThrottle } from '@nestjs/throttler';
import { ConnectionStates, type Connection } from 'mongoose';
import { Public } from './auth/decorators/public.decorator';

/**
 * Probes for load balancers and orchestrators. Public and unthrottled: probes
 * carry no token and poll often.
 */
@SkipThrottle()
@Public()
@Controller('health')
export class HealthController {
  constructor(
    // Absent in memory mode — there is no database to be unready.
    @Optional() @InjectConnection() private readonly mongo?: Connection,
  ) {}

  /** Liveness: the process is up and serving HTTP. */
  @Get()
  live() {
    return { status: 'ok' };
  }

  /** Readiness: dependencies needed to take a call are reachable. */
  @Get('ready')
  ready() {
    if (this.mongo && this.mongo.readyState !== ConnectionStates.connected) {
      throw new ServiceUnavailableException('MongoDB is not connected');
    }
    return { status: 'ready' };
  }
}
