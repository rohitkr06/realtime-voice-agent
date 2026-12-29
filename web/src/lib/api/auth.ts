async function post(path: string, body: unknown): Promise<void> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as {
      error?: string;
      message?: string;
    } | null;
    // The API's own message is the specific one; `error` is then just "Bad Request".
    throw new Error(err?.message ?? err?.error ?? 'Request failed');
  }
}

export function signup(email: string, password: string): Promise<void> {
  return post('/api/auth/signup', { email, password });
}

export function login(email: string, password: string): Promise<void> {
  return post('/api/auth/login', { email, password });
}

export function forgotPassword(email: string): Promise<void> {
  return post('/api/auth/forgot-password', { email });
}

export function resetPassword(token: string, password: string): Promise<void> {
  return post('/api/auth/reset-password', { token, password });
}

/** The signed-in user, or null (memory mode has no accounts, so /auth/me 404s). */
export async function fetchMe(): Promise<{ id: string; email: string } | null> {
  try {
    const res = await fetch('/api/auth/me', { cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as { id?: unknown; email?: unknown };
    return typeof data.email === 'string' && typeof data.id === 'string'
      ? { id: data.id, email: data.email }
      : null;
  } catch {
    return null;
  }
}

export function logout(): Promise<void> {
  return post('/api/auth/logout', {});
}
