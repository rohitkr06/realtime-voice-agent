/**
 * Splits a document into retrieval chunks along its structure: paragraphs are
 * packed up to a size budget and never cut mid-paragraph unless one alone is
 * too long (then by sentence). Each chunk carries its heading path, so a
 * passage like "Refunds are within 7 days" still says which product or plan
 * it belongs to once it's pulled out of context. A little overlap with the
 * previous chunk keeps an answer that straddles a boundary findable.
 *
 * Sizes are in characters (~4 per token for English, fewer for Indic scripts,
 * where chunks are then a bit smaller in tokens — the safe direction).
 */

export const CHUNK_MAX_CHARS = 1600; // ~400 tokens
const OVERLAP_CHARS = 240; // ~15%

export interface FaqPair {
  question: string;
  answer: string;
}

const HEADING = /^(#{1,6})\s+(.+)$/;

export function chunkText(text: string, maxChars = CHUNK_MAX_CHARS): string[] {
  const headings: string[] = [];
  const chunks: string[] = [];
  let parts: string[] = [];
  let size = 0;
  let headingPath = '';

  const flush = () => {
    if (parts.length === 0) return;
    const body = parts.join('\n\n');
    chunks.push(headingPath ? `${headingPath}\n${body}` : body);
    // Carry the tail of this chunk into the next one.
    const tail = body.slice(-OVERLAP_CHARS);
    const cut = tail.search(/[.!?।]\s/); // start the overlap on a sentence
    const overlap = cut >= 0 ? tail.slice(cut + 2).trim() : '';
    parts = overlap ? [overlap] : [];
    size = overlap.length;
  };

  const add = (paragraph: string) => {
    if (size + paragraph.length > maxChars && size > 0) flush();
    parts.push(paragraph);
    size += paragraph.length + 2;
  };

  const normalized = text
    .replace(/\r\n?/g, '\n')
    // A heading usually sits right above its text with no blank line
    // ("## Basic\nBasic costs…"); give it a block of its own so it starts a
    // new section instead of being packed into the previous one.
    .replace(/^(#{1,6}\s+.+)$/gm, '\n\n$1\n\n');
  for (const block of normalized.split(/\n\s*\n/)) {
    const paragraph = block.trim();
    if (!paragraph) continue;

    const heading = HEADING.exec(paragraph.split('\n')[0]);
    if (heading && paragraph.split('\n').length === 1) {
      // A new section: close the current chunk so it doesn't mix sections.
      flush();
      parts = [];
      size = 0;
      const level = heading[1].length;
      headings.splice(level - 1, headings.length, heading[2].trim());
      headingPath = headings.filter(Boolean).join(' > ');
      continue;
    }

    if (paragraph.length <= maxChars) {
      add(paragraph);
      continue;
    }
    // An oversized paragraph: split by sentence, hard-cut a sentence that is
    // itself too long.
    for (const sentence of paragraph.split(/(?<=[.!?।])\s+/)) {
      for (let i = 0; i < sentence.length; i += maxChars) {
        add(sentence.slice(i, i + maxChars));
      }
    }
  }
  flush();
  // The trailing overlap of the last chunk would otherwise be dropped silently;
  // it's already inside the last chunk, so nothing is lost.
  return chunks;
}

/** One chunk per pair: a question and its answer must never be split. */
export function chunkFaqs(faqs: FaqPair[]): string[] {
  return faqs
    .map((f) => ({ q: f.question.trim(), a: f.answer.trim() }))
    .filter((f) => f.q && f.a)
    .map((f) => `Q: ${f.q}\nA: ${f.a}`);
}

/** The FAQ list as one readable text (stored for re-ingest and inline mode). */
export function faqText(faqs: FaqPair[]): string {
  return chunkFaqs(faqs).join('\n\n');
}
