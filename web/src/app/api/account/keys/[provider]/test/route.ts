import { NextResponse } from 'next/server';
import { proxyToBackend } from '@/lib/api/backend';

export async function POST(_request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  try {
    const upstream = await proxyToBackend(`/account/keys/${encodeURIComponent(provider)}/test`, {
      method: 'POST',
    });
    const data = await upstream.json();
    return NextResponse.json(data, { status: upstream.status });
  } catch {
    return NextResponse.json({ message: 'Unable to reach the backend.' }, { status: 502 });
  }
}
