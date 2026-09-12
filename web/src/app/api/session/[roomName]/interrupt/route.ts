import { NextResponse } from 'next/server';
import { proxyToBackend } from '@/lib/api/backend';

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ roomName: string }> },
) {
  const { roomName } = await params;
  const upstream = await proxyToBackend(`/session/${encodeURIComponent(roomName)}/interrupt`, {
    method: 'POST',
  });
  const data = await upstream.json();
  return NextResponse.json(data, { status: upstream.status });
}
