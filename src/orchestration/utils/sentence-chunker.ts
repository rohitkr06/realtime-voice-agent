/**
 * Buffers streamed LLM text deltas and emits complete sentences as soon as a
 * boundary is seen, so TTS can start on sentence 1 while the LLM is still
 * generating the rest of the reply — instead of waiting for the full
 * response text before speaking anything.
 *
 * Boundaries: `.` `?` `!` `\n`. A run-on sentence with no boundary still gets
 * flushed once it crosses maxChunkChars, so a single giant sentence can't
 * block audio indefinitely.
 */
export class SentenceChunker {
  private buffer = '';

  constructor(private readonly maxChunkChars = 220) {}

  /** Feed a text delta; returns zero or more sentences newly ready to speak. */
  push(delta: string): string[] {
    this.buffer += delta;
    const sentences: string[] = [];

    // eslint-disable-next-line no-constant-condition
    while (true) {
      const boundary = this.findBoundary();
      if (boundary === -1) break;
      const sentence = this.buffer.slice(0, boundary + 1).trim();
      this.buffer = this.buffer.slice(boundary + 1);
      if (sentence) sentences.push(sentence);
    }

    if (this.buffer.length >= this.maxChunkChars) {
      const cut = this.buffer.trim();
      this.buffer = '';
      if (cut) sentences.push(cut);
    }

    return sentences;
  }

  /** Drain any trailing partial sentence at end of stream. */
  flush(): string | null {
    const remainder = this.buffer.trim();
    this.buffer = '';
    return remainder || null;
  }

  private findBoundary(): number {
    for (let i = 0; i < this.buffer.length; i++) {
      const ch = this.buffer[i];
      if (ch === '\n') return i;
      if (ch === '.' || ch === '?' || ch === '!') {
        // Don't split mid-abbreviation/decimal (e.g. "3.5", "Mr.") when the
        // next char is a digit or lowercase letter with no following space —
        // a cheap heuristic, not a full sentence tokenizer.
        const next = this.buffer[i + 1];
        if (next === ' ' || next === '\n') return i;
        // A '.' ending the text so far may be "3." of "3.50" whose next token
        // hasn't streamed yet: wait for it (or for flush() at stream end).
        // '?' and '!' never sit inside a number.
        if (next === undefined && ch !== '.') return i;
      }
    }
    return -1;
  }
}
