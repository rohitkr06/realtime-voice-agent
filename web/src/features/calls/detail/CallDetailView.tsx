'use client';

import Link from 'next/link';
import { useCallback, useMemo, useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import { PageHeader } from '@/components/layout/AppShell';
import { Tabs } from '@/components/ui/Tabs';
import { useCallDetail } from './useCallDetail';
import { hasLatency, offsetSeconds, shortCallId } from './utils';
import { CallDetailHeader } from './components/CallDetailHeader';
import { CallDetailsSidebar } from './components/CallDetailsSidebar';
import { CallOverview } from './components/CallOverview';
import { CallPerformance } from './components/CallPerformance';
import { CallCostBreakdown } from './components/CallCostBreakdown';
import { CallTranscriptPanel } from './components/CallTranscriptPanel';
import { CallAudioPlayer } from './components/CallAudioPlayer';
import { CallVitalsStrip } from './components/CallVitalsStrip';

type InspectorTab = 'performance' | 'cost' | 'setup';

const HAIRLINE = '1px solid var(--line-hairline)';

export function CallDetailView({ callId }: { callId: string }) {
  const {
    call,
    timeline,
    turnLatencies,
    agentBaseline,
    fleetBaseline,
    agentName,
    loading,
    error,
    reload,
  } = useCallDetail(callId);
  const [currentTime, setCurrentTime] = useState(0);
  const [seekRequest, setSeekRequest] = useState<number | null>(null);

  const onSeek = useCallback((seconds: number) => {
    setSeekRequest(seconds);
    setCurrentTime(seconds);
  }, []);

  const onSeekHandled = useCallback(() => setSeekRequest(null), []);

  const turnMarkers = useMemo(() => {
    if (!call) return [];
    return timeline
      .filter((i) => i.kind === 'message' && i.role === 'assistant')
      .map((i) => offsetSeconds(i.ts, call.createdAt));
  }, [timeline, call]);

  if (loading) return <DetailSkeleton callId={callId} />;
  if (error || !call) {
    return <ErrorState message={error ?? 'Call not found'} callId={callId} />;
  }

  const analysisVisible =
    call.analysis &&
    (call.analysis.summary ||
      call.analysis.sentiment ||
      Object.keys(call.analysis.fields ?? {}).length > 0);
  const showPerf = hasLatency(call.latencyMetrics);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <CallDetailHeader call={call} onReviewChange={reload} />
      <CallStatusBanner status={call.status} endedBy={call.endedBy} errors={call.errors} />

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-8 py-5 lg:overflow-hidden">
        <CallVitalsStrip call={call} agentBaseline={agentBaseline} />

        {analysisVisible && call.analysis && <CallOverview analysis={call.analysis} />}

        <div className="flex min-h-0 flex-1 flex-col gap-4 lg:flex-row">
          {/* Left — transcript, with the audio player docked to its bottom */}
          <div
            className="flex min-h-[420px] flex-1 flex-col overflow-hidden rounded-lg lg:min-h-0"
            style={{ border: HAIRLINE, background: 'var(--surface-card)' }}
          >
            <div className="min-h-0 flex-1">
              <CallTranscriptPanel
                timeline={timeline}
                agentName={agentName}
                callStartMs={call.createdAt}
                status={call.status}
                language={call.agentSnapshot?.language}
                currentTimeSec={currentTime}
                onSeek={onSeek}
                callId={callId}
                agentId={call.agentId}
                turnLatencies={turnLatencies}
              />
            </div>
            <CallAudioPlayer
              callId={callId}
              hasRecording={Boolean(call.recordingUrl)}
              currentTime={currentTime}
              onTimeUpdate={setCurrentTime}
              seekRequest={seekRequest}
              onSeekHandled={onSeekHandled}
              turnMarkers={turnMarkers}
            />
          </div>

          {/* Right — tabbed inspector */}
          <div
            className="flex min-h-0 w-full flex-none flex-col overflow-hidden rounded-lg lg:w-[380px] xl:w-[420px]"
            style={{ border: HAIRLINE, background: 'var(--surface-card)' }}
          >
            <InspectorTabs call={call} showPerf={showPerf} agentBaseline={agentBaseline} fleetBaseline={fleetBaseline} />
          </div>
        </div>
      </div>
    </div>
  );
}

