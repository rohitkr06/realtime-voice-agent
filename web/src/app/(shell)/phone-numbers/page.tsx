'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { AlertCircle, ChevronDown, Phone, Plus, RefreshCw, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/Section';
import { RowMenu } from '@/components/ui/RowMenu';
import { useToast } from '@/components/ui/Toast';
import { fetchAgents, updateAgent, type Agent } from '@/lib/api/agents';
import { listOwnedNumbers, releaseNumber, type OwnedNumber } from '@/lib/api/twilio';
import { BuyNumberModal, capabilityLabel } from '@/features/agents/components/BuyNumberModal';

/* Number · Answered by · Monthly · Added · ⋯ */
const LISTING_GEOMETRY = {
  '--page-max': '1200px',
  '--listing-columns': 'minmax(180px, 1.4fr) minmax(200px, 1.4fr) 120px 110px 32px',
  '--listing-min-width': '720px',
  '--row-height': '60px',
} as CSSProperties;

interface NumberRow {
  phoneNumber: string;
  /** Present when Twilio listed the number — needed to release it. */
  owned: OwnedNumber | null;
  attachedAgent: Agent | null;
}

export default function PhoneNumbersPage() {
  const [rows, setRows] = useState<NumberRow[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showBuy, setShowBuy] = useState(false);
  const [busyNumber, setBusyNumber] = useState<string | null>(null);
  const [confirmRelease, setConfirmRelease] = useState<NumberRow | null>(null);
  const { toast, showToast } = useToast();
  // Numbers bought (or detached) this session, so they stay listed even when
  // the Twilio number list can't be fetched.
  const recentlyBought = useRef(new Set<string>());

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // The owned list needs Twilio credentials; without them the page still
      // works from agent assignments alone, exactly as it did before.
      const [agentList, owned] = await Promise.all([
        fetchAgents(),
        listOwnedNumbers().catch(() => null),
      ]);
      setAgents(agentList);

      const byNumber = new Map<string, NumberRow>();
      const add = (phoneNumber: string, ownedNumber: OwnedNumber | null) => {
        const existing = byNumber.get(phoneNumber);
        if (existing) {
          existing.owned ??= ownedNumber;
          return;
        }
        byNumber.set(phoneNumber, {
          phoneNumber,
          owned: ownedNumber,
          attachedAgent: agentList.find((a) => a.phoneNumber === phoneNumber) ?? null,
        });
      };
      owned?.forEach((n) => add(n.phoneNumber, n));
      agentList.forEach((a) => a.phoneNumber && add(a.phoneNumber, null));
      recentlyBought.current.forEach((p) => add(p, null));

      setRows([...byNumber.values()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load phone numbers');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** Move a number to another agent (or to nobody). Detach first, then attach. */
  const assign = async (row: NumberRow, nextAgentId: string) => {
    const current = row.attachedAgent;
    if ((current?.agentId ?? '') === nextAgentId) return;
    setBusyNumber(row.phoneNumber);
    try {
      if (current) await updateAgent(current.agentId, { phoneNumber: null });
      if (nextAgentId) await updateAgent(nextAgentId, { phoneNumber: row.phoneNumber });
      recentlyBought.current.add(row.phoneNumber);
      const next = agents.find((a) => a.agentId === nextAgentId);
      showToast(next ? `${row.phoneNumber} is now answered by ${next.name}` : `${row.phoneNumber} unassigned`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update the number');
    } finally {
      setBusyNumber(null);
    }
  };

  const copyNumber = async (phoneNumber: string) => {
    try {
      await navigator.clipboard.writeText(phoneNumber);
      showToast('Number copied');
    } catch {
      showToast('Could not copy to the clipboard');
    }
  };

  const release = async (row: NumberRow) => {
    if (!row.owned) return;
    setBusyNumber(row.phoneNumber);
    try {
      if (row.attachedAgent) await updateAgent(row.attachedAgent.agentId, { phoneNumber: null });
      await releaseNumber(row.owned.sid);
      recentlyBought.current.delete(row.phoneNumber);
      showToast(`${row.phoneNumber} released`);
      setConfirmRelease(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to release the number');
      setConfirmRelease(null);
    } finally {
      setBusyNumber(null);
    }
  };

  const hasNumbers = rows.length > 0;

  return (
    <div style={LISTING_GEOMETRY}>
      <header className="page__header">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="page__title">Phone numbers</h1>
          <p className="page__meta m-0">
            Buy a Twilio number and attach it to an agent so inbound calls are answered
            automatically.
          </p>
        </div>
        {/* Hidden while the list is empty: the empty state owns the only Buy CTA. */}
        {hasNumbers && !loading && (
          <Button variant="primary" size="lg" onClick={() => setShowBuy(true)}>
            <Plus size={17} strokeWidth={2.2} aria-hidden="true" />
            Buy a number
          </Button>
        )}
      </header>

      <div className="page__body">
        <div className="flex flex-col gap-6">
          <div className="page-toolbar">
            <span className="text-[13px]" style={{ color: 'var(--mut)' }} role="status">
              {loading ? 'Loading…' : `${rows.length} number${rows.length !== 1 ? 's' : ''}`}
            </span>
            <Button
              variant="secondary"
              size="sm"
              className="ml-auto"
              onClick={() => void load()}
              disabled={loading}
            >
              <RefreshCw size={14} strokeWidth={2} aria-hidden="true" className={loading ? 'animate-spin' : ''} />
              Refresh
            </Button>
          </div>

          {error && (
            <div className="card flex items-start gap-3" role="alert">
              <AlertCircle
                size={16}
                strokeWidth={2}
                aria-hidden="true"
                style={{ color: 'var(--bad)', flexShrink: 0, marginTop: 1 }}
              />
              <p className="m-0 text-[13px] leading-[1.5]" style={{ color: 'var(--tx2)' }}>
                {error}
              </p>
            </div>
          )}

          {loading ? (
            <NumbersSkeleton />
          ) : !hasNumbers ? (
            <EmptyNumbers onBuy={() => setShowBuy(true)} />
          ) : (
            <div className="listing-scroll" data-fit="720">
              <div className="listing" role="table" aria-label="Phone numbers">
                <div className="listing__head" role="row">
                  <span role="columnheader">Number</span>
                  <span role="columnheader">Answered by</span>
                  <span role="columnheader">Monthly</span>
                  <span role="columnheader">Added</span>
                  <span role="columnheader">
                    <span className="sr-only">Actions</span>
                  </span>
                </div>
                {rows.map((row) => (
                  <NumberRowView
                    key={row.phoneNumber}
                    row={row}
                    agents={agents}
                    busy={busyNumber === row.phoneNumber}
                    onAssign={(agentId) => void assign(row, agentId)}
                    onCopy={() => void copyNumber(row.phoneNumber)}
                    onRelease={() => setConfirmRelease(row)}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {showBuy && (
        <BuyNumberModal
          onClose={() => setShowBuy(false)}
          onPurchased={async (phoneNumber) => {
            recentlyBought.current.add(phoneNumber);
            setShowBuy(false);
            showToast(`${phoneNumber} purchased`);
            await load();
          }}
        />
      )}

      {confirmRelease && (
        <ReleaseDialog
          row={confirmRelease}
          busy={busyNumber === confirmRelease.phoneNumber}
          onCancel={() => setConfirmRelease(null)}
          onConfirm={() => void release(confirmRelease)}
        />
      )}

      {toast}
    </div>
  );
}

function NumberRowView({
  row,
  agents,
  busy,
  onAssign,
  onCopy,
  onRelease,
}: {
  row: NumberRow;
  agents: Agent[];
  busy: boolean;
  onAssign: (agentId: string) => void;
  onCopy: () => void;
  onRelease: () => void;
}) {
  const { phoneNumber, owned, attachedAgent } = row;
  // An agent answers at most one number, so only free agents (and the current
  // one) are offered.
  const options = agents.filter((a) => !a.phoneNumber || a.agentId === attachedAgent?.agentId);

  return (
    <div className="listing__row" role="row">
      <span className="flex min-w-0 flex-col gap-0.5" role="cell">
        <span className="truncate font-mono text-[14px] font-medium" style={{ color: 'var(--tx)' }}>
          {phoneNumber}
        </span>
        <span className="text-[12px]" style={{ color: 'var(--mut)' }}>
          Twilio · {owned ? capabilityLabel(owned.capabilities) : 'Voice'}
        </span>
      </span>

      <span role="cell" className="min-w-0">
        <span className="select-wrap w-full max-w-[220px]">
          <select
            className="select"
            style={{ height: 34, fontSize: 13 }}
            value={attachedAgent?.agentId ?? ''}
            disabled={busy}
            aria-label={`Agent answering ${phoneNumber}`}
            onChange={(e) => onAssign(e.target.value)}
          >
            <option value="">Unassigned</option>
            {options.map((a) => (
              <option key={a.agentId} value={a.agentId}>
                {a.name}
              </option>
            ))}
          </select>
          <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
        </span>
      </span>

      {/* Twilio's owned-number API carries no price; only search results do. */}
      <span className="font-mono" role="cell" style={{ color: 'var(--faint)' }} title="Price not reported by Twilio for owned numbers">
        —
      </span>

      <span role="cell" style={{ color: owned?.dateCreated ? 'var(--mut)' : 'var(--faint)' }}>
        {owned?.dateCreated
          ? new Date(owned.dateCreated).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
          : '—'}
      </span>

      <span role="cell">
        <RowMenu
          label={`Actions for ${phoneNumber}`}
          items={[
            { label: 'Copy number', onSelect: onCopy },
            // Releasing needs the Twilio SID, which only the owned list provides.
            ...(owned ? [{ label: 'Release number', onSelect: onRelease, danger: true }] : []),
          ]}
        />
      </span>
    </div>
  );
}

function ReleaseDialog({
  row,
  busy,
  onCancel,
  onConfirm,
}: {
  row: NumberRow;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);

  return (
    <div className="scrim" role="dialog" aria-modal="true" aria-labelledby="release-title">
      <button type="button" aria-label="Close" className="absolute inset-0 cursor-default" onClick={() => !busy && onCancel()} />
      <div className="modal relative">
        <div className="modal__head items-center">
          <h2 className="modal__title" id="release-title">
            Release {row.phoneNumber}?
          </h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={() => !busy && onCancel()}>
            <X size={16} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
        <p className="modal__hint">
          The number goes back to Twilio and stops taking calls immediately
          {row.attachedAgent ? `, and ${row.attachedAgent.name} no longer answers it` : ''}. This
          cannot be undone.
        </p>
        <div className="modal__actions">
          <Button variant="secondary" size="sm" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button variant="danger" size="sm" loading={busy} onClick={onConfirm}>
            Release number
          </Button>
        </div>
      </div>
    </div>
  );
}

function EmptyNumbers({ onBuy }: { onBuy: () => void }) {
  return (
    <EmptyState
      icon={Phone}
      title="No phone numbers yet"
      description="Buy a Twilio number and attach it to an agent. Inbound calls will automatically start a voice session with the assigned agent."
      action={
        <Button variant="primary" size="lg" onClick={onBuy}>
          <Plus size={17} strokeWidth={2.2} aria-hidden="true" />
          Buy a number
        </Button>
      }
    />
  );
}

/* Bars at the row pitch on a flat fill — the header stays live, nothing shimmers. */
function NumbersSkeleton() {
  return (
    <div className="listing-scroll" aria-hidden="true">
      <div className="listing">
        <div className="listing__head" />
        {[...Array(3)].map((_, i) => (
          <div key={i} className="flex items-center px-5" style={{ height: 'var(--row-height)' }}>
            <div className="w-full" style={{ height: 30, background: 'var(--hov)', borderRadius: 8 }} />
          </div>
        ))}
      </div>
    </div>
  );
}
