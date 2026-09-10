import { proxyToBackend } from '@/lib/api/backend';
import type { NextRequest } from 'next/server';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ callId: string }> },
) {
  const { callId } = await params;
  const { searchParams } = req.nextUrl;
  const qs = searchParams.toString();
  const upstream = await proxyToBackend(
    `/call-logs/${encodeURIComponent(callId)}${qs ? `?${qs}` : ''}`,
  );
  const data = await upstream.json();
  return Response.json(data, { status: upstream.status });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ callId: string }> },
) {
  const { callId } = await params;
  const body = await req.text();
  const upstream = await proxyToBackend(`/call-logs/${encodeURIComponent(callId)}`, {
    method: 'PATCH',
    body,
  });
  const data = await upstream.json();
  return Response.json(data, { status: upstream.status });
}
