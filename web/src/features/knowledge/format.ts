import type { KnowledgeSource } from '@/lib/api/knowledge';

export const fmt = (n: number) => n.toLocaleString('en-US');
export const plural = (n: number, word: string) => `${fmt(n)} ${word}${n === 1 ? '' : 's'}`;

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

/** "Just now", "2 min ago", "Yesterday", "3 days ago", then a date. */
export function timeAgo(ms: number, now = Date.now()): string {
  const s = Math.round((now - ms) / 1000);
  if (s < 60) return 'Just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return relative.format(-Math.floor(s / 3600), 'hour');
  if (s < 7 * 86_400) return relative.format(-Math.floor(s / 86_400), 'day');
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The row's third meta item: URL, question count, file type and size, or "Pasted text". */
export function sourceSubtitle(s: KnowledgeSource): string {
  if (s.kind === 'url') return s.origin ?? '';
  if (s.kind === 'faq') return s.status === 'ready' ? plural(s.chunkCount, 'question') : 'Questions';
  if (s.kind === 'file') {
    const ext = (s.origin ?? s.title).split('.').pop()?.toUpperCase() ?? 'File';
    return s.byteSize ? `${ext} · ${size(s.byteSize)}` : ext;
  }
  return 'Pasted text';
}

/** Status label, and the meta line that goes with it. */
export function sourceStatus(s: KnowledgeSource): { label: string; meta: string } {
  if (s.status === 'processing') return { label: 'Processing…', meta: 'Splitting into passages' };
  if (s.status === 'failed') {
    return {
      label: s.kind === 'url' ? "Couldn't fetch" : 'Failed',
      meta: s.error ?? (s.kind === 'url' ? 'Page returned an error' : 'Something went wrong'),
    };
  }
  return { label: 'Ready', meta: `${plural(s.chunkCount, 'passage')} · ${fmt(s.charCount)} chars` };
}

export { size as fileSize };
