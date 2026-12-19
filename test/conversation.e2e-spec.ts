import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { writeFileSync } from 'fs';
import request from 'supertest';
import { App } from 'supertest/types';
import type { SttEvent } from '../src/common/types/stt.types';
import { LivekitRtcService } from '../src/livekit/livekit-rtc.service';
import { LivekitService } from '../src/livekit/livekit.service';
import { SttService } from '../src/stt/stt.service';

/**
 * Scripted end-to-end conversation.
 *
 * Everything between the caller's words and the agent's audio is real: the
 * HTTP session route and validation, VoiceAgentService, turn detection, the
 * orchestrator (prompt builder, tool execution, response planner,
 * guardrails, conversation state), the OpenAI LLM adapter's SSE parsing, the
 * OpenAI TTS adapter, call logs and latency bookkeeping. Only the three
 * network edges are faked:
 *   - LiveKit (room + RTC): a recorder for audio, captions and live events
 *   - STT: the test emits Deepgram-shaped events directly
 *   - HTTP: global fetch answers api.openai.com from a script and throws for
 *     any other host, so this test can never reach a paid API.
 *
 * Real timers, so the numbers it reports are what the pipeline itself adds
 * on top of the injected provider delays (LLM_TTFT_MS, TTS_TTFB_MS).
 * With LATENCY_OUT set, the per-turn latency samples are written there as
 * JSON (scripts/metrics.mjs uses this for the baseline and the merge gate).
 */

const LLM_TTFT_MS = 120;
const TTS_TTFB_MS = 60;
/** Audio per synthesized sentence. Short, so the test stays fast. */
const AUDIO_MS = 200;
const LATENCY_TURNS = 8;

type LlmStep =
  { text: string } | { tool: string; args?: object } | { status: number };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean, what: string, timeoutMs = 5000) {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs)
      throw new Error(`Timed out waiting for: ${what}`);
    await sleep(10);
  }
}

jest.setTimeout(30_000);

