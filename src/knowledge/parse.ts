/**
 * Text extraction for uploaded files and fetched pages. Runs inside the
 * ingest worker thread (ingest-runner.ts): parsing a large PDF is seconds of
 * CPU, and this process is also the voice agent — on the main thread it
 * would stall audio on every live call.
 */

export type ParseKind = 'pdf' | 'docx' | 'text' | 'html';

export interface ParseInput {
  kind: ParseKind;
  data: Uint8Array;
}

export const MAX_PDF_PAGES = 500;
/** ~500K tokens; anything bigger is not a voice agent's knowledge base. */
export const MAX_TEXT_CHARS = 2_000_000;

/** The parser for a file, by extension; null = unsupported. */
export function parseKindFor(fileName: string): ParseKind | null {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  if (ext === 'pdf') return 'pdf';
  if (ext === 'docx') return 'docx';
  if (['txt', 'md', 'markdown', 'csv'].includes(ext)) return 'text';
  if (['html', 'htm'].includes(ext)) return 'html';
  return null;
}

export async function extractText(input: ParseInput): Promise<string> {
  const raw = await extractRaw(input);
  const text = raw
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!text) {
    throw new Error(
      input.kind === 'pdf'
        ? 'No text found. Scanned PDFs (images of text) are not supported yet.'
        : 'No text found in this file.',
    );
  }
  if (text.length > MAX_TEXT_CHARS) {
    throw new Error(
      `Too much text (${text.length} characters, limit ${MAX_TEXT_CHARS}). Split the document.`,
    );
  }
  return text;
}

async function extractRaw({ kind, data }: ParseInput): Promise<string> {
  const buffer = Buffer.from(data);
  if (kind === 'text') return buffer.toString('utf8');
  if (kind === 'html') return htmlToText(buffer.toString('utf8'));
  if (kind === 'docx') {
    const mammoth = await import('mammoth');
    return (await mammoth.extractRawText({ buffer })).value;
  }
  // unpdf is ESM-only; Node 24 loads it from this CommonJS build via import().
  const { getDocumentProxy, extractText: pdfText } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  if (pdf.numPages > MAX_PDF_PAGES) {
    throw new Error(
      `This PDF has ${pdf.numPages} pages; the limit is ${MAX_PDF_PAGES}.`,
    );
  }
  const { text } = await pdfText(pdf, { mergePages: false });
  return (Array.isArray(text) ? text : [text]).join('\n\n');
}

/**
 * Readable text from a web page: scripts, styles and chrome dropped, block
 * elements turned into paragraph breaks, headings kept as markdown so the
 * chunker can use them. Deliberately crude.
 * ponytail: regex HTML stripping; use a readability extractor if crawled
 * pages come through with too much navigation text.
 */
export function htmlToText(html: string): string {
  return html
    .replace(
      /<(script|style|noscript|svg|nav|footer|header|form)[\s\S]*?<\/\1>/gi,
      ' ',
    )
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(
      /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi,
      (_m, level: string, inner: string) =>
        `\n\n${'#'.repeat(Number(level))} ${inner.replace(/<[^>]+>/g, '').trim()}\n\n`,
    )
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/section|\/article)[^>]*>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, code: string) =>
      String.fromCodePoint(Number(code)),
    );
}
