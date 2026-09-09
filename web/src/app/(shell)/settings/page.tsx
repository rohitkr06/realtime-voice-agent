'use client';

import { useEffect, useState } from 'react';
import { KeyRound, Eye, EyeOff, Loader2, ShieldCheck } from 'lucide-react';
import { Section, Panel } from '@/components/ui/Section';
import { Input } from '@/components/ui/Field';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  fetchKeys,
  updateKeys,
  PROVIDER_NAMES,
  PROVIDER_LABELS,
  PROVIDER_ROLES,
  type KeysResponse,
  type ProviderName,
} from '@/lib/api/account';

function ProviderAvatar({ provider }: { provider: ProviderName }) {
  return (
    <div
      className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[8px] text-[12px] font-[650]"
      style={{
        background: 'var(--surface-recessed)',
        border: '1px solid var(--line-hairline)',
        color: 'var(--color-text-muted)',
      }}
      aria-hidden="true"
    >
      {PROVIDER_LABELS[provider].slice(0, 2).toUpperCase()}
    </div>
  );
}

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
  const [reveal, setReveal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const configured = status?.configured ?? false;
  const inputId = `key-${provider}`;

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
    <div className="flex items-center gap-3 px-4 py-3.5">
      <ProviderAvatar provider={provider} />

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-[13.5px] font-[550]" style={{ color: 'var(--fg-ink)' }}>
            {PROVIDER_LABELS[provider]}
          </span>
          <span
            className="text-[11px] font-[500] uppercase tracking-[0.04em]"
            style={{ color: 'var(--color-text-faint)' }}
          >
            {PROVIDER_ROLES[provider]}
          </span>
        </div>
        {configured && (
          <div className="mt-1">
            <Badge variant="success">Connected · •••• {status?.last4}</Badge>
          </div>
        )}
        {error && <span className="field__error">{error}</span>}
      </div>

      {configured ? (
        <Button variant="danger" size="sm" onClick={remove} loading={saving} className="flex-shrink-0">
          Remove
        </Button>
      ) : (
        <div className="flex flex-shrink-0 items-center gap-2">
          <div className="relative w-[220px]">
            <label htmlFor={inputId} className="sr-only">
              {PROVIDER_LABELS[provider]} API key
            </label>
            <Input
              id={inputId}
              type={reveal ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              placeholder="Paste your API key"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && save()}
              className="pr-9"
            />
            <button
              type="button"
              onClick={() => setReveal((r) => !r)}
              tabIndex={-1}
              aria-label={reveal ? 'Hide key' : 'Show key'}
              className="absolute right-0 top-0 flex h-full w-9 items-center justify-center"
              style={{ color: 'var(--color-text-faint)' }}
            >
              {reveal ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={save}
            loading={saving}
            disabled={!value.trim()}
          >
            Connect
          </Button>
        </div>
      )}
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

  const connectedCount = keys
    ? PROVIDER_NAMES.filter((p) => keys[p]?.configured).length
    : 0;

  return (
    <div>
      <header className="page__header">
        <div className="min-w-0">
          <h1 className="page__title">Settings</h1>
          <p className="page__meta mt-1">API keys and account preferences.</p>
        </div>
      </header>

      <div className="page__body">
        <div className="mx-auto flex max-w-3xl flex-col">
          <Section
            title="API keys"
            description="Connect your own provider keys — calls run on your account, never ours."
            action={
              !loading && (
                <span className="text-[12px]" style={{ color: 'var(--color-text-faint)' }}>
                  {connectedCount} of {PROVIDER_NAMES.length} connected
                </span>
              )
            }
          >
            <Panel flush>
              {loading ? (
                <div
                  className="flex items-center gap-2 px-4 py-8 text-[13px]"
                  style={{ color: 'var(--color-text-muted)' }}
                >
                  <Loader2 size={14} className="animate-spin" />
                  Loading…
                </div>
              ) : (
                <div className="divide-y" style={{ borderColor: 'var(--line-hairline)' }}>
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

            <div
              className="mt-3 flex items-start gap-2 px-1 text-[12px] leading-relaxed"
              style={{ color: 'var(--color-text-faint)' }}
            >
              <ShieldCheck size={14} className="mt-[1px] flex-shrink-0" />
              <span>
                Keys are encrypted at rest and used only for calls on your own account. A
                call that needs a provider you haven&apos;t connected will fail with a
                clear message telling you which key to add — nothing runs silently on our
                tab.
              </span>
            </div>
          </Section>

          <Section title="Account" className="mt-8">
            <Panel className="flex items-center gap-3 text-[13px]" style={{ color: 'var(--color-text-muted)' }}>
              <KeyRound size={16} className="flex-shrink-0" style={{ color: 'var(--color-text-faint)' }} />
              More account preferences are coming soon.
            </Panel>
          </Section>
        </div>
      </div>
    </div>
  );
}
