async function post(path: string, body: unknown): Promise<void> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(err?.error ?? 'Request failed');
  }
}

export function signup(email: string, password: string): Promise<void> {
  return post('/api/auth/signup', { email, password });
}

export function login(email: string, password: string): Promise<void> {
  return post('/api/auth/login', { email, password });
}

export function logout(): Promise<void> {
  return post('/api/auth/logout', {});
}
