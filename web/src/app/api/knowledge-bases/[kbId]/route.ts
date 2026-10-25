import { proxyToBackend, relay } from '@/lib/api/backend';

type Params = { params: Promise<{ kbId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { kbId } = await params;
  return relay(() => proxyToBackend(`/knowledge-bases/${encodeURIComponent(kbId)}`));
}

export async function PATCH(request: Request, { params }: Params) {
  const { kbId } = await params;
  const body = await request.text();
  return relay(() =>
    proxyToBackend(`/knowledge-bases/${encodeURIComponent(kbId)}`, { method: 'PATCH', body }),
  );
}

export async function DELETE(_request: Request, { params }: Params) {
  const { kbId } = await params;
  return relay(() => proxyToBackend(`/knowledge-bases/${encodeURIComponent(kbId)}`, { method: 'DELETE' }));
}
