import { NotFoundException, ForbiddenException } from '@nestjs/common';
import { AgentsService } from './agents.service';
import { InMemoryAgentRepository } from './repositories/in-memory-agent.repository';

const ALICE = 'owner-alice';
const BOB = 'owner-bob';

function setup() {
  const repo = new InMemoryAgentRepository();
  const service = new AgentsService(repo);
  return { repo, service };
}

/** Asserts a 404 specifically — never a 403, which would confirm the agent exists. */
async function expectNotFound(p: Promise<unknown>): Promise<void> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(NotFoundException);
  expect(err).not.toBeInstanceOf(ForbiddenException);
  expect((err as NotFoundException).getStatus()).toBe(404);
}

describe('AgentsService tenant scoping', () => {
  let service: AgentsService;
  let repo: InMemoryAgentRepository;

  beforeEach(() => {
    ({ service, repo } = setup());
  });

  async function aliceAgent() {
    return service.create({ ownerId: ALICE, name: 'Alice Support' });
  }

  describe('happy paths', () => {
    it('create derives a slug id from the name and stores the owner', async () => {
      const agent = await aliceAgent();
      expect(agent.agentId).toBe('alice-support');
      expect(agent.ownerId).toBe(ALICE);
    });

    it('create disambiguates a colliding slug within the same owner', async () => {
      await aliceAgent();
      const second = await aliceAgent();
      expect(second.agentId).toBe('alice-support-2');
    });

    it('two owners may use the same agentId without clobbering each other', async () => {
      await service.create({
        ownerId: ALICE,
        name: 'Shared',
        agentId: 'shared-id',
      });
      await service.create({
        ownerId: BOB,
        name: 'Shared Bob',
        agentId: 'shared-id',
      });
      expect((await service.get('shared-id', ALICE)).name).toBe('Shared');
      expect((await service.get('shared-id', BOB)).name).toBe('Shared Bob');
    });

    it('create rejects a blank name and a duplicate explicit agentId', async () => {
      await expect(
        service.create({ ownerId: ALICE, name: '  ' }),
      ).rejects.toThrow('name is required');
      await service.create({
        ownerId: ALICE,
        name: 'Dup',
        agentId: 'dup-agent',
      });
      await expect(
        service.create({ ownerId: ALICE, name: 'Dup', agentId: 'dup-agent' }),
      ).rejects.toThrow('already exists');
    });

    it('create issues a webhook secret only when a webhookUrl is given', async () => {
      const without = await aliceAgent();
      expect(without.webhookSecret).toBeUndefined();
      const withHook = await service.create({
        ownerId: ALICE,
        name: 'Hooked',
        webhookUrl: 'https://example.com/hook',
      });
      expect(withHook.webhookSecret).toBeTruthy();
    });

    it('get returns the owner’s agent', async () => {
      const agent = await aliceAgent();
      await expect(service.get(agent.agentId, ALICE)).resolves.toMatchObject({
        agentId: agent.agentId,
      });
    });

    it('update changes fields for the owner and keeps the agentId', async () => {
      const agent = await aliceAgent();
      const updated = await service.update(agent.agentId, ALICE, {
        greeting: 'Hello there',
      });
      expect(updated.greeting).toBe('Hello there');
      expect(updated.agentId).toBe(agent.agentId);
      expect((await service.get(agent.agentId, ALICE)).greeting).toBe(
        'Hello there',
      );
    });

    it('update issues a webhook secret on first URL and rotates only on request', async () => {
      const agent = await aliceAgent();
      const first = await service.update(agent.agentId, ALICE, {
        webhookUrl: 'https://example.com/hook',
      });
      expect(first.webhookSecret).toBeTruthy();
      const same = await service.update(agent.agentId, ALICE, {
        greeting: 'x',
      });
      expect(same.webhookSecret).toBe(first.webhookSecret);
      const rotated = await service.update(agent.agentId, ALICE, {
        rotateWebhookSecret: true,
      });
      expect(rotated.webhookSecret).not.toBe(first.webhookSecret);
    });

    it('delete removes the agent and its tool assignments', async () => {
      const agent = await aliceAgent();
      await service.upsertTools(agent.agentId, ALICE, [
        { toolName: 'end_call', enabled: true, config: {} },
      ]);
      await service.delete(agent.agentId, ALICE);
      await expectNotFound(service.get(agent.agentId, ALICE));
      expect(await repo.listTools(agent.agentId, ALICE)).toEqual([]);
    });

    it('delete of a missing agent is 404', async () => {
      await expectNotFound(service.delete('nope-agent', ALICE));
    });
  });

  describe('list', () => {
    it('returns only the caller’s agents', async () => {
      const a1 = await service.create({ ownerId: ALICE, name: 'Alice One' });
      const a2 = await service.create({ ownerId: ALICE, name: 'Alice Two' });
      const b1 = await service.create({ ownerId: BOB, name: 'Bob One' });

      const alice = (await service.list(ALICE)).map((a) => a.agentId).sort();
      expect(alice).toEqual([a1.agentId, a2.agentId].sort());
      const bob = await service.list(BOB);
      expect(bob.map((a) => a.agentId)).toEqual([b1.agentId]);
      expect(await service.list('owner-nobody')).toEqual([]);
    });
  });

  describe('cross-tenant access answers 404, never 403', () => {
    let id: string;
    beforeEach(async () => {
      id = (await aliceAgent()).agentId;
      await service.upsertTools(id, ALICE, [
        { toolName: 'end_call', enabled: true, config: {} },
      ]);
    });

    it('get', async () => {
      await expectNotFound(service.get(id, BOB));
    });

    it('update, leaving the victim’s agent untouched', async () => {
      await expectNotFound(service.update(id, BOB, { greeting: 'pwned' }));
      expect((await service.get(id, ALICE)).greeting).toBeUndefined();
    });

    it('delete, leaving the victim’s agent and tools in place', async () => {
      await expectNotFound(service.delete(id, BOB));
      await expect(service.get(id, ALICE)).resolves.toBeDefined();
      expect(await repo.listTools(id, ALICE)).toHaveLength(1);
    });

    it('resolveForSession', async () => {
      await expectNotFound(service.resolveForSession(id, BOB));
    });

    it('listTools', async () => {
      await expectNotFound(service.listTools(id, BOB));
    });

    it('upsertTools, writing nothing', async () => {
      await expectNotFound(
        service.upsertTools(id, BOB, [
          { toolName: 'get_current_datetime', enabled: true, config: {} },
        ]),
      );
      expect((await repo.listTools(id, ALICE)).map((t) => t.toolName)).toEqual([
        'end_call',
      ]);
      expect(await repo.listTools(id, BOB)).toEqual([]);
    });

    it('deleteTool, leaving the assignment in place', async () => {
      await expectNotFound(service.deleteTool(id, BOB, 'end_call'));
      expect(await repo.listTools(id, ALICE)).toHaveLength(1);
    });

    it('getEnabledToolConfig gives 404 for another owner or a missing agent, null for a not-enabled tool', async () => {
      await expectNotFound(service.getEnabledToolConfig(id, BOB, 'end_call'));
      await expectNotFound(
        service.getEnabledToolConfig('no-such-agent', ALICE, 'end_call'),
      );
      expect(
        await service.getEnabledToolConfig(id, ALICE, 'end_call'),
      ).toMatchObject({
        isCustom: false,
      });
      expect(
        await service.getEnabledToolConfig(id, ALICE, 'not_assigned'),
      ).toBeNull();
    });
  });

  describe('findByPhoneNumber', () => {
    it('is deliberately not owner-scoped: it resolves inbound calls by number', async () => {
      const agent = await service.create({
        ownerId: ALICE,
        name: 'Phone Agent',
        phoneNumber: '+15550001111',
      });
      // No owner parameter exists; the lookup is global by number.
      const found = await service.findByPhoneNumber('+15550001111');
      expect(found?.agentId).toBe(agent.agentId);
      expect(found?.ownerId).toBe(ALICE);
      expect(await service.findByPhoneNumber('+15559999999')).toBeNull();
    });
  });

  describe('tools and session resolution (owner happy paths)', () => {
    it('resolveForSession returns only enabled assigned tools with merged config', async () => {
      const agent = await aliceAgent();
      await service.upsertTools(agent.agentId, ALICE, [
        { toolName: 'end_call', enabled: true, config: {} },
        { toolName: 'get_current_datetime', enabled: false, config: {} },
      ]);
      const resolved = await service.resolveForSession(agent.agentId, ALICE);
      expect(resolved.agentId).toBe(agent.agentId);
      expect(resolved.enabledTools).toEqual(['end_call']);
      expect(Object.keys(resolved.toolConfigs)).toEqual(['end_call']);
    });

    it('upsertTools rejects unknown, non-assignable tools and non-arrays', async () => {
      const agent = await aliceAgent();
      await expect(
        service.upsertTools(agent.agentId, ALICE, [
          { toolName: 'bogus_tool', enabled: true, config: {} },
        ]),
      ).rejects.toThrow('Unknown tool');
      await expect(
        service.upsertTools(agent.agentId, ALICE, [
          { toolName: 'get_user_details', enabled: true, config: {} },
        ]),
      ).rejects.toThrow('cannot be assigned');
      await expect(
        service.upsertTools(agent.agentId, ALICE, {} as never),
      ).rejects.toThrow('tools must be an array');
    });

    it('custom tool headers are masked in listTools but intact in getEnabledToolConfig', async () => {
      const agent = await aliceAgent();
      await service.upsertTools(agent.agentId, ALICE, [
        {
          toolName: 'lookup_order',
          enabled: true,
          config: {
            kind: 'custom_http',
            description: 'Look up an order',
            method: 'GET',
            url: 'https://example.com/orders',
            headers: { Authorization: 'Bearer super-secret-token' },
          },
        },
      ]);
      const listed = await service.listTools(agent.agentId, ALICE);
      expect(JSON.stringify(listed)).not.toContain('super-secret-token');
      const runtime = await service.getEnabledToolConfig(
        agent.agentId,
        ALICE,
        'lookup_order',
      );
      expect(runtime?.isCustom).toBe(true);
      expect(JSON.stringify(runtime?.config)).toContain('super-secret-token');
    });

    it('getEnabledToolConfig returns null for a disabled tool and 404s a foreign owner on a custom tool', async () => {
      const agent = await aliceAgent();
      await service.upsertTools(agent.agentId, ALICE, [
        {
          toolName: 'lookup_order',
          enabled: true,
          config: {
            kind: 'custom_http',
            description: 'Look up an order',
            method: 'GET',
            url: 'https://example.com/orders',
          },
        },
        { toolName: 'end_call', enabled: false, config: {} },
      ]);
      expect(
        await service.getEnabledToolConfig(agent.agentId, ALICE, 'end_call'),
      ).toBeNull();
      await expectNotFound(
        service.getEnabledToolConfig(agent.agentId, BOB, 'lookup_order'),
      );
    });

    it('deleteTool removes an assignment for the owner', async () => {
      const agent = await aliceAgent();
      await service.upsertTools(agent.agentId, ALICE, [
        { toolName: 'end_call', enabled: true, config: {} },
      ]);
      expect(await service.deleteTool(agent.agentId, ALICE, 'end_call')).toBe(
        true,
      );
      expect(await service.listTools(agent.agentId, ALICE)).toEqual([]);
    });

    it('listCatalogue hides non-assignable tools unless asked', () => {
      const names = service.listCatalogue().map((t) => t.name);
      expect(names).not.toContain('get_user_details');
      expect(service.listCatalogue(false).map((t) => t.name)).toContain(
        'get_user_details',
      );
    });
  });
});
