import {
  BadRequestException,
  BeforeApplicationShutdown,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SttEvent, SttStreamHandle } from '../common/types/stt.types';
import { TurnDecision } from '../common/types/turn.types';
import {
  AgentConfig,
  VoiceAgentSession,
  VoiceAgentSessionStatus,
} from '../common/types/voice-agent.types';
import { AgentSnapshot } from '../common/types/call-log.types';
import { CallLogsService } from '../call-logs/call-logs.service';
import { PostCallAnalysisService } from '../call-logs/post-call-analysis.service';
import { FreeTierService } from '../call-logs/free-tier.service';
import { WebhookService, type WebhookEventType } from '../webhooks/webhook.service';
import { KnowledgeService } from '../knowledge/knowledge.service';
import {
  knowledgeBlock,
  shouldRetrieve,
  type CallKnowledge,
} from '../knowledge/knowledge-context';
import { freeCallMaxMs, MIN_FREE_CALL_MS } from '../call-logs/free-tier';
import {
  DEFAULT_IDLE_HANGUP_SECONDS,
  DEFAULT_IDLE_REMINDER_SECONDS,
  defaultIdleLines,
  idleSettingMs,
  nextIdleAction,
  type IdleClock,
  type IdleSettings,
} from './idle-policy';
import { LivekitRtcService } from '../livekit/livekit-rtc.service';
import { PerformanceService } from '../performance/performance.service';
import { CostService } from '../cost/cost.service';
import { SttService } from '../stt/stt.service';
import { TtsService } from '../tts/tts.service';
import { TtsRequest, TtsResult, TtsWordTimestamp } from '../common/types/tts.types';
import {
  DEFAULT_TTS_PROVIDER,
  KEY_PROVIDERS,
  deepgramModelFor,
  LLM_PROVIDERS,
  llmModelFor,
  reconcileVoiceConfig,
  sttLanguageFor,
  voiceLanguage,
} from '../tts/voice-catalog';
import { isFreeOpenRouterModel } from '../llm/openrouter-models';
import { withReplyLanguage } from './prompt-language';
import { SentenceCaptionScheduler } from './caption-scheduler';
import { toSpeakableText } from '../tts/speakable-text';
import { buildFallbackChain, runWithFallback } from './tts-fallback';
import { BargeInPolicy, resolveBargeInPolicy } from './barge-in-policy';
import { OrchestratorService } from '../orchestration/orchestrator.service';
import { GuardrailService, MAX_VOICE_CHARS } from '../orchestration/guardrail.service';
import type { TurnReconciliation } from '../orchestration/reconcile-turn';
import { callerSaysUnderage, type ContentMode } from '../orchestration/mature-content';
import { recordingNotice } from './recording-notice';
import { ConversationStateService } from '../orchestration/conversation-state.service';
import { AgentToolResolverService } from '../agents/agent-tool-resolver.service';
import { TurnDetectionService } from './turn-detection.service';
import { endpointingMsFor, turnTimingFor } from './responsiveness';
import { SessionConcurrencyService } from './session-concurrency.service';
import { AudioGateService } from './audio-gate.service';
import { hasContentWord } from './barge-in.util';
import { RecordingService } from '../recording/recording.service';
import { AccountService } from '../account/account.service';
import {
  assertValidVariables,
  builtInVariables,
  renderTemplate,
  resolveVariables,
} from '../orchestration/template-variables';
import { SentenceChunker } from '../orchestration/utils/sentence-chunker';

/** Maps a BYOK provider name to its operator-side ConfigService fallback path. */
const PROVIDER_CONFIG_PATH: Record<string, string> = {
  openai: 'openai.apiKey',
  claude: 'anthropic.apiKey',
  elevenlabs: 'elevenlabs.apiKey',
  cartesia: 'cartesia.apiKey',
  deepgram: 'deepgram.apiKey',
  pyai: 'pyai.apiKey',
  rumik: 'rumik.apiKey',
  openrouter: 'openrouter.apiKey',
  groq: 'groq.apiKey',
  sarvam: 'sarvam.apiKey',
};

interface ActiveSessionContext {
  session: VoiceAgentSession;
  ownerId: string;
  /** How this call uses the agent's knowledge bases; decided at call start. */
  knowledge: CallKnowledge;
  /** Caller's decrypted BYOK provider keys, keyed by provider name. Never logged or persisted. */
  providerKeys: Record<string, string>;
  sttStream: SttStreamHandle | null;
  isProcessingTurn: boolean;
  isAgentSpeaking: boolean;
  rtcConnected: boolean;
  /** Incremented on each user turn and on barge-in — stale orch/TTS discarded. */
  responseGenerationId: number;
  /** Generation id of the speech currently publishing (if any). */
  playbackGenerationId: number;
  /** Wall-clock when current agent utterance started playing/synthesizing. */
  agentSpeechStartedAtMs: number;
  /** Until this timestamp, agent must not speak again (post-interrupt backoff). */
  bargeInUntilMs: number;
  pendingBargeInConfirm: ReturnType<typeof setTimeout> | null;
  /**
   * True once the STT provider has reported ANY interim transcript since
   * the current speech_start — even one with no content word. Gates the
   * speech_duration barge-in fallback: a speech_start with zero transcript
   * output for the whole minVoiceMs window is much more likely VAD
   * mistaking noise/breathing for speech than a real utterance, so that
   * case is left to resolve on its own (content-word or a later cycle)
   * instead of confirming a false-positive interruption.
   */
  bargeInSawInterimSinceSpeechStart: boolean;
  /** Number of completed (non-interrupted) agent response turns. */
  turnCount: number;
  /**
   * Aborts the in-flight LLM/TTS/tool network calls for the current turn.
   * Created fresh per turn, aborted on barge-in or when a new turn supersedes
   * one still in flight — real cancellation, distinct from the generation-id
   * checks (which only gate whether a result gets *applied*, not whether the
   * underlying work is still running).
   */
  currentTurnAbort: AbortController | null;
  /**
   * Set while a speculative turn (started on `triggerInference`, before the
   * real turn-stop confirm buffer elapses) is in flight, to the exact
   * transcript it was started with. If the real turn-complete decision's
   * transcript matches, the speculative run already produced the right
   * output — don't start a second, redundant pipeline run for it.
   */
  speculativeTranscript: string | null;
  /**
   * Generation id of the in-flight speculative turn until it is confirmed by
   * the real turn-complete. If it is superseded instead, the next turn
   * carries the full utterance and the partial one is dropped from history.
   */
  speculativeGenerationId: number | null;
  /**
   * What the caller actually heard of the last turn that was cut short,
   * recorded the instant its abort fires. The next turn hands it to the
   * orchestrator, which fixes the committed history under its per-call lock.
   */
  pendingReconcile: TurnReconciliation | null;
  /** The caller said they are under 18: mature mode is off for the rest of the call. */
  matureLocked: boolean;
  /** A recorded phone call: the caller is told before the greeting. */
  announceRecording: boolean;
  /** Utterance the in-flight turn is answering. */
  inFlightUtterance: string | null;
  /**
   * A committed turn cancelled because the caller kept talking before the
   * agent spoke (a mid-sentence pause). Prepended to their next turn so the
   * LLM answers the whole sentence, not its first half.
   */
  carryOverUtterance: string | null;
  /**
   * Debounced "stop being marked as speaking" timer. Handing audio to
   * enqueuePcm/publishPcm finishes far faster than the audio itself takes
   * to actually play (the room's playback queue buffers many seconds
   * ahead), so isAgentSpeaking must not flip false the instant a
   * sentence's bytes are handed off — see scheduleEndAgentSpeech. Each
   * sentence in a turn reschedules this to its own real (later) end time,
   * so it only actually fires once the LAST sentence's audio has truly
   * finished.
   */
  pendingEndSpeechTimer: ReturnType<typeof setTimeout> | null;
  /** Wall-clock when the last queued agent audio actually finishes playing. */
  agentSpeechEndsAtMs: number;
  /** Fires the hard call-duration cap. Cleared on teardown. */
  maxDurationTimer: ReturnType<typeof setTimeout> | null;
  /**
   * end_call ran. The call ends even if the caller cuts the goodbye off: a
   * barge-in aborts the turn (by exception or as 'interrupted'), and the
   * hang-up used to go down with it.
   */
  endCallRequested?: boolean;
  /** Set when a stage runs on the operator's keys — see checkFreeAllowance. */
  freeCall: FreeCall | null;
  /** Silence handling: the clocks idle-policy.ts decides from, and its timer. */
  idle: IdleClock & {
    timer: ReturnType<typeof setTimeout> | null;
    /** The speech now playing is a reminder (it doesn't count as activity). */
    speakingReminder: boolean;
    /** An idle hang-up is under way, or the call is ending. */
    ending: boolean;
  };
}

/** A call funded (in part) by the operator's keys, and how long it may run. */
interface FreeCall {
  maxCallMs: number;
}

/** A validated, fully-resolved session config — see prepareSession. */
export interface PreparedSession {
  config: AgentConfig;
  /** Decrypted BYOK keys. Never logged or persisted. */
  providerKeys: Record<string, string>;
  /** Null when the account's own keys cover every stage, or in memory mode. */
  freeCall?: FreeCall | null;
}

/** Spoken when a session carries no authored greeting. */
const DEFAULT_GREETING =
  'Hello! I am your voice assistant. How can I help you today?';

/**
 * Strip per-tool config before an AgentConfig reaches a log sink.
 *
 * `toolConfigs` carries custom HTTP tool definitions with their secret headers
 * *unmasked* — deliberately, because that object feeds the live runtime. It
 * must never be persisted to the call-event store or printed to stdout, where
 * a customer's third-party bearer tokens would sit in plaintext forever. The
 * tool names are the only part worth keeping for diagnosis, and
 * `agent_config_loaded` already records `enabledTools` anyway.
 */
function redactAgentConfig(config: AgentConfig): Record<string, unknown> {
  // The webhook secret signs requests to the owner's endpoint: never logged.
  const { toolConfigs, webhookSecret, ...safe } = config;
  return {
    ...safe,
    ...(webhookSecret ? { webhookSecret: '[redacted]' } : {}),
    ...(toolConfigs
      ? { toolConfigs: `[redacted: ${Object.keys(toolConfigs).length} tool config(s)]` }
      : {}),
  };
}

/**
 * The voice half of a TtsRequest. Both synthesis call sites go through this so
 * they cannot drift — in particular so `language` reaches TTS, which it never
 * did before the voice config redesign.
 */
function ttsVoiceParams(config: AgentConfig): Partial<TtsRequest> {
  return {
    voiceId: config.voice?.voiceId,
    model: config.voice?.model,
    speed: config.voice?.speed,
    options: config.voice?.options,
    language: voiceLanguage(config.language),
  };
}

const DEFAULT_AGENT_CONFIG: AgentConfig = {
  greeting: DEFAULT_GREETING,
  systemPrompt: 'You are a helpful voice assistant.',
  turnSilenceMs: 1200,
  language: 'en',
};

@Injectable()
export class VoiceAgentService implements BeforeApplicationShutdown {
  private readonly logger = new Logger(VoiceAgentService.name);
  private readonly sessions = new Map<string, ActiveSessionContext>();

  /**
   * SIGTERM (deploy, scale-in): end every live call cleanly, so each record
   * is finalized with a reason instead of the process dying mid-call and
   * leaving it `in_progress` forever. `before…` rather than `on…Shutdown`
   * because Mongoose closes its connection in onApplicationShutdown and the
   * finalize writes need it. Waiting for calls to finish naturally isn't an
   * option — they can run for up to MAX_CALL_DURATION_MS.
   * ponytail: drops calls on every deploy; zero-downtime needs the agent
   * runtime out of the API process (KNOWN_ISSUES S1).
   */
  async beforeApplicationShutdown(signal?: string): Promise<void> {
    const rooms = [...this.sessions.keys()];
    if (rooms.length === 0) return;
    this.logger.warn(
      `Shutdown (${signal ?? 'no signal'}): ending ${rooms.length} live call(s)`,
    );
    await Promise.allSettled(
      rooms.map((roomName) => {
        const context = this.sessions.get(roomName);
        if (context) context.session.error = 'Call ended: server shutting down';
        this.publishNotice(roomName, {
          severity: 'fatal',
          source: 'pipeline',
          message: 'The voice service is restarting. Please call back in a moment.',
        });
        return this.stopSession(roomName, 'error');
      }),
    );
  }

  constructor(
    private readonly configService: ConfigService,
    private readonly sttService: SttService,
    private readonly ttsService: TtsService,
    private readonly callLogsService: CallLogsService,
    private readonly postCallAnalysis: PostCallAnalysisService,
    private readonly performanceService: PerformanceService,
    private readonly costService: CostService,
    private readonly turnDetectionService: TurnDetectionService,
    private readonly sessionConcurrencyService: SessionConcurrencyService,
    private readonly audioGateService: AudioGateService,
    private readonly livekitRtcService: LivekitRtcService,
    private readonly orchestratorService: OrchestratorService,
    private readonly conversationStateService: ConversationStateService,
    private readonly agentToolResolver: AgentToolResolverService,
    private readonly recordingService: RecordingService,
    private readonly guardrailService: GuardrailService,
    // Only wired when PERSISTENCE_PROVIDER=mongodb (see VoiceAgentModule) —
    // memory-mode has no accounts, so BYOK keys are simply unavailable there.
    @Optional() private readonly accountService?: AccountService,
    @Optional() private readonly freeTier?: FreeTierService,
    @Optional() private readonly webhooks?: WebhookService,
    @Optional() private readonly knowledge?: KnowledgeService,
  ) {}

