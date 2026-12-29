import { proxyToBackend, relay } from '@/lib/api/backend';

export async function POST(request: Request) {
  const body = await request.text();
  return relay(() => proxyToBackend('/auth/reset-password', { method: 'POST', body }));
}
