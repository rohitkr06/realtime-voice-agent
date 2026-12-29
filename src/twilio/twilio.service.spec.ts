import type { ConfigService } from '@nestjs/config';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { TwilioService } from './twilio.service';

/** A Twilio account that remembers what was bought. */
function setup(maxNumbersPerAccount: number) {
  const numbers: { sid: string; phoneNumber: string; friendlyName: string }[] =
    [];
  const client = {
    incomingPhoneNumbers: {
      list: () => Promise.resolve([...numbers]),
      create: (n: { phoneNumber: string; friendlyName: string }) => {
        const bought = { sid: `PN${numbers.length}`, ...n };
        numbers.push(bought);
        return Promise.resolve(bought);
      },
    },
    trunking: {
      v1: { trunks: () => ({ phoneNumbers: { create: jest.fn() } }) },
    },
  };
  const config = {
    get: (key: string) =>
      ({
        'twilio.maxNumbersPerAccount': maxNumbersPerAccount,
        'twilio.trunkSid': 'TK1',
      })[key],
  } as unknown as ConfigService;
  const service = new TwilioService(config);
  (service as unknown as { _client: unknown })._client = client;
  return { service, numbers };
}

describe('TwilioService number purchases (billed to the operator)', () => {
  it('buys nothing when the limit is 0', async () => {
    const { service, numbers } = setup(0);
    await expect(
      service.purchaseAndAttach('+15550000001', 'alice'),
    ).rejects.toThrow(ForbiddenException);
    expect(numbers).toEqual([]);
  });

  it('counts each account separately, up to the limit', async () => {
    const { service, numbers } = setup(1);
    await service.purchaseAndAttach('+15550000001', 'alice');
    await expect(
      service.purchaseAndAttach('+15550000002', 'alice'),
    ).rejects.toThrow(ForbiddenException);
    await service.purchaseAndAttach('+15550000003', 'bob');
    expect(numbers.map((n) => n.friendlyName)).toEqual([
      'owner:alice',
      'owner:bob',
    ]);
  });

  it('two purchases at once cannot slip past the limit', async () => {
    const { service, numbers } = setup(1);
    const results = await Promise.allSettled([
      service.purchaseAndAttach('+15550000001', 'alice'),
      service.purchaseAndAttach('+15550000002', 'alice'),
    ]);
    expect(numbers).toHaveLength(1);
    expect(results[1]).toMatchObject({
      status: 'rejected',
      reason: expect.any(ConflictException) as unknown,
    });
  });
});
