/**
 * A thin, provider-agnostic retry/timeout wrapper around fetch for the
 * realtime STT/LLM/TTS hot path. Retries a transient failure (network error,
 * 429, 5xx) exactly once — a live call's latency budget can't absorb more —
 * with a short jittered backoff, and enforces a hard per-attempt timeout via
 * an AbortController composed with any caller-supplied signal (e.g. a
 * barge-in abort), so a caller-triggered cancellation always propagates
 * immediately rather than waiting out a retry.
 */
export interface FetchRetryOptions {
  /** Total attempts, including the first. Default 2 (one retry). */
  maxAttempts?: number;
  /** Hard timeout per attempt. Default 8000ms. */
  attemptTimeoutMs?: number;
  /** Caller-supplied cancellation (e.g. turn-level barge-in abort). */
  signal?: AbortSignal;
}

const RETRYABLE_STATUS = (status: number) => status === 429 || status >= 500;

function jitteredBackoffMs(): number {
  return 100 + Math.floor(Math.random() * 200); // 100-300ms
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchWithRetry(
  url: string | URL,
  init: RequestInit,
  opts: FetchRetryOptions = {},
): Promise<Response> {
  const maxAttempts = opts.maxAttempts ?? 2;
  const attemptTimeoutMs = opts.attemptTimeoutMs ?? 8000;
  const callerSignal = opts.signal;

  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (callerSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const attemptController = new AbortController();
    const timer = setTimeout(() => attemptController.abort(), attemptTimeoutMs);
    const signal = callerSignal
      ? AbortSignal.any([callerSignal, attemptController.signal])
      : attemptController.signal;

    try {
      const response = await fetch(url, { ...init, signal });
      clearTimeout(timer);

      if (response.ok || !RETRYABLE_STATUS(response.status) || attempt === maxAttempts) {
        return response;
      }

      lastError = new Error(`HTTP ${response.status}`);
      await sleep(jitteredBackoffMs());
      continue;
    } catch (err) {
      clearTimeout(timer);

      // The caller's own signal aborting (barge-in, turn supersede) must
      // propagate immediately — never retry that, only transient failures.
      if (callerSignal?.aborted) throw err;

      lastError = err;
      if (attempt === maxAttempts) throw err;

      await sleep(jitteredBackoffMs());
    }
  }

  // Unreachable — the loop above always returns or throws — but keeps this
  // a total function.
  throw lastError instanceof Error ? lastError : new Error('fetchWithRetry failed');
}
