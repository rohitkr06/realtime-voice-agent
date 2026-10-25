import { proxyToBackend, relay } from '@/lib/api/backend';

type Params = { params: Promise<{ kbId: string; sourceId: string }> };

export async function DELETE(_request: Request, { params }: Params) {
  const { kbId, sourceId } = await params;
  return relay(() =>
    proxyToBackend(
      `/knowledge-bases/${encodeURIComponent(kbId)}/sources/${encodeURIComponent(sourceId)}`,
      { method: 'DELETE' },
    ),
  );
}
