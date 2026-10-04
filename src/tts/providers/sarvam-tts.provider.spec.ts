import { buildSarvamBody, SarvamTtsProvider, sarvamLanguageCode } from './sarvam-tts.provider';

describe('Sarvam TTS', () => {
  it('maps agent languages to Sarvam codes', () => {
    expect(sarvamLanguageCode('hi')).toBe('hi-IN');
    expect(sarvamLanguageCode('hinglish')).toBe('hi-IN');
    expect(sarvamLanguageCode('or')).toBe('od-IN');
    expect(sarvamLanguageCode('ta')).toBe('ta-IN');
    expect(sarvamLanguageCode('fr')).toBe('en-IN'); // not spoken: English
    expect(sarvamLanguageCode(undefined)).toBe('en-IN');
  });

  it('asks for 24 kHz linear16 with a lowercase speaker and pace in range', () => {
    expect(
      buildSarvamBody({
        text: 'नमस्ते',
        voiceId: 'Priya',
        language: 'hi',
        speed: 3,
        options: { temperature: 0.4 },
      }),
    ).toEqual({
      text: 'नमस्ते',
      target_language_code: 'hi-IN',
      speaker: 'priya',
      model: 'bulbul:v3',
      speech_sample_rate: 24000,
      output_audio_codec: 'linear16',
      pace: 2,
      temperature: 0.4,
    });
  });

  it('streams the PCM body to onChunk and reports its duration', async () => {
    const originalFetch = global.fetch;
    const pcm = new Uint8Array(48000); // 1 s of 24 kHz s16le
    const fetchMock = jest.fn(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              c.enqueue(pcm.subarray(0, 24000));
              c.enqueue(pcm.subarray(24000));
              c.close();
            },
          }),
          { status: 200 },
        ),
    );
    global.fetch = fetchMock as any;
    try {
      const chunks: Buffer[] = [];
      const result = await new SarvamTtsProvider({ get: () => undefined } as any).synthesizeSpeech(
        { text: 'Hello' },
        'sk_test',
        undefined,
        (c) => chunks.push(c),
      );
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe('https://api.sarvam.ai/text-to-speech/stream');
      expect((init.headers as Record<string, string>)['api-subscription-key']).toBe('sk_test');
      expect(chunks.length).toBeGreaterThan(0);
      expect(result).toMatchObject({ format: 'pcm', sampleRate: 24000, durationMs: 1000 });
    } finally {
      global.fetch = originalFetch;
    }
  });
});
