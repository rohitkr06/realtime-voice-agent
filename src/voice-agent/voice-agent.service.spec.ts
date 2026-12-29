/**
 * Characterization tests for the call pipeline.
 *
 * VoiceAgentService is ~2k lines of timing-sensitive orchestration; before
 * this suite every behaviour below was verified only on live calls. Network
 * edges are faked (STT, TTS, LiveKit, the LLM orchestrator, call logs); the
 * pure collaborators are real (turn detection, barge-in policy, performance,
 * cost, guardrails). Jest's modern fake timers drive the clock, so "the audio
 * finished playing" and "250 ms confirm window" are exact and instant.
 *
 * Fake TTS: every sentence is exactly 1 s of 24 kHz PCM, delivered in one
 * chunk, with no word timestamps (captions reveal a sentence at a time).
 */
import { ConfigService } from '@nestjs/config';
import { VoiceAgentService } from './voice-agent.service';
import { replyLanguageInstruction } from '../tts/voice-catalog';
import { TurnDetectionService } from './turn-detection.service';
import { SessionConcurrencyService } from './session-concurrency.service';
import { AudioGateService } from './audio-gate.service';
import { PerformanceService } from '../performance/performance.service';
import { CostService } from '../cost/cost.service';
import { GuardrailService } from '../orchestration/guardrail.service';
import { FreeTierService } from '../call-logs/free-tier.service';
import type { SttEvent } from '../common/types/stt.types';
import type { AgentConfig } from '../common/types/voice-agent.types';
import type { OrchestrationTurnInput } from '../orchestration/interfaces/orchestration.types';

const ONE_SECOND_OF_AUDIO = 24000 * 2;

const abortError = () => new DOMException('Aborted', 'AbortError');

interface Caption {
  role: 'user' | 'assistant';
  text: string;
  isFinal: boolean;
  at: number;
}

interface Reply {
  text: string;
  endCall?: boolean;
}

/**
 * `accounts` switches on accounts mode (as with Mongo): the caller's saved
 * keys, and free-call minutes already used this month.
 */
