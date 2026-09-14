/**
 * Tags a provider failure with who owns fixing it: 'user' when the call used
 * a caller-supplied BYOK key (their key is the likely fault — invalid,
 * expired, rate-limited), 'operator' when it used our own env-configured
 * key (our infra/config is the fault). Mirrors the two-branch distinction
 * `assertProvidersConfigured` already makes when resolving which key to use.
 */
export type ProviderErrorOwner = 'operator' | 'user';

export class ProviderError extends Error {
  readonly owner: ProviderErrorOwner;
  override readonly cause?: unknown;

  constructor(message: string, owner: ProviderErrorOwner, cause?: unknown) {
    super(message);
    this.name = 'ProviderError';
    this.owner = owner;
    this.cause = cause;
  }
}

export async function withProviderErrorClassification<T>(
  usesUserKey: boolean,
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ProviderError) throw err;
    const message = err instanceof Error ? err.message : String(err);
    throw new ProviderError(message, usesUserKey ? 'user' : 'operator', err);
  }
}
