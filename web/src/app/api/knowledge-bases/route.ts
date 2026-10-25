import { proxyToBackend, relay } from '@/lib/api/backend';

export function GET() {
  return relay(() => proxyToBackend('/knowledge-bases'));
}

export async function POST(request: Request) {
  const body = await request.text();
  return relay(() => proxyToBackend('/knowledge-bases', { method: 'POST', body }));
}