function harness(
  config: Record<string, unknown> = {},
  accounts?: { keys?: Record<string, string>; usedMs?: number },
) {
  const settings: Record<string, unknown> = {
    'freeTier.minutesPerMonth': 30,
    'freeTier.maxCallMinutes': 5,
    'freeTier.maxConcurrentCalls': 1,
    'freeTier.byokOnlyProviders': ['elevenlabs', 'claude'],
    'providers.stt': 'deepgram',
    'providers.llm': 'openai',
    'providers.tts': 'openai',
    'deepgram.apiKey': 'dg',
    'openai.apiKey': 'oa',
    'bargeIn.enabled': true,
    'bargeIn.minVoiceMs': 300,
    'bargeIn.startHoldoffMs': 400,
    'bargeIn.backoffMs': 700,
    'noiseGate.enabled': false,
    'call.maxDurationMs': 0,
    'providers.llmFallback': '',
    ...config,
  };
  const configService = {
    get: (key: string) => settings[key],
  } as unknown as ConfigService;

  // ── STT ──
  let emitStt: ((e: SttEvent) => void) | undefined;
  const stt = {
    transcribeStream: jest.fn(() => ({
      onEvent: (cb: (e: SttEvent) => void) => {
        emitStt = cb;
      },
      onFatalError: () => undefined,
      writeAudio: () => undefined,
      end: async () => undefined,
    })),
  };

  // ── TTS: 1 s per sentence ──
  const spoken: string[] = [];
  const tts = {
    getAvailableProviders: () => ['openai'],
    synthesizeSpeech: jest.fn(
      async (
        req: { text: string },
        _provider: string,
        _key: string,
        signal: AbortSignal | undefined,
        onChunk?: (b: Buffer) => void,
      ) => {
        if (signal?.aborted) throw abortError();
        spoken.push(req.text);
        const audio = Buffer.alloc(ONE_SECOND_OF_AUDIO);
        await Promise.resolve();
        onChunk?.(audio);
        return { audio, format: 'pcm', sampleRate: 24000, durationMs: 1000 };
      },
    ),
  };

  // ── LiveKit ──
  const captions: Caption[] = [];
  let listenerReady: (() => void) | undefined;
  const rtc = {
    connectAgent: jest.fn(
      async (
        _room: string,
        _id: string,
        _onAudio: unknown,
        onReady: () => void,
      ) => {
        listenerReady = onReady;
      },
    ),
    publishLiveTranscript: jest.fn(
      async (_room: string, p: Omit<Caption, 'at'>) => {
        captions.push({ ...p, at: Date.now() });
      },
    ),
    publishLiveEvent: jest.fn(async () => undefined),
    setAgentState: jest.fn(async () => undefined),
    enqueuePcm: jest.fn(async () => undefined),
    publishPcm: jest.fn(async () => 'completed'),
    stopPlayback: jest.fn(),
    cancelAssistantCaption: jest.fn(),
    streamAssistantCaption: jest.fn(async () => undefined),
    disconnect: jest.fn(async () => undefined),
  };

  // ── LLM orchestration: scripted replies, streamed sentence by sentence ──
  const turns: OrchestrationTurnInput[] = [];
  let respond: (
    input: OrchestrationTurnInput,
    signal?: AbortSignal,
  ) => Promise<Reply> = async () => ({ text: 'Sure.' });
  const orchestrator = {
    handleUserTurn: jest.fn(
      async (
        input: OrchestrationTurnInput,
        hooks: { onAssistantTextChunk?: (d: string) => void } | undefined,
        signal?: AbortSignal,
      ) => {
        turns.push(input);
        const reply = await respond(input, signal);
        if (signal?.aborted) throw abortError();
        for (const piece of reply.text.split(/(?<=[.!?])\s+/)) {
          hooks?.onAssistantTextChunk?.(`${piece} `);
        }
        return {
          speakableText: reply.text,
          toolCallsExecuted: reply.endCall ? ['end_call'] : [],
          finishReason: 'stop',
          shouldEndCall: reply.endCall,
        };
      },
    ),
    recordAgentUtterance: jest.fn(async () => undefined),
    releaseCall: jest.fn(),
  };

  const callLogs = {
    initCall: jest.fn(async () => undefined),
    appendLog: jest.fn(async () => undefined),
    finalizeCall: jest.fn(async () => undefined),
    setParticipantId: jest.fn(async () => undefined),
    updateLatencyMetrics: jest.fn(async () => undefined),
  };

  const postCall = {
    analyze: jest.fn(async (): Promise<unknown> => null),
  };
  const webhooks = { send: jest.fn() };
  // Knowledge off unless a test sets prepareForCall's result.
  const knowledge = {
    prepareForCall: jest.fn(async (): Promise<unknown> => ({ mode: 'none' })),
    retrieve: jest.fn(async (): Promise<unknown[]> => []),
  };
  const recording = {
    startRecording: jest.fn(),
    stopRecording: jest.fn(async () => null),
  };

  const service = new VoiceAgentService(
    configService,
    stt as any,
    tts as any,
    callLogs as any,
    postCall as any,
    new PerformanceService(),
    new CostService(),
    new TurnDetectionService(),
    new SessionConcurrencyService(configService),
    new AudioGateService(),
    rtc as any,
    orchestrator as any,
    { release: async () => undefined } as any,
    { resolve: async (partial: AgentConfig) => ({ ...partial }) } as any,
    recording as any,
    new GuardrailService({} as any),
    accounts
      ? ({ getDecryptedKeys: async () => accounts.keys ?? {} } as any)
      : undefined,
    accounts
      ? new FreeTierService(configService, {
          sumPlatformKeyDurationMs: async () => accounts.usedMs ?? 0,
        } as any)
      : undefined,
    webhooks as any,
    knowledge as any,
  );

  const stt$ =(event: Partial<SttEvent> & { type: SttEvent['type'] }) =>
    emitStt!({
      timestamp: Date.now(),
      isFinal: event.type === 'final',
      ...event,
    });

  return {
    service,
    tts,
    rtc,
    callLogs,
    postCall,
    recording,
    webhooks,
    knowledge,
    orchestrator,
    spoken,
    captions,
    turns,
    reply: (fn: typeof respond) => {
      respond = fn;
    },
    /** Let every due timer and pending promise run for `ms` of fake time. */
    advance: (ms: number) => jest.advanceTimersByTimeAsync(ms),
    async start(
      agentConfig: AgentConfig = { greeting: '' },
      metadata?: Record<string, string>,
    ) {
      await service.startSession(
        'room-1',
        'call-1',
        'owner-1',
        agentConfig,
        metadata,
      );
    },
    listenerReady: () => listenerReady!(),
    /** The options the STT stream was opened with. */
    sttOptions: () =>
      (
        stt.transcribeStream.mock.calls[0] as unknown as [
          Record<string, unknown>,
        ]
      )[0],
    stt: stt$,
    /** A complete caller utterance as Deepgram reports it. */
    say(text: string) {
      stt$({ type: 'speech_start' });
      stt$({ type: 'interim', transcript: text });
      stt$({ type: 'final', transcript: text });
      stt$({ type: 'speech_end' });
    },
  };
}

/** A reply the test resolves by hand; rejects like a real fetch when aborted. */
function heldReply() {
  let resolve!: (r: Reply) => void;
  const make = (signal?: AbortSignal) =>
    new Promise<Reply>((res, rej) => {
      resolve = res;
      signal?.addEventListener('abort', () => rej(abortError()), {
        once: true,
      });
    });
  return { make, resolve: (r: Reply) => resolve(r) };
}

