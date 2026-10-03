'use client';

import { useMemo } from 'react';
import { Braces, Database, Info, X } from 'lucide-react';
import { Section, Panel, EmptyState, DataRow } from '@/components/ui/Section';
import { Input } from '@/components/ui/Field';
import type { AgentDraft } from '../useAgentConfig';

/**
 * Retell/Vapi-style `{{name}}` variables. At call start the backend resolves
 * one map — built-ins, then these saved defaults, then per-call values from
 * the session API — and fills it into the system prompt, the greeting and
 * custom HTTP tools (src/orchestration/template-variables.ts).
 */

/** Variables the platform fills in on every call. Mirrors BUILT_IN_VARIABLE_NAMES. */
const BUILT_IN_VARIABLES: { name: string; description: string }[] = [
  { name: 'current_datetime', description: 'Call start date and time (UTC)' },
  { name: 'call_id', description: 'Unique identifier for the active call' },
  { name: 'agent_name', description: 'This agent’s display name' },
];
const BUILT_IN_NAMES = new Set(BUILT_IN_VARIABLES.map((v) => v.name));

/** Same token rule as the backend renderer. */
const TOKEN = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

/**
 * The agent's own variables: custom placeholders in the prompt or greeting,
 * then saved defaults whose placeholder has since been removed (harmless, but
 * listed so they can be cleaned up). The tab bar's Variables count uses this.
 */
export function agentVariables(draft: Pick<AgentDraft, 'systemPrompt' | 'greeting' | 'variableDefaults'>) {
  const source = `${draft.systemPrompt}\n${draft.greeting}`;
  const referenced = [...new Set([...source.matchAll(TOKEN)].map((m) => m[1]))];
  const custom = referenced.filter((name) => !BUILT_IN_NAMES.has(name));
  const orphaned = Object.keys(draft.variableDefaults).filter((name) => !custom.includes(name));
  return { custom, rows: [...custom, ...orphaned] };
}

export function VariablesTab({
  draft,
  setField,
}: {
  draft: AgentDraft;
  setField: <K extends keyof AgentDraft>(key: K, value: AgentDraft[K]) => void;
}) {
  const { custom, rows } = useMemo(
    () => agentVariables(draft),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only these three fields feed it
    [draft.systemPrompt, draft.greeting, draft.variableDefaults],
  );

  const defaults = draft.variableDefaults;

  const setDefault = (name: string, value: string) =>
    setField('variableDefaults', { ...defaults, [name]: value });
  const removeDefault = (name: string) => {
    const next = { ...defaults };
    delete next[name];
    setField('variableDefaults', next);
  };

  return (
    <div className="flex flex-col gap-8">
      <Section
        title="Variables in this agent"
        description="Detected from the system prompt and greeting. A default is used whenever a call doesn't supply its own value."
      >
        {rows.length === 0 ? (
          <EmptyState
            icon={Braces}
            title="No custom variables yet"
            description="Add a placeholder like {{customer_name}} to the prompt or greeting, then give it a default here or pass it per call."
          />
        ) : (
          <Panel flush>
            <ul>
              {rows.map((name, i) => {
                const value = defaults[name] ?? '';
                const unused = !custom.includes(name);
                return (
                  <li
                    key={name}
                    className="grid items-center gap-3 px-4 py-3 sm:grid-cols-[minmax(0,220px)_1fr_auto]"
                    style={{ borderTop: i === 0 ? undefined : '1px solid var(--line-hairline)' }}
                  >
                    <div className="flex min-w-0 flex-col gap-1">
                      <code className="truncate font-mono text-caption" style={{ color: 'var(--fg-ink)' }}>
                        {`{{${name}}}`}
                      </code>
                      <span className="text-caption" style={{ color: 'var(--fg-muted)' }}>
                        {unused
                          ? 'Not used in the prompt or greeting'
                          : value.trim()
                            ? 'Default set · a per-call value overrides it'
                            : 'No default · must be supplied per call'}
                      </span>
                    </div>
                    <Input
                      aria-label={`Default value for ${name}`}
                      value={value}
                      maxLength={1000}
                      placeholder="Default value (optional)"
                      onChange={(e) => setDefault(name, e.target.value)}
                    />
                    {name in defaults ? (
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Remove default for ${name}`}
                        onClick={() => removeDefault(name)}
                      >
                        <X size={16} strokeWidth={1.8} aria-hidden="true" />
                      </button>
                    ) : (
                      <span aria-hidden="true" className="hidden w-8 sm:block" />
                    )}
                  </li>
                );
              })}
            </ul>
          </Panel>
        )}
        <p className="mt-2 text-caption leading-body" style={{ color: 'var(--fg-muted)' }}>
          With no value at all, the placeholder stays as-is in the prompt (so the model knows it is
          unknown) and is left out of the spoken greeting.
        </p>
      </Section>

      <Section title="Built-in variables" description="Filled in automatically on every call.">
        <Panel>
          {BUILT_IN_VARIABLES.map((v) => (
            <DataRow key={v.name} label={v.description} mono>
              {`{{${v.name}}}`}
            </DataRow>
          ))}
        </Panel>
      </Section>

      <Section title="Pass values per call" description="Per-call values win over defaults.">
        <Panel>
          <div className="flex items-start gap-3">
            <Info
              size={16}
              strokeWidth={1.8}
              aria-hidden="true"
              className="mt-px flex-shrink-0"
              style={{ color: 'var(--fg-muted)' }}
            />
            <div className="flex min-w-0 flex-col gap-3">
              <p className="text-caption leading-body" style={{ color: 'var(--fg-body)' }}>
                Send <code className="font-mono">agentConfig.dynamicVariables</code> when starting a
                session. Up to 50 variables, string values of at most 1,000 characters. Custom HTTP
                tools can use the same <code className="font-mono">{'{{name}}'}</code> placeholders.
              </p>
              <pre className="code-block">
{`POST /session/start
{
  "agentConfig": {
    "agentId": "…",
    "dynamicVariables": {
${(custom.length ? custom : ['customer_name']).map((v) => `      "${v}": "…"`).join(',\n')}
    }
  }
}`}
              </pre>
            </div>
          </div>
        </Panel>
      </Section>

      <Section title="Coming later" description="Variable sources beyond defaults and per-call values.">
        <div className="card flex flex-col gap-2">
          <span className="flex items-center gap-2">
            <Database size={16} strokeWidth={1.8} aria-hidden="true" style={{ color: 'var(--fg-muted)' }} />
            <span className="text-nav font-medium" style={{ color: 'var(--fg-ink)' }}>
              CRM lookup
            </span>
          </span>
          <p className="text-caption leading-body" style={{ color: 'var(--fg-muted)' }}>
            Resolve caller details from your CRM by phone number before the greeting plays.
          </p>
        </div>
      </Section>
    </div>
  );
}
