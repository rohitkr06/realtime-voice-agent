import type { ConfigService } from '@nestjs/config';
import { AgentToolResolverService } from './agent-tool-resolver.service';
import type { AgentsService } from './agents.service';

function resolver(serverAllows: boolean, agentWants: boolean) {
  const agents = {
    resolveForSession: () =>
      Promise.resolve({
        agentId: 'a1',
        enabledTools: [],
        toolConfigs: {},
        matureContent: agentWants,
      }),
  } as unknown as AgentsService;
  const config = {
    get: (key: string) =>
      key === 'safety.matureContentEnabled' ? serverAllows : undefined,
  } as unknown as ConfigService;
  return new AgentToolResolverService(agents, config);
}

describe('AgentToolResolverService mature content', () => {
  it.each([
    [false, true, false],
    [true, false, false],
    [true, true, true],
  ])(
    'server allows %s, agent wants %s -> %s',
    async (serverAllows, agentWants, expected) => {
      const config = await resolver(serverAllows, agentWants).resolve(
        // A per-call override is ignored either way.
        { agentId: 'a1', matureContent: true },
        'owner-1',
      );
      expect(config.matureContent).toBe(expected);
    },
  );
});