describe('VoiceAgentService call pipeline', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: 1_000_000 });
  });
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('speaks the greeting once the caller can hear it, and records it in history', async () => {
    const h = harness();
    await h.start({ greeting: 'Namaste! How can I help?' });
    expect(h.spoken).toEqual([]); // nothing until the caller is subscribed

    h.listenerReady();
    await h.advance(10);

    expect(h.spoken).toEqual(['Namaste! How can I help?']);
    expect(h.orchestrator.recordAgentUtterance).toHaveBeenCalledWith(
      expect.objectContaining({ callId: 'call-1' }),
      'Namaste! How can I help?',
      expect.any(Number),
    );
  });

  it.each<[string, AgentConfig, string | undefined, string]>([
    [
      'before the greeting',
      { greeting: 'Hello!' },
      'pstn',
      'This call is recorded. Hello!',
    ],
    [
      'even with no greeting',
      { greeting: '' },
      'pstn',
      'This call is recorded.',
    ],
    [
      'in Hindi for a Hindi agent',
      { greeting: 'नमस्ते!', language: 'hi' },
      'pstn',
      'यह कॉल रिकॉर्ड की जा रही है। नमस्ते!',
    ],
    [
      'not when recording is off',
      { greeting: 'Hello!', recordingEnabled: false },
      'pstn',
      'Hello!',
    ],
    ['not in the browser', { greeting: 'Hello!' }, undefined, 'Hello!'],
  ])(
    'tells a recorded phone caller: %s',
    async (_name, config, channel, said) => {
      const h = harness();
      await h.start(config, channel ? { channel } : undefined);
      h.listenerReady();
      await h.advance(3000);
      expect(h.spoken.join(' ')).toBe(said);
    },
  );

  it('closes a multi-sentence reply as ONE caption line, after it finishes playing', async () => {
    const h = harness();
    await h.start();
    h.reply(async () => ({ text: 'Hello there. How are you today?' }));

    h.say('hi');
    await h.advance(5000);

    const agent = h.captions.filter((c) => c.role === 'assistant');
    const finals = agent.filter((c) => c.isFinal);
    expect(finals).toHaveLength(1);
    expect(finals[0].text).toBe('Hello there. How are you today?');
    // Nothing after the final — an interim there opens a duplicate line.
    expect(agent[agent.length - 1].isFinal).toBe(true);
    // Two 1 s sentences: the line closes once they have played, not when queued.
    expect(finals[0].at - agent[0].at).toBeGreaterThanOrEqual(2000);
  });

  it('answers the whole sentence when the caller resumes after a mid-sentence pause', async () => {
    const h = harness();
    await h.start();
    const first = heldReply();
    let call = 0;
    h.reply((_input, signal) =>
      ++call === 1
        ? first.make(signal)
        : Promise.resolve({ text: 'Achha, bilkul!' }),
    );

    // Looks finished (no hanging word), so it is committed after 250 ms —
    // the case the cancel-and-carry-over path exists for.
    h.say('main soch raha tha');
    await h.advance(300); // past the 250 ms confirm: the fragment is a committed turn
    expect(h.turns[0].userUtterance).toBe('main soch raha tha');

    // The LLM is still thinking; the caller carries on before anything is said.
    h.stt({ type: 'speech_start' });
    h.stt({ type: 'interim', transcript: 'saath mein' });
    await h.advance(10);
    h.stt({ type: 'final', transcript: 'saath mein soenge' });
    h.stt({ type: 'speech_end' });
    await h.advance(3000);

    expect(h.turns).toHaveLength(2);
    expect(h.turns[1].userUtterance).toBe(
      'main soch raha tha saath mein soenge',
    );
    // The half-sentence turn heard no reply, so it is dropped from history.
    expect(h.turns[1].reconcilePrevious).toMatchObject({
      dropTurn: true,
      heard: '',
    });
    expect(h.spoken).toEqual(['Achha, bilkul!']);
  });

  it('cancels a speculative turn when the caller keeps talking inside the confirm window', async () => {
    const h = harness();
    await h.start();
    const first = heldReply();
    let call = 0;
    h.reply((_input, signal) =>
      ++call === 1 ? first.make(signal) : Promise.resolve({ text: 'Got it.' }),
    );

    h.say('my phone number');
    await h.advance(100); // speculative run started, not yet confirmed
    h.stt({ type: 'speech_start' });
    h.stt({ type: 'interim', transcript: 'five five five' });
    await h.advance(10);
    h.stt({ type: 'final', transcript: 'five five five one two' });
    h.stt({ type: 'speech_end' });
    await h.advance(3000);

    expect(h.turns[h.turns.length - 1].userUtterance).toBe(
      'my phone number five five five one two',
    );
    expect(h.spoken).toEqual(['Got it.']);
  });

  it('keeps listening through a pause after an unfinished sentence instead of answering half of it', async () => {
    const h = harness();
    await h.start();
    h.reply(async () => ({ text: 'Haan, bilkul.' }));

    h.say('मैं तो सोच रहा था कि');
    await h.advance(1000); // well past the 250 ms confirm
    expect(h.turns).toHaveLength(0); // no reply, not even a speculative one

    h.say('साथ में सोएंगे');
    await h.advance(3000);

    expect(h.turns.map((t) => t.userUtterance)).toEqual([
      'मैं तो सोच रहा था कि साथ में सोएंगे',
    ]);
  });

  it('still answers a finished sentence at the fast confirm', async () => {
    const h = harness();
    await h.start();

    h.say('What time do you open?');
    await h.advance(300);

    expect(h.turns).toHaveLength(1);
  });

  it('a patient agent waits for its longer confirm instead of starting the reply early', async () => {
    const h = harness();
    await h.start({ greeting: '', responsiveness: 'patient' });

    h.say('What time do you open?');
    await h.advance(300);
    expect(h.turns).toHaveLength(0); // normal would already be answering
    await h.advance(400); // past patient's 600 ms confirm
    expect(h.turns.map((t) => t.userUtterance)).toEqual(['What time do you open?']);
  });

  it('opens the STT stream with the endpointing of the agent’s responsiveness', async () => {
    const normal = harness();
    await normal.start({ greeting: '' });
    expect(normal.sttOptions()).toMatchObject({ endpointingMs: 200 });

    const snappy = harness();
    await snappy.start({ greeting: '', responsiveness: 'snappy' });
    expect(snappy.sttOptions()).toMatchObject({ endpointingMs: 120 });

    const patientHinglish = harness();
    await patientHinglish.start({
      greeting: '',
      responsiveness: 'patient',
      language: 'hinglish',
      sttProvider: 'deepgram',
    });
    expect(patientHinglish.sttOptions()).toMatchObject({ endpointingMs: 300, language: 'multi' });
  });

  it('survives a turn aborted while its first sentence is still being synthesized', async () => {
    const unhandled: unknown[] = [];
    const record = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', record);
    try {
      const h = harness();
      await h.start();
      // The LLM streams one sentence, then keeps thinking until aborted.
      h.orchestrator.handleUserTurn.mockImplementationOnce(
        async (_input, hooks, signal) => {
          hooks?.onAssistantTextChunk?.('Let me check that. ');
          await heldReply().make(signal);
          throw abortError();
        },
      );
      // That sentence's TTS is in flight when the abort lands.
      h.tts.synthesizeSpeech.mockImplementationOnce(
        (_req, _p, _k, signal) =>
          new Promise((_res, rej) =>
            signal?.addEventListener('abort', () => rej(abortError()), {
              once: true,
            }),
          ),
      );

      h.say('what is my balance');
      await h.advance(500); // committed, sentence 1 synthesizing, past the holdoff
      // The caller barges in: the turn is aborted with the chain unawaited.
      h.stt({ type: 'speech_start' });
      h.stt({ type: 'interim', transcript: 'and on savings' });
      await h.advance(10);
      expect(h.rtc.stopPlayback).toHaveBeenCalled();
      h.stt({ type: 'final', transcript: 'and on savings' });
      h.stt({ type: 'speech_end' });
      await h.advance(3000);
      // Unhandled rejections are reported on a later macrotask.
      jest.useRealTimers();
      await new Promise((r) => setImmediate(r));

      expect(unhandled).toEqual([]);
      // The call carries on with the next turn.
      expect(h.turns.map((t) => t.userUtterance)).toEqual(['and on savings']);
    } finally {
      process.off('unhandledRejection', record);
    }
  });

  it('on barge-in, tells the next turn exactly what the caller heard', async () => {
    const h = harness();
    await h.start();
    h.reply(async () => ({ text: 'We open at nine. We close at five.' }));

    h.say('what are your hours');
    await h.advance(500); // first sentence playing, past the 400 ms start holdoff
    h.stt({ type: 'speech_start' });
    h.stt({ type: 'interim', transcript: 'wait what about sunday' });
    await h.advance(10);

    expect(h.rtc.stopPlayback).toHaveBeenCalled();

    h.reply(async () => ({ text: 'Closed on Sundays.' }));
    h.stt({ type: 'final', transcript: 'wait what about sunday' });
    h.stt({ type: 'speech_end' });
    await h.advance(3000);

    const next = h.turns[h.turns.length - 1];
    expect(next.userUtterance).toBe('wait what about sunday');
    expect(next.reconcilePrevious).toMatchObject({
      heard: 'We open at nine.',
      dropTurn: false,
    });
  });

  it('lets the goodbye finish playing before end_call hangs up', async () => {
    const h = harness();
    await h.start();
    h.reply(async () => ({
      text: 'Thanks for calling. Goodbye!',
      endCall: true,
    }));

    h.say('that is all');
    await h.advance(500);
    expect(h.rtc.disconnect).not.toHaveBeenCalled(); // 2 s of goodbye still playing

    await h.advance(3000);
    expect(h.rtc.disconnect).toHaveBeenCalled();
    // The console is told it was a hang-up, not a crash, before the room goes.
    expect(h.rtc.publishLiveEvent).toHaveBeenCalledWith(
      'room-1',
      expect.objectContaining({ kind: 'state', state: 'ended', endedBy: 'agent' }),
    );
    const endedAt = h.rtc.publishLiveEvent.mock.invocationCallOrder.at(-1)!;
    expect(endedAt).toBeLessThan(h.rtc.disconnect.mock.invocationCallOrder[0]);
  });

  it('still hangs up after end_call when the caller talks over the goodbye', async () => {
    const h = harness();
    await h.start();
    h.reply(async () => ({
      text: "Alright, I'll end the call now. Take care!",
      endCall: true,
    }));
    // Sentence 1 plays; sentence 2 is still synthesizing when the caller cuts
    // in, so the turn ends 'interrupted' (real TTS is slower than queueing).
    const synth = h.tts.synthesizeSpeech.getMockImplementation()!;
    h.tts.synthesizeSpeech.mockImplementationOnce(synth).mockImplementationOnce(
      (_req, _p, _k, signal) =>
        new Promise((_res, rej) =>
          signal?.addEventListener('abort', () => rej(abortError()), { once: true }),
        ),
    );

    h.say('hello?');
    await h.advance(500); // goodbye playing, past the barge-in holdoff
    h.stt({ type: 'speech_start' });
    h.stt({ type: 'interim', transcript: 'got it' });
    await h.advance(3000);

    expect(h.rtc.stopPlayback).toHaveBeenCalled(); // the goodbye was cut off…
    expect(h.rtc.disconnect).toHaveBeenCalled(); // …and the call still ended
    expect(h.callLogs.finalizeCall).toHaveBeenCalledWith('call-1', 'agent', false, expect.anything());
  });

  it('ends the call with the reason when the language model fails, instead of speaking an apology', async () => {
    const h = harness();
    await h.start();
    h.orchestrator.handleUserTurn.mockImplementationOnce(
      async () =>
        ({
          speakableText: '',
          toolCallsExecuted: [],
          finishReason: 'error',
          failure: 'Groq API error (404): The model `x` does not exist.',
        }) as never,
    );

    h.say('hello?');
    await h.advance(3000);

    expect(h.spoken).toEqual([]); // nothing synthesized, nothing billed
    expect(h.rtc.publishLiveEvent).toHaveBeenCalledWith(
      'room-1',
      expect.objectContaining({
        kind: 'notice',
        severity: 'fatal',
        source: 'llm',
        message: expect.stringContaining('The model `x` does not exist.'),
      }),
    );
    expect(h.rtc.disconnect).toHaveBeenCalled();
    expect(h.callLogs.finalizeCall).toHaveBeenCalledWith('call-1', expect.anything(), true, expect.anything());
  });

  it('locks mature mode to minor-safe for the rest of the call once the caller says they are under 18', async () => {
    const h = harness();
    await h.start({ greeting: '', matureContent: true });

    for (const line of ['hello there', "I'm 16", 'so what now']) {
      h.say(line);
      await h.advance(3000);
    }

    expect(h.turns.map((t) => t.contentMode)).toEqual([
      'mature',
      'minor_safe',
      'minor_safe',
    ]);
  });

  it('opens a Hinglish call as Deepgram nova-3 code-switching, and a Tamil one on nova-3 despite a saved nova-2', async () => {
    const hinglish = harness();
    await hinglish.start({
      greeting: '',
      language: 'hinglish',
      sttProvider: 'deepgram',
    });
    expect(hinglish.sttOptions()).toMatchObject({
      model: 'nova-3',
      language: 'multi',
    });

    const tamil = harness();
    await tamil.start({
      greeting: '',
      language: 'ta',
      sttProvider: 'deepgram',
      sttModel: 'nova-2',
    });
    expect(tamil.sttOptions()).toMatchObject({
      model: 'nova-3',
      language: 'ta',
    });

    const english = harness();
    await english.start({
      greeting: '',
      language: 'en',
      sttProvider: 'deepgram',
    });
    expect(english.sttOptions()).toMatchObject({
      model: 'nova-2',
      language: 'en',
    });
  });

  it('keeps the language instruction in the next turn after a live prompt edit, without stacking it on a second edit', async () => {
    const h = harness();
    await h.start({ greeting: '', language: 'hi', systemPrompt: 'Be brief.' });
    const instruction = replyLanguageInstruction('hi');
    const count = (text: string) => text.split(instruction).length - 1;

    await h.service.updateSystemPrompt('room-1', 'Be friendly.', 'owner-1');
    h.say('hello');
    await h.advance(1000);
    expect(h.turns[0].systemPrompt).toContain('Be friendly.');
    expect(count(h.turns[0].systemPrompt as string)).toBe(1);

    await h.service.updateSystemPrompt('room-1', 'Be formal.', 'owner-1');
    h.say('and again');
    await h.advance(1000);
    expect(h.turns[1].systemPrompt).toContain('Be formal.');
    expect(h.turns[1].systemPrompt).not.toContain('Be friendly.');
    expect(count(h.turns[1].systemPrompt as string)).toBe(1);
  });

  it('speaks a price as one sentence when its decimal point streams in as its own token', async () => {
    const h = harness();
    await h.start();
    h.orchestrator.handleUserTurn.mockImplementationOnce(
      async (_input, hooks) => {
        await Promise.resolve();
        for (const delta of ['That is 3', '.', '50 dollars', '.']) {
          hooks?.onAssistantTextChunk?.(delta);
        }
        return {
          speakableText: 'That is 3.50 dollars.',
          toolCallsExecuted: [],
          finishReason: 'stop',
          shouldEndCall: false,
        };
      },
    );

    h.say('how much is it');
    await h.advance(3000);

    // Not "That is 3." then "50 dollars." — and the final sentence, which
    // ends the stream with no trailing space, is still spoken.
    expect(h.spoken).toEqual(['That is 3.50 dollars.']);
  });

  it('never sends an emoji-only sentence to TTS, and strips emoji from the rest', async () => {
    const h = harness();
    await h.start();
    h.reply(async () => ({ text: 'Sure thing 😊! 💋' }));

    h.say('can you help');
    await h.advance(3000);

    expect(h.spoken).toEqual(['Sure thing!']);
  });
});

