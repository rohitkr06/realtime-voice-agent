import { NextResponse } from 'next/server';
import { proxyToBackend } from '@/lib/api/backend';
import { sessionConnectionSchema } from '@/lib/api/session';

/**
 * Backend-for-frontend proxy. The browser calls this same-origin route; the
 * real backend URL and the auth header stay server-side. Returns the
 * validated connection envelope the LiveKit client needs.
 */
export async function POST(request: Request) {
  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    // Empty body is valid — agentConfig is optional.
  }

  let upstream: Response;
  try {
    upstream = await proxyToBackend('/session/start', {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
    });
  } catch {
    return NextResponse.json(
      { error: 'Unable to reach the voice service.' },
      { status: 502 },
    );
  }

  if (!upstream.ok) {
    // Surface the backend's actual message (e.g. "Connect your openai API
    // key in Settings...") instead of a generic one, so the caller knows
    // exactly what to fix.
    const message = await upstream
      .json()
      .then((body: { message?: string }) => body?.message)
      .catch(() => undefined);
    return NextResponse.json(
      { error: message ?? 'The voice service rejected the request.' },
      { status: upstream.status },
    );
  }

  const parsed = sessionConnectionSchema.safeParse(await upstream.json());
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Malformed response from the voice service.' },
      { status: 502 },
    );
  }

  return NextResponse.json(parsed.data);
}
