import { hasContentWord } from './barge-in.util';

describe('hasContentWord', () => {
  it('counts Devanagari words (they used to be stripped to nothing)', () => {
    expect(hasContentWord('साथ में सोएंगे')).toBe(true);
    expect(hasContentWord('मैं तो सोच रहा था')).toBe(true);
  });

  it('counts romanised Hindi and English content', () => {
    expect(hasContentWord('main soch raha tha')).toBe(true);
    expect(hasContentWord('wait, stop')).toBe(true);
  });

  it('ignores backchannels in English, Hinglish and Devanagari', () => {
    expect(hasContentWord('yeah okay')).toBe(false);
    expect(hasContentWord('haan achha')).toBe(false);
    expect(hasContentWord('हाँ जी')).toBe(false);
    expect(hasContentWord('हम्म, अच्छा')).toBe(false);
  });
});
