import { proxyToBackend, relay } from '@/lib/api/backend';

type Params = { params: Promise<{ kbId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { kbId } = await params;
  return relay(() => proxyToBackend(`/knowledge-bases/${encodeURIComponent(kbId)}/sources`));
}

/** Typed sources (text, FAQ, URL). Files use ./upload. */
export async function POST(request: Request, { params }: Params) {
  const { kbId } = await params;
  const body = await request.text();
  return relay(() =>
    proxyToBackend(`/knowledge-bases/${encodeURIComponent(kbId)}/sources`, { method: 'POST', body }),
  );
}
