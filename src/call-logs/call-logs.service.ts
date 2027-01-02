import {
  Injectable,
  Logger,
  NotFoundException,
  Inject,
  Optional,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LatencyMetrics } from '../common/types/performance.types';
import { CallCost } from '../common/types/cost.types';
import {
  AgentSnapshot,
  CallEndedBy,
  CallLogEntry,
  CallLogStep,
  CallRecord,
  CallStatus,
} from '../common/types/call-log.types';
import {
  CALL_LOGS_REPOSITORY,
  type CallLogsRepository,
  type CallSummary,
} from './interfaces/call-logs-repository.interface';
import { createCallRecord, createLogEntry } from './call-record.factory';

/**
 * Slack past MAX_CALL_DURATION_MS before a call counts as orphaned: the cap
 * fires on a timer, then the call still needs a moment to wind down and
 * finalize. Erring long only delays cleanup; erring short would close a live
 * call that belongs to another replica.
 */
export const STALE_CALL_MARGIN_MS = 5 * 60 * 1000;

@Injectable()
export class CallLogsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(CallLogsService.name);
  /**
   * The two fields appendLog needs, for calls this process is running. In
   * Mongo, `findByCallId` loads the call AND every event row, so reading it on
   * each append made every write O(events) and put several such reads on the
   * turn's critical path. Cleared at finalize; a miss (e.g. a webhook for a
   * call that already ended) falls back to the repository.
   */
  private readonly activeCalls = new Map<
    string,
    { roomName: string; participantId?: string }
  >();

  constructor(
    @Inject(CALL_LOGS_REPOSITORY)
    private readonly repository: CallLogsRepository,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  onApplicationBootstrap(): void {
    // Not awaited: boot must not wait on (or fail because of) a slow sweep.
    void this.sweepStaleCalls();
  }

  /**
   * Closes `in_progress` calls left behind by a crash (R4). Anything older than
   * the call cap plus a margin cannot still be running, so it is finalized as
   * `error`. Calls this process is running are excluded explicitly. Never
   * rejects: it runs fire-and-forget at boot, and a DB blip must not crash it.
   * Skipped when the duration cap is disabled (0), since age then proves nothing.
   */
  async sweepStaleCalls(now = Date.now()): Promise<number> {
    try {
      const maxMs =
        this.configService?.get<number>('call.maxDurationMs') ?? 3_600_000;
      if (!(maxMs > 0)) return 0;
      const closed = await this.repository.finalizeStaleInProgress({
        createdBefore: now - maxMs - STALE_CALL_MARGIN_MS,
        excludeCallIds: [...this.activeCalls.keys()],
        reason:
          'Call record was still in_progress past the maximum call duration (process crash or restart); finalized by the boot-time sweep',
      });
      if (closed > 0) {
        this.logger.warn(
          `Finalized ${closed} stale in_progress call record(s) as error`,
        );
      }
      return closed;
    } catch (err) {
      this.logger.error(`Stale call sweep failed: ${(err as Error).message}`);
      return 0;
    }
  }

  async initCall(
    callId: string,
    roomName: string,
    ownerId: string,
    participantId?: string,
    agentId?: string,
    agentSnapshot?: AgentSnapshot,
    metadata?: Record<string, string | number | boolean>,
  ): Promise<CallRecord> {
    const existing = await this.repository.findByCallId(callId);
    if (existing) {
      this.activeCalls.set(callId, {
        roomName: existing.roomName,
        participantId: existing.participantId,
      });
      return existing;
    }

    const record = createCallRecord(callId, roomName, ownerId, participantId, agentId, agentSnapshot, metadata);
    await this.repository.create(record);
    this.activeCalls.set(callId, { roomName, participantId });
    this.logger.log(`Initialized call log: ${callId} (room: ${roomName})`);
    return record;
  }

  /** Owner-scoped read for display (controller / session-with-logs). 404s for a
   * call that exists but belongs to a different owner — same "don't leak
   * existence" behavior as agents. */
  async getByCallId(callId: string, ownerId: string): Promise<CallRecord> {
    const record = await this.repository.findByCallId(callId);
    if (!record || record.ownerId !== ownerId) {
      throw new NotFoundException(`Call log not found: ${callId}`);
    }
    return record;
  }

  async getByRoomName(roomName: string): Promise<CallRecord | null> {
    return this.repository.findByRoomName(roomName);
  }

  /** Header-only (no event rows) lookup for system-originated callers such as
   * the signature-verified LiveKit webhook. Not owner-scoped: never expose it
   * through a user-reachable endpoint. */
  async getHeaderByRoomName(roomName: string): Promise<CallSummary | null> {
    return this.repository.findHeaderByRoomName(roomName);
  }

  async appendLog(
    callId: string,
    step: CallLogStep,
    data?: {
      roomName?: string;
      participantId?: string;
      data?: unknown;
      error?: string;
      latencyMs?: number;
    },
  ): Promise<void> {
    // Stamped before any await, so fire-and-forget appends keep call order.
    const timestamp = Date.now();
    // Never rejects. Most callers `void` this on the audio path, and on Node
    // an unhandled rejection kills the process — one DB blip would end every
    // live call. A lost log row is the right trade.
    try {
      // Internal, keyed by callId alone — no owner context available (or
      // needed) mid-session; append is never exposed as a client-facing read.
      const meta =
        this.activeCalls.get(callId) ??
        (await this.repository.findByCallId(callId));
      if (!meta) {
        this.logger.warn(`[${callId}] Dropped "${step}" log: unknown call`);
        return;
      }
      const entry = createLogEntry({
        callId,
        timestamp,
        roomName: data?.roomName ?? meta.roomName,
        participantId: data?.participantId ?? meta.participantId,
        step,
        data: sanitizeLogData(step, data?.data),
        error: data?.error,
        latencyMs: data?.latencyMs,
      });

      await this.repository.appendLogEntry(callId, entry, data?.error);
      this.logger.debug(`[${callId}] log: ${step}`);
    } catch (err) {
      this.logger.warn(
        `[${callId}] Failed to write "${step}" log: ${(err as Error).message}`,
      );
    }
  }

  async updateLatencyMetrics(
    callId: string,
    metrics: LatencyMetrics,
  ): Promise<void> {
    await this.repository.updateCall(callId, { latencyMetrics: metrics });
  }

  async setParticipantId(callId: string, participantId: string): Promise<void> {
    const meta = this.activeCalls.get(callId);
    if (meta) meta.participantId = participantId;
    await this.repository.updateCall(callId, { participantId });
  }

  /** Owner-scoped: throws 404 if the call isn't the caller's before writing. */
  async updateReviewState(
    callId: string,
    ownerId: string,
    patch: { flagged?: boolean; note?: string },
  ): Promise<CallRecord> {
    await this.getByCallId(callId, ownerId);
    await this.repository.updateCall(callId, {
      flagged: patch.flagged,
      flaggedAt: patch.flagged !== undefined ? Date.now() : undefined,
      note: patch.note,
    });
    return this.getByCallId(callId, ownerId);
  }

  /**
   * Stamp the call as finalized with its outcome, exact duration, turn count,
   * and final latency metrics including p50/p95 across all turns.
   * Called once by VoiceAgentService.stopSession.
   */
  async finalizeCall(
    callId: string,
    endedBy: CallEndedBy,
    hasErrors: boolean,
    opts?: {
      turnCount?: number;
      finalLatencyMetrics?: LatencyMetrics;
      finalCost?: CallCost;
      recordingUrl?: string;
    },
  ): Promise<void> {
    const endedAt = Date.now();
    this.activeCalls.delete(callId);
    const record = await this.repository.findByCallId(callId);
    const durationMs = record ? endedAt - record.createdAt : 0;
    const status = hasErrors ? 'error' : 'completed';

    // The runtime model id is only known once the provider has echoed it back
    // through usage accounting, so the snapshot is completed here rather than
    // at call start.
    const runtimeModel = opts?.finalCost?.breakdown.llm.model;
    const agentSnapshot =
      runtimeModel && record?.agentSnapshot && !record.agentSnapshot.llmModel
        ? { ...record.agentSnapshot, llmModel: runtimeModel }
        : undefined;

    await this.repository.finalizeCall(callId, {
      status,
      endedBy,
      endedAt,
      durationMs,
      turnCount: opts?.turnCount ?? 0,
      finalLatencyMetrics: opts?.finalLatencyMetrics,
      finalCost: opts?.finalCost,
      agentSnapshot,
      recordingUrl: opts?.recordingUrl,
    });

    this.logger.log(
      `Finalized call ${callId}: status=${status} endedBy=${endedBy} duration=${durationMs}ms turns=${opts?.turnCount ?? 0}`,
    );
  }

  /**
   * Paginated list of call summaries — lightweight, no events loaded.
   */
  async listCalls(opts: {
    limit?: number;
    offset?: number;
    ownerId: string;
    agentId?: string;
    status?: CallStatus;
    startAfter?: number;
    startBefore?: number;
    sortBy?: 'createdAt' | 'durationMs' | 'totalResponseLatencyMs';
    order?: 'asc' | 'desc';
  }): Promise<{ total: number; calls: CallSummary[] }> {
    const limit = Math.min(opts.limit ?? 50, 200);
    const offset = opts.offset ?? 0;
    const filters = {
      ownerId: opts.ownerId,
      agentId: opts.agentId,
      status: opts.status,
      startAfter: opts.startAfter,
      startBefore: opts.startBefore,
    };
    const [calls, total] = await Promise.all([
      this.repository.listSummaries({ limit, offset, ...filters, sortBy: opts.sortBy, order: opts.order }),
      this.repository.countAll(filters),
    ]);
    return { total, calls };
  }

  /**
   * Paginated event stream for a single call, with optional step-type filtering.
   */
  async listEvents(
    callId: string,
    ownerId: string,
    opts: { limit?: number; offset?: number; steps?: string[] },
  ): Promise<{ total: number; events: CallLogEntry[] }> {
    const record = await this.getByCallId(callId, ownerId);
    const limit = Math.min(opts.limit ?? 100, 500);
    const offset = opts.offset ?? 0;
    let logs = record.logs;
    if (opts.steps?.length) {
      const stepSet = new Set(opts.steps);
      logs = logs.filter((e) => stepSet.has(e.step));
    }
    return {
      total: logs.length,
      events: logs.slice(offset, offset + limit),
    };
  }
}

/** Trim large webhook payloads before persistence. */
function sanitizeLogData(step: CallLogStep, data: unknown): unknown {
  if (step !== 'webhook' || !data || typeof data !== 'object') {
    return data;
  }

  const payload = data as Record<string, unknown>;
  if (!payload.rawEvent) {
    return data;
  }

  return {
    eventType: payload.eventType,
    rawEventSummary: summarizeWebhookEvent(payload.rawEvent),
  };
}

function summarizeWebhookEvent(rawEvent: unknown): Record<string, unknown> {
  if (!rawEvent || typeof rawEvent !== 'object') {
    return { type: 'unknown' };
  }

  const event = rawEvent as Record<string, unknown>;
  return {
    event: event.event,
    room: (event.room as Record<string, unknown> | undefined)?.name,
    participant: (event.participant as Record<string, unknown> | undefined)
      ?.identity,
  };
}