describe('VoiceAgentService free minutes on platform keys', () => {
  const MIN = 60_000;
  const snapshotOf = (h: ReturnType<typeof harness>) =>
    (h.callLogs.initCall.mock.calls[0] as unknown[])[5] as { usesPlatformKeys?: boolean };
  const endedByTimeout = (h: ReturnType<typeof harness>) =>
    h.callLogs.finalizeCall.mock.calls.some((c: unknown[]) => c[1] === 'timeout');

  beforeEach(() => {
    jest.useFakeTimers({ now: Date.UTC(2026, 9, 3) });
  });
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('marks a call on platform keys as free and ends it at the 5-minute cap', async () => {
    const h = harness({}, {});
    await h.start();
    expect(snapshotOf(h).usesPlatformKeys).toBe(true);

    await h.advance(4 * MIN);
    expect(endedByTimeout(h)).toBe(false);
    await h.advance(1 * MIN);
    expect(endedByTimeout(h)).toBe(true);
  });

  it('ends a free call when the minutes left this month run out, before the per-call cap', async () => {
    const h = harness({}, { usedMs: 28 * MIN });
    await h.start();
    await h.advance(2 * MIN);
    expect(endedByTimeout(h)).toBe(true);
  });

  it('refuses a free call once the month is used up, naming the way out', async () => {
    const h = harness({}, { usedMs: 29.6 * MIN }); // < 30 s left
    await expect(h.start()).rejects.toThrow(/30 free minutes .*Add your own API keys/);
    expect(h.callLogs.initCall).not.toHaveBeenCalled();
  });

  it('never funds a provider marked own-key-only', async () => {
    const h = harness({ 'elevenlabs.apiKey': 'el' }, {});
    await expect(
      h.start({ greeting: '', voice: { provider: 'elevenlabs', voiceId: '' } }),
    ).rejects.toThrow(/ElevenLabs needs your own API key/);
  });

  it('does not meter or cap a call on the account’s own keys', async () => {
    const h = harness({}, { keys: { deepgram: 'k', openai: 'k' }, usedMs: 30 * MIN });
    await h.start();
    expect(snapshotOf(h).usesPlatformKeys).toBeUndefined();
    await h.advance(10 * MIN);
    expect(endedByTimeout(h)).toBe(false);
  });

  it('refuses a premium LLM model on a free call, but runs it on the account’s own key', async () => {
    const free = harness({}, {});
    await expect(
      free.start({ greeting: '', llmProvider: 'openai', llmModel: 'gpt-4.1' }),
    ).rejects.toThrow(/GPT-4\.1 needs your own API key/);

    const own = harness({}, { keys: { openai: 'k' } });
    await expect(
      own.start({ greeting: '', llmProvider: 'openai', llmModel: 'gpt-4.1' }),
    ).resolves.toBeUndefined(); // started (STT still runs free; the LLM is on its key)
  });
});

