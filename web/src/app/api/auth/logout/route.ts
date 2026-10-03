import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { proxyToBackend, SESSION_COOKIE } from '@/lib/api/backend';

// Revoke the token on the API first: clearing the cookie alone left a copied
// token valid until it expired. Best effort — the cookie goes either way.
export async function POST() {
  await proxyToBackend('/auth/logout', { method: 'POST' }).catch(() => undefined);
  (await cookies()).delete(SESSION_COOKIE);
  return NextResponse.json({ ok: true });
}
