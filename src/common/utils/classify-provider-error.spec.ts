import { ProviderError, withProviderErrorClassification } from './classify-provider-error';

describe('withProviderErrorClassification', () => {
  it('tags a failure from a BYOK-keyed call as user-owned', async () => {
    await expect(
      withProviderErrorClassification(true, () => Promise.reject(new Error('401'))),
    ).rejects.toMatchObject<Partial<ProviderError>>({ owner: 'user' });
  });

  it('tags a failure from an operator-keyed call as operator-owned', async () => {
    await expect(
      withProviderErrorClassification(false, () => Promise.reject(new Error('500'))),
    ).rejects.toMatchObject<Partial<ProviderError>>({ owner: 'operator' });
  });

  it('passes through a successful result unchanged', async () => {
    await expect(withProviderErrorClassification(true, () => Promise.resolve(42))).resolves.toBe(
      42,
    );
  });
});