  /**
   * Everything that can reject a call, with no side effects: resolve the
   * agent, check provider keys and the concurrency limit. `/session/start`
   * awaits this so those failures reach the browser as a 4xx, while the slow
   * part (joining the room) still runs in the background — before this split,
   * a missing key failed only in the server log and the caller sat in an
   * empty room forever.
   */
  async prepareSession(
    roomName: string,
    ownerId: string,
    agentConfig?: AgentConfig,
  ): Promise<PreparedSession> {
    if (this.sessions.has(roomName)) {
      throw new ConflictException(
        `Voice agent session already active for room: ${roomName}`,
      );
    }

    // Per-call values land verbatim in the LLM prompt and outbound tool
    // requests, so they are bounded here, before anything is provisioned.
    assertValidVariables(agentConfig?.dynamicVariables, 'dynamicVariables');
    const resolved = await this.agentToolResolver.resolve(agentConfig, ownerId);
    const config: AgentConfig = {
      ...DEFAULT_AGENT_CONFIG,
      sttProvider:
        resolved.sttProvider ??
        this.configService.get<string>('providers.stt'),
      llmProvider:
        resolved.llmProvider ??
        this.configService.get<string>('providers.llm'),
      ...resolved,
    };
    // Every session gets a fully-resolved voice, including ad-hoc ones with no
    // agent profile: the provider falls back to the platform default and the
    // catalog fills in model and voice for the session's language.
    config.voice = reconcileVoiceConfig(
      resolved.voice ?? {
        provider: this.configService.get<string>('providers.tts') ?? DEFAULT_TTS_PROVIDER,
      },
      config.language,
    ).voice;
    // The third leg of the language fan-out: STT gets a language code and TTS
    // gets a model that can speak it, but neither makes the LLM *reply* in it.
    // Baked in once here so every downstream prompt build inherits it.
    if (config.language) {
      config.systemPrompt = withReplyLanguage(
        config.systemPrompt ?? DEFAULT_AGENT_CONFIG.systemPrompt ?? '',
        config.language,
      );
    }
    // Resolved once so the stream, cost and call record agree on the model:
    // the agent's choice if it transcribes the language, else nova-3 for the
    // languages only it has.
    if (config.sttProvider === 'deepgram') {
      config.sttModel = deepgramModelFor(config.sttModel, config.language);
    }
    // Same for the LLM: a model the provider lists, else its default.
    config.llmModel = llmModelFor(config.llmProvider, config.llmModel);

    const providerKeys = this.accountService
      ? await this.accountService.getDecryptedKeys(ownerId)
      : {};
    this.assertProvidersConfigured(providerKeys, config);
    const freeCall = await this.checkFreeAllowance(ownerId, providerKeys, config);
    this.sessionConcurrencyService.assertAvailable(ownerId, Boolean(freeCall));
    return { config, providerKeys, freeCall };
  }

