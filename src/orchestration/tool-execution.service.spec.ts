import { ToolExecutionService } from './tool-execution.service';
import { ToolExecutionContext } from './interfaces/tool-execution-context.interface';
import { AgentTool } from './interfaces/agent-tool.interface';

/**
 * Cancellation plumbing (Stage 1 of the runtime-hardening pass): a tool
 * timeout must not just reject the wrapper promise after `ms` — it must
 * actually abort the signal passed into the tool, so a well-behaved
 * implementation's underlying work (e.g. a fetch) stops immediately instead
 * of running to completion in the background. Same for a caller-supplied
 * (turn-level / barge-in) abort — it must reach the tool's signal too,
 * faster than any timeout.
 */
describe('ToolExecutionService cancellation', () => {
  const configService = { get: () => undefined } as any;
  const toolRegistry = { get: (_name: string) => undefined as AgentTool | undefined };
  const eventLogger = { log: async () => {} } as any;
  const customHttpTool = { execute: async () => ({}) } as any;
  const context: ToolExecutionContext = {
    callId: 'call-1',
    roomName: 'room-1',
    dynamicVariables: {},
    metadata: {},
  };

  function makeService(tool: AgentTool) {
    (toolRegistry.get as any) = (name: string) => (name === tool.name ? tool : undefined);
    return new ToolExecutionService(
      configService,
      toolRegistry as any,
      eventLogger,
      customHttpTool,
    );
  }

  it('aborts the tool signal when the configured timeout fires', async () => {
    configService.get = (key: string) =>
      key === 'orchestration.toolTimeoutMs' ? 30 : undefined;

    let sawAbort = false;
    const tool: AgentTool = {
      name: 'slow_tool',
      description: '',
      schema: {},
      execute: (_input, _ctx, signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => {
            sawAbort = true;
            reject(new Error('aborted'));
          });
        }),
    };

    const service = makeService(tool);
    const start = Date.now();
    const result = await service.execute('slow_tool', {}, context);
    const elapsed = Date.now() - start;

    expect(sawAbort).toBe(true);
    expect(result.success).toBe(false);
    expect(result.error).toContain('timed out');
    // Real cancellation, not just a wrapper rejection after some unrelated delay.
    expect(elapsed).toBeLessThan(200);
  });

  it('aborts the tool signal immediately when the caller signal aborts, before any timeout', async () => {
    configService.get = (key: string) =>
      key === 'orchestration.toolTimeoutMs' ? 5000 : undefined;

    let sawAbort = false;
    const tool: AgentTool = {
      name: 'slow_tool',
      description: '',
      schema: {},
      execute: (_input, _ctx, signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => {
            sawAbort = true;
            reject(new Error('aborted'));
          });
        }),
    };

    const service = makeService(tool);
    const controller = new AbortController();
    const promise = service.execute('slow_tool', {}, context, controller.signal);

    setTimeout(() => controller.abort(), 20);
    const start = Date.now();
    const result = await promise;
    const elapsed = Date.now() - start;

    expect(sawAbort).toBe(true);
    expect(result.success).toBe(false);
    // Resolved via the caller's abort (~20ms), not the 5s timeout.
    expect(elapsed).toBeLessThan(200);
  });

  it('resolves normally when the tool finishes before any timeout or abort', async () => {
    configService.get = (key: string) =>
      key === 'orchestration.toolTimeoutMs' ? 5000 : undefined;

    const tool: AgentTool = {
      name: 'fast_tool',
      description: '',
      schema: {},
      execute: async () => ({ ok: true }),
    };

    const service = makeService(tool);
    const result = await service.execute('fast_tool', {}, context);

    expect(result.success).toBe(true);
    expect(result.output).toEqual({ ok: true });
  });
});
