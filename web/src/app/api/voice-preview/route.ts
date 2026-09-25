import { NextResponse } from 'next/server';
import { proxyToBackend } from '@/lib/api/backend';

/** Audio passes through as bytes; errors stay JSON so the client can show the message. */
export async function POST(request: Request) {
  try {
    const upstream = await proxyToBackend('/voice-preview', {
      method: 'POST',
      body: await request.text(),
    });
    if (!upstream.ok) {
      const data = await upstream.json().catch(() => ({ message: 'Preview failed.' }));
      return NextResponse.json(data, { status: upstream.status });
    }
    return new NextResponse(upstream.body, {
      headers: { 'Content-Type': upstream.headers.get('Content-Type') ?? 'audio/wav' },
    });
  } catch {
    return NextResponse.json({ message: 'Unable to reach the backend.' }, { status: 502 });
  }
}