describe('Scripted conversation (e2e)', () => {
  let app: INestApplication<App>;
  let fetchSpy: jest.SpyInstance;

  // -- what the fakes recorded --
  const spoken: string[] = [];
  const captions: Array<{ role: string; text: string; isFinal: boolean }> = [];
  const liveEvents: Array<Record<string, unknown>> = [];
  const llmRequests: Array<Record<string, any>> = [];
  const blockedHosts: string[] = [];
  const agentStates: string[] = [];
  let llmScript: LlmStep[] = [];
  let emitStt: ((e: SttEvent) => void) | undefined;
  let listenerReady: (() => void) | undefined;

  const say = (text: string) => {
    const at = () => Date.now();
    emitStt!({ type: 'speech_start', timestamp: at(), isFinal: false });
    emitStt!({
      type: 'interim',
      transcript: text,
      timestamp: at(),
      isFinal: false,
    });
    emitStt!({
      type: 'final',
      transcript: text,
      timestamp: at(),
      isFinal: true,
    });
    emitStt!({ type: 'speech_end', timestamp: at(), isFinal: false });
  };

  const finalAssistantCaptions = () =>
    captions
      .filter((c) => c.role === 'assistant' && c.isFinal)
      .map((c) => c.text);

  /** Caller speaks; resolves once the agent's reply has finished playing. */
  async function turn(text: string): Promise<string> {
    const before = finalAssistantCaptions().length;
    const statesBefore = agentStates.length;
    say(text);
    await until(
      () => finalAssistantCaptions().length > before,
      `reply to "${text}"`,
    );
    await untilListening(statesBefore, `reply to "${text}" finished playing`);
    return finalAssistantCaptions()[before];
  }

  function sse(step: LlmStep): Response {
    const enc = new TextEncoder();
    const frames: object[] = [];
    if ('text' in step) {
      for (const word of step.text.split(/(?<= )/)) {
        frames.push({
          model: 'gpt-test',
          choices: [{ delta: { content: word } }],
        });
      }
      frames.push({ choices: [{ delta: {}, finish_reason: 'stop' }] });
    } else if ('tool' in step) {
      frames.push({
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: `call_${llmRequests.length}`,
                  function: {
                    name: step.tool,
                    arguments: JSON.stringify(step.args ?? {}),
                  },
                },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      });
    }
    frames.push({
      usage: { prompt_tokens: 50, completion_tokens: 10 },
      choices: [],
    });
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        await sleep(LLM_TTFT_MS);
        for (const f of frames)
          controller.enqueue(enc.encode(`data: ${JSON.stringify(f)}\n\n`));
        controller.enqueue(enc.encode('data: [DONE]\n\n'));
        controller.close();
      },
    });
    return new Response(body, {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    });
  }

  async function fakeFetch(
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (url === 'https://api.openai.com/v1/chat/completions') {
      const body = JSON.parse(String(init?.body ?? '{}'));
      llmRequests.push(body);
      if (!body.stream) {
        // Post-call analysis and the guardrail classifier: one JSON answer.
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: '{"summary":"Test call.","sentiment":"neutral"}',
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      const step = llmScript.shift() ?? { text: 'Okay.' };
      if ('status' in step)
        return new Response('scripted failure', { status: step.status });
      return sse(step);
    }
    if (url === 'https://api.openai.com/v1/audio/speech') {
      spoken.push(JSON.parse(String(init?.body ?? '{}')).input);
      const pcm = new Uint8Array((24000 * 2 * AUDIO_MS) / 1000);
      const body = new ReadableStream<Uint8Array>({
        async start(controller) {
          await sleep(TTS_TTFB_MS);
          controller.enqueue(pcm);
          controller.close();
        },
      });
      return new Response(body, { status: 200 });
    }
    blockedHosts.push(url);
    throw new Error(`Network blocked in tests: ${url}`);
  }

  const fakeRtc = {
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
      async (
        _room: string,
        p: { role: string; text: string; isFinal: boolean },
      ) => {
        captions.push(p);
      },
    ),
    publishLiveEvent: jest.fn(
      async (_room: string, p: Record<string, unknown>) => {
        liveEvents.push(p);
      },
    ),
    setAgentState: jest.fn(async (_room: string, state: string) => {
      agentStates.push(state);
    }),
    enqueuePcm: jest.fn(async () => undefined),
    publishPcm: jest.fn(async () => 'completed'),
    stopPlayback: jest.fn(),
    clearQueue: jest.fn(),
    cancelAssistantCaption: jest.fn(),
    streamAssistantCaption: jest.fn(async () => undefined),
    disconnect: jest.fn(async () => undefined),
  };

  const fakeStt = {
    transcribeStream: jest.fn(() => ({
      onEvent: (cb: (e: SttEvent) => void) => {
        emitStt = cb;
      },
      onFatalError: () => undefined,
      writeAudio: () => undefined,
      end: async () => undefined,
    })),
    getAvailableProviders: () => ['deepgram'],
  };

  const fakeLivekit = {
    generateToken: async () => 'test-token',
    getLiveKitUrl: () => 'ws://livekit.test',
    getOrCreateRoom: async (name: string) => ({
      name,
      sid: 'RM_test',
      numParticipants: 0,
    }),
  };

  beforeAll(async () => {
    // Pinned before AppModule is imported (ConfigModule reads env then, and
    // would otherwise take the developer's .env values).
    Object.assign(process.env, {
      OPENAI_API_KEY: 'sk-test-not-real',
      DEEPGRAM_API_KEY: 'dg-test-not-real',
      DEFAULT_STT_PROVIDER: 'deepgram',
      DEFAULT_LLM_PROVIDER: 'openai',
      DEFAULT_TTS_PROVIDER: 'openai',
      LLM_FALLBACK_PROVIDER: '',
      BARGE_IN_ENABLED: 'false',
      NOISE_GATE_ENABLED: 'false',
      MAX_CALL_DURATION_MS: '0',
    });
    fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockImplementation(fakeFetch as typeof fetch);

    // require, not import: imports are hoisted above the env pinning.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { AppModule } =
      require('../src/app.module') as typeof import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(LivekitRtcService)
      .useValue(fakeRtc)
      .overrideProvider(SttService)
      .useValue(fakeStt)
      .overrideProvider(LivekitService)
      .useValue(fakeLivekit)
      .compile();

    app = moduleRef.createNestApplication();
    app.enableShutdownHooks();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    fetchSpy?.mockRestore();
  });

  /** Waits until the agent has spoken (after states[from]) and gone back to listening. */
  async function untilListening(from: number, what: string) {
    await until(() => {
      const recent = agentStates.slice(from);
      const spokeAt = recent.lastIndexOf('speaking');
      return spokeAt >= 0 && recent.slice(spokeAt).includes('listening');
    }, what);
  }

  async function startCall() {
    const before = spoken.length;
    const statesBefore = agentStates.length;
    const res = await request(app.getHttpServer())
      .post('/session/start')
      .send({
        agentConfig: {
          systemPrompt: 'You are a helpful test agent.',
          enabledTools: ['get_current_datetime'],
          disallowedTopics: ['cryptocurrency'],
        },
      })
      .expect(201);
    await until(() => !!listenerReady && !!emitStt, 'agent joined the room');
    listenerReady!();
    // Let any greeting play out before the caller speaks.
    await sleep(50);
    if (spoken.length > before)
      await untilListening(statesBefore, 'greeting finished');
    return res.body as { roomName: string; callId: string };
  }

  async function endCall(roomName: string) {
    await request(app.getHttpServer())
      .delete(`/session/${roomName}`)
      .expect((r) => {
        expect(r.status).toBeLessThan(300);
      });
  }

  it('holds a scripted conversation: plain reply, tool call, guardrail, hang-up', async () => {
    const { roomName, callId } = await startCall();
    expect(roomName).toMatch(/^voice-/);

    // 1. A two-sentence reply streams sentence by sentence to TTS.
    llmScript = [
      { text: 'I can answer questions. I can also tell you the time.' },
    ];
    let spokenBefore = spoken.length;
    const reply1 = await turn('What can you do?');
    expect(spoken.slice(spokenBefore)).toEqual([
      'I can answer questions.',
      'I can also tell you the time.',
    ]);
    expect(reply1).toContain('I can also tell you the time.');

    // 2. Tool round-trip: the model calls the tool, sees its result, answers.
    // (The reply mentions "currently" so ResponsePlanner keeps the model's
    // words; a reply that ignores the tool output is replaced by a formatted
    // version of it.)
    llmScript = [
      { tool: 'get_current_datetime' },
      { text: 'It is currently a fine day to talk.' },
    ];
    const requestsBefore = llmRequests.length;
    spokenBefore = spoken.length;
    const reply2 = await turn('What time is it?');
    expect(reply2).toContain('It is currently a fine day to talk.');
    expect(spoken.slice(spokenBefore)).toEqual([
      'It is currently a fine day to talk.',
    ]);
    const toolTurn = llmRequests.slice(requestsBefore).filter((r) => r.stream);
    expect(toolTurn).toHaveLength(2);
    expect(toolTurn[0].tools.map((t: any) => t.function.name)).toContain(
      'get_current_datetime',
    );
    const toolResult = toolTurn[1].messages.find((m: any) => m.role === 'tool');
    expect(toolResult).toBeDefined();
    // The model's history carries the previous turn's exchange.
    expect(JSON.stringify(toolTurn[1].messages)).toContain('What can you do?');

    // 3. A streamed sentence on a disallowed topic never reaches TTS.
    llmScript = [
      { text: 'Sure. Let me tell you about cryptocurrency prices today.' },
    ];
    spokenBefore = spoken.length;
    await turn('Any investment tips?');
    const said = spoken.slice(spokenBefore).join(' ');
    expect(said).not.toMatch(/cryptocurrency/i);

    // 4. Hang up: the call record is finalized with transcript and latency.
    await endCall(roomName);
    const call = await request(app.getHttpServer())
      .get(`/call-logs/${callId}`)
      .expect(200);
    expect(call.body.status).not.toBe('in_progress');
    expect(call.body.turnCount).toBeGreaterThanOrEqual(3);
    expect(call.body.latencyMetrics.p50ResponseLatencyMs).toBeGreaterThan(0);

    const transcript = await request(app.getHttpServer())
      .get(`/call-logs/${callId}/transcript`)
      .expect(200);
    const text = JSON.stringify(transcript.body);
    expect(text).toContain('What can you do?');
    expect(text).toContain('It is currently a fine day to talk.');

    expect(blockedHosts).toEqual([]);
  });

  it('measures per-turn response latency over a call', async () => {
    const { roomName } = await startCall();
    const first = liveEvents.length;
    for (let i = 0; i < LATENCY_TURNS; i += 1) {
      llmScript = [{ text: `Answer number ${i + 1}.` }];
      await turn(`Question number ${i + 1}?`);
    }
    await endCall(roomName);

    const samples = liveEvents
      .slice(first)
      .filter((e) => e.kind === 'latency')
      .map((e) => ({
        totalMs: e.totalResponseLatencyMs as number,
        sttMs: e.sttLatencyMs as number,
        llmMs: e.llmLatencyMs as number,
        ttsMs: e.ttsLatencyMs as number,
      }));
    expect(samples).toHaveLength(LATENCY_TURNS);

    const totals = samples.map((s) => s.totalMs).sort((a, b) => a - b);
    const pct = (p: number) =>
      totals[Math.min(totals.length - 1, Math.ceil(p * totals.length) - 1)];
    const result = {
      injected: { llmTtftMs: LLM_TTFT_MS, ttsTtfbMs: TTS_TTFB_MS },
      p50Ms: pct(0.5),
      p95Ms: pct(0.95),
      samples,
    };
    if (process.env.LATENCY_OUT)
      writeFileSync(process.env.LATENCY_OUT, JSON.stringify(result, null, 2));

    // Floor: the injected provider delays. Ceiling: a gross regression guard
    // (the fine-grained +5% gate lives in scripts/metrics.mjs).
    expect(result.p50Ms).toBeGreaterThanOrEqual(LLM_TTFT_MS + TTS_TTFB_MS);
    expect(result.p95Ms).toBeLessThan(LLM_TTFT_MS + TTS_TTFB_MS + 1000);
    expect(blockedHosts).toEqual([]);
  });
});
