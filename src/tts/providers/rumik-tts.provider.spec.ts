import { ConfigService } from '@nestjs/config';
import { buildRumikBody, RumikTtsProvider } from './rumik-tts.provider';
import { reconcileVoiceConfig } from '../voice-catalog';

describe('buildRumikBody', () => {
  it('muga: prefixes the configured tone tag and always asks for raw pcm', () => {
    expect(
      buildRumikBody({
        text: 'namaste!',
        model: 'muga',
        voiceId: 'siya',
        options: { tone: 'happy' },
      }),
    ).toEqual({
      model: 'muga',
      audio_format: 'pcm',
      speaker: 'siya',
      text: '[happy] namaste!',
    });
  });

  it('muga: keeps a tone tag the text already carries', () => {
    const body = buildRumikBody({
      text: '[excited] we did it!',
      model: 'muga',
      options: { tone: 'sad' },
    });
    expect(body.text).toBe('[excited] we did it!');
  });

  it('muga: defaults to [neutral] when no tone is configured', () => {
    expect(buildRumikBody({ text: 'hi', model: 'muga' }).text).toBe(
      '[neutral] hi',
    );
  });

  it('mulberry: always sends a description, falling back to the catalog default', () => {
    const body = buildRumikBody({ text: 'hello', model: 'mulberry' });
    expect(body.description).toMatch(/voice/);
    expect(
      buildRumikBody({
        text: 'hello',
        model: 'mulberry',
        options: { description: 'a deep male voice' },
      }).description,
    ).toBe('a deep male voice');
  });

  it('mulberry-1.6: composes "style, pace" and sends no language field', () => {
    const body = buildRumikBody({
      text: 'வணக்கம்',
      model: 'mulberry-1.6',
      language: 'ta',
      options: { style: 'happy', pace: 'fast' },
    });
    expect(body.description).toBe('happy, fast pace');
    expect(body).not.toHaveProperty('language');
    expect(
      buildRumikBody({ text: 'x', model: 'mulberry-1.6' }).description,
    ).toBe('professional, steady pace');
  });

  it('caps text at the 2000-character request limit', () => {
    const body = buildRumikBody({ text: 'a'.repeat(2500), model: 'mulberry' });
    expect(String(body.text)).toHaveLength(2000);
  });
});

describe('RumikTtsProvider', () => {
  it('returns silent 24 kHz audio instead of calling out when no key is configured', async () => {
    const provider = new RumikTtsProvider(new ConfigService({}));
    const result = await provider.synthesizeSpeech({ text: 'hello' });
    expect(result.sampleRate).toBe(24000);
    expect(result.audio.length).toBeGreaterThan(0);
  });
});

describe('Rumik in the voice catalog', () => {
  it('defaults to Mulberry 1.5 with a preset speaker', () => {
    const { voice } = reconcileVoiceConfig({ provider: 'rumik' });
    expect(voice.model).toBe('mulberry');
    expect(voice.voiceId).toBe('ira');
  });

  it('accepts a free-text description and trims it', () => {
    const { voice } = reconcileVoiceConfig({
      provider: 'rumik',
      options: { description: '  a calm hindi voice  ' },
    });
    expect(voice.options?.description).toBe('a calm hindi voice');
  });

  it('rejects an unknown tone', () => {
    const { voice, notes } = reconcileVoiceConfig({
      provider: 'rumik',
      options: { tone: 'sarcastic' },
    });
    expect(voice.options?.tone).toBeUndefined();
    expect(notes.join(' ')).toMatch(/not a valid Rumik Tone/);
  });

  it('only offers Mulberry 1.6 speakers on that model', () => {
    const { voice, notes } = reconcileVoiceConfig({
      provider: 'rumik',
      model: 'mulberry-1.6',
      voiceId: 'lucas',
    });
    expect(voice.voiceId).toBe('ira');
    expect(notes.length).toBeGreaterThan(0);
  });
});
