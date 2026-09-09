import { cookies } from 'next/headers';
import { getBackendUrl } from '@/lib/env';

export const SESSION_COOKIE = 'session';

export async function proxyToBackend(
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const url = `${getBackendUrl()}${path.startsWith('/') ? path : `/${path}`}`;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return fetch(url, {
    ...init,
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
}
