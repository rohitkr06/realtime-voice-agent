// Daily real-provider smoke check (B17). One tiny request per provider whose key is in the
// environment; no key => "skipped: no key" and NO network call. Not part of jest or the gate.
//
//   node scripts/provider-smoke.mjs
//
// Exit: 0 all ok/skipped, 2 any provider OUT OF CREDIT, 1 other failures (1 only if none out
// of credit). Output is one line per provider and never contains a key or a header.
import { classifyProviderResponse } from './provider-classify.mjs';

const TIMEOUT_MS = 20_000;

/** ~1 s of 16 kHz mono 16-bit PCM silence in a WAV container (generated, nothing committed). */
function tinyWav() {
  const rate = 16000;
  const data = Buffer.alloc(rate * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

const json = (obj) => JSON.stringify(obj);
const chat = (url, key, model, extra = {}) => ({
  url,
  headers: {
    authorization: `Bearer ${key}`,
    'content-type': 'application/json',
  },
  body: json({
    model,
    messages: [{ role: 'user', content: 'Say hi.' }],
    max_tokens: 16,
    ...extra,
  }),
});

// Models/endpoints mirror src/{stt,llm,tts}/providers/* and src/tts/voice-catalog.ts.
const PROVIDERS = [
  [
    'deepgram',
    'DEEPGRAM_API_KEY',
    (k) => ({
      url: 'https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true',
      headers: { authorization: `Token ${k}`, 'content-type': 'audio/wav' },
      body: tinyWav(),
    }),
  ],
  [
    'openai',
    'OPENAI_API_KEY',
    (k) =>
      chat('https://api.openai.com/v1/chat/completions', k, 'gpt-4.1-nano'),
  ],
  [
    'anthropic',
    'ANTHROPIC_API_KEY',
    (k) => ({
      url: 'https://api.anthropic.com/v1/messages',
      headers: {
        'x-api-key': k,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: json({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 16,
        messages: [{ role: 'user', content: 'Say hi.' }],
      }),
    }),
  ],
  [
    'groq',
    'GROQ_API_KEY',
    (k) =>
      chat(
        'https://api.groq.com/openai/v1/chat/completions',
        k,
        'openai/gpt-oss-20b',
      ),
  ],
  [
    'openrouter',
    'OPENROUTER_API_KEY',
    (k) =>
      chat(
        'https://openrouter.ai/api/v1/chat/completions',
        k,
        process.env.OPENROUTER_MODEL ||
          'nvidia/nemotron-3-ultra-550b-a55b:free',
      ),
  ],
  [
    'elevenlabs',
    'ELEVENLABS_API_KEY',
    (k) => ({
      url: 'https://api.elevenlabs.io/v1/text-to-speech/21m00Tcm4TlvDq8ikWAM/stream?output_format=pcm_16000',
      headers: { 'xi-api-key': k, 'content-type': 'application/json' },
      body: json({ text: 'Hello there.', model_id: 'eleven_turbo_v2' }),
    }),
  ],
  [
    'cartesia',
    'CARTESIA_API_KEY',
    (k) => ({
      url: 'https://api.cartesia.ai/tts/bytes',
      headers: {
        'x-api-key': k,
        'cartesia-version': '2026-08-14',
        'content-type': 'application/json',
      },
      body: json({
        model_id: 'sonic-3.6',
        transcript: 'Hello there.',
        voice: { mode: 'id', id: 'a0e99841-438c-4a64-b679-ae501e7d6091' },
        output_format: {
          container: 'raw',
          encoding: 'pcm_s16le',
          sample_rate: 16000,
        },
        language: 'en',
      }),
    }),
  ],
];

async function check([name, envVar, build]) {
  const key = (process.env[envVar] || '').trim();
  if (!key) return { name, verdict: 'no-key' };
  try {
    const { url, headers, body } = build(key);
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = res.ok ? '' : (await res.text()).slice(0, 2000);
    if (res.ok) await res.arrayBuffer(); // drain
    return {
      name,
      verdict: classifyProviderResponse({ status: res.status, body: text }),
      status: res.status,
    };
  } catch (err) {
    // Message only: fetch errors never include request headers.
    return {
      name,
      verdict: 'error',
      detail: err?.name === 'TimeoutError' ? 'timeout' : 'network error',
    };
  }
}

const results = [];
for (const p of PROVIDERS) {
  const r = await check(p);
  results.push(r);
  if (r.verdict === 'no-key') console.log(`${r.name}: skipped: no key`);
  else if (r.verdict === 'ok') console.log(`${r.name}: ok (${r.status})`);
  else if (r.verdict === 'out-of-credit')
    console.log(`OUT OF CREDIT: ${r.name}`);
  else console.log(`${r.name}: ERROR ${r.status ?? r.detail}`);
}
process.exit(
  results.some((r) => r.verdict === 'out-of-credit')
    ? 2
    : results.some((r) => r.verdict === 'error')
      ? 1
      : 0,
);
