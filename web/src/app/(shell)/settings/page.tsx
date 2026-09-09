'use client';

import { useEffect, useState } from 'react';
import { KeyRound, Check, Loader2 } from 'lucide-react';
import { Section, Panel } from '@/components/ui/Section';
import { Field, Input } from '@/components/ui/Field';
import { Button } from '@/components/ui/Button';
import {
  fetchKeys,
  updateKeys,
  PROVIDER_NAMES,
  PROVIDER_LABELS,
  type KeysResponse,
  type ProviderName,
} from '@/lib/api/account';

function KeyRow({
  provider,
  status,
  onSaved,
}: {
  provider: ProviderName;
  status: KeysResponse[string] | undefined;
  onSaved: (next: KeysResponse) => void;
}) {
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const configured = status?.configured ?? false;

  async function save() {
    if (!value.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const next = await updateKeys({ [provider]: value.trim() });
      onSaved(next);
      setValue('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save key');
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setSaving(true);
    setError(null);
    try {
      const next = await updateKeys({ [provider]: null });
      onSaved(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove key');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex items-center gap-3 border-b border-[var(--line-hairline)] px-4 py-3 last:border-b-0">
      <div className="w-[140px] flex-shrink-0 text-[13px] font-medium" style={{ color: 'var(--fg-ink)' }}>
        {PROVIDER_LABELS[provider]}
      </div>
      <div className="min-w-0 flex-1">
        {configured ? (
          <div className="flex items-center gap-2 text-[13px]" style={{ color: 'var(--color-text-muted)' }}>
            <Check size={14} style={{ color: 'var(--color-accent)' }} />
            Connected · ends in {status?.last4}
          </div>
        ) : (
          <Field error={error ?? undefined} className="mb-0">
            <Input
              type="password"
              placeholder={`${PROVIDER_LABELS[provider]} API key`}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && save()}
            />
          </Field>
        )}
      </div>
      <div className="flex-shrink-0">
        {configured ? (
          <Button variant="ghost" size="sm" onClick={remove} loading={saving}>
            Remove
          </Button>
        ) : (
          <Button variant="secondary" size="sm" onClick={save} loading={saving} disabled={!value.trim()}>
            Save
          </Button>
        )}
      </div>
    </div>
  );
}

export default function SettingsPage() {
  const [keys, setKeys] = useState<KeysResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchKeys()
      .then(setKeys)
      .finally(() => setLoading(false));
  }, []);

  return (
    <div>
      <header className="page__header">
        <div className="min-w-0">
          <h1 className="page__title">Settings</h1>
          <p className="page__meta mt-1">API keys and account preferences.</p>
        </div>
      </header>

      <Section
        title="API keys"
        description="Connect your own provider keys — calls run on your account, never ours. Keys are encrypted at rest and only used for your own sessions."
      >
        <Panel flush>
          {loading ? (
            <div className="flex items-center gap-2 px-4 py-6 text-[13px]" style={{ color: 'var(--color-text-muted)' }}>
              <Loader2 size={14} className="animate-spin" />
              Loading…
            </div>
          ) : (
            <div>
              {PROVIDER_NAMES.map((provider) => (
                <KeyRow
                  key={provider}
                  provider={provider}
                  status={keys?.[provider]}
                  onSaved={setKeys}
                />
              ))}
            </div>
          )}
        </Panel>
      </Section>

      <Section
        title="No key, no call"
        description="A required provider with no key connected — yours or ours — will block a call from starting, with a clear message telling you which key to add."
        className="mt-8"
      >
        <Panel className="flex items-center gap-3 text-[13px]" style={{ color: 'var(--color-text-muted)' }}>
          <KeyRound size={16} className="flex-shrink-0" />
          Your keys are never shared, logged, or billed to anyone but you.
        </Panel>
      </Section>
    </div>
  );
}
