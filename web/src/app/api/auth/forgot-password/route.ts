import { proxyToBackend, relay } from '@/lib/api/backend';

export async function POST(request: Request) {
  const body = await request.text();
  return relay(() => proxyToBackend('/auth/forgot-password', { method: 'POST', body }));
}
