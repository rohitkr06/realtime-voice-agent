import { Injectable, Logger } from '@nestjs/common';
import { existsSync, mkdirSync } from 'fs';
import { writeFile } from 'fs/promises';
import { join } from 'path';

/** Sample rates that match the constants in livekit-rtc.service.ts */
const AGENT_RATE = 24_000;
const USER_RATE = 16_000;
const OUTPUT_RATE = 16_000;

/**
 * A caller-audio gap longer than this (mute, network drop, reconnect) is kept
 * as silence instead of being closed up. Shorter ones are delivery jitter.
 */
const USER_GAP_TOLERANCE_MS = 200;

/** PCM placed on a track timeline, `at` in samples of that track's rate. */
interface Placed {
  at: number;
  samples: Int16Array;
}

/**
 * Both tracks are timelines anchored at recording start, so they line up by
 * construction.
 *
 * The agent track models LiveKit's playback queue rather than the moment
 * audio was handed to it. TTS fills the queue much faster than real time, so
 * a whole reply is queued within a second or two; recording at capture time
 * placed audio early (overlapping earlier sentences) and kept audio a
 * barge-in threw away (overlapping the caller). Here each chunk plays after
 * whatever is already queued, and a queue clear cuts everything not yet
 * played — so the recording holds exactly what the caller heard.
 */
export interface RecordingSession {
  callId: string;
  startMs: number;
  user: Placed[];
  /** End of the caller's audio so far, in USER_RATE samples. */
  userHead: number;
  agent: Placed[];
  /** End of the agent's queued audio, in AGENT_RATE samples. */
  agentHead: number;
}

function msToSamples(ms: number, rate: number): number {
  return Math.max(0, Math.round((ms * rate) / 1000));
}

@Injectable()
export class RecordingService {
  private readonly logger = new Logger(RecordingService.name);
  private readonly sessions = new Map<string, RecordingSession>();
  readonly recordingsDir: string;

  constructor() {
    this.recordingsDir = join(process.cwd(), 'recordings');
    if (!existsSync(this.recordingsDir)) {
      mkdirSync(this.recordingsDir, { recursive: true });
    }
  }

  startRecording(roomName: string, callId: string, nowMs = Date.now()): void {
    if (this.sessions.has(roomName)) return;
    this.sessions.set(roomName, {
      callId,
      startMs: nowMs,
      user: [],
      userHead: 0,
      agent: [],
      agentHead: 0,
    });
    this.logger.log(`Recording started: room=${roomName} call=${callId}`);
  }

  /**
   * Caller audio (Int16 LE PCM, 16 kHz mono), delivered in real time: a chunk
   * *ends* at arrival. Chunks are laid end to end, except that a real gap
   * re-anchors to the arrival time — which also places the first chunk where
   * the caller actually joined, not at time zero.
   */
  appendUserAudio(roomName: string, pcm: Buffer, nowMs = Date.now()): void {
    const session = this.sessions.get(roomName);
    if (!session) return;
    const samples = toInt16Array(pcm);
    const arrivalStart =
      msToSamples(nowMs - session.startMs, USER_RATE) - samples.length;
    if (
      arrivalStart - session.userHead >
      msToSamples(USER_GAP_TOLERANCE_MS, USER_RATE)
    ) {
      session.userHead = arrivalStart;
    }
    session.user.push({ at: session.userHead, samples });
    session.userHead += samples.length;
  }

  /**
   * Agent audio (Int16 LE PCM, 24 kHz mono) as it enters LiveKit's playback
   * queue. It plays after whatever is already queued, or now if the queue has
   * drained.
   */
  appendAgentAudio(roomName: string, pcm: Buffer, nowMs = Date.now()): void {
    const session = this.sessions.get(roomName);
    if (!session) return;
    const samples = toInt16Array(pcm);
    const at = Math.max(
      session.agentHead,
      msToSamples(nowMs - session.startMs, AGENT_RATE),
    );
    session.agent.push({ at, samples });
    session.agentHead = at + samples.length;
  }

  /**
   * The playback queue was cleared (barge-in, superseded reply, hang-up):
   * everything queued but not yet played at `nowMs` was never heard, so it
   * leaves the recording too.
   */
  clearAgentAudio(roomName: string, nowMs = Date.now()): void {
    const session = this.sessions.get(roomName);
    if (session) truncateAgent(session, nowMs);
  }