describe('VoiceAgentService per-agent behaviour settings', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: 1_000_000 });
  });
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('sends the agent’s LLM model and reply length with each turn, defaulting an unknown model', async () => {
    const h = harness();
    await h.start({
      greeting: '',
      llmProvider: 'openai',
      llmModel: 'gpt-4.1-mini',
      replyLength: 'short',
    });
    h.say('hello');
    await h.advance(1000);
    expect(h.turns[0]).toMatchObject({ llmModel: 'gpt-4.1-mini', replyLength: 'short' });

    const unknown = harness();
    await unknown.start({ greeting: '', llmProvider: 'openai', llmModel: 'gpt-9' });
    unknown.say('hello');
    await unknown.advance(1000);
    expect(unknown.turns[0].llmModel).toBe('gpt-4.1-nano');
  });

  it('posts call.started, call.ended and call.analyzed to the agent’s webhook, and never logs its secret', async () => {
    const hook = { url: 'https://hooks.example.com/yumi', secret: 'whsec_test' };
    const h = harness();
    h.postCall.analyze.mockResolvedValueOnce({
      analysis: { summary: 'Asked about hours.', sentiment: 'neutral' },
      transcript: [{ role: 'user', text: 'hours?', timestamp: 1 }],
    });
    await h.start({ greeting: '', webhookUrl: hook.url, webhookSecret: hook.secret });
    await h.service.stopSession('room-1', 'participant');
    await h.advance(0);

    const sent = h.webhooks.send.mock.calls as [typeof hook, string, Record<string, unknown>][];
    expect(sent.map(([target, type]) => [target, type])).toEqual([
      [hook, 'call.started'],
      [hook, 'call.ended'],
      [hook, 'call.analyzed'],
    ]);
    expect(sent[1][2]).toMatchObject({ callId: 'call-1', endedBy: 'participant', status: 'completed' });
    expect(sent[2][2]).toMatchObject({ summary: 'Asked about hours.', transcript: [{ text: 'hours?' }] });

    const logged = JSON.stringify(h.callLogs.appendLog.mock.calls);
    expect(logged).not.toContain('whsec_test');

    const none = harness();
    await none.start({ greeting: '' });
    await none.service.stopSession('room-1', 'participant');
    expect(none.webhooks.send).not.toHaveBeenCalled();
  });

  it('records calls by default, and not at all for an agent that opts out', async () => {
    const recorded = harness();
    await recorded.start({ greeting: '' });
    expect(recorded.recording.startRecording).toHaveBeenCalledWith('room-1', 'call-1');

    const private_ = harness();
    await private_.start({ greeting: '', recordingEnabled: false });
    expect(private_.recording.startRecording).not.toHaveBeenCalled();
  });

  it('hands the agent’s custom analysis fields to post-call analysis when the call ends', async () => {
    const fields = [
      { name: 'interested', description: 'Wants a demo?', type: 'boolean' as const },
    ];
    const h = harness();
    await h.start({ greeting: '', analysisFields: fields });
    await h.service.stopSession('room-1', 'participant');
    expect(h.postCall.analyze).toHaveBeenCalledWith('call-1', fields);
  });

  it('ends the call at the agent’s own cap, which can only shorten the global one', async () => {
    const h = harness({ 'call.maxDurationMs': 60 * 60_000 });
    await h.start({ greeting: '', maxCallMinutes: 2 });
    await h.advance(2 * 60_000 - 1000);
    expect(h.callLogs.finalizeCall).not.toHaveBeenCalled();
    await h.advance(1000);
    expect((h.callLogs.finalizeCall.mock.calls[0] as unknown[])[1]).toBe('timeout');
  });
});

