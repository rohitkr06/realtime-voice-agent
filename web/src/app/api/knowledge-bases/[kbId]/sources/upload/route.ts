import { cookies } from 'next/headers';
import { clientIpHeaders, relay,SESSION_COOKIE } from '@/lib/api/backend';
import { getBackendUrl } from '@/lib/env';

type Params = { params: Promise<{ kbId: string }> };

/**
 * File upload, forwarded as multipart. Not via proxyToBackend: that sets a
 * JSON Content-Type, and multipart needs fetch to write its own boundary.
 */
export async function POST(request: Request, { params }: Params) {
  const { kbId } = await params;
  const form = await request.formData();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const clientIp = await clientIpHeaders();
  return relay(() =>
    fetch(`${getBackendUrl()}/knowledge-bases/${encodeURIComponent(kbId)}/sources/upload`, {
      method: 'POST',
      body: form,
      cache: 'no-store',
      headers: { ...clientIp, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    }),
  );
}
