import { z } from 'zod';

const baseSchema = z.object({
  kbId: z.string(),
  name: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type KnowledgeBase = z.infer<typeof baseSchema>;

/** A base as the list returns it, with counts from its sources. */
const summarySchema = baseSchema.extend({
  sourceCount: z.number(),
  chunkCount: z.number(),
  processingCount: z.number(),
  lastSourceUpdatedAt: z.number().nullish(),
});
export type KnowledgeBaseSummary = z.infer<typeof summarySchema>;

const sourceSchema = z.object({
  sourceId: z.string(),
  kbId: z.string(),
  kind: z.enum(['text', 'faq', 'file', 'url']),
  title: z.string(),
  status: z.enum(['processing', 'ready', 'failed']),
  error: z.string().nullish(),
  origin: z.string().nullish(),
  charCount: z.number(),
  chunkCount: z.number(),
  byteSize: z.number().nullish(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type KnowledgeSource = z.infer<typeof sourceSchema>;

export type NewSource =
  | { kind: 'text'; title?: string; text: string }
  | { kind: 'faq'; title?: string; faqs: { question: string; answer: string }[] }
  | { kind: 'url'; title?: string; url: string };

async function call<T>(input: string, init: RequestInit | undefined, parse: (v: unknown) => T): Promise<T> {
  const res = await fetch(input, init);
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { message?: string | string[]; error?: string } | null;
    const message = Array.isArray(err?.message) ? err.message.join(', ') : err?.message ?? err?.error;
    throw new Error(message ?? `Request failed (${res.status})`);
  }
  return parse(res.status === 204 ? undefined : await res.json());
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const kbPath = (kbId: string) => `/api/knowledge-bases/${encodeURIComponent(kbId)}`;

export const fetchKnowledgeBases = () =>
  call('/api/knowledge-bases', undefined, (v) => z.array(summarySchema).parse(v));

export const fetchKnowledgeBase = (kbId: string) =>
  call(kbPath(kbId), undefined, (v) => baseSchema.parse(v));

export const createKnowledgeBase = (name: string) =>
  call('/api/knowledge-bases', json('POST', { name }), (v) => baseSchema.parse(v));

export const renameKnowledgeBase = (kbId: string, name: string) =>
  call(kbPath(kbId), json('PATCH', { name }), (v) => baseSchema.parse(v));

export const deleteKnowledgeBase = (kbId: string) =>
  call(kbPath(kbId), { method: 'DELETE' }, () => undefined);

export const fetchSources = (kbId: string) =>
  call(`${kbPath(kbId)}/sources`, undefined, (v) => z.array(sourceSchema).parse(v));

export const addSource = (kbId: string, source: NewSource) =>
  call(`${kbPath(kbId)}/sources`, json('POST', source), (v) => sourceSchema.parse(v));

export function uploadSource(kbId: string, file: File) {
  const form = new FormData();
  form.append('file', file);
  return call(`${kbPath(kbId)}/sources/upload`, { method: 'POST', body: form }, (v) => sourceSchema.parse(v));
}

/** Web pages only: fetch the page again. */
export const refetchSource = (kbId: string, sourceId: string) =>
  call(`${kbPath(kbId)}/sources/${encodeURIComponent(sourceId)}/refetch`, { method: 'POST' }, (v) =>
    sourceSchema.parse(v),
  );

export const deleteSource = (kbId: string, sourceId: string) =>
  call(`${kbPath(kbId)}/sources/${encodeURIComponent(sourceId)}`, { method: 'DELETE' }, () => undefined);
