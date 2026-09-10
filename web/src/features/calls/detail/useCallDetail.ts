'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  fetchCallDetail,
  fetchLatencyAnalytics,
  fetchTranscript,
  type CallEvent,
  type CallSummary,
  type LatencyAnalytics,
  type TranscriptEntry,
  type ToolCallRecord,
} from '@/lib/api/calls';
import { buildTimeline, buildTurnLatencyMap, getAgentName } from './utils';

export function useCallDetail(callId: string) {
  const [call, setCall] = useState<CallSummary | null>(null);
  const [logs, setLogs] = useState<CallEvent[]>([]);
  const [transcript, setTranscript] = useState<TranscriptEntry[] | null>(null);
  const [toolCalls, setToolCalls] = useState<ToolCallRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [agentBaseline, setAgentBaseline] = useState<LatencyAnalytics | null>(null);
  const [fleetBaseline, setFleetBaseline] = useState<LatencyAnalytics | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [callData, transcriptData] = await Promise.all([
        fetchCallDetail(callId),
        fetchTranscript(callId).catch(() => null),
      ]);
      setCall(callData);
      setLogs(callData.logs ?? []);
      setTranscript(transcriptData?.transcript ?? null);
      setToolCalls(transcriptData?.toolCalls ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load call');
    } finally {
      setLoading(false);
    }
  }, [callId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Comparison context (priority 3) — a call's own numbers only mean something
  // next to a baseline. Loaded separately so a slow analytics query never
  // blocks the page's summary-first content.
  useEffect(() => {
    if (!call) return;
    void fetchLatencyAnalytics({ period: 30, agentId: call.agentId }).then(
      setAgentBaseline,
      () => setAgentBaseline(null),
    );
    void fetchLatencyAnalytics({ period: 30 }).then(setFleetBaseline, () => setFleetBaseline(null));
  }, [call]);

  const timeline = useMemo(
    () => buildTimeline(transcript ?? [], toolCalls),
    [transcript, toolCalls],
  );

  const turnLatencies = useMemo(() => buildTurnLatencyMap(logs), [logs]);

  const messageCount = timeline.filter((i) => i.kind === 'message').length;
  const toolCount = timeline.length - messageCount;
  const agentName = call ? getAgentName(call) : 'Agent';

  return {
    call,
    transcript,
    toolCalls,
    timeline,
    turnLatencies,
    agentBaseline,
    fleetBaseline,
    messageCount,
    toolCount,
    agentName,
    loading,
    error,
    reload: load,
  };
}
