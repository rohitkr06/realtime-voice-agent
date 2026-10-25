import { proxyToBackend, relay } from '@/lib/api/backend';

type Params = { params: Promise<{ kbId: string; sourceId: string }> };

/** Fetch a web page source again (Re-fetch / Retry). */
export async function POST(_request: Request, { params }: Params) {
  const { kbId, sourceId } = await params;
  return relay(() =>
    proxyToBackend(
      `/knowledge-bases/${encodeURIComponent(kbId)}/sources/${encodeURIComponent(sourceId)}/refetch`,
      { method: 'POST' },
    ),
  );
}