function InspectorTabs({
  call,
  showPerf,
  agentBaseline,
  fleetBaseline,
}: {
  call: NonNullable<ReturnType<typeof useCallDetail>['call']>;
  showPerf: boolean;
  agentBaseline: ReturnType<typeof useCallDetail>['agentBaseline'];
  fleetBaseline: ReturnType<typeof useCallDetail>['fleetBaseline'];
}) {
  const [tab, setTab] = useState<InspectorTab>(showPerf ? 'performance' : call.cost ? 'cost' : 'setup');

  return (
    <>
      <div className="flex-none px-3 pt-2">
        <Tabs
          label="Call inspector"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'performance', label: 'Performance' },
            { id: 'cost', label: 'Cost' },
            { id: 'setup', label: 'Setup' },
          ]}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {tab === 'performance' &&
          (showPerf ? (
            <CallPerformance
              metrics={call.latencyMetrics}
              agentSnapshot={call.agentSnapshot}
              agentBaseline={agentBaseline}
              fleetBaseline={fleetBaseline}
            />
          ) : (
            <p className="text-caption" style={{ color: 'var(--fg-muted)' }}>
              No latency data recorded for this call yet.
            </p>
          ))}
        {tab === 'cost' &&
          (call.cost ? (
            <CallCostBreakdown cost={call.cost} />
          ) : (
            <p className="text-caption" style={{ color: 'var(--fg-muted)' }}>
              No cost data recorded for this call yet.
            </p>
          ))}
        {tab === 'setup' && <CallDetailsSidebar call={call} />}
      </div>
    </>
  );
}

/**
 * Failure-state surfacing (priority 5): an errored or still-processing call
 * needs its own signal near the top — buried in the sidebar it reads as a
 * healthy call with quiet detail rows, which is the wrong impression to give
 * first. A completed call renders nothing here.
 */
function CallStatusBanner({
  status,
  endedBy,
  errors,
}: {
  status: 'in_progress' | 'completed' | 'error';
  endedBy?: string;
  errors: string[];
}) {
  if (status === 'completed') return null;

  if (status === 'in_progress') {
    return (
      <div
        className="flex flex-none items-center gap-2 px-8 py-2 text-caption"
        style={{ background: 'var(--surface-recessed)', borderBottom: HAIRLINE, color: 'var(--fg-body)' }}
      >
        <Loader2 size={14} strokeWidth={2} className="animate-spin" aria-hidden="true" />
        This call is still in progress — the transcript and metrics below will update as it continues.
      </div>
    );
  }

  const detail = errors[errors.length - 1];
  return (
    <div
      className="flex flex-none flex-wrap items-center gap-2 px-8 py-2 text-caption"
      style={{ background: 'var(--surface-recessed)', borderBottom: HAIRLINE, color: 'var(--status-error)' }}
    >
      <AlertCircle size={14} strokeWidth={2} aria-hidden="true" />
      <span>
        This call ended in an error{endedBy === 'error' ? '' : ` (ended by ${endedBy ?? 'unknown'})`}.
      </span>
      {detail && (
        <span className="min-w-0 truncate" style={{ color: 'var(--fg-muted)' }}>
          {detail}
        </span>
      )}
    </div>
  );
}

function DetailSkeleton({ callId }: { callId: string }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        compact
        breadcrumb={[
          { label: 'Call History', href: '/calls' },
          { label: shortCallId(callId) },
        ]}
        title="Loading call…"
        description={shortCallId(callId)}
      />
      <div className="min-h-0 flex-1 px-8 py-5">
        {/* Bars, not a shimmer — nothing in this language animates a gradient. */}
        <div
          className="flex h-full flex-col gap-2 overflow-hidden rounded-lg p-4"
          style={{ border: HAIRLINE, background: 'var(--surface-card)' }}
          aria-busy="true"
          aria-label="Loading call"
        >
          {[...Array(5)].map((_, i) => (
            <div
              key={i}
              className="flex-none rounded-sm"
              style={{ height: 'var(--row-height, 56px)', background: 'var(--surface-hover)' }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function ErrorState({ message, callId }: { message: string; callId: string }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        compact
        breadcrumb={[
          { label: 'Call History', href: '/calls' },
          { label: shortCallId(callId) },
        ]}
        title="Call"
        description={shortCallId(callId)}
      />
      <div className="flex flex-1 items-center justify-center px-6">
        <div className="empty-state empty-state--bare">
          <span className="empty-state__tile" aria-hidden="true">
            <AlertCircle size={20} strokeWidth={1.7} style={{ color: 'var(--status-error)' }} />
          </span>
          <h2 className="empty-state__title">Could not load call</h2>
          <p className="empty-state__body">{message}</p>
          <div className="empty-state__actions">
            <Link href="/calls" className="btn btn--secondary">
              Back to Call History
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
