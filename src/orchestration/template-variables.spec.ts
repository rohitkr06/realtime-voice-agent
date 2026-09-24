import {
  assertValidVariables,
  builtInVariables,
  referencedVariables,
  renderTemplate,
  resolveVariables,
} from './template-variables';

describe('template variables', () => {
  it('resolves built-ins < agent defaults < per-call values', () => {
    const vars = resolveVariables(
      { call_id: 'c1', agent_name: 'Ada' },
      { customer_name: 'there', agent_name: 'Default' },
      { customer_name: 'Jordan' },
    );
    expect(vars).toEqual({ call_id: 'c1', agent_name: 'Default', customer_name: 'Jordan' });
  });

  it('keeps unknown tokens in the prompt but drops them from speech', () => {
    const vars = { first: 'Jordan' };
    expect(renderTemplate('Hi {{ first }}, plan {{plan}}.', vars, 'keep')).toBe(
      'Hi Jordan, plan {{plan}}.',
    );
    expect(renderTemplate('Hi {{name}}, welcome to {{ company }}!', {}, 'drop')).toBe(
      'Hi, welcome to!',
    );
  });

  it('does not treat inherited object keys as variables', () => {
    expect(renderTemplate('{{constructor}}', {}, 'keep')).toBe('{{constructor}}');
  });

  it('lists referenced names once, in order', () => {
    expect(referencedVariables('{{a}} {{ b }} {{a}} {{9bad}}')).toEqual(['a', 'b']);
  });

  it('formats built-ins in UTC', () => {
    const vars = builtInVariables({ callId: 'c1', now: new Date('2026-09-24T01:05:00Z') });
    expect(vars.current_datetime).toBe('Thursday, September 24, 2026 at 1:05 AM UTC');
    expect(vars.agent_name).toBe('');
  });

  it('rejects malformed or oversized maps at the trust boundary', () => {
    expect(() => assertValidVariables({ ok_name: 'x' }, 'v')).not.toThrow();
    expect(() => assertValidVariables(undefined, 'v')).not.toThrow();
    expect(() => assertValidVariables(['x'], 'v')).toThrow();
    expect(() => assertValidVariables({ 'bad-name': 'x' }, 'v')).toThrow();
    expect(() => assertValidVariables({ n: 5 }, 'v')).toThrow();
    expect(() => assertValidVariables({ n: 'x'.repeat(1001) }, 'v')).toThrow();
    const many = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`k${i}`, 'v']));
    expect(() => assertValidVariables(many, 'v')).toThrow();
  });
});
