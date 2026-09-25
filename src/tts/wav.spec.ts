import { pcm16ToWav } from './wav';

describe('pcm16ToWav', () => {
  it('writes a RIFF/WAVE header with the right sizes and rate', () => {
    const pcm = Buffer.alloc(480); // 10ms at 24kHz, 16-bit mono
    const wav = pcm16ToWav(pcm, 24000);
    expect(wav.length).toBe(44 + 480);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.readUInt32LE(4)).toBe(36 + 480);
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
    expect(wav.readUInt16LE(22)).toBe(1); // mono
    expect(wav.readUInt32LE(24)).toBe(24000);
    expect(wav.readUInt32LE(28)).toBe(48000); // byte rate
    expect(wav.readUInt32LE(40)).toBe(480);
  });
});
