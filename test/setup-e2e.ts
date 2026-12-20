/**
 * Runs before any module is imported (jest `setupFiles`).
 *
 * The e2e suite must not depend on the developer's local `.env` — a checkout
 * with `PERSISTENCE_PROVIDER=mongodb` would otherwise try to load AuthModule
 * and connect to a database that CI does not have. Pinning it here, before
 * AppModule is resolved, is the only point at which the choice is still open:
 * AppModule reads it inside its `imports` array at import time.
 */
process.env.PERSISTENCE_PROVIDER = 'memory';

// Same reasoning for provider keys: blank them so the suite behaves the same
// with or without a developer's real keys in `.env` (dotenv never overrides a
// variable that is already set, even to ''), and so nothing can reach a paid
// provider API from a test.
for (const key of [
  'DEEPGRAM_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'ELEVENLABS_API_KEY',
  'CARTESIA_API_KEY',
  'PYAI_API_KEY',
  'RUMIK_API_KEY',
  'OPENROUTER_API_KEY',
  'GROQ_API_KEY',
  'SARVAM_API_KEY',
  'GEMINI_API_KEY',
  'TAVILY_API_KEY',
  'BRAVE_SEARCH_API_KEY',
  'TWILIO_AUTH_TOKEN',
  'LIVEKIT_API_SECRET',
  'MONGODB_URI',
]) {
  process.env[key] = '';
}
