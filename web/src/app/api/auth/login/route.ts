import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { getBackendUrl } from '@/lib/env';
import { clientIpHeaders, SESSION_COOKIE } from '@/lib/api/backend';

// Matches the API's JWT lifetime (auth.module.ts).
const SEVEN_DAYS_SECONDS = 60 * 60 * 24 * 7;

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));

  let upstream: Response;
  try {
    upstream = await fetch(`${getBackendUrl()}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await clientIpHeaders()) },
      body: JSON.stringify(body),
      cache: 'no-store',
    });
  } catch {
    return NextResponse.json(
      { error: 'Unable to reach the backend.' },
      { status: 502 },
    );
  }

  const data = await upstream.json().catch(() => ({}));
  if (!upstream.ok) {
    return NextResponse.json(
      { error: data?.message ?? 'Invalid email or password.' },
      { status: upstream.status },
    );
  }

  (await cookies()).set(SESSION_COOKIE, data.token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: SEVEN_DAYS_SECONDS,
    path: '/',
  });
  return NextResponse.json({ user: data.user });
}
