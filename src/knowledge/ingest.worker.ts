import { parentPort, workerData } from 'node:worker_threads';
import { chunkText } from './chunker';
import { extractText, type ParseInput } from './parse';

/** Worker-thread entry: parse + chunk one document, post the result back. */
void (async () => {
  try {
    const text = await extractText(workerData as ParseInput);
    parentPort?.postMessage({ ok: true, text, chunks: chunkText(text) });
  } catch (err) {
    parentPort?.postMessage({ ok: false, error: (err as Error).message });
  }
})();