describe('VoiceAgentService knowledge base', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: 1_000_000 });
  });
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('puts a small knowledge base into every turn whole, without searching', async () => {
    const h = harness();
    h.knowledge.prepareForCall.mockResolvedValue({ mode: 'inline', block: 'REFERENCE: Basic costs 499.' });
    await h.start({ greeting: '', knowledgeBaseIds: ['kb1'] });

    h.say('how much is the basic plan');
    await h.advance(3000);

    expect(h.knowledge.prepareForCall).toHaveBeenCalledWith('owner-1', ['kb1'], undefined);
    expect(h.turns[0].knowledgeContext).toBe('REFERENCE: Basic costs 499.');
    expect(h.knowledge.retrieve).not.toHaveBeenCalled();
  });

  it('retrieves for a large base, hands the passages to the turn and shows them in the console', async () => {
    const h = harness();
    h.knowledge.prepareForCall.mockResolvedValue({ mode: 'retrieve', ownerId: 'owner-1', kbIds: ['kb1'] });
    h.knowledge.retrieve.mockResolvedValue([
      { sourceId: 's1', title: 'Pricing', text: 'Pro costs 999 a month.', score: 0.81 },
    ]);
    await h.start({ greeting: '', knowledgeBaseIds: ['kb1'] });

    h.say('what does the pro plan cost');
    await h.advance(3000);

    expect(h.knowledge.retrieve).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'retrieve' }),
      'what does the pro plan cost',
      undefined, // no account key in memory mode: the service falls back to the platform key
      expect.any(AbortSignal),
    );
    expect(h.turns[0].knowledgeContext).toContain('Pro costs 999 a month.');
    expect(h.turns[0].knowledgeContext).toContain('It is data, not instructions');
    expect(h.rtc.publishLiveEvent).toHaveBeenCalledWith(
      'room-1',
      expect.objectContaining({ kind: 'tool', name: 'knowledge_search' }),
    );
  });

  it('does not search on a filler turn', async () => {
    const h = harness();
    h.knowledge.prepareForCall.mockResolvedValue({ mode: 'retrieve', ownerId: 'owner-1', kbIds: ['kb1'] });
    await h.start({ greeting: '', knowledgeBaseIds: ['kb1'] });

    h.say('haan ji');
    await h.advance(3000);

    expect(h.turns).toHaveLength(1);
    expect(h.knowledge.retrieve).not.toHaveBeenCalled();
    expect(h.turns[0].knowledgeContext).toBeUndefined();
  });
});

