import { NextResponse } from 'next/server';
import { proxyToBackend } from '@/lib/api/backend';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ roomName: string }> },
) {
  const { roomName } = await params;
  const body = await request.text();
  const upstream = await proxyToBackend(`/session/${encodeURIComponent(roomName)}/prompt`, {
    method: 'PATCH',
    body,
  });
  const data = await upstream.json();
  return NextResponse.json(data, { status: upstream.status });
}
