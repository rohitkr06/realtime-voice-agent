'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Eye, EyeOff, Loader2, MoreHorizontal, Search, ShieldCheck } from 'lucide-react';
import { fetchKeys, saveKey, testKey, updateKeys, type KeysResponse } from '@/lib/api/account';
import { fetchAgents, type Agent, type KeyProviderEntry, type VoiceCatalog } from '@/lib/api/agents';
import { useVoiceCatalog } from '@/features/agents/voice-catalog';

const PAGE_STYLE = { '--page-max': '1120px' } as CSSProperties;
const FILTERS = ['All', 'STT', 'LLM', 'TTS'] as const;
type Filter = (typeof FILTERS)[number];
type Tone = 'ok' | 'bad' | 'mut';
type Flash = { text: string; tone: Tone };
const TONE_COLOR: Record<Tone, string> = { ok: 'var(--ok)', bad: 'var(--bad)', mut: 'var(--mut)' };

/**
 * How many agents run on each key. An agent uses a key when any of its three
 * stages (explicit, else the server default) is served by that key's provider.
 */
function usageByKey(agents: Agent[], catalog: VoiceCatalog): Record<string, number> {
  const keyOf = (list: { id: string; keyProvider?: string }[], id: string) =>
    list.find((p) => p.id === id)?.keyProvider ?? id;
  const counts: Record<string, number> = {};
  for (const a of agents) {
    const keys = new Set([
      keyOf(catalog.stt, a.defaultProviders?.stt || catalog.defaults.stt),
      keyOf(catalog.llm, a.defaultProviders?.llm || catalog.defaults.llm),
      keyOf(catalog.tts, a.voice?.provider || catalog.defaults.tts),
    ]);
    for (const k of keys) counts[k] = (counts[k] ?? 0) + 1;
  }
  return counts;
}

const agentsText = (n: number) => `${n} agent${n === 1 ? '' : 's'}`;