  /**
   * Finalise the recording: resample, mix, write WAV to disk.
   * Returns the backend URL path if a file was written, null if no audio.
   */
  async stopRecording(
    roomName: string,
    nowMs = Date.now(),
  ): Promise<string | null> {
    const session = this.sessions.get(roomName);
    if (!session) return null;
    this.sessions.delete(roomName);

    const mixed = mixSession(session, nowMs);
    const { callId } = session;
    if (!mixed) {
      this.logger.log(`No audio captured for call: ${callId}`);
      return null;
    }

    const wav = encodeWav(mixed, OUTPUT_RATE);
    const filePath = join(this.recordingsDir, `${callId}.wav`);
    await writeFile(filePath, wav);

    const sizeKb = (wav.length / 1024).toFixed(1);
    const durationSec = (mixed.length / OUTPUT_RATE).toFixed(1);
    this.logger.log(
      `Recording saved: ${filePath} (${durationSec}s, ${sizeKb} KB)`,
    );

    return `/call-logs/${callId}/recording`;
  }

  getRecordingPath(callId: string): string | null {
    const p = join(this.recordingsDir, `${callId}.wav`);
    return existsSync(p) ? p : null;
  }
}

// ─── Audio helpers ────────────────────────────────────────────────────────────

/** Drop agent audio scheduled at or after `nowMs`; cut the chunk playing then. */
function truncateAgent(session: RecordingSession, nowMs: number): void {
  const cut = msToSamples(nowMs - session.startMs, AGENT_RATE);
  if (session.agentHead <= cut) return; // Queue already drained — nothing unheard.
  session.agent = session.agent
    .filter((p) => p.at < cut)
    .map((p) =>
      p.at + p.samples.length > cut
        ? { at: p.at, samples: p.samples.subarray(0, cut - p.at) }
        : p,
    );
  session.agentHead = cut;
}

/** Lay placed chunks onto one zeroed track of `length` samples. */
function renderTrack(placed: Placed[], length: number): Int16Array {
  const track = new Int16Array(length);
  for (const { at, samples } of placed) {
    const writeLen = Math.min(samples.length, length - at);
    if (writeLen > 0) track.set(samples.subarray(0, writeLen), at);
  }
  return track;
}

/**
 * Mix the call to one mono track at OUTPUT_RATE, as heard up to `nowMs`.
 * Null when nothing was captured. Exported for tests.
 */
export function mixSession(
  session: RecordingSession,
  nowMs: number,
): Int16Array | null {
  // Queued-but-unplayed agent audio when the call ended was never heard.
  truncateAgent(session, nowMs);
  if (session.user.length === 0 && session.agent.length === 0) return null;

  const user = renderTrack(session.user, session.userHead);
  const agent = resample(
    renderTrack(session.agent, session.agentHead),
    AGENT_RATE,
    OUTPUT_RATE,
  );
  return mix(user, agent);
}

function toInt16Array(buf: Buffer): Int16Array {
  const count = Math.floor(buf.byteLength / 2);
  const arr = new Int16Array(count);
  for (let i = 0; i < count; i++) {
    arr[i] = buf.readInt16LE(i * 2);
  }
  return arr;
}

/** Linear interpolation resampler (good enough for speech playback). */
function resample(
  input: Int16Array,
  fromRate: number,
  toRate: number,
): Int16Array {
  if (fromRate === toRate || input.length === 0) return input;
  const ratio = fromRate / toRate;
  const outputLength = Math.floor(input.length / ratio);
  const output = new Int16Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const srcPos = i * ratio;
    const lo = Math.floor(srcPos);
    const frac = srcPos - lo;
    const s0 = input[lo] ?? 0;
    const s1 = input[Math.min(lo + 1, input.length - 1)] ?? 0;
    output[i] = Math.round(s0 + frac * (s1 - s0));
  }
  return output;
}

/**
 * Sum-mix two mono tracks with clipping, padding the shorter with silence.
 * Summing (not averaging) keeps each speaker at full level: they rarely talk
 * at once, and averaging halved everyone's volume all the time.
 */
function mix(a: Int16Array, b: Int16Array): Int16Array {
  const len = Math.max(a.length, b.length);
  const out = new Int16Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = Math.max(-32768, Math.min(32767, (a[i] ?? 0) + (b[i] ?? 0)));
  }
  return out;
}

/** Write a minimal 44-byte PCM WAV header followed by the sample data. */
function encodeWav(samples: Int16Array, sampleRate: number): Buffer {
  const dataBytes = samples.length * 2;
  const buf = Buffer.alloc(44 + dataBytes);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);

  for (let i = 0; i < samples.length; i++) {
    buf.writeInt16LE(samples[i] ?? 0, 44 + i * 2);
  }
  return buf;
}
