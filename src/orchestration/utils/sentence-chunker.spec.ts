import { SentenceChunker } from './sentence-chunker';

describe('SentenceChunker', () => {
  it('emits a sentence as soon as a boundary streams in across multiple deltas', () => {
    const chunker = new SentenceChunker();
    expect(chunker.push('Hello there')).toEqual([]);
    expect(chunker.push('. How are')).toEqual(['Hello there.']);
    expect(chunker.push(' you doing today? Great')).toEqual([
      'How are you doing today?',
    ]);
    expect(chunker.push('!')).toEqual(['Great!']);
  });

  it('does not split on a decimal number or abbreviation followed by a letter/digit', () => {
    const chunker = new SentenceChunker();
    const out = chunker.push('That costs $3.50 total. Thanks!');
    // "$3.50" isn't split (next char after the dot is a digit), the real
    // sentence boundary after "total." is.
    expect(out).toEqual(['That costs $3.50 total.', 'Thanks!']);
  });

  it('does not split a decimal whose digits arrive in a later delta', () => {
    const chunker = new SentenceChunker();
    expect(chunker.push('Your total is 3')).toEqual([]);
    expect(chunker.push('.')).toEqual([]);
    expect(chunker.push('50 dollars. Anything')).toEqual([
      'Your total is 3.50 dollars.',
    ]);
    expect(chunker.push(' else?')).toEqual(['Anything else?']);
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

  it('holds a full stop at the end of the stream for flush()', () => {
    const chunker = new SentenceChunker();
    expect(chunker.push('Complete sentence.')).toEqual([]);
    expect(chunker.flush()).toBe('Complete sentence.');
    expect(chunker.flush()).toBeNull();
  });
});
