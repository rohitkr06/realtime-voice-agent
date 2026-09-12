'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { Agent } from '@/lib/api/agents';

const HAIRLINE = '1px solid var(--line-hairline)';

/** Provider ids are lowercase api slugs; present them as product names. */
const PROVIDER_LABELS: Record<string, string> = {
  openai: 'openai',
  claude: 'claude',
  anthropic: 'claude',
  deepgram: 'deepgram',
  elevenlabs: 'elevenlabs',
  cartesia: 'cartesia',
};

function providerLabel(id?: string): string | null {
  if (!id) return null;
  return PROVIDER_LABELS[id.toLowerCase()] ?? id;
}

/**
 * Persistent shell chrome — agent identity on the left, read-only pipeline
 * chips on the right. Never overlaps the stage below it: the row wraps and
 * grows in height instead, so a long agent name or a fourth chip pushes the
 * stage down rather than clipping.
 */
export function ConsoleTopBar({
  agents,
  selectedAgentId,
  onSelectAgent,
  selectedAgent,
  locked,
}: {
  agents: Agent[];
  selectedAgentId: string;
  onSelectAgent: (agentId: string) => void;
  selectedAgent: Agent | null;
  /** True mid-session — switching agents would do nothing until you restart. */
  locked: boolean;
}) {
  const name = selectedAgent?.name ?? 'No agent selected';
  const initial = (selectedAgent?.name ?? 'A').trim().charAt(0).toUpperCase() || 'A';

  const chips = [
    providerLabel(selectedAgent?.defaultProviders?.llm),
    selectedAgent?.voiceId
      ? [providerLabel(selectedAgent?.defaultProviders?.tts), selectedAgent.voiceId].filter(Boolean).join(' · ')
      : providerLabel(selectedAgent?.defaultProviders?.tts),
    selectedAgent?.language,
  ].filter((c): c is string => Boolean(c));

  return (
    <div
      className="flex flex-none flex-wrap items-center gap-3 px-6 py-3"
      style={{ borderBottom: HAIRLINE, background: 'var(--surface-card)' }}
    >
      <AgentPicker
        agents={agents}
        selectedAgentId={selectedAgentId}
        onSelectAgent={onSelectAgent}
        name={name}
        initial={initial}
        subtitle={selectedAgent ? 'Custom pipeline' : agents.length ? 'Choose an agent' : 'Create one to begin'}
        locked={locked || agents.length === 0}
      />

      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {chips.map((c, i) => (
            <span key={`${i}-${c}`} className="badge font-mono">
              {c}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function AgentPicker({
  agents,
  selectedAgentId,
  onSelectAgent,
  name,
  initial,
  subtitle,
  locked,
}: {
  agents: Agent[];
  selectedAgentId: string;
  onSelectAgent: (agentId: string) => void;
  name: string;
  initial: string;
  subtitle: string;
  locked: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => !locked && setOpen((v) => !v)}
        disabled={locked}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="focus-inset flex items-center gap-2.5 rounded-md py-1 pl-1 pr-2 transition-colors duration-[120ms] disabled:cursor-default hover:enabled:bg-[var(--surface-hover)]"
      >
        <span
          className="flex h-8 w-8 flex-none items-center justify-center rounded-md text-caption font-medium"
          style={{ background: 'var(--surface-selected)', color: 'var(--fg-ink)' }}
          aria-hidden
        >
          {initial}
        </span>
        <span className="flex flex-col items-start leading-tight">
          <span className="text-nav font-medium" style={{ color: 'var(--fg-ink)' }}>
            {name}
          </span>
          <span className="text-caption" style={{ color: 'var(--fg-muted)' }}>
            {subtitle}
          </span>
        </span>
        {!locked && agents.length > 0 && (
          <ChevronDown
            size={14}
            strokeWidth={2}
            aria-hidden="true"
            className="transition-transform duration-[120ms]"
            style={{ color: 'var(--fg-muted)', transform: open ? 'rotate(180deg)' : undefined }}
          />
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            role="listbox"
            aria-label="Choose which agent to talk to"
            className="absolute left-0 top-full z-20 mt-2 w-64 overflow-hidden rounded-md py-1"
            style={{ background: 'var(--surface-card)', border: HAIRLINE, boxShadow: 'var(--shadow-soft)' }}
          >
            {agents.map((agent) => {
              const active = agent.agentId === selectedAgentId;
              return (
                <button
                  key={agent.agentId}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    onSelectAgent(agent.agentId);
                    setOpen(false);
                  }}
                  className="focus-inset flex w-full items-center gap-2 px-3 py-2 text-left text-caption transition-colors duration-[120ms] hover:bg-[var(--surface-hover)]"
                  style={{ color: active ? 'var(--fg-ink)' : 'var(--fg-body)' }}
                >
                  {agent.name}
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
