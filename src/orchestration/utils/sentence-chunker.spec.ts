import { SentenceChunker } from './sentence-chunker';

describe('SentenceChunker', () => {
  it('emits a sentence as soon as a boundary streams in across multiple deltas', () => {
    const chunker = new SentenceChunker();
    expect(chunker.push('Hello there')).toEqual([]);
    expect(chunker.push('. How are')).toEqual(['Hello there.']);
    expect(chunker.push(' you doing today? Great')).toEqual(['How are you doing today?']);
    expect(chunker.push('!')).toEqual(['Great!']);
  });

  it('does not split on a decimal number or abbreviation followed by a letter/digit', () => {
    const chunker = new SentenceChunker();
    const out = chunker.push('That costs $3.50 total. Thanks!');
    // "$3.50" isn't split (next char after the dot is a digit), the real
    // sentence boundary after "total." is.
    expect(out).toEqual(['That costs $3.50 total.', 'Thanks!']);
  });

  it('flushes a run-on sentence with no boundary once it crosses the max length', () => {
    const chunker = new SentenceChunker(30);
    const longRun = 'a'.repeat(40);
    const out = chunker.push(longRun);
    expect(out).toEqual([longRun]);
  });

  it('flush() drains a trailing partial sentence at stream end', () => {
    const chunker = new SentenceChunker();
    chunker.push('No boundary yet');
    expect(chunker.flush()).toBe('No boundary yet');
    expect(chunker.flush()).toBeNull();
  });

  it('flush() returns null when the buffer is empty', () => {
    const chunker = new SentenceChunker();
    chunker.push('Complete sentence.');
    expect(chunker.flush()).toBeNull();
  });
});
