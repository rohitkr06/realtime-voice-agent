import { Injectable } from '@nestjs/common';
import { CallLogsService } from '../call-logs/call-logs.service';
import { CallLogStep } from '../common/types/call-log.types';

/**
 * Thin orchestration event logger. Fire-and-forget by design: every call
 * site sits inside a live turn, and awaiting the write put DB round-trips
 * between the caller finishing speaking and the LLM request. appendLog
 * never rejects, so nothing here can fail the turn either.
 */
@Injectable()
export class EventLoggerService {
  constructor(private readonly callLogsService: CallLogsService) {}

  log(
    callId: string,
    step: CallLogStep,
    data?: {
      roomName?: string;
      participantId?: string;
      data?: unknown;
      error?: string;
      latencyMs?: number;
    },
  ): void {
    void this.callLogsService.appendLog(callId, step, data);
  }
}
