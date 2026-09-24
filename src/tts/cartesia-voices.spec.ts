import { mergeVoices } from './cartesia-voices';

describe('mergeVoices', () => {
  it('lists own voices first, maps gender, and drops duplicates and junk', () => {
    const owned = [{ id: 'o1', name: 'Zed', is_owner: true, gender: 'masculine' }];
    const library = [
      { id: 'l2', name: 'Bea', gender: 'feminine' },
      { id: 'o1', name: 'Zed', is_owner: true },
      { id: 'l1', name: 'Ann', gender: null },
      { id: '', name: 'broken' },
    ];
    expect(mergeVoices(owned, library)).toEqual([
      { id: 'o1', label: 'Zed (your voice)', gender: 'male' },
      { id: 'l1', label: 'Ann', gender: undefined },
      { id: 'l2', label: 'Bea', gender: 'female' },
    ]);
  });
});
