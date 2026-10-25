import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { chunkText } from './chunker';
import { extractText, type ParseInput } from './parse';

const PARSE_TIMEOUT_MS = 60_000;

export interface ParsedDocument {
  text: string;
  chunks: string[];
}

/**
 * Parse and chunk a document on a worker thread, so the event loop that
 * carries live call audio never runs the parser. Bounded in time and heap:
 * a pathological file fails its own ingest instead of the process.
 *
 * ponytail: one short-lived worker per document (~50 ms to start). A pool
 * if uploads become frequent; a separate ingest service once the agent
 * runtime leaves this process (KNOWN_ISSUES S1).
 */
export function parseAndChunk(input: ParseInput): Promise<ParsedDocument> {
  const workerFile = join(__dirname, 'ingest.worker.js');
  // Only the compiled build has the .js worker; under ts-jest parse inline.
  if (!existsSync(workerFile)) {
    return extractText(input).then((text) => ({
      text,
      chunks: chunkText(text),
    }));
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerFile, {
      workerData: input,
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(
        new Error(
          `Parsing took longer than ${PARSE_TIMEOUT_MS / 1000} seconds.`,
        ),
      );
    }, PARSE_TIMEOUT_MS);
    worker.once(
      'message',
      (message: { ok: boolean; error?: string } & ParsedDocument) => {
        clearTimeout(timer);
        void worker.terminate();
        if (message.ok) resolve({ text: message.text, chunks: message.chunks });
        else reject(new Error(message.error ?? 'Parsing failed.'));
      },
    );
    worker.once('error', (err: Error) => {
      clearTimeout(timer);
      reject(new Error(`Parsing failed: ${err.message}`));
    });
  });
}