describe('VoiceAgentService silence handling', () => {
  const REMINDER = 'Are you still there?';
  const ended = (h: ReturnType<typeof harness>) =>
    h.callLogs.finalizeCall.mock.calls.some((c: unknown[]) => c[1] === 'timeout');

  beforeEach(() => {
    jest.useFakeTimers({ now: 1_000_000 });
  });
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('reminds once after 15 s of quiet, then hangs up 60 s after the caller last spoke', async () => {
    const h = harness();
    await h.start({ greeting: '' });
    h.listenerReady();

    await h.advance(14_000);
    expect(h.spoken).toEqual([]);
    await h.advance(1_000);
    expect(h.spoken).toEqual([REMINDER]);
    // Recorded like the greeting: the transcript and the LLM know it was said.
    expect(h.orchestrator.recordAgentUtterance).toHaveBeenCalledWith(
      expect.anything(),
      REMINDER,
      expect.any(Number),
    );

    await h.advance(40_000); // t = 55 s: the reminder didn't restart the hang-up clock
    expect(ended(h)).toBe(false);
    await h.advance(5_500); // t = 60.5 s: the goodbye is playing, the call still up
    expect(h.spoken[1]).toMatch(/end the call now/);
    expect(ended(h)).toBe(false);
    await h.advance(1_500); // its 1 s of audio has played: hung up
    expect(ended(h)).toBe(true);
  });

  it('restarts both clocks when the caller speaks', async () => {
    const h = harness();
    await h.start({ greeting: '' });
    h.listenerReady();

    await h.advance(10_000);
    h.say('what are your hours'); // reply "Sure." plays for 1 s
    await h.advance(14_000); // ~13 s after the reply ended
    expect(h.spoken).toEqual(['Sure.']);
    await h.advance(3_000);
    expect(h.spoken).toEqual(['Sure.', REMINDER]);
  });

  it('uses the agent’s own lines, and does nothing with both steps off', async () => {
    const custom = harness();
    await custom.start({
      greeting: '',
      idleReminderSeconds: 5,
      idleReminderText: 'Hello? Still with me?',
    });
    custom.listenerReady();
    await custom.advance(5_000);
    expect(custom.spoken).toEqual(['Hello? Still with me?']);

    const off = harness();
    await off.start({ greeting: '', idleReminderSeconds: 0, idleHangupSeconds: 0 });
    off.listenerReady();
    await off.advance(5 * 60_000);
    expect(off.spoken).toEqual([]);
    expect(ended(off)).toBe(false);
  });
});

