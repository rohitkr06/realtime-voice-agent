'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { LiveKitRoom } from '@livekit/components-react';
import { motion } from 'motion/react';
import { Mic, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { fetchAgents, type Agent } from '@/lib/api/agents';
import type { CallSummary } from '@/lib/api/calls';
import { voiceRoomOptions } from '@/lib/livekit/config';
import { useVoiceSession } from '../hooks/useVoiceSession';
import type { VoiceState } from '../types';
import { ConsoleTopBar } from './ConsoleTopBar';
import { ConsoleRail } from './ConsoleRail';
import { NoAgentSessionsRail, RecentSessionsRail } from './ConsoleSessionsRail';
import { ParticleOrb } from './ParticleOrb';
import { StatusIndicator } from './StatusIndicator';
import { VoiceRoom, type EndedSummary } from './VoiceRoom';

const ENTER = { duration: 0.32, ease: [0.22, 1, 0.36, 1] as const };

export function VoiceExperience() {
  const searchParams = useSearchParams();
  const { phase, connection, error, start, stop, signalAgentError, reportError, interrupt, sendText, editPrompt } =
    useVoiceSession();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [agentsLoaded, setAgentsLoaded] = useState(false);
  const [selectedAgentId, setSelectedAgentId] = useState(
    () => searchParams.get('agentId') ?? '',
  );
  const [recentCalls, setRecentCalls] = useState<CallSummary[] | null>(null);
  const [ended, setEnded] = useState<EndedSummary | null>(null);

  useEffect(() => {
    void fetchAgents()
      .then((list) => {
        setAgents(list);
        const fromQuery = searchParams.get('agentId');
        if (fromQuery && list.some((a) => a.agentId === fromQuery)) {
          setSelectedAgentId(fromQuery);
        } else if (!selectedAgentId && list.length > 0) {
          setSelectedAgentId(list[0].agentId);
        }
      })
      .catch(() => setAgents([]))
      .finally(() => setAgentsLoaded(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // True when the user explicitly triggered the disconnect (button or reconnect).
  // When LiveKit fires onDisconnected without this being set, the disconnect
  // came from the agent/backend side and should surface as an error.
  const userInitiatedDisconnect = useRef(false);
  // The agent's fatal notice (e.g. "the language model failed"), shown on the
  // error screen instead of a generic message once the room is gone.
  const agentFatalMessage = useRef<string | null>(null);
  const handleFatal = useCallback((message: string) => {
    agentFatalMessage.current = message;
  }, []);

  const handleTalk = useCallback(() => {
    userInitiatedDisconnect.current = false;
    agentFatalMessage.current = null;
    setEnded(null);
    void start(selectedAgentId ? { agentConfig: { agentId: selectedAgentId } } : undefined);
  }, [start, selectedAgentId]);

  const handleDisconnect = useCallback(() => {
    userInitiatedDisconnect.current = true;
    stop();
  }, [stop]);

  const handleReconnect = useCallback(() => {
    userInitiatedDisconnect.current = true;
    stop();
    setEnded(null);
    void start(selectedAgentId ? { agentConfig: { agentId: selectedAgentId } } : undefined);
  }, [stop, start, selectedAgentId]);

  const handleRoomDisconnected = useCallback(() => {
    if (userInitiatedDisconnect.current) {
      stop();
    } else {
      signalAgentError(agentFatalMessage.current ?? undefined);
    }
    userInitiatedDisconnect.current = false;
    agentFatalMessage.current = null;
  }, [stop, signalAgentError]);

  const handleRoomError = useCallback(
    (err: Error) => {
      const msg = err.message || '';
      if (err.name === 'NotAllowedError' || /permission denied|not allowed/i.test(msg)) {
        reportError('Microphone access is blocked. Allow microphone access in your browser and try again.');
      } else if (/timeout|timed out/i.test(msg)) {
        reportError('The voice provider took too long to respond. Try again in a moment.');
      } else {
        reportError('Could not connect to the call. Try again.');
      }
    },
    [reportError],
  );

  const isConnected = phase === 'connected' && connection !== null;
  const selectedAgent = useMemo(
    () => agents.find((a) => a.agentId === selectedAgentId) ?? null,
    [agents, selectedAgentId],
  );
  const hasAgents = agents.length > 0;
  const isFirstRun = recentCalls !== null && recentCalls.length === 0;

  // Space to start (Ready only); handled here since Mute/Esc need LiveKit
  // context and are wired inside VoiceRoom while a session is live.
  useEffect(() => {
    if (isConnected || phase === 'requesting' || !hasAgents) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && /input|textarea|select/i.test(target.tagName)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        handleTalk();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isConnected, phase, hasAgents, handleTalk]);

  const landingState: VoiceState =
    phase === 'error' ? 'error' : phase === 'requesting' ? 'connecting' : 'idle';

  const showEnded = ended !== null && !isConnected && phase !== 'requesting';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ConsoleTopBar
        agents={agents}
        selectedAgentId={selectedAgentId}
        onSelectAgent={(id) => {
          setSelectedAgentId(id);
          setEnded(null);
        }}
        selectedAgent={selectedAgent}
        locked={isConnected || phase === 'requesting'}
      />

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5 lg:flex-row lg:overflow-hidden">
        {isConnected && connection ? (
          <LiveKitRoom
            serverUrl={connection.serverUrl}
            token={connection.token}
            connect
            audio
            video={false}
            options={voiceRoomOptions}
            onDisconnected={handleRoomDisconnected}
            onError={handleRoomError}
            className="contents"
          >
            <VoiceRoom
              agent={selectedAgent}
              callId={connection.callId}
              onDisconnect={handleDisconnect}
              onReconnect={handleReconnect}
              onInterrupt={interrupt}
              onSendText={sendText}
              onEditPrompt={editPrompt}
              onEnded={setEnded}
              onFatal={handleFatal}
              onAgentHangUp={handleDisconnect}
            />
          </LiveKitRoom>
        ) : showEnded && ended ? (
          <EndedView summary={ended} onTalkAgain={handleTalk} />
        ) : (
          <>
            <div className="flex min-h-[420px] w-full flex-1 flex-col items-center justify-center gap-6 lg:min-h-0">
              {!hasAgents ? (
                <NoAgentCard onTrySample={handleTalk} loading={phase === 'requesting'} />
              ) : (
                <ReadyStage
                  agent={selectedAgent}
                  landingState={landingState}
                  loading={phase === 'requesting'}
                  errorMessage={phase === 'error' ? error : null}
                  isFirstRun={isFirstRun}
                  onTalk={handleTalk}
                />
              )}
            </div>
            <div className="w-full flex-none lg:w-[380px] xl:w-[420px]">
              <ConsoleRail title="Sessions">
                {!hasAgents ? (
                  <NoAgentSessionsRail />
                ) : selectedAgentId ? (
                  <RecentSessionsRail agentId={selectedAgentId} onLoaded={setRecentCalls} />
                ) : (
                  <NoAgentSessionsRail />
                )}
              </ConsoleRail>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ─── No agent ──────────────────────────────────────────────────────────────

function NoAgentCard({
  onTrySample,
  loading,
}: {
  /** Starts a session with no agentId — the backend's own default config, so
   *  there's something to talk to before an agent is ever created. */
  onTrySample: () => void;
  loading: boolean;
}) {
  const steps = [
    { title: 'Write the prompt', body: 'What the agent knows and how it behaves' },
    { title: 'Pick a voice', body: '12 voices, previewable' },
    { title: 'Talk to it here', body: 'No phone number required' },
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={ENTER}
      className="w-full max-w-[440px] rounded-lg p-6"
      style={{ border: '1px solid var(--line-hairline)', background: 'var(--surface-card)' }}
    >
      <h2 className="text-title-md font-medium" style={{ color: 'var(--fg-ink)' }}>
        Create your first agent
      </h2>
      <p className="mt-1 text-body" style={{ color: 'var(--fg-muted)' }}>
        Three steps and this page becomes a live console.
      </p>

      <ol className="mt-5 flex flex-col">
        {steps.map((step, i) => (
          <li
            key={step.title}
            className="flex items-start gap-3 py-3"
            style={{ borderTop: i > 0 ? '1px solid var(--line-hairline)' : undefined }}
          >
            <span
              className="num flex h-6 w-6 flex-none items-center justify-center rounded-pill text-micro"
              style={{ border: '1px solid var(--line-strong)', color: 'var(--fg-muted)' }}
            >
              {i + 1}
            </span>
            <span className="flex flex-col">
              <span className="text-nav font-medium" style={{ color: 'var(--fg-ink)' }}>
                {step.title}
              </span>
              <span className="text-caption" style={{ color: 'var(--fg-muted)' }}>
                {step.body}
              </span>
            </span>
          </li>
        ))}
      </ol>

      <div className="mt-5 flex items-center gap-2">
        <Button variant="primary" onClick={() => (window.location.href = '/agents')}>
          Create agent
        </Button>
        <Button variant="secondary" loading={loading} onClick={onTrySample}>
          {!loading && <Sparkles size={14} strokeWidth={2} aria-hidden="true" />}
          {loading ? 'Connecting' : 'Try a sample agent'}
        </Button>
      </div>
    </motion.div>
  );
}

// ─── Ready / First run ─────────────────────────────────────────────────────

function ReadyStage({
  agent,
  landingState,
  loading,
  errorMessage,
  isFirstRun,
  onTalk,
}: {
  agent: Agent | null;
  landingState: VoiceState;
  loading: boolean;
  errorMessage?: string | null;
  isFirstRun: boolean;
  onTalk: () => void;
}) {
  const hint =
    landingState === 'error'
      ? errorMessage ?? 'The session could not be established.'
      : isFirstRun
        ? 'First session with this agent · nothing is recorded until you start'
        : 'Microphone connected · session not recorded until you start';

  return (
    <motion.div
      initial={{ scale: 0.96 }}
      animate={{ scale: 1 }}
      transition={ENTER}
      className="flex flex-col items-center gap-6"
    >
      <div className="flex aspect-square w-full items-center justify-center" style={{ maxWidth: 240 }}>
        <ParticleOrb size={240} state={landingState} />
      </div>

      <StatusIndicator
        state={landingState}
        label={landingState === 'idle' ? 'Ready' : undefined}
      />

      <p
        className="max-w-[380px] text-center text-caption"
        style={{ color: landingState === 'error' ? 'var(--status-error)' : 'var(--fg-muted)' }}
      >
        {hint}
      </p>

      <Button variant="primary" loading={loading} onClick={onTalk}>
        {!loading && <Mic size={16} strokeWidth={2} aria-hidden="true" />}
        {loading ? 'Connecting' : landingState === 'error' ? 'Try again' : 'Start talking'}
      </Button>

      {landingState !== 'error' && !loading && (
        <p className="num text-micro" style={{ color: 'var(--fg-muted)' }}>
          Space to start · M to mute · Esc to end
        </p>
      )}

      {agent?.greeting && landingState === 'idle' && !loading && (
        <p className="max-w-[380px] text-center text-micro" style={{ color: 'var(--fg-muted)' }}>
          Opens with: &ldquo;{truncate(agent.greeting, 84)}&rdquo;
        </p>
      )}
    </motion.div>
  );
}

// ─── Ended ──────────────────────────────────────────────────────────────────

function EndedView({
  summary,
  onTalkAgain,
}: {
  summary: EndedSummary;
  onTalkAgain: () => void;
}) {
  return (
    <>
      <div className="flex min-h-[420px] w-full flex-1 flex-col items-center justify-center gap-6 lg:min-h-0">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={ENTER}
          className="w-full max-w-[420px] rounded-lg p-5"
          style={{ border: '1px solid var(--line-hairline)', background: 'var(--surface-card)' }}
        >
          <div className="flex items-baseline justify-between">
            <span className="text-nav font-medium" style={{ color: 'var(--fg-ink)' }}>
              Session ended
            </span>
            <span className="num text-caption" style={{ color: 'var(--fg-muted)' }}>
              {formatElapsed(summary.elapsedSec)} · {summary.turnCount} {summary.turnCount === 1 ? 'turn' : 'turns'}
            </span>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-3">
            {[
              { label: 'Turns', value: String(summary.turnCount) },
              {
                label: 'Median',
                value: summary.medianLatencyMs != null ? `${(summary.medianLatencyMs / 1000).toFixed(1)}s` : '—',
              },
              { label: 'Cost', value: summary.costUsd != null ? `$${summary.costUsd.toFixed(4)}` : '—' },
            ].map((cell) => (
              <div key={cell.label} className="flex flex-col gap-1 rounded-md p-2.5" style={{ background: 'var(--surface-recessed)' }}>
                <span className="text-overline" style={{ color: 'var(--fg-muted)' }}>
                  {cell.label}
                </span>
                <span className="num text-body font-medium" style={{ color: 'var(--fg-ink)' }}>
                  {cell.value}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-4 flex items-center gap-2">
            <Button variant="primary" onClick={onTalkAgain}>
              Talk again
            </Button>
            <Button variant="secondary" onClick={() => (window.location.href = `/calls/${summary.callId}`)}>
              Open call detail
            </Button>
          </div>
        </motion.div>
      </div>

      <div className="w-full flex-none lg:w-[380px] xl:w-[420px]">
        <ConsoleRail title="Transcript">
          {summary.lines.length === 0 ? (
            <p className="text-body" style={{ color: 'var(--fg-muted)' }}>
              No conversation was captured for this call.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {summary.lines.map((line) => (
                <li key={line.id} className="text-caption" style={{ color: 'var(--fg-body)' }}>
                  <span className="font-medium" style={{ color: 'var(--fg-ink)' }}>
                    {line.role === 'assistant' ? 'Agent' : 'You'}:
                  </span>{' '}
                  {line.text}
                </li>
              ))}
            </ul>
          )}
        </ConsoleRail>
      </div>
    </>
  );
}

function formatElapsed(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function truncate(text: string, max: number): string {
  const clean = text.trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}
