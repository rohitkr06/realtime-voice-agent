// Pins the playback invariants from CLAUDE.md: every queue clear also
// truncates the recording, and enqueuePcm only records what was queued.
// @livekit/rtc-node is replaced by a minimal fake (the unit-config stub
// throws on construction, by design); connections are injected directly.
jest.mock('@livekit/rtc-node', () => ({
  AudioFrame: class {
    constructor(
      public data: Int16Array,
      public sampleRate: number,
      public channels: number,
      public samplesPerChannel: number,
    ) {}
  },
  AudioResampler: class {},
  AudioSource: class {},
  AudioStream: class {},
  LocalAudioTrack: class {},
  LocalTrackPublication: class {},
  RemoteAudioTrack: class {},
  RemoteParticipant: class {},
  RemoteTrack: class {},
  Room: class {},
  RoomEvent: {},
  TrackKind: {},
  TrackPublishOptions: class {},
  TrackSource: {},
}));

import { LivekitRtcService } from './livekit-rtc.service';

const ROOM = 'room-1';

function makeHarness(opts: { captureFails?: boolean } = {}) {
  const order: string[] = [];
  const recording = {
    appendAgentAudio: jest.fn((_r: string, b: Buffer) =>
      order.push(`record:${b.length}`),
    ),
    appendUserAudio: jest.fn(),
    clearAgentAudio: jest.fn(() => order.push('recording.clear')),
  };
  const audioSource = {
    captureFrame: jest.fn(() => {
      if (opts.captureFails) return Promise.reject(new Error('queue full'));
      order.push('capture');
      return Promise.resolve();
    }),
    clearQueue: jest.fn(() => order.push('source.clear')),
    waitForPlayout: jest.fn(() => Promise.resolve()),
  };
  const service = new LivekitRtcService({} as never, recording as never);
  const connection = {
    room: { isConnected: true },
    audioSource,
    abortController: new AbortController(),
    playbackAbort: null as AbortController | null,
    activeTrackReaders: new Set<string>(),
    publishChain: Promise.resolve(),
  };
  (service as unknown as { connections: Map<string, unknown> }).connections.set(
    ROOM,
    connection,
  );
  return { service, recording, audioSource, connection, order };
}

// 24 kHz mono 16-bit: 480 samples = one 20 ms frame = 960 bytes.
const pcm = (samples: number) => {
  const buf = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) buf.writeInt16LE(1000, i * 2);
  return buf;
};

describe('LivekitRtcService playback invariants', () => {
  it('stopPlayback clears the recording together with the source queue', () => {
    const h = makeHarness();
    h.service.stopPlayback(ROOM);
    expect(h.recording.clearAgentAudio).toHaveBeenCalledWith(ROOM);
    expect(h.audioSource.clearQueue).toHaveBeenCalledTimes(1);
    expect(h.order).toEqual(['recording.clear', 'source.clear']);
  });

  it('stopPlayback aborts the in-flight publish', () => {
    const h = makeHarness();
    h.connection.playbackAbort = new AbortController();
    h.service.stopPlayback(ROOM);
    expect(h.connection.playbackAbort.signal.aborted).toBe(true);
  });

  it('stopPlayback on an unknown room does nothing', () => {
    const h = makeHarness();
    h.service.stopPlayback('nope');
    expect(h.recording.clearAgentAudio).not.toHaveBeenCalled();
    expect(h.audioSource.clearQueue).not.toHaveBeenCalled();
  });

  it('stopPlayback survives a failing source clear (does not throw)', () => {
    const h = makeHarness();
    h.audioSource.clearQueue.mockImplementation(() => {
      throw new Error('native gone');
    });
    expect(() => h.service.stopPlayback(ROOM)).not.toThrow();
    expect(h.recording.clearAgentAudio).toHaveBeenCalled();
  });

  it('enqueuePcm queues the frame, then records exactly those bytes', async () => {
    const h = makeHarness();
    await h.service.enqueuePcm(ROOM, pcm(480), 24000);
    expect(h.order).toEqual(['capture', 'record:960']);
    expect(h.audioSource.clearQueue).not.toHaveBeenCalled();
    expect(h.audioSource.waitForPlayout).not.toHaveBeenCalled();
  });

  it('enqueuePcm does not record audio that failed to queue', async () => {
    const h = makeHarness({ captureFails: true });
    await expect(
      h.service.enqueuePcm(ROOM, pcm(480), 24000),
    ).resolves.toBeUndefined();
    expect(h.recording.appendAgentAudio).not.toHaveBeenCalled();
  });

  it('enqueuePcm ignores empty audio and unknown rooms', async () => {
    const h = makeHarness();
    await h.service.enqueuePcm(ROOM, Buffer.alloc(0), 24000);
    await h.service.enqueuePcm('nope', pcm(480), 24000);
    expect(h.audioSource.captureFrame).not.toHaveBeenCalled();
    expect(h.recording.appendAgentAudio).not.toHaveBeenCalled();
  });

  it('a barge-in after enqueue truncates what was recorded', async () => {
    const h = makeHarness();
    await h.service.enqueuePcm(ROOM, pcm(480), 24000);
    await h.service.enqueuePcm(ROOM, pcm(480), 24000);
    h.service.stopPlayback(ROOM);
    expect(h.order.slice(-2)).toEqual(['recording.clear', 'source.clear']);
    expect(h.recording.clearAgentAudio).toHaveBeenCalledTimes(1);
  });

  it('publishPcm records each frame, waits for playout and reports completed', async () => {
    const h = makeHarness();
    const result = await h.service.publishPcm(ROOM, pcm(960), 24000);
    expect(result).toBe('completed');
    expect(h.audioSource.captureFrame).toHaveBeenCalledTimes(2);
    expect(h.recording.appendAgentAudio).toHaveBeenCalledTimes(2);
    expect(h.audioSource.waitForPlayout).toHaveBeenCalledTimes(1);
  });

  it('publishPcm interrupted mid-stream clears queue and recording and reports interrupted', async () => {
    const h = makeHarness();
    let calls = 0;
    h.audioSource.captureFrame.mockImplementation(() => {
      calls += 1;
      if (calls === 1) h.service.stopPlayback(ROOM); // barge-in during frame 1
      return Promise.resolve();
    });
    const result = await h.service.publishPcm(ROOM, pcm(2400), 24000);
    expect(result).toBe('interrupted');
    expect(calls).toBeLessThan(5);
    expect(h.audioSource.waitForPlayout).not.toHaveBeenCalled();
    // initial clear + stopPlayback + post-abort clear: recording and source stay paired
    expect(h.recording.clearAgentAudio.mock.calls.length).toBe(
      h.audioSource.clearQueue.mock.calls.length,
    );
  });

  it('a new publishPcm supersedes the previous one and clears the queue', async () => {
    const h = makeHarness();
    const first = new AbortController();
    h.connection.playbackAbort = first;
    await h.service.publishPcm(ROOM, pcm(480), 24000);
    expect(first.signal.aborted).toBe(true);
    expect(h.recording.clearAgentAudio.mock.calls.length).toBe(
      h.audioSource.clearQueue.mock.calls.length,
    );
    expect(h.recording.clearAgentAudio).toHaveBeenCalled();
  });
});