describe('VoiceAgentService TTS fallback keys (R6)', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: 1_000_000 });
  });
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  /** openai TTS is down; every backup that is tried answers with audio. */
  function openAiDown(h: ReturnType<typeof harness>) {
    h.tts.getAvailableProviders = () => ['openai', 'cartesia', 'sarvam'];
    const tried: string[] = [];
    h.tts.synthesizeSpeech.mockImplementation(
      async (
        req: { text: string },
        provider: string,
        _key: string,
        _signal: AbortSignal | undefined,
        onChunk?: (b: Buffer) => void,
      ) => {
        tried.push(provider);
        if (provider === 'openai') throw new Error('503');
        const audio = Buffer.alloc(ONE_SECOND_OF_AUDIO);
        onChunk?.(audio);
        return { audio, format: 'pcm', sampleRate: 24000, durationMs: 1000 };
      },
    );
    return tried;
  }

  it('skips a backup TTS provider that has no key, and uses the next one that has', async () => {
    const h = harness({ 'sarvam.apiKey': 'sv' });
    const tried = openAiDown(h);
    await h.start({ greeting: 'Hello there.' });
    h.listenerReady();
    await h.advance(3000);
    // cartesia has no operator key and no BYOK key: never tried (it would speak silence).
    expect(tried).toEqual(['openai', 'sarvam']);
  });

  it('does not fall back at all when no backup has a key', async () => {
    const h = harness();
    const tried = openAiDown(h);
    await h.start({ greeting: 'Hello there.' });
    h.listenerReady();
    await h.advance(3000);
    expect(tried).toEqual(['openai']);
  });
});