  /**
   * A call that runs any stage on the operator's keys is a free call: the
   * account must have free minutes left this month, may not use a provider
   * too expensive to fund, and the call is capped (see free-tier.ts). A call
   * on the account's own keys for every stage returns null and is not limited.
   * Memory mode has no accounts to meter.
   */
  private async checkFreeAllowance(
    ownerId: string,
    providerKeys: Record<string, string>,
    config: AgentConfig,
  ): Promise<FreeCall | null> {
    if (!this.accountService || !this.freeTier) return null;
    const funded = [config.sttProvider, config.llmProvider, config.voice?.provider].filter(
      (p): p is string => Boolean(p && PROVIDER_CONFIG_PATH[p] && !providerKeys[p]),
    );
    if (funded.length === 0) return null;

    const usage = await this.freeTier.usage(ownerId);
    const byokOnly = funded.find((p) => usage.byokOnlyProviders.includes(p));
    if (byokOnly) {
      const label = KEY_PROVIDERS.find((k) => k.id === byokOnly)?.label ?? byokOnly;
      throw new HttpException(
        `${label} needs your own API key. Add it in Settings → API keys, or choose another provider for this agent.`,
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
    // A premium model of a funded provider is just as expensive to fund.
    const llmModel = LLM_PROVIDERS.find((p) => p.id === config.llmProvider)?.models.find(
      (m) => m.id === config.llmModel,
    );
    if (llmModel?.ownKeyOnly && funded.includes(config.llmProvider ?? '')) {
      throw new HttpException(
        `${llmModel.label.split(' — ')[0]} needs your own API key. Add it in Settings → API keys, or choose a faster model for this agent.`,
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
    // OpenRouter takes any model id (its list is live), so a paid one is
    // refused here rather than billed to the operator's OpenRouter account.
    if (
      config.llmProvider === 'openrouter' &&
      config.llmModel &&
      funded.includes('openrouter') &&
      !(await isFreeOpenRouterModel(config.llmModel))
    ) {
      throw new HttpException(
        `${config.llmModel} is a paid OpenRouter model. Add your own OpenRouter key in Settings → API keys, or pick a free model.`,
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
    const maxCallMs = freeCallMaxMs(usage);
    if (maxCallMs < MIN_FREE_CALL_MS) {
      const resets = new Date(usage.resetsAt).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      });
      throw new HttpException(
        `You've used your ${usage.limitMinutes} free minutes this month (they reset ${resets}). ` +
          'Add your own API keys in Settings to keep calling.',
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
    return { maxCallMs };
  }

  /** Providers with no operator key path (unknown/self-hosted) are left to downstream resolution. */
  private hasOperatorKey(provider: string): boolean {
    const configPath = PROVIDER_CONFIG_PATH[provider];
    return !configPath || Boolean(this.configService.get<string>(configPath));
  }

  /**
   * Whether a fallback may switch this call to `provider`. Its own key: yes.
   * Otherwise only a free call may move to another operator-funded provider —
   * a call on the account's own keys never silently starts spending the
   * operator's — and never to one that needs the account's own key.
   * Memory mode (no accounts) runs everything on operator keys, as before.
   */
  private canFallBackTo(context: ActiveSessionContext, provider: string): boolean {
    if (context.providerKeys[provider]) return true;
    // No key at all (BYOK or operator): the adapter would return silence or a
    // canned reply instead of failing (KNOWN_ISSUES R6), so never fall back to it.
    if (!this.hasOperatorKey(provider)) return false;
    if (!this.accountService || !this.freeTier) return true;
    if (!context.freeCall) return false;
    return !this.freeTier.limits().byokOnlyProviders.includes(provider);
  }

  async startSession(
    roomName: string,
    callId: string,
    ownerId: string,
    agentConfig?: AgentConfig,
    metadata?: Record<string, string | number | boolean>,
    /** From prepareSession, when the caller already validated up front. */
    prepared?: PreparedSession,
  ): Promise<VoiceAgentSession> {
    this.logger.log(`Starting voice agent session: room=${roomName} call=${callId}`);
    const { config, providerKeys, freeCall = null } =
      prepared ?? (await this.prepareSession(roomName, ownerId, agentConfig));
    // Resolved once, here, because call_id only exists from this point. Every
    // consumer (prompt builder, greeting, custom HTTP tools) reads this map.
    config.dynamicVariables = resolveVariables(
      builtInVariables({ callId, agentName: config.agentName }),
      config.variableDefaults,
      config.dynamicVariables,
    );

    // Register the STT provider so streaming audio can be priced at finalize
    // (Deepgram reports no per-request usage — we bill the call duration).
    // provider:model[:multi], so nova-3 and code-switching are costed as such.
    const multilingual = sttLanguageFor(config.sttProvider, config.language) === 'multi';
    this.costService.setSttProvider(
      callId,
      config.sttModel
        ? `${config.sttProvider}:${config.sttModel}${multilingual ? ':multi' : ''}`
        : config.sttProvider,
    );

    const now = Date.now();
    const session: VoiceAgentSession = {
      roomName,
      callId,
      status: 'connecting',
      agentConfig: config,
      conversationHistory: config.systemPrompt
        ? [{ role: 'system', content: config.systemPrompt }]
        : [],
      interimTranscript: '',
      finalTranscript: '',
      startedAt: now,
      updatedAt: now,
    };
    const agentSnapshot: AgentSnapshot = {
      name: config.agentName,
      llmProvider: config.llmProvider,
      ttsProvider: config.voice?.provider,
      sttProvider: config.sttProvider,
      voiceId: config.voice?.voiceId,
      // The full resolved voice, so a call's model and tuning stay auditable
      // after the agent is edited.
      voice: config.voice,
      language: config.language,
      enabledTools: config.enabledTools ?? [],
      greeting: config.greeting,
      // What the free-minutes meter sums (FreeTierService).
      ...(freeCall ? { usesPlatformKeys: true } : {}),
    };

    this.logger.log(
      `Session created: room=${roomName} call=${callId} agent=${config.agentId ?? 'ad-hoc'} ` +
        `stt=${config.sttProvider} llm=${config.llmProvider} tts=${config.voice?.provider}`,
    );
    await this.callLogsService.initCall(callId, roomName, ownerId, undefined, config.agentId, agentSnapshot, metadata);
    this.emitWebhook(config, 'call.started', {
      callId,
      agentId: config.agentId,
      startedAt: now,
      metadata: metadata ?? {},
    });
    // Nothing before this point needs undoing if it throws. From here on,
    // any failure goes through stopSession, which releases all of it.
    this.sessionConcurrencyService.acquire(ownerId, Boolean(freeCall));
    // An agent can opt out (privacy/compliance). Every other recording call
    // is a no-op for a call that never started one, and no URL is stored.
    if (config.recordingEnabled !== false) {
      this.recordingService.startRecording(roomName, callId);
    }
    await this.callLogsService.appendLog(callId, 'session_start', {
      roomName: roomName,
      data: { agentConfig: redactAgentConfig(config) },
    });
    await this.callLogsService.appendLog(callId, 'agent_config_loaded', {
      roomName: roomName,
      data: {
        agentId: config.agentId,
        llmProvider: config.llmProvider,
        ttsProvider: config.voice?.provider,
        sttProvider: config.sttProvider,
        voice: config.voice,
        language: config.language,
        enabledTools: config.enabledTools ?? [],
      },
    });

    const knowledge = await this.prepareKnowledge(ownerId, callId, config, providerKeys.openai);

    const context: ActiveSessionContext = {
      session,
      ownerId,
      knowledge,
      providerKeys,
      sttStream: null,
      isProcessingTurn: false,
      isAgentSpeaking: false,
      rtcConnected: false,
      responseGenerationId: 0,
      playbackGenerationId: 0,
      agentSpeechStartedAtMs: 0,
      bargeInUntilMs: 0,
      pendingBargeInConfirm: null,
      turnCount: 0,
      currentTurnAbort: null,
      speculativeTranscript: null,
      speculativeGenerationId: null,
      pendingReconcile: null,
      matureLocked: false,
      announceRecording:
        metadata?.channel === 'pstn' && config.recordingEnabled !== false,
      inFlightUtterance: null,
      carryOverUtterance: null,
      pendingEndSpeechTimer: null,
      agentSpeechEndsAtMs: 0,
      maxDurationTimer: null,
      bargeInSawInterimSinceSpeechStart: false,
      freeCall,
      // Armed only once the caller can hear us (listener ready).
      idle: {
        quietSince: now,
        lastActivityAt: now,
        remindersSent: 0,
        timer: null,
        speakingReminder: false,
        ending: false,
      },
    };
    this.sessions.set(roomName, context);
    this.armMaxDurationTimer(context);
    this.logger.log(
      `Session context created: room=${roomName} sttProvider=${config.sttProvider} llmProvider=${config.llmProvider} ttsProvider=${config.voice?.provider}`,
    );
    try {
      await this.connectAgentToRoom(roomName, callId, config);
    } catch (err) {
      // Full teardown, not just forgetting the session: the call record,
      // recording, timers and concurrency slot all need closing, or the
      // call shows as in-progress forever and the slot leaks.
      session.error = `Agent failed to join the room: ${(err as Error).message}`;
      await this.stopSession(roomName, 'error').catch(() => undefined);
      throw err;
    }

    this.setStatus(context, 'listening');
    this.logger.log(`Voice agent session started: room=${roomName} call=${callId}`);

    return { ...session };
  }

  /**
   * Update the session status AND publish it to the LiveKit room as an agent
   * attribute (`lk.agent.state`), so the frontend reflects listening/thinking/
   * speaking in real time without polling.
   */
  /**
   * Tell the browser that something in the pipeline went wrong.
   *
   * The agent's `lk.agent.state` attribute already carries `error`, but a
   * state is not a reason: a caller watching the console saw the orb turn red
   * (or, for an STT drop mid-call, saw nothing at all) with no way to tell a
   * Deepgram timeout from a bad API key. This rides the same data channel the
   * transcript and tool events already use, so there is no second transport.
   *
   * Also written to the call log, so a failure is still diagnosable after the
   * call from a recording rather than only live.
   */
  private publishNotice(
    roomName: string,
    notice: {
      severity: 'info' | 'warning' | 'fatal';
      /** Which stage broke — 'stt' | 'tts' | 'llm' | 'pipeline'. */
      source: string;
      message: string;
    },
  ): void {
    const context = this.sessions.get(roomName);
    void this.livekitRtcService.publishLiveEvent(roomName, {
      kind: 'notice',
      ...notice,
    });
    if (!context) return;
    void this.callLogsService.appendLog(context.session.callId, 'notice', {
      roomName,
      data: notice,
    });
  }

  private setStatus(
    context: ActiveSessionContext,
    status: VoiceAgentSessionStatus,
  ): void {
    context.session.status = status;
    context.session.updatedAt = Date.now();
    void this.livekitRtcService.setAgentState(
      context.session.roomName,
      this.toAgentState(status),
    );
  }

  private toAgentState(status: VoiceAgentSessionStatus): string {
    switch (status) {
      case 'connecting':
        return 'initializing';
      case 'processing':
        return 'thinking';
      case 'speaking':
        return 'speaking';
      case 'listening':
      default:
        return 'listening';
    }
  }

  getSession(roomName: string): VoiceAgentSession {
    const context = this.sessions.get(roomName);
    if (!context) {
      throw new NotFoundException(`No active session for room: ${roomName}`);
    }
    return { ...context.session };
  }

  /**
   * Hard stop for a call that never ends on its own.
   *
   * Nothing else bounds call length: LiveKit's `emptyTimeout` only covers an
   * *empty* room, and a wedged turn keeps STT, LLM and TTS billing against
   * whichever key is in play — the operator's own, when the tenant has no BYOK
   * key. This is the backstop, not a conversation feature.
   */
  private armMaxDurationTimer(context: ActiveSessionContext): void {
    const globalMs = this.configService.get<number>('call.maxDurationMs') ?? 0;
    // The agent's own cap can only shorten the global one (0 disables that).
    const agentMs = (context.session.agentConfig.maxCallMinutes ?? 0) * 60_000;
    const capMs = Math.min(
      globalMs > 0 ? globalMs : Infinity,
      agentMs > 0 ? agentMs : Infinity,
    );
    // A free call also stops at its own cap or the minutes left this month.
    const freeMs = context.freeCall?.maxCallMs ?? Infinity;
    const maxMs = Math.min(capMs, freeMs);
    if (!Number.isFinite(maxMs)) return;
    const freeLimit = freeMs < capMs;

    const { roomName, callId } = context.session;
    context.maxDurationTimer = setTimeout(() => {
      this.logger.warn(
        `[${callId}] Call hit the ${Math.round(maxMs / 1000)}s ${freeLimit ? 'free-call' : 'duration'} cap — ending it`,
      );
      this.publishNotice(roomName, {
        severity: 'fatal',
        source: 'pipeline',
        message: freeLimit
          ? 'Call ended: free-call limit reached. Add your own API keys in Settings for unlimited calls.'
          : `Call ended: reached the ${Math.round(maxMs / 60000)}-minute limit.`,
      });
      void this.stopSession(roomName, 'timeout');
    }, maxMs);
    // Don't hold the process open purely for a call timer.
    context.maxDurationTimer.unref?.();
  }

  /**
   * Resolve a live session and assert the caller owns it.
   *
   * Every externally-reachable session control (stop, interrupt, text turn,
   * prompt edit) goes through here. Without it, knowing a room name was enough
   * to end, hijack or re-prompt another tenant's live call — room names are
   * unguessable UUIDs, but they appear on call records and in logs, so
   * "unguessable" was the only thing standing between tenants.
   *
   * Internal callers (LiveKit webhooks, teardown, error paths) pass no
   * `ownerId` and skip the check — they have no user to check against.
   *
   * Throws NotFound rather than Forbidden on a mismatch: confirming that
   * someone else's room exists is itself a leak.
   */
  private ownedContext(
    roomName: string,
    ownerId?: string,
  ): ActiveSessionContext | undefined {
    const context = this.sessions.get(roomName);
    if (!context) return undefined;
    if (ownerId !== undefined && context.ownerId !== ownerId) {
      this.logger.warn(
        `Rejected cross-tenant session access: room=${roomName} by owner=${ownerId}`,
      );
      throw new NotFoundException(`No active session for room: ${roomName}`);
    }
    return context;
  }


  /**
   * Manual interrupt — the Live console's "Interrupt" action. Reuses the same
   * confirmed-barge-in path real voice-activity barge-in takes (stop
   * playback, supersede the in-flight generation), so a button press and the
   * caller talking over the agent produce identical, real cancellation
   * rather than a client-side-only mute.
   */
  manualInterrupt(roomName: string, ownerId?: string): boolean {
    const context = this.ownedContext(roomName, ownerId);
    if (!context?.isAgentSpeaking) return false;
    this.confirmBargeIn(roomName, 'manual');
    return true;
  }

  /**
   * Text-input fallback — submits typed text through the same turn pipeline
   * a finalized STT transcript would take. If the agent is mid-speech, this
   * first interrupts it (same as manualInterrupt) so the typed turn is not
   * silently dropped the way a same-timing STT completion would be.
   */
  async submitTextTurn(
    roomName: string,
    text: string,
    ownerId?: string,
  ): Promise<void> {
    const typed = text.trim();
    if (!typed) return;
    const context = this.ownedContext(roomName, ownerId);
    if (!context) throw new NotFoundException(`No active session for room: ${roomName}`);
    const utterance = this.withCarryOver(context, typed);
    context.carryOverUtterance = null;

    if (context.isAgentSpeaking) {
      this.confirmBargeIn(roomName, 'text_input');
    }
    if (context.isProcessingTurn) {
      context.responseGenerationId += 1;
      context.currentTurnAbort?.abort();
    }

    void this.callLogsService.appendLog(context.session.callId, 'user_turn_end', {
      roomName,
      data: { decision: { transcript: utterance, source: 'text_input' } },
    });

    await this.runUserTurn(roomName, utterance);
  }

  /**
   * In-place prompt editing — replaces the session's system message so the
   * NEXT turn picks it up, without restarting the call. A live event marks
   * the moment in the transcript so it's clear which turns saw the old vs
   * new instructions.
   */
  async updateSystemPrompt(
    roomName: string,
    systemPrompt: string,
    ownerId?: string,
  ): Promise<void> {
    const prompt = systemPrompt.trim();
    if (!prompt) throw new BadRequestException('systemPrompt must not be empty');
    const context = this.ownedContext(roomName, ownerId);
    if (!context) throw new NotFoundException(`No active session for room: ${roomName}`);

    const { session } = context;
    // startSession baked the language instruction into the prompt; the edit
    // replaces the whole prompt, so re-apply it (idempotently) or the agent
    // silently goes back to the caller's language.
    const effective = withReplyLanguage(prompt, session.agentConfig?.language);
    session.agentConfig = { ...session.agentConfig, systemPrompt: effective };
    const history = session.conversationHistory;
    if (history[0]?.role === 'system') {
      history[0] = { role: 'system', content: effective };
    } else {
      history.unshift({ role: 'system', content: effective });
    }

    void this.livekitRtcService.publishLiveEvent(roomName, { kind: 'state', state: 'prompt_updated' });
    this.logger.log(`[${session.callId}] System prompt updated mid-session`);
  }

  async stopSession(
    roomName: string,
    endedBy: import('../common/types/call-log.types').CallEndedBy = 'participant',
    ownerId?: string,
  ): Promise<void> {
    const context = this.ownedContext(roomName, ownerId);
    if (!context) return;

    const { session, sttStream } = context;
    // Cleared first: the turn abort below lands in the cancelled-turn handler,
    // which would otherwise start a second stop.
    context.endCallRequested = false;
    // The agent chose to hang up (end_call, or the silence hang-up): say so
    // before the room goes, or the console reads the disconnect as a crash
    // and shows an error instead of the call summary. The silence path marks
    // idle.ending before calling here; a duration cap doesn't, and keeps its
    // own fatal notice.
    if (endedBy === 'agent' || (endedBy === 'timeout' && context.idle.ending)) {
      // Awaited: it must leave before disconnect() below closes the room.
      await this.livekitRtcService
        .publishLiveEvent(roomName, { kind: 'state', state: 'ended', endedBy })
        .catch(() => undefined);
    }
    context.currentTurnAbort?.abort();
    this.clearBargeInConfirm(context);
    if (context.pendingEndSpeechTimer) {
      clearTimeout(context.pendingEndSpeechTimer);
      context.pendingEndSpeechTimer = null;
    }
    if (context.maxDurationTimer) {
      clearTimeout(context.maxDurationTimer);
      context.maxDurationTimer = null;
    }
    context.idle.ending = true;
    this.clearIdleTimer(context);
    this.livekitRtcService.cancelAssistantCaption(roomName);
    this.livekitRtcService.stopPlayback(roomName);

    if (sttStream) {
      await sttStream.end();
    }

    if (context.rtcConnected) {
      await this.livekitRtcService.disconnect(roomName);
    }

    this.turnDetectionService.clearCall(session.callId);
    this.audioGateService.clearCall(session.callId);
    await this.conversationStateService.release(session.callId);
    this.orchestratorService.releaseCall(session.callId);

    const turnCount = context.turnCount;
    const finalLatencyMetrics = this.performanceService.getFinalMetrics(session.callId);
    this.performanceService.clearRecord(session.callId);

    // Price accumulated usage. Streaming STT has no per-request usage, so bill
    // the full call wall-clock as audio seconds.
    const callSeconds = session.startedAt
      ? Math.max(0, (Date.now() - session.startedAt) / 1000)
      : 0;
    const finalCost = this.costService.finalize(session.callId, callSeconds);
    this.costService.clearRecord(session.callId);

    this.sessions.delete(roomName);
    this.sessionConcurrencyService.release(context.ownerId, Boolean(context.freeCall));

    session.status = 'stopped';
    session.updatedAt = Date.now();

    const hasErrors = Boolean(session.error);
    const recordingUrl = await this.recordingService
      .stopRecording(roomName)
      .catch(() => null);

    await this.callLogsService.appendLog(session.callId, 'session_stop', {
      roomName: roomName,
      data: {
        endedBy,
        turnCount,
        durationMs: session.startedAt ? Date.now() - session.startedAt : undefined,
        p50ResponseLatencyMs: finalLatencyMetrics.p50ResponseLatencyMs,
        p95ResponseLatencyMs: finalLatencyMetrics.p95ResponseLatencyMs,
      },
    });
    await this.callLogsService.finalizeCall(session.callId, endedBy, hasErrors, {
      turnCount,
      finalLatencyMetrics,
      finalCost,
      recordingUrl: recordingUrl ?? undefined,
    });

    const endedAt = Date.now();
    this.emitWebhook(session.agentConfig, 'call.ended', {
      callId: session.callId,
      agentId: session.agentConfig.agentId,
      status: hasErrors ? 'error' : 'completed',
      endedBy,
      startedAt: session.startedAt,
      endedAt,
      durationMs: session.startedAt ? endedAt - session.startedAt : undefined,
      turnCount,
      costUsd: finalCost?.totalUsd,
      recorded: Boolean(recordingUrl),
    });

    // Fire-and-forget post-call analysis (summary, sentiment, the agent's
    // fields), then call.analyzed with it and the transcript.
    void this.postCallAnalysis
      .analyze(session.callId, session.agentConfig.analysisFields)
      .then((result) => {
        if (!result) return;
        this.emitWebhook(session.agentConfig, 'call.analyzed', {
          callId: session.callId,
          agentId: session.agentConfig.agentId,
          ...result.analysis,
          transcript: result.transcript,
        });
      })
      .catch(() => {});

    this.logger.log(`Voice agent session stopped: room=${roomName} endedBy=${endedBy}`);
  }

  /** Post a call event to the agent's webhook, if it has one. Never throws. */
  private emitWebhook(
    config: AgentConfig,
    type: WebhookEventType,
    data: Record<string, unknown>,
  ): void {
    if (!this.webhooks || !config.webhookUrl || !config.webhookSecret) return;
    this.webhooks.send({ url: config.webhookUrl, secret: config.webhookSecret }, type, data);
  }

  async onParticipantJoined(
    roomName: string,
    participantId: string,
  ): Promise<void> {
    const context = this.sessions.get(roomName);
    if (!context) return;

    context.session.participantId = participantId;
    context.session.updatedAt = Date.now();
    await this.callLogsService.setParticipantId(
      context.session.callId,
      participantId,
    );
    await this.callLogsService.appendLog(
      context.session.callId,
      'participant_joined',
      { roomName, participantId },
    );

    await this.subscribeToParticipantAudio(roomName, participantId);
  }

  async onParticipantLeft(
    roomName: string,
    participantId: string,
  ): Promise<void> {
    const context = this.sessions.get(roomName);
    if (!context) return;

    await this.callLogsService.appendLog(
      context.session.callId,
      'participant_left',
      { roomName, participantId },
    );
  }

  /**
   * Fail fast, before any session/recording/call-log side effects, when a
   * required provider has neither a caller BYOK key nor an operator env key.
   */
  private assertProvidersConfigured(
    providerKeys: Record<string, string>,
    config: AgentConfig,
  ): void {
    const required = [config.sttProvider, config.llmProvider, config.voice?.provider];
    for (const provider of required) {
      if (!provider) continue;
      const configPath = PROVIDER_CONFIG_PATH[provider];
      if (!configPath) continue; // Unknown provider — let downstream resolution handle it.
      const hasUserKey = Boolean(providerKeys[provider]);
      const hasOperatorKey = Boolean(this.configService.get<string>(configPath));
      if (!hasUserKey && !hasOperatorKey) {
        throw new BadRequestException(
          `Connect your ${provider} API key in Settings before starting a call.`,
        );
      }
    }
  }

  private async connectAgentToRoom(
    roomName: string,
    callId: string,
    config: AgentConfig,
  ): Promise<void> {
    const agentIdentity = `agent-${callId}`;
    const context = this.sessions.get(roomName);
    if (!context) return;

    const sttStream = this.sttService.transcribeStream(
      {
        callId,
        roomName,
        participantId: context.session.participantId ?? 'pending-participant',
        // Hinglish is Deepgram's code-switching mode ('multi').
        language: sttLanguageFor(config.sttProvider, config.language),
        model: config.sttModel,
        sampleRate: 16000,
        keywords: config.sttKeywords,
        endpointingMs: endpointingMsFor(
          config.responsiveness,
          sttLanguageFor(config.sttProvider, config.language),
        ),
      },
      config.sttProvider,
      context.providerKeys[config.sttProvider ?? ''],
    );

    sttStream.onEvent((event) => {
      this.handleSttEvent(roomName, event);
    });

    sttStream.onFatalError?.((err) => {
      this.logger.error(
        `[${callId}] STT connection lost, ending session: ${err.message}`,
      );
      const active = this.sessions.get(roomName);
      if (active) {
        active.session.error = `STT connection lost: ${err.message}`;
      }
      // Publish before stopping: stopSession tears down the room connection,
      // and a notice sent after that has nowhere to go.
      this.publishNotice(roomName, {
        severity: 'fatal',
        source: 'stt',
        message: `Transcription failed, ending the call: ${err.message}`,
      });
      void this.stopSession(roomName, 'error');
    });

    context.sttStream = sttStream;

    await this.livekitRtcService.connectAgent(
      roomName,
      agentIdentity,
      (pcm, participantId) => {
        const active = this.sessions.get(roomName);
        if (!active?.sttStream) return;

        // Half-duplex only when barge-in is disabled.
        if (!this.isBargeInEnabled() && active.isAgentSpeaking) return;

        if (!active.session.participantId) {
          active.session.participantId = participantId;
          void this.callLogsService.setParticipantId(callId, participantId);
        }

        const gated = this.configService.get<boolean>('noiseGate.enabled')
          ? this.audioGateService.process(callId, pcm)
          : pcm;
        active.sttStream.writeAudio(gated);
      },
      // Fires once the browser subscribes to the agent track — only then can
      // the greeting actually be heard, so we defer it to this callback.
      () => {
        // Silence counts from here: the caller can hear us now. The greeting
        // (if any) pauses it while it plays and re-arms it when it ends.
        const active = this.sessions.get(roomName);
        if (active) {
          active.idle.quietSince = active.idle.lastActivityAt = Date.now();
          this.scheduleIdleCheck(active);
        }
        this.sendGreeting(roomName).catch((err: Error) => {
          this.logger.error(
            `[${callId}] Greeting failed, ending session: ${err.message}`,
          );
          const active = this.sessions.get(roomName);
          if (active) active.session.error = `Greeting failed: ${err.message}`;
          void this.stopSession(roomName, 'error');
        });
      },
      // RTC fires ParticipantDisconnected immediately when the user leaves.
      // This is more reliable than the webhook (which can lag or arrive late).
      (_participantId) => {
        void this.stopSession(roomName, 'participant');
      },
    );

    context.rtcConnected = true;
  }

  private isBargeInEnabled(): boolean {
    return this.configService.get<boolean>('bargeIn.enabled') !== false;
  }

  private resolveBargeInPolicy(context: ActiveSessionContext): BargeInPolicy {
    return resolveBargeInPolicy(context.session.agentConfig.interruptionSensitivity, {
      minVoiceMs: this.configService.get<number>('bargeIn.minVoiceMs') ?? 300,
      startHoldoffMs: this.configService.get<number>('bargeIn.startHoldoffMs') ?? 400,
      backoffMs: this.configService.get<number>('bargeIn.backoffMs') ?? 700,
    });
  }

  private getBargeInMinVoiceMs(context: ActiveSessionContext): number {
    return this.resolveBargeInPolicy(context).minVoiceMs;
  }

  private getBargeInStartHoldoffMs(context: ActiveSessionContext): number {
    return this.resolveBargeInPolicy(context).startHoldoffMs;
  }

  private getBargeInBackoffMs(context: ActiveSessionContext): number {
    return this.resolveBargeInPolicy(context).backoffMs;
  }

  private clearBargeInConfirm(context: ActiveSessionContext): void {
    if (context.pendingBargeInConfirm) {
      clearTimeout(context.pendingBargeInConfirm);
      context.pendingBargeInConfirm = null;
    }
  }

  private beginAgentSpeech(
    context: ActiveSessionContext,
    generationId: number,
  ): void {
    // A multi-sentence turn calls this once per sentence (see speakToRoom/
    // publishPrefetchedSpeech) — only the FIRST one is a real transition
    // from not-speaking to speaking; later sentences must not reset the
    // start timestamp, or barge-in's start-holdoff window would incorrectly
    // restart on every sentence instead of measuring from the turn's true
    // beginning.
    const wasAlreadySpeaking = context.isAgentSpeaking;
    context.isAgentSpeaking = true;
    context.playbackGenerationId = generationId;
    // Not silence while the agent talks; endAgentSpeech re-arms it.
    this.clearIdleTimer(context);
    if (context.pendingEndSpeechTimer) {
      clearTimeout(context.pendingEndSpeechTimer);
      context.pendingEndSpeechTimer = null;
    }
    if (!wasAlreadySpeaking) {
      context.agentSpeechStartedAtMs = Date.now();
      this.setStatus(context, 'speaking');
      void this.callLogsService.appendLog(
        context.session.callId,
        'agent_speech_start',
        { roomName: context.session.roomName, data: { generationId } },
      );
    }
  }

  /**
   * Debounced end-of-speech: reschedules rather than firing immediately,
   * because enqueuePcm/publishPcm resolving only means a sentence's audio
   * was handed to the room's playback queue, not that it's actually been
   * heard yet (the queue buffers many real seconds ahead). Each sentence in
   * a turn calls this with ITS OWN real end time; since a later sentence's
   * end time is always later, calling this again simply pushes the pending
   * timer out — so it only actually fires once after the true LAST
   * sentence's audio has finished, however many sentences the turn had.
   */
  private scheduleEndAgentSpeech(
    context: ActiveSessionContext,
    generationId: number,
    realEndAtMs: number,
  ): void {
    if (context.pendingEndSpeechTimer) {
      clearTimeout(context.pendingEndSpeechTimer);
    }
    context.agentSpeechEndsAtMs = realEndAtMs;
    const delay = Math.max(0, realEndAtMs - Date.now());
    context.pendingEndSpeechTimer = setTimeout(() => {
      context.pendingEndSpeechTimer = null;
      if (context.playbackGenerationId === generationId) {
        this.endAgentSpeech(context);
      }
    }, delay);
  }

  private endAgentSpeech(context: ActiveSessionContext): void {
    if (context.pendingEndSpeechTimer) {
      clearTimeout(context.pendingEndSpeechTimer);
      context.pendingEndSpeechTimer = null;
    }
    const durationMs = context.agentSpeechStartedAtMs
      ? Date.now() - context.agentSpeechStartedAtMs
      : undefined;
    context.isAgentSpeaking = false;
    context.playbackGenerationId = 0;
    context.agentSpeechStartedAtMs = 0;
    this.clearBargeInConfirm(context);
    if (context.session.status !== 'error' && context.session.status !== 'stopped') {
      this.setStatus(context, 'listening');
    }
    void this.callLogsService.appendLog(
      context.session.callId,
      'agent_speech_end',
      { roomName: context.session.roomName, data: { durationMs } },
    );
    // The line just went quiet. A real reply also counts as activity; a
    // reminder doesn't (see idle-policy.ts).
    const now = Date.now();
    context.idle.quietSince = now;
    if (!context.idle.speakingReminder) context.idle.lastActivityAt = now;
    context.idle.speakingReminder = false;
    this.scheduleIdleCheck(context);
  }

  // ─── Silence handling (idle-policy.ts) ───────────────────────────────────

  private clearIdleTimer(context: ActiveSessionContext): void {
    if (context.idle.timer) {
      clearTimeout(context.idle.timer);
      context.idle.timer = null;
    }
  }

  /** The caller said something: both clocks restart and reminders reset. */
  private markCallerActivity(context: ActiveSessionContext): void {
    const now = Date.now();
    context.idle.quietSince = now;
    context.idle.lastActivityAt = now;
    context.idle.remindersSent = 0;
    this.clearIdleTimer(context);
  }

  private idleSettings(context: ActiveSessionContext): IdleSettings {
    const config = context.session.agentConfig;
    return {
      reminderMs: idleSettingMs(config.idleReminderSeconds, DEFAULT_IDLE_REMINDER_SECONDS),
      hangupMs: idleSettingMs(config.idleHangupSeconds, DEFAULT_IDLE_HANGUP_SECONDS),
      maxReminders: 1,
    };
  }

  /**
   * Arm the next silence step. Only while the line is genuinely quiet: never
   * while the agent speaks or a turn is being processed — those transitions
   * call this again when they finish (endAgentSpeech, runUserTurn).
   */
  private scheduleIdleCheck(context: ActiveSessionContext): void {
    this.clearIdleTimer(context);
    if (context.idle.ending || context.isAgentSpeaking || context.isProcessingTurn) return;
    if (this.sessions.get(context.session.roomName) !== context) return;
    const action = nextIdleAction(this.idleSettings(context), context.idle);
    if (!action) return;
    context.idle.timer = setTimeout(() => {
      context.idle.timer = null;
      this.onIdleDue(context).catch((err: Error) =>
        this.logger.warn(`[${context.session.callId}] Silence handling failed: ${err.message}`),
      );
    }, Math.max(0, action.at - Date.now()));
    context.idle.timer.unref?.();
  }

  private async onIdleDue(context: ActiveSessionContext): Promise<void> {
    const { roomName, callId, agentConfig } = context.session;
    if (this.sessions.get(roomName) !== context) return;
    if (context.idle.ending || context.isAgentSpeaking || context.isProcessingTurn) return;
    const action = nextIdleAction(this.idleSettings(context), context.idle);
    if (!action) return;
    if (action.at > Date.now() + 50) {
      this.scheduleIdleCheck(context);
      return;
    }
    const lines = defaultIdleLines(agentConfig.language);

    if (action.kind === 'remind') {
      context.idle.remindersSent += 1;
      context.idle.speakingReminder = true;
      this.logger.log(`[${callId}] Caller silent — reminding`);
      const result = await this.speakAgentLine(
        roomName,
        agentConfig.idleReminderText || lines.reminder,
        { idleReminder: true },
      );
      // Nothing played (e.g. TTS skipped), so endAgentSpeech won't re-arm.
      if (result === 'skipped' && !context.isAgentSpeaking) {
        context.idle.speakingReminder = false;
        this.scheduleIdleCheck(context);
      }
      return;
    }

    context.idle.ending = true;
    const silentSeconds = Math.round((Date.now() - context.idle.lastActivityAt) / 1000);
    this.logger.log(`[${callId}] Caller silent for ${silentSeconds}s — ending the call`);
    this.publishNotice(roomName, {
      severity: 'info',
      source: 'pipeline',
      message: `Call ended after ${silentSeconds} seconds of silence.`,
    });
    await this.speakAgentLine(roomName, agentConfig.idleHangupText || lines.hangup, {
      idleHangup: true,
    });
    // As with end_call: wait out the goodbye's real playback, capped.
    const remainingMs = Math.min(context.agentSpeechEndsAtMs - Date.now(), 15_000);
    if (remainingMs > 0) await this.delay(remainingMs + 250);
    await this.stopSession(roomName, 'timeout');
  }

  /**
   * Confirm and apply barge-in: stop playback, supersede in-flight response.
   */
  private confirmBargeIn(roomName: string, reason: string): void {
    const context = this.sessions.get(roomName);
    if (!context || !context.isAgentSpeaking) return;

    this.clearBargeInConfirm(context);

    const holdoffMs = this.getBargeInStartHoldoffMs(context);
    const elapsed = Date.now() - context.agentSpeechStartedAtMs;
    if (elapsed < holdoffMs) {
      this.logger.debug(
        `[${context.session.callId}] Barge-in deferred — start holdoff (${elapsed}/${holdoffMs}ms)`,
      );
      this.scheduleBargeInConfirm(roomName, holdoffMs - elapsed);
      return;
    }

    const interruptedGeneration = context.responseGenerationId;
    context.responseGenerationId += 1;
    context.currentTurnAbort?.abort();
    context.bargeInUntilMs = Date.now() + this.getBargeInBackoffMs(context);

    this.logger.log(
      `[${context.session.callId}] Barge-in confirmed (${reason}) gen ${interruptedGeneration} → ${context.responseGenerationId}`,
    );

    this.livekitRtcService.stopPlayback(roomName);
    this.endAgentSpeech(context);

    void this.callLogsService.appendLog(
      context.session.callId,
      'agent_interrupted',
      {
        roomName: roomName,
        data: {
          generationId: interruptedGeneration,
          reason: 'user_speech',
          detail: reason,
          interrupted: true,
        },
      },
    );
  }

  private scheduleBargeInConfirm(roomName: string, delayMs?: number): void {
    const context = this.sessions.get(roomName);
    if (!context || context.pendingBargeInConfirm) return;

    const delay = delayMs ?? this.getBargeInMinVoiceMs(context);
    context.pendingBargeInConfirm = setTimeout(() => {
      context.pendingBargeInConfirm = null;
      const active = this.sessions.get(roomName);
      // A speech_start that produced zero transcript output for the whole
      // window is much more likely VAD tripping on noise/breathing than a
      // real utterance — don't confirm on elapsed time alone in that case.
      // A genuine interruption still confirms immediately via the
      // content-word path below, or on the next speech_start cycle once
      // the STT actually starts transcribing something.
      if (active?.bargeInSawInterimSinceSpeechStart) {
        this.confirmBargeIn(roomName, 'speech_duration');
      } else {
        this.logger.debug(
          `[${active?.session.callId}] Barge-in speech_duration skipped — no transcript seen since speech_start (likely noise)`,
        );
      }
    }, delay);
  }

  /**
   * Synthesize with an ordered provider fallback.
   *
   * A single TTS outage used to end the turn outright — there was exactly one
   * provider and it threw. Vapi ships STT+TTS fallback plans and Retell ships
   * `fallback_voice_ids[]`; this is the same idea using the voice catalog,
   * which can reconcile a valid voice for whichever provider we land on.
   *
   * Two things it deliberately will NOT do:
   *  - retry an abort. Barge-in and superseded turns cancel via AbortSignal;
   *    re-synthesizing there would speak something the caller just interrupted.
   *  - retry once any chunk has been emitted. On the live path the listener
   *    has already heard it; on the prefetch path the caller is accumulating
   *    chunks in its own array, so a second attempt would splice two takes
   *    together. Either way a partial take beats a corrupted one.
   */
  private async synthesizeWithFallback(
    context: ActiveSessionContext,
    request: TtsRequest,
    primaryProvider: string | undefined,
    signal: AbortSignal | undefined,
    onChunk?: (chunk: Buffer) => void,
    onWordTimestamps?: (words: TtsWordTimestamp[]) => void,
  ): Promise<TtsResult> {
    const { callId, roomName } = context.session;
    // The one door into TTS: no provider ever sees emoji or markdown.
    request = { ...request, text: toSpeakableText(request.text) };
    const platformDefault =
      this.configService.get<string>('providers.tts') ?? DEFAULT_TTS_PROVIDER;
    // The agent's own provider was validated at call start; backups must be
    // ones this call may spend on (canFallBackTo).
    const chain = buildFallbackChain(
      primaryProvider,
      platformDefault,
      this.ttsService.getAvailableProviders(),
    ).filter((p, i) => i === 0 || this.canFallBackTo(context, p));

    return runWithFallback<TtsResult>(chain, {
      isAborted: () => Boolean(signal?.aborted),
      onFallback: (failed, next, error) => {
        this.logger.warn(
          `[${callId}] TTS provider "${failed}" failed (${error.message}) — falling back to "${next}"`,
        );
        this.publishNotice(roomName, {
          severity: 'warning',
          source: 'tts',
          message: `Voice provider "${failed}" failed — trying a backup.`,
        });
      },
      attempt: ({ provider, attempt, markStreamed }) =>
        this.ttsService.synthesizeSpeech(
          // A fallback provider needs a voice it actually owns; the primary's
          // voiceId means nothing elsewhere. The catalog resolves a valid one
          // for the agent's language.
          attempt === 0
            ? request
            : { ...request, ...this.voiceParamsFor(provider, context) },
          provider,
          context.providerKeys[provider] ?? undefined,
          signal,
          onChunk
            ? (chunk) => {
                markStreamed();
                onChunk(chunk);
              }
            : markStreamed,
          onWordTimestamps,
        ),
    });
  }

  /**
   * The LLM to fall back to if the agent's own fails before its first token
   * (LLM_FALLBACK_PROVIDER). Only offered when a key for it exists — the
   * caller's BYOK key, else the operator's — so a fallback can't turn one
   * failure into two.
   */
  private llmFallbackRoutes(
    context: ActiveSessionContext,
  ): { provider: string; apiKey?: string }[] {
    const fallback = this.configService.get<string>('providers.llmFallback');
    if (!fallback || fallback === context.session.agentConfig.llmProvider) return [];
    if (!this.canFallBackTo(context, fallback)) return [];
    return [{ provider: fallback, apiKey: context.providerKeys[fallback] }];
  }

  /** Catalog-resolved voice params for a provider other than the configured one. */
  private voiceParamsFor(
    provider: string,
    context: ActiveSessionContext,
  ): Partial<TtsRequest> {
    const { voice } = reconcileVoiceConfig(
      { provider },
      context.session.agentConfig.language,
    );
    return {
      voiceId: voice.voiceId,
      model: voice.model,
      speed: voice.speed,
      options: voice.options,
    };
  }

  private maybeHandleBargeInSignal(
    roomName: string,
    event: SttEvent,
  ): void {
    const context = this.sessions.get(roomName);
    if (!context || !this.isBargeInEnabled() || !context.isAgentSpeaking) {
      return;
    }

    if (event.type === 'speech_start') {
      context.bargeInSawInterimSinceSpeechStart = false;
      this.scheduleBargeInConfirm(roomName);
      return;
    }

    if (event.type === 'interim' && event.transcript) {
      context.bargeInSawInterimSinceSpeechStart = true;
      if (hasContentWord(event.transcript)) {
        this.confirmBargeIn(roomName, 'content_word');
        return;
      }
    }

    if (event.type === 'speech_end') {
      // Speech ended before confirm → treat as noise/backchannel.
      this.clearBargeInConfirm(context);
    }
  }

  private async speakToRoom(
    roomName: string,
    text: string,
    provider?: string,
    generationId?: number,
    onFirstChunk?: () => void,
    onWordTimestamps?: (words: TtsWordTimestamp[]) => void,
    onDurationKnown?: (durationMs: number) => void,
  ): Promise<'completed' | 'interrupted' | 'skipped'> {
    const context = this.sessions.get(roomName);
    // Nothing speakable (e.g. an emoji-only sentence) — don't call TTS at all.
    if (!context || !toSpeakableText(text)) return 'skipped';

    const gen = generationId ?? context.responseGenerationId;
    if (gen !== context.responseGenerationId) {
      this.logger.log(
        `[${context.session.callId}] Skipping speak — stale generation ${gen}`,
      );
      return 'skipped';
    }

    if (Date.now() < context.bargeInUntilMs) {
      this.logger.log(
        `[${context.session.callId}] Skipping speak — post barge-in backoff`,
      );
      return 'skipped';
    }

    this.beginAgentSpeech(context, gen);

    // Declared outside try/finally so the finally block below can see them
    // regardless of which branch (or an early throw) set them.
    let audioAnchorMs: number | null = null;
    let totalDurationMs = 0;

    try {
      if (gen !== context.responseGenerationId) {
        return 'skipped';
      }

      const ttsProvider = provider ?? context.session.agentConfig.voice?.provider;

      // Every spoken path — greeting, tool filler, and final answer — routes
      // through here, so this one call site captures all TTS characters billed.
      this.costService.addTtsUsage(context.session.callId, text.length, ttsProvider);

      const sampleRate = 24000;
      let chunksStreamed = false;
      let chunkCount = 0;
      let bytesStreamed = 0;
      const ttsCallStart = Date.now();
      this.logger.log(
        `[${context.session.callId}] TTS request start: provider=${ttsProvider} textLen=${text.length} gen=${gen}`,
      );
      const ttsResult = await this.synthesizeWithFallback(
        context,
        {
          text,
          ...ttsVoiceParams(context.session.agentConfig),
          format: 'pcm',
          sampleRate,
        },
        ttsProvider,
        context.currentTurnAbort?.signal,
        (chunk) => {
          if (gen !== context.responseGenerationId) return;
          chunkCount += 1;
          bytesStreamed += chunk.length;
          if (!chunksStreamed) {
            chunksStreamed = true;
            audioAnchorMs = Date.now();
            this.performanceService.recordMilestone(
              context.session.callId,
              'tts_first_chunk',
              { firstWins: true },
            );
            // First audio of the turn reaching the room is the closest proxy
            // we have for "the user heard something". Recorded here (the
            // real first chunk) rather than after the whole synthesis
            // finishes, now that a provider can stream chunks as it
            // synthesizes instead of returning one complete buffer.
            this.performanceService.recordMilestone(
              context.session.callId,
              'agent_playback_start',
              { firstWins: true },
            );
            this.logger.log(
              `[${context.session.callId}] TTS first byte after ${Date.now() - ttsCallStart}ms (provider=${ttsProvider})`,
            );
            onFirstChunk?.();
          }
          void this.livekitRtcService.enqueuePcm(roomName, chunk, sampleRate);
        },
        onWordTimestamps,
      );
      const ttsCallDuration = Date.now() - ttsCallStart;

      if (gen !== context.responseGenerationId) {
        this.logger.log(
          `[${context.session.callId}] Skipping publish — interrupted during TTS synth`,
        );
        return 'interrupted';
      }

      // A provider without chunk-streaming support (or a silent-fallback
      // response with no key configured) never called the onChunk callback
      // above — fall back to the original single-buffer publish path.
      if (chunksStreamed) {
        this.logger.log(
          `[${context.session.callId}] TTS synthesis complete after ${ttsCallDuration}ms (provider=${ttsProvider}) chunks=${chunkCount} bytes=${bytesStreamed}`,
        );
        totalDurationMs = Math.floor((bytesStreamed / 2 / sampleRate) * 1000);
        onDurationKnown?.(totalDurationMs);
        return gen === context.responseGenerationId ? 'completed' : 'interrupted';
      }

      // First audio of the turn reaching the room is the closest proxy we have
      // for "the user heard something". Without it, response latency silently
      // degrades to "synthesis finished", which overstates perceived delay.
      this.performanceService.recordMilestone(
        context.session.callId,
        'agent_playback_start',
        { firstWins: true },
      );
      this.logger.log(
        `[${context.session.callId}] TTS synthesis complete after ${ttsCallDuration}ms (provider=${ttsProvider}, non-streaming — no chunk callback fired) bytes=${ttsResult.audio.length}`,
      );
      audioAnchorMs = Date.now();
      onFirstChunk?.();
      if (ttsResult.wordTimestamps?.length) {
        onWordTimestamps?.(ttsResult.wordTimestamps);
      }
      totalDurationMs =
        ttsResult.durationMs ??
        Math.floor((ttsResult.audio.length / 2 / (ttsResult.sampleRate ?? 24000)) * 1000);
      onDurationKnown?.(totalDurationMs);

      const result = await this.livekitRtcService.publishPcm(
        roomName,
        ttsResult.audio,
        ttsResult.sampleRate ?? 24000,
      );
      return result;
    } finally {
      const active = this.sessions.get(roomName);
      if (active && active.playbackGenerationId === gen) {
        // Debounced, not immediate — see scheduleEndAgentSpeech. Falls back
        // to "now" if audio never actually started (e.g. every attempt failed).
        this.scheduleEndAgentSpeech(
          active,
          gen,
          (audioAnchorMs ?? Date.now()) + totalDurationMs,
        );
      }
    }
  }

  /**
   * Fetch one sentence's full TTS audio without publishing it — used to
   * overlap a later sentence's synthesis with an earlier sentence's
   * playback (see speakChunk). Returns null on any failure or if the turn
   * was superseded while fetching, so the caller can just skip publishing
   * rather than throwing mid-chain.
   */
  private async prefetchSpeech(
    text: string,
    provider: string | undefined,
    generationId: number,
    context: ActiveSessionContext,
  ): Promise<{ chunks: Buffer[]; sampleRate: number; wordTimestamps: TtsWordTimestamp[] } | null> {
    if (!toSpeakableText(text) || generationId !== context.responseGenerationId) return null;

    const ttsProvider = provider ?? context.session.agentConfig.voice?.provider;
    const start = Date.now();
    this.logger.log(
      `[${context.session.callId}] TTS prefetch start: provider=${ttsProvider} textLen=${text.length} gen=${generationId}`,
    );
    try {
      this.costService.addTtsUsage(context.session.callId, text.length, ttsProvider);
      // Collect chunks as they arrive (same granularity a live-streamed
      // sentence would use) instead of the merged buffer — replaying them
      // individually via enqueuePcm at publish time (never publishPcm, which
      // clears the room's audio queue and would cut off whatever sentence is
      // still draining out from an earlier enqueuePcm call).
      const chunks: Buffer[] = [];
      const result = await this.synthesizeWithFallback(
        context,
        {
          text,
          ...ttsVoiceParams(context.session.agentConfig),
          format: 'pcm',
          sampleRate: 24000,
        },
        ttsProvider,
        context.currentTurnAbort?.signal,
        // Chunks accumulate in the caller's array, so a retry after any chunk
        // has arrived would splice two takes together — which is exactly why
        // synthesizeWithFallback stops falling back once streaming starts.
        (chunk) => chunks.push(chunk),
      );
      // A non-streaming provider (or silent-fallback) never called onChunk —
      // fall back to the single merged buffer as one "chunk".
      if (chunks.length === 0 && result.audio.length > 0) chunks.push(result.audio);
      this.logger.log(
        `[${context.session.callId}] TTS prefetch complete after ${Date.now() - start}ms (provider=${ttsProvider}) bytes=${result.audio.length}`,
      );
      return {
        chunks,
        sampleRate: result.sampleRate ?? 24000,
        wordTimestamps: result.wordTimestamps ?? [],
      };
    } catch (error) {
      const err = error as Error;
      if (err.name === 'AbortError') return null;
      this.logger.warn(
        `[${context.session.callId}] TTS prefetch failed (provider=${ttsProvider}): ${err.message}`,
      );
      return null;
    }
  }

  /**
   * Publish a sentence that was already fetched via prefetchSpeech. Waits
   * for the fetch if it hasn't finished yet (rare — only when network is
   * unusually slow relative to the prior sentence's playback), otherwise
   * publishes near-instantly since the audio is already in memory. Always
   * uses enqueuePcm (append-only) rather than publishPcm (which clears the
   * room's audio queue) — sentences share one continuous playback queue, so
   * clearing it mid-turn would cut off whatever's still draining from a
   * previous sentence.
   */
  private async publishPrefetchedSpeech(
    roomName: string,
    prefetch: Promise<{ chunks: Buffer[]; sampleRate: number; wordTimestamps: TtsWordTimestamp[] } | null>,
    generationId: number,
    context: ActiveSessionContext,
    /** The virtual-clock moment this sentence's audio actually begins — see
     *  speakChunk's anchorMs computation. Used both to trigger onFirstChunk
     *  and to schedule this sentence's own real end-of-speech time. */
    audioAnchorMs: number,
    onFirstChunk?: () => void,
    onWordTimestamps?: (words: TtsWordTimestamp[]) => void,
    onDurationKnown?: (durationMs: number) => void,
  ): Promise<'completed' | 'interrupted' | 'skipped'> {
    const result = await prefetch;
    if (!result || generationId !== context.responseGenerationId) return 'interrupted';
    if (Date.now() < context.bargeInUntilMs) return 'skipped';

    this.beginAgentSpeech(context, generationId);
    let totalDurationMs = 0;
    try {
      if (generationId !== context.responseGenerationId) return 'skipped';
      this.performanceService.recordMilestone(
        context.session.callId,
        'agent_playback_start',
        { firstWins: true },
      );
      onFirstChunk?.();
      // Prefetch already fully resolved, so every word timestamp — and the
      // total duration — for this sentence is already known upfront.
      if (result.wordTimestamps.length) {
        onWordTimestamps?.(result.wordTimestamps);
      }
      const totalBytes = result.chunks.reduce((sum, c) => sum + c.length, 0);
      totalDurationMs = Math.floor((totalBytes / 2 / result.sampleRate) * 1000);
      onDurationKnown?.(totalDurationMs);
      for (const chunk of result.chunks) {
        if (generationId !== context.responseGenerationId) return 'interrupted';
        await this.livekitRtcService.enqueuePcm(roomName, chunk, result.sampleRate);
      }
      return 'completed';
    } finally {
      const active = this.sessions.get(roomName);
      if (active && active.playbackGenerationId === generationId) {
        // Debounced, not immediate — see scheduleEndAgentSpeech.
        this.scheduleEndAgentSpeech(active, generationId, audioAnchorMs + totalDurationMs);
      }
    }
  }

  /**
   * Start filler speech for tool execution. Returns a promise for playback
   * completion so the caller can overlap tools and then await before the final answer.
   */
  private speakToolFiller(
    roomName: string,
    fillerText: string,
    toolNames: string[],
    generationId: number,
  ): Promise<void> {
    const context = this.sessions.get(roomName);
    if (!context) return Promise.resolve();

    this.logger.log(
      `[${context.session.callId}] Starting tool filler speech: "${fillerText}" tools=${JSON.stringify(toolNames)}`,
    );

    void this.callLogsService.appendLog(
      context.session.callId,
      'tool_filler_speech',
      {
        roomName: roomName,
        data: { text: fillerText, toolNames },
      },
    );

    return this.speakToRoom(roomName, fillerText, undefined, generationId).then(
      (result) => {
        this.logger.log(
          `[${context.session.callId}] Tool filler speech ${result}`,
        );
      },
    );
  }

  private async sendGreeting(roomName: string): Promise<void> {
    const context = this.sessions.get(roomName);
    if (!context) return;

    const { agentConfig } = context.session;
    // Unresolved `{{name}}` is dropped, not kept: TTS would read the braces aloud.
    const authored = renderTemplate(
      agentConfig.greeting ?? DEFAULT_GREETING,
      agentConfig.dynamicVariables ?? {},
      'drop',
    );
    // An agent with no greeting still has to tell a recorded phone caller.
    const greeting = context.announceRecording
      ? `${recordingNotice(agentConfig.language)} ${authored}`.trim()
      : authored;

    if (greeting === '') return;
    await this.speakAgentLine(roomName, greeting, { greeting: true });
  }

  /**
   * Something the agent says outside a turn — the greeting, silence lines.
   * Captioned once actually audible, and recorded in the transcript and the
   * LLM's history, or the model wouldn't know it had said it.
   */
  private async speakAgentLine(
    roomName: string,
    text: string,
    logData: Record<string, unknown>,
  ): Promise<'completed' | 'interrupted' | 'skipped'> {
    const context = this.sessions.get(roomName);
    if (!context) return 'skipped';
    const { session } = context;
    const { agentConfig } = session;

    // Same fix as the main turn path: wait for the first real audio chunk
    // before revealing the caption, instead of starting it the instant the
    // text is known (which used to outrace TTS synthesis latency).
    const result = await this.speakToRoom(roomName, text, undefined, undefined, () => {
      void this.livekitRtcService.streamAssistantCaption(roomName, text);
      // Recorded once it is actually audible, and synchronously here so it
      // is queued ahead of the caller's next turn (the orchestrator runs a
      // call's writes in order).
      this.orchestratorService
        .recordAgentUtterance(
          {
            callId: session.callId,
            roomName,
            agentId: agentConfig.agentId,
            participantId: session.participantId,
          },
          text,
          Date.now(),
        )
        .catch((err: Error) =>
          this.logger.warn(`[${session.callId}] Could not record agent line: ${err.message}`),
        );
    });

    void this.callLogsService.appendLog(session.callId, 'agent_playback', {
      roomName,
      data: logData,
    });
    return result;
  }

  private async subscribeToParticipantAudio(
    roomName: string,
    participantId: string,
  ): Promise<void> {
    this.logger.log(
      `Participant "${participantId}" joined room "${roomName}" — RTC auto-subscribes to audio`,
    );
  }

  private handleSttEvent(roomName: string, event: SttEvent): void {
    const context = this.sessions.get(roomName);
    if (!context) return;

    // Stream health, not speech — surface it and stop. Deliberately ahead of
    // the half-duplex guard below: "transcription is down" must reach the
    // operator even while the agent happens to be speaking.
    if (event.type === 'status') {
      this.publishNotice(roomName, {
        severity: event.status === 'reconnected' ? 'info' : 'warning',
        source: 'stt',
        message: event.message ?? `Transcription ${event.status}`,
      });
      return;
    }

    // Half-duplex: ignore STT while speaking when barge-in is off.
    if (!this.isBargeInEnabled() && context.isAgentSpeaking) return;

    // The caller kept talking after the provider called end-of-speech — a
    // mid-sentence pause. The turn started on the first half of their
    // sentence must not answer it: once it speaks it talks over them and
    // their continuation arrives mid-reply. Real words only (an interim),
    // not a bare speech_start, which noise trips too; and once the agent is
    // speaking this is barge-in's job instead.
    //  - speculative turn: its text is still in turn detection, so the next
    //    turn already carries the whole sentence;
    //  - committed turn: its text has left turn detection, so it is carried
    //    over into the next turn — and it needs a content word, since a
    //    committed turn is worth more than a stray "hmm".
    const speculative = context.speculativeTranscript !== null;
    if (
      event.type === 'interim' &&
      event.transcript?.trim() &&
      context.isProcessingTurn &&
      !context.isAgentSpeaking &&
      (speculative || hasContentWord(event.transcript))
    ) {
      this.logger.log(
        `[${context.session.callId}] Caller resumed speaking — cancelling ${speculative ? 'speculative' : 'committed'} turn`,
      );
      if (!speculative && context.inFlightUtterance) {
        context.carryOverUtterance = context.inFlightUtterance;
        // Nothing was heard of it: its abort listener drops the turn from
        // history (the carried-over text comes back in the next turn).
        context.speculativeGenerationId = context.responseGenerationId;
      }
      context.speculativeTranscript = null;
      context.responseGenerationId += 1;
      context.currentTurnAbort?.abort();
    }

    this.maybeHandleBargeInSignal(roomName, event);

    // Words, not a bare speech_start (noise trips that), restart the silence clocks.
    if ((event.type === 'interim' || event.type === 'final') && event.transcript?.trim()) {
      this.markCallerActivity(context);
    }

    const { session } = context;
    const silenceMs = session.agentConfig.turnSilenceMs ?? 700;

    // Captions first — never wait on Mongo before pushing to the browser.
    if (
      (event.type === 'interim' || event.type === 'final') &&
      event.transcript
    ) {
      if (event.type === 'interim') {
        session.interimTranscript = event.transcript;
      } else {
        session.finalTranscript = event.transcript;
        this.performanceService.recordMilestone(
          session.callId,
          'stt_final_transcript',
        );
      }
      void this.livekitRtcService.publishLiveTranscript(roomName, {
        role: 'user',
        text: event.transcript,
        isFinal: event.type === 'final',
      });
    }

    // Skip persisting every interim (high-frequency); keep finals + speech markers.
    if (event.type !== 'interim') {
      void this.callLogsService.appendLog(session.callId, 'stt_event', {
        roomName: roomName,
        participantId: session.participantId,
        data: { event },
      });
    }

    if (event.type === 'speech_start') {
      this.performanceService.recordMilestone(session.callId, 'user_speech_start');
      if (!context.isAgentSpeaking) {
        session.status = 'listening';
      }
    }

    if (event.type === 'speech_end') {
      // The real end of speech, not this event's arrival — so STT latency
      // and end-to-end latency include the endpointing wait the caller feels.
      this.performanceService.recordMilestone(session.callId, 'user_speech_end', {
        at: event.speechEndedAtMs,
      });
    }

    const turnDecision = this.turnDetectionService.detectFromSttEvent(
      session.callId,
      event,
      silenceMs,
      (decision) => {
        const active = this.sessions.get(roomName);
        // Do not commit a turn while agent audio is still playing.
        if (active?.isAgentSpeaking) return;
        void this.onUserTurnComplete(roomName, decision);
      },
      (callId) => this.triggerSpeculativeTurn(roomName, callId),
      turnTimingFor(session.agentConfig.responsiveness),
    );

    if (turnDecision) {
      // stt_turn_signal carries low-level speech_start / speech_end markers from STT.
      // The user's full turn completing is logged as user_turn_end in onUserTurnComplete.
      void this.callLogsService.appendLog(session.callId, 'stt_turn_signal', {
        roomName: roomName,
        data: { decision: turnDecision },
      });
    }
  }

  private async onUserTurnComplete(
    roomName: string,
    decision: TurnDecision,
  ): Promise<void> {
    const context = this.sessions.get(roomName);
    if (!context || context.isAgentSpeaking) return;

    const heardNow = decision.transcript?.trim();
    if (!heardNow) return;
    const utterance = this.withCarryOver(context, heardNow);
    // Consumed: from here it lives in this turn's utterance (and is carried
    // again if this turn is cancelled the same way).
    context.carryOverUtterance = null;

    // A speculative turn already started for this exact transcript while
    // the confirm buffer was running (see triggerSpeculativeTurn) — it's
    // already producing the right output, so let it finish instead of
    // bumping the generation id and restarting the pipeline for nothing.
    if (context.speculativeTranscript === utterance) {
      context.speculativeTranscript = null;
      // Confirmed: from here it is an ordinary turn, never dropped from history.
      context.speculativeGenerationId = null;
      return;
    }
    context.speculativeTranscript = null;

    // Allow a new turn after barge-in even if previous orch is still finishing
    // (stale result will be discarded via generation id).
    if (context.isProcessingTurn) {
      this.logger.log(
        `[${context.session.callId}] New user turn while processing — bumping generation to supersede`,
      );
      context.responseGenerationId += 1;
      context.currentTurnAbort?.abort();
    }

    void this.callLogsService.appendLog(context.session.callId, 'user_turn_end', {
      roomName: roomName,
      data: { decision },
    });

    await this.runUserTurn(roomName, utterance);
  }

  /**
   * Phase 4 — speculative/eager LLM invocation. Fired the moment a
   * TurnStopStrategy signals enough confidence the turn is ending to start
   * work early (see ProviderEndpointingStrategy.triggerInference), well
   * before the confirm buffer it just scheduled actually elapses. Runs the
   * exact same turn pipeline used for a confirmed turn — if a real STT
   * event lands before the buffer fires and changes the committed
   * transcript, `onUserTurnComplete`'s mismatch branch bumps the
   * generation id and aborts this run exactly like any other superseded
   * turn; nothing speculative-specific is needed for that path.
   */
  /** Prefix the half-sentence of a turn cancelled by a mid-sentence pause. */
  private withCarryOver(context: ActiveSessionContext, utterance: string): string {
    return context.carryOverUtterance
      ? `${context.carryOverUtterance} ${utterance}`
      : utterance;
  }

  private triggerSpeculativeTurn(roomName: string, callId: string): void {
    const context = this.sessions.get(roomName);
    if (!context || context.isAgentSpeaking || context.isProcessingTurn) return;

    const pending = this.turnDetectionService.getPendingTranscript(callId).trim();
    if (!pending) return;
    // Same text the confirmed turn will build, so the two still match.
    const utterance = this.withCarryOver(context, pending);

    context.speculativeTranscript = utterance;
    this.performanceService.recordMilestone(callId, 'turn_inference_triggered');
    void this.runUserTurn(roomName, utterance, true);
  }

  /** Shared turn-execution wrapper: status/processing-flag bookkeeping and
   *  error handling around one call to processUserUtterance. Used by a
   *  confirmed STT turn, a speculative early-started one, and the
   *  text-input fallback alike. */
  private async runUserTurn(
    roomName: string,
    utterance: string,
    speculative = false,
  ): Promise<void> {
    const context = this.sessions.get(roomName);
    if (!context) return;

    context.isProcessingTurn = true;
    const { session } = context;
    this.setStatus(context, 'processing');

    try {
      await this.processUserUtterance(roomName, utterance, speculative);
    } catch (error) {
      const err = error as Error;
      // A turn cancelled by our own AbortController (barge-in, a superseding
      // turn, or the session tearing down because the participant left)
      // rejects with AbortError — that's cancellation working as intended,
      // not a pipeline failure. Don't mark the session/call errored for it,
      // and don't log it at error severity. Don't rely on err.name alone:
      // a native LiveKit audio-source call (captureFrame) racing against
      // stopPlayback's clearQueue() during a barge-in can throw a plain
      // Error whose name isn't 'AbortError' even though it's the exact same
      // expected cancellation — checking whether this turn's own abort
      // signal is the one that fired catches that case too.
      if (err.name === 'AbortError' || context.currentTurnAbort?.signal.aborted) {
        this.logger.log(
          `[${session.callId}] Turn cancelled (${err.message}) — expected, not a pipeline error`,
        );
        // The caller talked over the goodbye of an end_call turn: the
        // barge-in cancelled the turn, not the decision to hang up.
        if (context.endCallRequested) {
          this.logger.log(`[${session.callId}] end_call requested; goodbye interrupted, stopping now`);
          void this.stopSession(roomName, 'agent');
        }
      } else {
        const message = err.message;
        this.setStatus(context, 'error');
        session.error = message;
        void this.callLogsService.appendLog(session.callId, 'error', {
          roomName: roomName,
          error: message,
        });
        // Single chokepoint for the whole turn pipeline — an LLM, TTS or tool
        // failure all land here, so one notice covers the class rather than
        // each call site growing its own.
        this.publishNotice(roomName, {
          severity: 'warning',
          source: 'pipeline',
          message: `This turn failed: ${message}`,
        });
        this.logger.error(`[${session.callId}] Pipeline error: ${message}`);
      }
    } finally {
      context.isProcessingTurn = false;
      if (session.status !== 'error' && session.status !== 'stopped') {
        this.setStatus(context, 'listening');
      }
      session.updatedAt = Date.now();
      // A turn that ended without speaking (aborted, empty) leaves the line
      // quiet now; one that spoke re-arms from endAgentSpeech instead.
      this.scheduleIdleCheck(context);
    }
  }

  private async processUserUtterance(
    roomName: string,
    utterance: string,
    speculative = false,
  ): Promise<void> {
    const context = this.sessions.get(roomName);
    if (!context) return;

    const generationId = ++context.responseGenerationId;
    // A prior turn's abort (if any) was already fired wherever this one was
    // triggered from (onUserTurnComplete's supersede branch or barge-in) —
    // create the fresh controller for *this* turn here.
    context.currentTurnAbort?.abort();
    context.currentTurnAbort = new AbortController();
    const turnSignal = context.currentTurnAbort.signal;
    if (speculative) context.speculativeGenerationId = generationId;
    // Recorded by the previous turn's abort listener (just above, or at
    // barge-in). Taken now, before any await, so it can't be overwritten.
    const reconcilePrevious = context.pendingReconcile ?? undefined;
    context.pendingReconcile = null;
    context.inFlightUtterance = utterance;
    const { session } = context;
    const { agentConfig } = session;

    // Mature mode is decided per turn, not per call: the moment a caller says
    // they are under 18 it locks to minor_safe for the rest of the call — the
    // prompt permission is withdrawn, not just left for the model to judge.
    if (agentConfig.matureContent && !context.matureLocked && callerSaysUnderage(utterance)) {
      context.matureLocked = true;
      this.logger.warn(
        `[${session.callId}] Caller indicated they are under 18 — mature content disabled for this call`,
      );
      this.publishNotice(roomName, {
        severity: 'info',
        source: 'pipeline',
        message: 'Mature content turned off for this call: the caller said they are under 18.',
      });
    }
    const contentMode: ContentMode | undefined = agentConfig.matureContent
      ? context.matureLocked
        ? 'minor_safe'
        : 'mature'
      : undefined;

    // Bookkeeping only — the LLM's context is state.llmMessages, windowed in
    // PromptBuilderService (call.maxHistoryMessages).
    session.conversationHistory.push({ role: 'user', content: utterance });

    // Reference passages for this turn (bounded by the retrieval budget). A
    // newer turn or a barge-in during the search makes this one stale.
    const knowledgeContext = await this.knowledgeForTurn(context, utterance, turnSignal);
    if (generationId !== context.responseGenerationId) return;

    this.performanceService.recordMilestone(session.callId, 'llm_start');

    const orchStart = Date.now();
    this.logger.log(
      `[${session.callId}] Orchestration begin gen=${generationId} utterance="${utterance}" tools=${JSON.stringify(agentConfig.enabledTools ?? null)}`,
    );

    let fillerPlayback: Promise<void> | null = null;

    // Streams the plain-text reply sentence-by-sentence as the LLM generates
    // it, so audio for sentence 1 can start while the LLM is still producing
    // the rest — instead of waiting for the full response text before TTS
    // even starts (see SentenceChunker). Only engages for a plain
    // conversational turn: a tool-calling turn never streams text (see
    // LlmProvider.generateResponse's doc), and a reply whose very first
    // delta looks JSON-shaped suppresses chunking for the whole turn, so we
    // never speak something the final guardrail step would have
    // rejected/replaced.
    const chunker = new SentenceChunker();
    let chunkedSpeechUsed = false;
    let chunkedSpeechSuppressed = false;
    let firstContentSeen = false;
    let ttsChain: Promise<'completed' | 'interrupted' | 'skipped'> =
      Promise.resolve('skipped');
    // The chain is only awaited if the turn reaches the final-TTS step. A turn
    // that ends early (barge-in aborts the LLM mid-stream) leaves it
    // unawaited, and a sentence rejecting with AbortError then becomes an
    // unhandled rejection, which kills the process and every live call.
    // Marking each link handled keeps the error for `await ttsChain`.
    const queueSpeech = (
      step: () => Promise<'completed' | 'interrupted' | 'skipped'>,
    ) => {
      ttsChain = ttsChain.then(step);
      ttsChain.catch(() => undefined);
    };

    // Caption reveal is per-WORD, scheduled to fire at the exact moment
    // that word's audio is actually due to play — not per-sentence, and
    // not a fixed-cadence typing animation. Three approaches were tried
    // before this one and all had the same underlying flaw: revealing text
    // ahead of what's actually been heard. (1) The whole final answer at
    // once — the original bug. (2) A word-by-word animation timed by word
    // length, unrelated to real TTS duration — still finished "typing" well
    // before the agent finished speaking. (3) Whole-sentence-at-once,
    // synced to that sentence's own audio start — better, but a long
    // sentence's full text still appeared instantly while only its first
    // word had played, so a barge-in mid-sentence still showed unspoken
    // words. This is how pipecat/dograh actually solve it: when the TTS
    // provider reports real per-word start/end offsets (Cartesia, via
    // `add_timestamps`), each word is scheduled to reveal at
    // (sentenceAudioStartedAt + word.startMs) using a real timer, and any
    // word whose timer hasn't fired yet is simply never revealed if a
    // barge-in/supersede cancels it first — so the transcript can never
    // show more than what was actually heard. A provider with no word
    // timestamps falls back to revealing the whole sentence at once (the
    // best available granularity without real timing data).
    let captionSoFar = '';
    let captionFinalized = false;
    // Virtual playback clock: the room's audio queue buffers many seconds
    // ahead of real playback (see enqueuePcm's AUDIO_QUEUE_SIZE_MS), so a
    // sentence's publish call resolving does NOT mean its audio has
    // actually finished being heard — only that it's been handed off.
    // Sentence 2+'s caption anchor must be turnPlaybackStartedAt (the real
    // moment sentence 1's audio began) plus the cumulative real duration of
    // every sentence queued before it, not "now" — otherwise sentence 2's
    // words start revealing while sentence 1 is still several real seconds
    // from finishing, interleaving both sentences' words on screen exactly
    // as happened in production before this fix.
    let turnPlaybackStartedAt: number | null = null;
    let cumulativeAudioMs = 0;
    const pendingWordTimers: ReturnType<typeof setTimeout>[] = [];
    const clearPendingWordTimers = () => {
      for (const timer of pendingWordTimers) clearTimeout(timer);
      pendingWordTimers.length = 0;
    };
    const revealWord = (word: string) => {
      // Once the line is closed it stays closed: an interim after the final
      // makes the browser open a second line repeating the whole reply.
      if (captionFinalized || generationId !== context.responseGenerationId) return;
      captionSoFar = captionSoFar ? `${captionSoFar} ${word}` : word;
      void this.livekitRtcService.publishLiveTranscript(roomName, {
        role: 'assistant',
        text: captionSoFar,
        isFinal: false,
      });
    };
    // Closes the transcript line with whatever was actually revealed —
    // fires on a clean finish AND on interruption (via the abort listener
    // below, which also cancels every not-yet-due word timer first), so a
    // barge-in mid-reply closes the line at the true spoken point instead
    // of leaving stale pending reveals to fire later or the line stuck open.
    const finalizeCaption = () => {
      if (captionFinalized) return;
      captionFinalized = true;
      if (!captionSoFar) return;
      void this.livekitRtcService.publishLiveTranscript(roomName, {
        role: 'assistant',
        text: captionSoFar,
        isFinal: true,
      });
    };
    // True once this turn's reply was fully handed to playback.
    let turnSettled = false;
    turnSignal.addEventListener(
      'abort',
      () => {
        clearPendingWordTimers();
        finalizeCaption();
        // Aborted after its audio finished = the next turn simply started;
        // nothing was cut, so the committed history is already right.
        if (turnSettled && Date.now() >= context.agentSpeechEndsAtMs) return;
        // Otherwise the caller heard exactly the revealed words (word-exact
        // with Cartesia timestamps; up to a sentence early for providers
        // without them — see SentenceCaptionScheduler). The next turn
        // rewrites this turn's committed reply to match.
        context.pendingReconcile = {
          turnId: generationId,
          heard: captionSoFar,
          dropTurn:
            context.speculativeGenerationId === generationId && !captionSoFar,
        };
      },
      { once: true },
    );

    const createSentenceCaptionScheduler = (fallbackText: string) =>
      new SentenceCaptionScheduler(fallbackText, revealWord, (timer) =>
        pendingWordTimers.push(timer),
      );

    const speakChunk = (text: string) => {
      const isFirstSentence = !chunkedSpeechUsed;
      chunkedSpeechUsed = true;
      const scheduler = createSentenceCaptionScheduler(text);

      if (isFirstSentence) {
        // First sentence of the turn: stream live so the lowest possible
        // time-to-first-audio is preserved, exactly as before. Its anchor
        // is the real moment its first audio byte reaches the room — this
        // also seeds the virtual clock every later sentence anchors off of.
        queueSpeech(async () => {
          if (generationId !== context.responseGenerationId) {
            return 'interrupted' as const;
          }
          const result = await this.speakToRoom(
            roomName,
            text,
            agentConfig.voice?.provider,
            generationId,
            () => {
              turnPlaybackStartedAt = Date.now();
              scheduler.onAudioStart(turnPlaybackStartedAt);
            },
            scheduler.onWordTimestamps,
            (durationMs) => {
              cumulativeAudioMs += durationMs;
            },
          );
          scheduler.onSentenceSettled();
          return result;
        });
        return;
      }

      // Every sentence after the first: start synthesizing NOW, in parallel
      // with whatever's currently playing/fetching, instead of waiting for
      // the previous sentence's playback chain to reach this point before
      // even starting this one's network request. That serial stacking —
      // each sentence separately paying the provider's full TTFB one after
      // another — is what produced the audible per-sentence stalls ("feels
      // like an API call happening" mid-reply). Only publish order stays
      // serialized (via ttsChain); fetching overlaps with playback, so by
      // the time a sentence's turn to play arrives, it's usually already
      // downloaded and plays with near-zero added latency.
      const prefetch = this.prefetchSpeech(text, agentConfig.voice?.provider, generationId, context);
      queueSpeech(async () => {
        if (generationId !== context.responseGenerationId) {
          return 'interrupted' as const;
        }
        // Anchored to the virtual clock, not real time — by the time this
        // link in the chain runs, every earlier sentence's onDurationKnown
        // has already advanced cumulativeAudioMs (ttsChain is sequential),
        // so this is genuinely "when this sentence's audio will actually
        // begin," not "when its publish call happened to start."
        const anchorMs = (turnPlaybackStartedAt ?? Date.now()) + cumulativeAudioMs;
        const result = await this.publishPrefetchedSpeech(
          roomName,
          prefetch,
          generationId,
          context,
          anchorMs,
          () => scheduler.onAudioStart(anchorMs),
          scheduler.onWordTimestamps,
          (durationMs) => {
            cumulativeAudioMs += durationMs;
          },
        );
        scheduler.onSentenceSettled();
        return result;
      });
    };

    // Streamed sentences are spoken before the orchestrator's guardrail sees
    // the finished reply, so the rule tier (disallowed topics, jailbreak
    // patterns) and the spoken-length cap are applied here, per sentence,
    // before each one reaches TTS. Once a sentence fails, nothing further is
    // streamed: a policy hit is followed by the refusal line instead.
    let streamStop: 'policy' | 'length' | null = null;
    let policyReplacement = '';
    let streamedChars = 0;
    const speakCheckedChunk = (sentence: string) => {
      if (streamStop) return;
      const blocked = this.guardrailService.checkRules(sentence, {
        disallowedTopics: agentConfig.disallowedTopics,
        contentMode,
      });
      if (blocked) {
        streamStop = 'policy';
        policyReplacement = blocked.text;
        return;
      }
      if (chunkedSpeechUsed && streamedChars + sentence.length > MAX_VOICE_CHARS) {
        streamStop = 'length';
        return;
      }
      streamedChars += sentence.length;
      speakChunk(sentence);
    };

    const orchestration = await this.orchestratorService.handleUserTurn(
      {
        callId: session.callId,
        roomName,
        userUtterance: utterance,
        agentId: agentConfig.agentId,
        participantId: session.participantId,
        systemPrompt: agentConfig.systemPrompt,
        llmProvider: agentConfig.llmProvider,
        llmApiKey: context.providerKeys[agentConfig.llmProvider ?? ''],
        llmTemperature: agentConfig.llmTemperature,
        llmModel: agentConfig.llmModel,
        replyLength: agentConfig.replyLength,
        llmFallback: this.llmFallbackRoutes(context),
        dynamicVariables: agentConfig.dynamicVariables,
        enabledTools: agentConfig.enabledTools,
        toolConfigs: agentConfig.toolConfigs,
        disallowedTopics: agentConfig.disallowedTopics,
        contentMode,
        turnId: generationId,
        reconcilePrevious,
        knowledgeContext,
      },
      {
        onLlmFallback: (failed, next) => {
          this.publishNotice(roomName, {
            severity: 'warning',
            source: 'llm',
            message: `Language model "${failed}" failed — answered with "${next}" instead.`,
          });
        },
        onBeforeToolExecution: async ({ fillerText, toolNames }) => {
          if (!fillerText) return;
          if (generationId !== context.responseGenerationId) return;
          fillerPlayback = this.speakToolFiller(
            roomName,
            fillerText,
            toolNames,
            generationId,
          );
          // Unawaited if the turn aborts first; see queueSpeech.
          fillerPlayback.catch(() => undefined);
        },
        onToolEvent: (event) => {
          void this.livekitRtcService.publishLiveEvent(roomName, {
            kind: 'tool',
            id: event.id,
            name: event.name,
            status: event.status,
            latencyMs: event.latencyMs,
            args: event.args,
            output: event.output,
            error: event.error,
          });
        },
        onLlmRequestStart: (loop) => {
          // Loop 1 was stamped at orchestration begin. Re-stamping for a
          // post-tool request keeps "LLM first token" / "LLM full reply" about
          // the model call that actually speaks; otherwise they absorb loop 1
          // plus tool execution, and a 3s web_search reads as a slow LLM.
          if (loop === 1 || generationId !== context.responseGenerationId) return;
          this.performanceService.recordMilestone(session.callId, 'llm_start');
        },
        onAssistantTextChunk: (delta) => {
          if (generationId !== context.responseGenerationId) return;
          if (!firstContentSeen) {
            firstContentSeen = true;
            this.performanceService.recordMilestone(session.callId, 'llm_first_token');
            this.logger.log(
              `[${session.callId}] LLM first token after ${Date.now() - orchStart}ms (provider=${agentConfig.llmProvider})`,
            );
            // ponytail: only the very first delta is checked for a
            // JSON-shaped response; a reply that starts as prose and pivots
            // to JSON mid-stream would slip through. Re-checking
            // GuardrailService's length/JSON rules per fragment isn't sound
            // anyway — both need the whole text — revisit if this proves to
            // be a real problem in practice.
            if (/^[[{]/.test(delta.trimStart())) {
              chunkedSpeechSuppressed = true;
            }
          }
          if (chunkedSpeechSuppressed) return;
          for (const sentence of chunker.push(delta)) {
            speakCheckedChunk(sentence);
          }
        },
      },
      turnSignal,
    );
    const orchDuration = Date.now() - orchStart;
    this.logger.log(
      `[${session.callId}] Orchestration end gen=${generationId} ${orchDuration}ms finishReason=${orchestration.finishReason} tools=${JSON.stringify(orchestration.toolCallsExecuted)} speakable="${orchestration.speakableText.slice(0, 120)}"`,
    );

    this.performanceService.recordMilestone(session.callId, 'llm_end');

    // Record token usage even when the turn is later discarded — the tokens
    // were billed by the provider regardless of whether we speak the result.
    if (orchestration.llmUsage) {
      this.costService.addLlmUsage(session.callId, orchestration.llmUsage);
    }

    if (generationId !== context.responseGenerationId) {
      this.logger.log(
        `[${session.callId}] Discarding orch result — interrupted (gen ${generationId} stale, current=${context.responseGenerationId})`,
      );
      session.conversationHistory.push({
        role: 'assistant',
        content: `[interrupted] ${orchestration.speakableText}`,
      });
      void this.callLogsService.appendLog(session.callId, 'llm_response', {
        roomName: roomName,
        data: {
          response: {
            text: orchestration.speakableText,
            toolCallsExecuted: orchestration.toolCallsExecuted,
            finishReason: orchestration.finishReason,
            interrupted: true,
          },
        },
        latencyMs: orchDuration,
      });
      this.performanceService.commitTurnLatency(session.callId, true);
      return;
    }

    // Every model in the chain failed. Retrying turn after turn would fail
    // the same way, with a canned apology spoken (and billed) each time, so
    // the call ends with the reason shown instead. Published before stopping:
    // stopSession tears down the room, and a notice after that goes nowhere.
    if (orchestration.failure) {
      this.logger.error(
        `[${session.callId}] Language model failed, ending the call: ${orchestration.failure}`,
      );
      session.error = `LLM failed: ${orchestration.failure}`;
      this.publishNotice(roomName, {
        severity: 'fatal',
        source: 'llm',
        message: `The language model failed, so the call ended. ${orchestration.failure}`,
      });
      void this.stopSession(roomName, 'error');
      return;
    }

    if (orchestration.shouldEndCall) context.endCallRequested = true;

    if (fillerPlayback) {
      await fillerPlayback;
    }

    if (generationId !== context.responseGenerationId) {
      this.logger.log(
        `[${session.callId}] Discarding final TTS — interrupted after filler`,
      );
      session.conversationHistory.push({
        role: 'assistant',
        content: `[interrupted] ${orchestration.speakableText}`,
      });
      this.performanceService.commitTurnLatency(session.callId, true);
      return;
    }

    session.conversationHistory.push({
      role: 'assistant',
      content: orchestration.speakableText,
    });

    void this.callLogsService.appendLog(session.callId, 'llm_response', {
      roomName: roomName,
      data: {
        response: {
          text: orchestration.speakableText,
          toolCallsExecuted: orchestration.toolCallsExecuted,
          finishReason: orchestration.finishReason,
        },
      },
      latencyMs: orchDuration,
    });

    this.performanceService.recordMilestone(session.callId, 'tts_start');
    void this.callLogsService.appendLog(session.callId, 'tts_start', {
      roomName: roomName,
      data: { textLength: orchestration.speakableText.length },
    });

    this.logger.debug(
      `[${session.callId}] Final text ready at ${Date.now()} (gen=${generationId})`,
    );

    const ttsStart = Date.now();
    let speakResult: 'completed' | 'interrupted' | 'skipped';

    if (chunkedSpeechUsed && !chunkedSpeechSuppressed) {
      // Speak any trailing partial sentence the chunker never saw a
      // boundary for, then wait for every chunk already dispatched. Each
      // link in the chain re-checks generation freshness before calling
      // speakToRoom, so a barge-in mid-reply stops subsequent chunks from
      // ever reaching TTS — the same cancellation semantics as the
      // single-shot path, just applied per sentence.
      const remainder = chunker.flush();
      if (remainder && generationId === context.responseGenerationId) {
        speakCheckedChunk(remainder);
      }
      speakResult = await ttsChain;
      // Earlier sentences passed and were spoken; close with the refusal
      // rather than the blocked sentence (queued after them, never over them).
      if (
        streamStop === 'policy' &&
        speakResult === 'completed' &&
        generationId === context.responseGenerationId
      ) {
        const anchorMs = (turnPlaybackStartedAt ?? Date.now()) + cumulativeAudioMs;
        const scheduler = createSentenceCaptionScheduler(policyReplacement);
        speakResult = await this.speakToRoom(
          roomName,
          policyReplacement,
          agentConfig.voice?.provider,
          generationId,
          () => scheduler.onAudioStart(Math.max(anchorMs, Date.now())),
          scheduler.onWordTimestamps,
        );
        scheduler.onSentenceSettled();
      }
    } else {
      const scheduler = createSentenceCaptionScheduler(orchestration.speakableText);
      speakResult = await this.speakToRoom(
        roomName,
        orchestration.speakableText,
        agentConfig.voice?.provider,
        generationId,
        () => scheduler.onAudioStart(Date.now()),
        scheduler.onWordTimestamps,
      );
      scheduler.onSentenceSettled();
    }
    const ttsDuration = Date.now() - ttsStart;
    // Close the caption line when the audio *finishes playing*, not now:
    // TTS resolves once audio is queued, while each word is still revealed on
    // a timer at the moment it plays. Finalizing here closed the line after
    // the first sentence, and the later word reveals then opened a second
    // line repeating the whole reply. Tracked with the word timers so a
    // barge-in still cancels it and finalizes at the words actually heard.
    pendingWordTimers.push(
      setTimeout(
        finalizeCaption,
        Math.max(0, context.agentSpeechEndsAtMs - Date.now()) + 150,
      ),
    );

    this.performanceService.recordMilestone(session.callId, 'tts_end');

    void this.callLogsService.appendLog(session.callId, 'tts_complete', {
      roomName: roomName,
      data: {
        textLength: orchestration.speakableText.length,
        durationMs: ttsDuration,
        result: speakResult,
        streamed: chunkedSpeechUsed && !chunkedSpeechSuppressed,
      },
      latencyMs: ttsDuration,
    });

    if (speakResult === 'interrupted' || speakResult === 'skipped') {
      const last = session.conversationHistory[session.conversationHistory.length - 1];
      if (last?.role === 'assistant' && !last.content.startsWith('[interrupted]')) {
        last.content = `[interrupted] ${last.content}`;
      }
      this.performanceService.commitTurnLatency(session.callId, true);
      // end_call already ran: nothing is left to play, so hang up now.
      if (context.endCallRequested) {
        this.logger.log(`[${session.callId}] end_call requested; goodbye interrupted, stopping now`);
        await this.stopSession(roomName, 'agent');
      }
      return;
    }

    turnSettled = true;
    const turnLatency = this.performanceService.commitTurnLatency(session.callId);
    context.turnCount += 1;

    void this.callLogsService.appendLog(session.callId, 'latency_snapshot', {
      roomName: roomName,
      data: {
        turnIndex: context.turnCount,
        sttLatencyMs: turnLatency.sttLatencyMs,
        llmLatencyMs: turnLatency.llmLatencyMs,
        llmTimeToFirstTokenMs: turnLatency.llmTimeToFirstTokenMs,
        ttsLatencyMs: turnLatency.ttsLatencyMs,
        ttsTimeToFirstChunkMs: turnLatency.ttsTimeToFirstChunkMs,
        totalResponseLatencyMs: turnLatency.totalResponseLatencyMs,
        toolsUsed: orchestration.toolCallsExecuted ?? [],
      },
      latencyMs: turnLatency.totalResponseLatencyMs,
    });

    if (turnLatency.totalResponseLatencyMs !== undefined) {
      await this.callLogsService.updateLatencyMetrics(session.callId, turnLatency);
    }

    // Live turn-level latency — same numbers as the latency_snapshot event
    // above, just pushed to the browser immediately instead of waiting for a
    // post-call read, so a slow turn is diagnosable while the session is
    // still running. Running cost rides along on the same event rather than
    // a separate channel — it changes at exactly the same cadence (once per
    // completed turn).
    const elapsedSeconds = session.startedAt ? Math.max(0, (Date.now() - session.startedAt) / 1000) : 0;
    const runningCost = this.costService.peek(session.callId, elapsedSeconds);
    void this.livekitRtcService.publishLiveEvent(roomName, {
      kind: 'latency',
      turnIndex: context.turnCount,
      sttLatencyMs: turnLatency.sttLatencyMs,
      llmLatencyMs: turnLatency.llmLatencyMs,
      ttsLatencyMs: turnLatency.ttsLatencyMs,
      totalResponseLatencyMs: turnLatency.totalResponseLatencyMs,
      runningCostUsd: runningCost.totalUsd,
    });

    void this.callLogsService.appendLog(session.callId, 'agent_playback', {
      roomName: roomName,
      data: {
        textLength: orchestration.speakableText.length,
        result: speakResult,
      },
    });

    // No generation check: a newer turn (the caller speaking during the
    // goodbye) doesn't undo an end_call that already ran.
    if (orchestration.shouldEndCall) {
      // The TTS promise resolves once audio is *queued*, not heard, and
      // stopSession clears the queue — so hanging up now cut the farewell off
      // mid-word. Wait out the real playback end (capped, so a bad duration
      // estimate can't hold the call open).
      const remainingMs = Math.min(context.agentSpeechEndsAtMs - Date.now(), 15_000);
      this.logger.log(
        `[${session.callId}] end_call requested — stopping session in ${Math.max(0, remainingMs)}ms, after playback`,
      );
      if (remainingMs > 0) await this.delay(remainingMs + 250);
      await this.stopSession(roomName, 'agent');
    }
  }

  /** The call's knowledge mode. Never throws: a call without knowledge beats no call. */
  private async prepareKnowledge(
    ownerId: string,
    callId: string,
    config: AgentConfig,
    accountOpenAiKey: string | undefined,
  ): Promise<CallKnowledge> {
    if (!this.knowledge || !config.knowledgeBaseIds?.length) return { mode: 'none' };
    try {
      const knowledge = await this.knowledge.prepareForCall(
        ownerId,
        config.knowledgeBaseIds,
        accountOpenAiKey,
      );
      this.logger.log(`[${callId}] Knowledge: ${knowledge.mode}`);
      return knowledge;
    } catch (err) {
      this.logger.warn(`[${callId}] Knowledge unavailable for this call: ${(err as Error).message}`);
      return { mode: 'none' };
    }
  }

  /**
   * This turn's reference material: the whole (small) base, or the passages
   * closest to what the caller said. Retrieved passages are shown in the
   * console's live transcript as a `knowledge_search` step.
   */
  private async knowledgeForTurn(
    context: ActiveSessionContext,
    utterance: string,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    const { knowledge } = context;
    if (knowledge.mode === 'inline') return knowledge.block;
    if (knowledge.mode !== 'retrieve' || !this.knowledge || !shouldRetrieve(utterance)) return undefined;

    const started = Date.now();
    const hits = await this.knowledge.retrieve(knowledge, utterance, context.providerKeys.openai, signal);
    if (signal.aborted) return undefined;
    const { roomName, callId } = context.session;
    const latencyMs = Date.now() - started;
    this.logger.log(`[${callId}] Knowledge: ${hits.length} passage(s) in ${latencyMs}ms`);
    if (hits.length === 0) return undefined;
    void this.livekitRtcService.publishLiveEvent(roomName, {
      kind: 'tool',
      id: `knowledge-${started}`,
      name: 'knowledge_search',
      status: 'ok',
      latencyMs,
      args: { query: utterance },
      output: {
        passages: hits.map((h) => ({
          source: h.title,
          score: Math.round(h.score * 100) / 100,
          excerpt: h.text.slice(0, 240),
        })),
      },
    });
    return knowledgeBlock(hits);
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
