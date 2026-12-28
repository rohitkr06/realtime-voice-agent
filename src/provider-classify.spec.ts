import { execFileSync } from 'child_process';
import * as path from 'path';

// scripts/*.mjs is plain ESM outside jest's CJS pipeline, so the canned cases run through a
// real node process that imports the classifier and prints its verdicts.
const classifier = path.resolve(__dirname, '../scripts/provider-classify.mjs');

function classify(cases: unknown[]): string[] {
  const code = `import(${JSON.stringify('file://' + classifier)}).then(m => console.log(JSON.stringify(${JSON.stringify(
    cases,
  )}.map(c => m.classifyProviderResponse(c)))))`;
  const raw = execFileSync(process.execPath, ['-e', code], {
    encoding: 'utf8',
  });
  return JSON.parse(raw) as string[];
}

describe('classifyProviderResponse (scripts/provider-classify.mjs)', () => {
  it('classifies canned provider responses', () => {
    const out = classify([
      { status: 200, body: '' },
      { hasKey: false },
      { status: 429, body: '{"error":{"code":"insufficient_quota"}}' }, // OpenAI
      {
        status: 400,
        body: '{"error":{"message":"Your credit balance is too low"}}',
      }, // Anthropic
      { status: 401, body: '{"detail":{"status":"quota_exceeded"}}' }, // ElevenLabs
      { status: 402, body: 'INSUFFICIENT_CREDITS' }, // Deepgram
      { status: 402, body: '' }, // OpenRouter / Cartesia
      { status: 429, body: 'rate limit reached, retry later' }, // plain rate limit
      { status: 401, body: 'invalid api key' },
      { status: 503, body: 'billing service degraded' }, // outage, not credit
      { body: '' }, // network failure
    ]);
    expect(out).toEqual([
      'ok',
      'no-key',
      'out-of-credit',
      'out-of-credit',
      'out-of-credit',
      'out-of-credit',
      'out-of-credit',
      'error',
      'error',
      'error',
      'error',
    ]);
  });
});