export default function SettingsPage() {
  const catalog = useVoiceCatalog();
  const [keys, setKeys] = useState<KeysResponse | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [usage, setUsage] = useState<Record<string, number>>({});
  const [agents, setAgents] = useState<Agent[] | null>(null);

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('All');
  // Only one row is expanded (form or confirmation) and one menu open at a time.
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [flash, setFlashState] = useState<Record<string, Flash | undefined>>({});
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  useEffect(() => {
    fetchKeys().then(setKeys, () => setLoadError(true));
    fetchAgents().then(setAgents, () => setAgents([]));
  }, []);

  useEffect(() => {
    if (catalog && agents) setUsage(usageByKey(agents, catalog));
  }, [catalog, agents]);

  // /settings?connect=<provider> (the Voice tab's "Add key") lands with that row's form open.
  useEffect(() => {
    if (!keys) return;
    const id = new URLSearchParams(window.location.search).get('connect');
    if (!id) return;
    setOpen(id);
    requestAnimationFrame(() => document.getElementById(`ak-${id}`)?.scrollIntoView({ block: 'center' }));
  }, [keys]);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target as Element).closest?.('[data-ak-menu]')) setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  useEffect(() => {
    const t = timers.current;
    return () => Object.values(t).forEach(clearTimeout);
  }, []);

  /** Temporary meta-line message; `sticky` ones stay until replaced (e.g. "Testing…"). */
  const setFlash = useCallback((id: string, text: string, tone: Tone, sticky = false) => {
    clearTimeout(timers.current[id]);
    setFlashState((f) => ({ ...f, [id]: { text, tone } }));
    if (!sticky) {
      timers.current[id] = setTimeout(() => setFlashState((f) => ({ ...f, [id]: undefined })), 2500);
    }
  }, []);

  const providers = catalog?.keyProviders ?? [];
  const connected = (id: string) => Boolean(keys?.[id]?.configured);
  const q = query.trim().toLowerCase();
  const rows = providers
    .filter((p) => (filter === 'All' || p.stages.includes(filter)) && (!q || p.label.toLowerCase().includes(q)))
    // Stable sort: connected first, registry order otherwise.
    .sort((a, b) => Number(connected(b.id)) - Number(connected(a.id)));
  const loading = !loadError && (!keys || !catalog);

  const test = async (p: KeyProviderEntry) => {
    setMenu(null);
    setFlash(p.id, 'Testing…', 'ok', true);
    try {
      const status = await testKey(p.id);
      if (status === 'valid') setFlash(p.id, 'Key works', 'ok');
      else if (status === 'invalid') setFlash(p.id, `${p.label} rejected this key. Replace it.`, 'bad');
      else setFlash(p.id, `Couldn't reach ${p.label} to check`, 'mut');
    } catch (err) {
      setFlash(p.id, err instanceof Error ? err.message : 'Test failed', 'bad');
    }
  };

  const remove = async (p: KeyProviderEntry) => {
    try {
      setKeys(await updateKeys({ [p.id]: null }));
      setConfirm(null);
    } catch (err) {
      setFlash(p.id, err instanceof Error ? err.message : 'Failed to remove key', 'bad');
    }
  };

  return (
    <div style={PAGE_STYLE}>
      <header className="page__header">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="page__title">Settings</h1>
          <p className="m-0 text-[14px]" style={{ color: 'var(--mut)' }}>
            API keys and account preferences.
          </p>
        </div>
      </header>

      <div className="page__body">
        <div className="flex flex-col gap-14 pt-3">
          <section id="keys" className="flex flex-col gap-4" aria-labelledby="ak-title">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 id="ak-title" className="m-0 text-[16px] font-semibold" style={{ color: 'var(--tx)' }}>
                  API keys
                </h2>
                <p className="m-0 mt-1 text-[13px]" style={{ color: 'var(--mut)' }}>
                  Connect your own provider keys. Calls are billed to your provider accounts.
                </p>
              </div>
              {!loading && !loadError && (
                <span className="font-mono text-[12px]" style={{ color: 'var(--mut)' }} role="status">
                  {providers.filter((p) => connected(p.id)).length} of {providers.length} connected
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="search" style={{ maxWidth: 'none', flex: '1 1 220px' }}>
                <Search size={14} strokeWidth={2} aria-hidden="true" />
                <input
                  className="input"
                  style={{ height: 34, fontSize: 13, paddingRight: 12 }}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
                  placeholder="Search providers"
                  aria-label="Search providers"
                />
              </div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by stage">
                {FILTERS.map((f) => (
                  <button
                    key={f}
                    type="button"
                    className="ak-pill"
                    data-active={filter === f || undefined}
                    aria-pressed={filter === f}
                    onClick={() => setFilter(f)}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            <div className="ak-list">
              {loading && (
                <p className="m-0 flex items-center gap-2 px-4 py-8 text-[13px]" style={{ color: 'var(--mut)' }}>
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                  Loading…
                </p>
              )}
              {loadError && (
                <p className="m-0 px-4 py-8 text-center text-[13px]" style={{ color: 'var(--mut)' }}>
                  Couldn&apos;t load your API keys. Keys need the server to run with accounts (MongoDB mode).
                </p>
              )}
              {!loading &&
                !loadError &&
                rows.map((p) => (
                  <KeyRow
                    key={p.id}
                    provider={p}
                    status={keys?.[p.id]}
                    usedBy={usage[p.id] ?? 0}
                    flash={flash[p.id]}
                    editing={open === p.id}
                    confirming={confirm === p.id}
                    menuOpen={menu === p.id}
                    onOpen={() => {
                      setOpen(p.id);
                      setConfirm(null);
                      setMenu(null);
                    }}
                    onClose={() => {
                      setOpen(null);
                      setConfirm(null);
                    }}
                    onToggleMenu={() => {
                      setMenu((m) => (m === p.id ? null : p.id));
                      setConfirm(null);
                    }}
                    onAskRemove={() => {
                      setConfirm(p.id);
                      setOpen(null);
                      setMenu(null);
                    }}
                    onTest={() => void test(p)}
                    onRemove={() => void remove(p)}
                    onSaved={(next, verified) => {
                      setKeys(next);
                      setOpen(null);
                      if (verified) setFlash(p.id, 'Key verified', 'ok');
                      else setFlash(p.id, `Key saved · couldn't verify with ${p.label}`, 'mut');
                    }}
                  />
                ))}
              {!loading && !loadError && rows.length === 0 && (
                <p className="m-0 px-4 py-8 text-center text-[13px]" style={{ color: 'var(--mut)' }}>
                  No providers match.
                </p>
              )}
            </div>

            <p className="m-0 flex items-start gap-2.5 text-[12.5px] leading-[1.5]" style={{ color: 'var(--mut)' }}>
              <ShieldCheck size={14} strokeWidth={1.8} className="mt-[2px] flex-shrink-0" aria-hidden="true" />
              <span>
                Keys are encrypted at rest and used only for your calls. If a call needs a provider you
                haven&apos;t connected, it fails and tells you which key to add. We never bill calls to our own
                account.
              </span>
            </p>
          </section>

          <section id="account" className="flex flex-col gap-2" aria-labelledby="account-title">
            <h2 id="account-title" className="m-0 text-[16px] font-semibold" style={{ color: 'var(--tx)' }}>
              Account
            </h2>
            <p className="m-0 text-[13px]" style={{ color: 'var(--mut)' }}>
              More account preferences are coming soon.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}

function KeyRow({
  provider: p,
  status,
  usedBy,
  flash,
  editing,
  confirming,
  menuOpen,
  onOpen,
  onClose,
  onToggleMenu,
  onAskRemove,
  onTest,
  onRemove,
  onSaved,
}: {
  provider: KeyProviderEntry;
  status: KeysResponse[string] | undefined;
  usedBy: number;
  flash: Flash | undefined;
  editing: boolean;
  confirming: boolean;
  menuOpen: boolean;
  onOpen: () => void;
  onClose: () => void;
  onToggleMenu: () => void;
  onAskRemove: () => void;
  onTest: () => void;
  onRemove: () => void;
  onSaved: (keys: KeysResponse, verified: boolean) => void;
}) {
  const [draft, setDraft] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const con = Boolean(status?.configured);
  const inputId = `ak-input-${p.id}`;

  // A closed form forgets what was typed: a half-pasted key shouldn't linger.
  useEffect(() => {
    if (!editing) {
      setDraft('');
      setShow(false);
      setError(null);
    }
  }, [editing]);

  const save = async () => {
    if (!draft.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { keys, verified } = await saveKey(p.id, draft.trim());
      onSaved(keys, verified);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save key');
    } finally {
      setBusy(false);
    }
  };

  const meta: Flash = flash ?? {
    text: con ? (usedBy ? `Used by ${agentsText(usedBy)}` : 'Connected · not used by any agent') : 'Not connected',
    tone: 'mut',
  };

  return (
    <div className="ak-row" id={`ak-${p.id}`}>
      <div className="ak-line">
        <span className="ak-badge" aria-hidden="true">
          {p.mono}
        </span>
        <div className="flex min-w-0 flex-col gap-[3px]" style={{ flex: '1 1 160px' }}>
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[14px] font-medium" style={{ color: 'var(--tx)' }}>
              {p.label}
            </span>
            <span className="ak-stages">{p.stages.join(' · ')}</span>
          </span>
          <span className="text-[12.5px]" style={{ color: TONE_COLOR[meta.tone] }} aria-live="polite">
            {meta.text}
          </span>
        </div>

        {con && !editing && (
          <span className="ak-actions">
            <span
              className="flex items-center gap-[7px] whitespace-nowrap font-mono text-[12px]"
              style={{ color: 'var(--tx2)' }}
            >
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--ok)' }} aria-hidden="true" />
              <span className="sr-only">Key ending in</span>•••• {status?.last4}
            </span>
            <div data-ak-menu className="relative">
              <button
                type="button"
                className="ak-icon"
                aria-label={`${p.label} key actions`}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={onToggleMenu}
              >
                <MoreHorizontal size={16} strokeWidth={2} aria-hidden="true" />
              </button>
              {menuOpen && (
                <div role="menu" className="menu" style={{ position: 'absolute', right: 0, top: 'calc(100% + 4px)', zIndex: 5, minWidth: 170, padding: 4 }}>
                  <button type="button" role="menuitem" className="menu__item" onClick={onTest}>
                    Test key
                  </button>
                  <button type="button" role="menuitem" className="menu__item" onClick={onOpen}>
                    Replace key
                  </button>
                  <div className="menu__sep" />
                  <button type="button" role="menuitem" className="menu__item" data-danger onClick={onAskRemove}>
                    Remove
                  </button>
                </div>
              )}
            </div>
          </span>
        )}

        {!con && !editing && (
          <span className="ak-actions">
            {p.consoleUrl && (
              <a
                href={p.consoleUrl}
                target="_blank"
                rel="noreferrer"
                className="whitespace-nowrap text-[12.5px] hover:underline"
                style={{ color: 'var(--mut)' }}
              >
                Get a key ↗<span className="sr-only"> (opens {p.label} in a new tab)</span>
              </a>
            )}
            <button type="button" className="ak-outline" onClick={onOpen}>
              Connect
            </button>
          </span>
        )}
      </div>

      {editing && (
        <div className="ak-panel">
          <div className="flex flex-wrap gap-2">
            <div className="relative" style={{ flex: '1 1 260px' }}>
              <label htmlFor={inputId} className="sr-only">
                {p.label} API key
              </label>
              <input
                id={inputId}
                className="ak-input"
                type={show ? 'text' : 'password'}
                autoComplete="off"
                spellCheck={false}
                autoFocus
                placeholder={p.keyPlaceholder}
                value={draft}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? `${inputId}-err` : undefined}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void save();
                  if (e.key === 'Escape') onClose();
                }}
              />
              <button
                type="button"
                className="ak-icon absolute right-1 top-1"
                style={{ width: 28, height: 28 }}
                aria-label={show ? 'Hide key' : 'Show key'}
                aria-pressed={show}
                onClick={() => setShow((s) => !s)}
              >
                {show ? <EyeOff size={15} strokeWidth={1.8} aria-hidden="true" /> : <Eye size={15} strokeWidth={1.8} aria-hidden="true" />}
              </button>
            </div>
            <button
              type="button"
              className="ak-save"
              data-busy={busy || undefined}
              disabled={!draft.trim() || busy}
              onClick={() => void save()}
            >
              {busy && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
              {busy ? 'Verifying' : con ? 'Replace' : 'Save'}
            </button>
            <button
              type="button"
              className="h-9 rounded-[8px] px-3 text-[13px] font-medium hover:text-[var(--tx)]"
              style={{ color: 'var(--mut)' }}
              onClick={onClose}
            >
              Cancel
            </button>
          </div>
          {error && (
            <span id={`${inputId}-err`} className="text-[12.5px]" style={{ color: 'var(--bad)' }} role="alert">
              {error}
            </span>
          )}
        </div>
      )}

      {confirming && (
        <div className="ak-confirm" role="alertdialog" aria-label={`Remove the ${p.label} key`}>
          <span>
            {usedBy
              ? `${agentsText(usedBy)} ${usedBy === 1 ? 'uses' : 'use'} this key. Their calls will fail until you add a new one.`
              : `Remove the ${p.label} key?`}
          </span>
          <span className="flex gap-2">
            <button type="button" className="ak-outline" style={{ background: 'var(--bg)' }} onClick={onClose} autoFocus>
              Cancel
            </button>
            <button type="button" className="ak-danger" onClick={onRemove}>
              Remove key
            </button>
          </span>
        </div>
      )}
    </div>
  );
}
