import { NextResponse } from 'next/server';
import { proxyToBackend } from '@/lib/api/backend';

export async function GET(request: Request) {
  const language = new URL(request.url).searchParams.get('language');
  const query = language ? `?language=${encodeURIComponent(language)}` : '';
  try {
    const upstream = await proxyToBackend(`/voice-catalog/cartesia/voices${query}`);
    const data = await upstream.json();
    return NextResponse.json(data, { status: upstream.status });
  } catch {
    return NextResponse.json(
      { error: 'Unable to reach the backend.' },
      { status: 502 },
    );
  }
}
