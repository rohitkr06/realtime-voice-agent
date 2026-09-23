export type PersistenceProvider = 'memory' | 'mongodb';

/**
 * Decided once per process, on first read.
 *
 * This value selects which modules load (AppModule evaluates it inside its
 * `imports` array, before Nest has started), so it MUST NOT be able to change
 * afterwards. It previously re-read `process.env` on every call, which meant
 * a later reader could disagree with the wiring already built from it:
 * AppModule would see an unset variable and skip AuthModule, then
 * `ConfigModule.forRoot()` would load `.env`, and every subsequent caller saw
 * `mongodb` — an app with no guard that believed it was authenticated.
 *
 * `main.ts` imports `dotenv/config` before AppModule precisely so the first
 * read here is already correct in production.
 */
let cached: PersistenceProvider | null = null;

export function resolvePersistenceProvider(): PersistenceProvider {
  if (cached === null) {
    const value = (process.env.PERSISTENCE_PROVIDER ?? 'memory').toLowerCase();
    cached = value === 'mongodb' ? 'mongodb' : 'memory';
  }
  return cached;
}

export function isMongoPersistence(): boolean {
  return resolvePersistenceProvider() === 'mongodb';
}

/**
 * Test-only. Lets a suite choose the mode before the module graph is built;
 * production never calls this.
 */
export function resetPersistenceProviderCache(): void {
  cached = null;
}
