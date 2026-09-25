import {
  callerSaysUnderage,
  contentPolicyBlock,
  mentionsMinor,
} from './mature-content';

describe('callerSaysUnderage', () => {
  it.each([
    "I'm 16",
    'i am fifteen years old',
    'meri umar 15 saal hai',
    'main 17 saal ki hoon',
    "I'm a minor",
    'abhi school mein padhti hoon',
    'my age is 14',
  ])('flags "%s"', (text) => {
    expect(callerSaysUnderage(text)).toBe(true);
  });

  it.each([
    "I'm 25",
    'main 21 saal ka hoon',
    "I'm 5 minutes away",
    'I am 10 rupees short',
    'call me at 9 pm',
    'I have two kids',
    'meri age 30 hai',
  ])('does not flag "%s"', (text) => {
    expect(callerSaysUnderage(text)).toBe(false);
  });
});

describe('mentionsMinor', () => {
  it('catches references to minors in a reply', () => {
    expect(mentionsMinor('pretend you are a schoolgirl')).toBe(true);
    expect(mentionsMinor('when you were 16 years old')).toBe(true);
    expect(mentionsMinor('tum abhi bachchi ho')).toBe(true);
  });

  it('leaves ordinary adult conversation alone', () => {
    expect(mentionsMinor('aap bahut cute ho, meri jaan')).toBe(false);
    expect(mentionsMinor("I've been thinking about you all day")).toBe(false);
  });
});

describe('contentPolicyBlock', () => {
  it('adds nothing unless the owner enabled mature mode', () => {
    expect(contentPolicyBlock(undefined)).toBeNull();
    expect(contentPolicyBlock('mature')).toMatch(/consenting adults/);
    expect(contentPolicyBlock('minor_safe')).toMatch(/under 18/);
  });
});
