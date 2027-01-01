import { cookies, headers } from 'next/headers';
import { getBackendUrl } from '@/lib/env';

export const SESSION_COOKIE = 'session';

/**
 * Forward a backend call's status and JSON body, including an empty body
 * (204), and turn an unreachable backend into a 502.
 */
export async function relay(call: () => Promise<Response>): Promise<Response> {
  try {
    const upstream = await call();
    const text = await upstream.text();
    return new Response(upstream.status === 204 ? null : text || null, {
      status: upstream.status,
      headers: text ? { 'Content-Type': 'application/json' } : undefined,
    });
  } catch {
    return Response.json({ error: 'Unable to reach the backend.' }, { status: 502 });
  }
}

/**
 * The visitor's address, for the API's per-IP rate limits: without it every
 * visitor looks like this server and they all share one limit. Caddy sets the
 * header itself and drops whatever the client sent. Railway's proxy promises
 * that only for X-Real-IP, which Caddy passes through unchecked, so that one is
 * read only when running there.
 */
export async function clientIpHeaders(): Promise<Record<string, string>> {
  const forwardedFor = (await headers()).get(
    process.env.RAILWAY_ENVIRONMENT_NAME ? 'x-real-ip' : 'x-forwarded-for',
  );
  return forwardedFor ? { 'X-Forwarded-For': forwardedFor } : {};
}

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
      ...(await clientIpHeaders()),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
}
