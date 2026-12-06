'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, fmt } from '@/lib/voice/calls';
import type { Agent } from '@/lib/voice/types';
import type { RetellWebClient } from 'retell-client-js-sdk';
import { useDashboard } from './dashboard-context';

/** First agent to offer: Freya, the Dutch customer-service agent in the Netherlands workspace. */
const DEFAULT_AGENT_ID = 'agent_44c837a2b04d1afe71bc796e66';

type Status = 'idle' | 'requesting' | 'connecting' | 'live' | 'ended';

interface WebCallDetails {
  call_id: string;
  access_token: string;
  transport?: string | null;
  url?: string | null;
  ice_servers?: { urls: string | string[]; username?: string; credential?: string }[];
  expires_at?: number | null;
}

/** Turn SDK / browser errors into plain English. */
function friendlyError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (/notallowed|permission denied|denied/i.test(msg)) {
    return 'Microphone access was denied. Allow the microphone for this site in your browser settings, then try again.';
  }
  if (/notfound|no .*microphone|device not found/i.test(msg)) {
    return 'No microphone was found on this device. Connect one and try again.';
  }
  if (/notreadable|in use|being used/i.test(msg)) {
    return 'Your microphone is already in use by another app. Close that app and try again.';
  }
  return msg || 'Something went wrong starting the test call.';
}

/** Talk to an agent from the browser — no phone number needed. */
export function TestCallWidget() {
  const { config, configError, reloadCalls } = useDashboard();
  const agents: Agent[] = config?.agents ?? [];
  // The picker starts on Freya when she is available, otherwise the first allowed agent.
  const defaultAgentId = agents.some((a) => a.agent_id === DEFAULT_AGENT_ID)
    ? DEFAULT_AGENT_ID
    : (agents[0]?.agent_id ?? '');
  const [agentOverride, setAgentOverride] = useState('');
  const agentId = agentOverride || defaultAgentId;
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState('');
  const [agentTalking, setAgentTalking] = useState(false);
  const [muted, setMuted] = useState(false);
  const [durationMs, setDurationMs] = useState(0);
  const [lastCallId, setLastCallId] = useState('');
  const clientRef = useRef<RetellWebClient | null>(null);
  const startedAtRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopTimer = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
  }, []);

  const cleanup = useCallback(() => {
    stopTimer();
    const client = clientRef.current;
    clientRef.current = null;
    if (client) {
      try { client.removeAllListeners(); } catch { /* already gone */ }
      try { client.stopCall(); } catch { /* already ended */ }
    }
    setAgentTalking(false);
    setMuted(false);
  }, [stopTimer]);

  useEffect(() => () => cleanup(), [cleanup]);

  const startTestCall = useCallback(async () => {
    if (status === 'requesting' || status === 'connecting' || status === 'live') return;
    setError('');
    setDurationMs(0);
    setLastCallId('');
    setStatus('requesting');
    let client: RetellWebClient | null = null;
    try {
      // The access token is short-lived: fetch it and connect in the same step.
      const details = await api<WebCallDetails>('/api/voice/web-call', { method: 'POST', body: { agent_id: agentId } });
      const { RetellWebClient: Client } = await import('retell-client-js-sdk');
      client = new Client();
      clientRef.current = client;
      setStatus('connecting');
      client.on('call_started', () => {
        startedAtRef.current = Date.now();
        setStatus('live');
        timerRef.current = setInterval(() => setDurationMs(Date.now() - startedAtRef.current), 1000);
      });
      client.on('call_ended', () => {
        setStatus('ended');
        cleanup();
        reloadCalls();
      });
      client.on('agent_start_talking', () => setAgentTalking(true));
      client.on('agent_stop_talking', () => setAgentTalking(false));
      client.on('error', (err: unknown) => {
        setError(friendlyError(err));
        setStatus('ended');
        cleanup();
      });
      setLastCallId(details.call_id);
      await client.startCall({
        accessToken: details.access_token,
        transport: details.transport === 'gateway' ? 'gateway' : undefined,
        callId: details.call_id,
        iceServers: details.ice_servers,
        url: details.url ?? undefined,
      });
    } catch (e) {
      setError(friendlyError(e));
      setStatus('ended');
      cleanup();
    }
  }, [agentId, cleanup, reloadCalls, status]);

  const endTestCall = useCallback(() => {
    cleanup();
    setStatus('ended');
    reloadCalls();
  }, [cleanup, reloadCalls]);

  const toggleMute = useCallback(() => {
    const client = clientRef.current;
    if (!client) return;
    if (muted) { client.unmute(); setMuted(false); }
    else { client.mute(); setMuted(true); }
  }, [muted]);

  const busy = status === 'requesting' || status === 'connecting' || status === 'live';
  const statusLabel = { idle: 'Ready', requesting: 'Getting a test line…', connecting: 'Connecting…', live: 'Live', ended: 'Ended' }[status];

  return (
    <div className="card">
      <div className="card-head">
        <h2>Test call</h2>
        <p className="muted">Talk to an agent right from your browser — no phone number needed.</p>
      </div>
      {configError && !config ? (
        <p className="muted" style={{ margin: 0 }}>{configError}</p>
      ) : !config ? (
        <div className="skeleton" style={{ height: 120 }} />
      ) : !agents.length ? (
        <p className="muted" style={{ margin: 0 }}>No agents on this Retell account yet. Add an agent in Retell first, then come back to test it here.</p>
      ) : (
        <>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <label className="tiny muted" htmlFor="test-call-agent">Agent</label>
            <select id="test-call-agent" value={agentId} disabled={busy} onChange={(e) => setAgentOverride(e.target.value)} style={{ flex: 1, minWidth: 220 }}>
              {agents.map((a) => <option key={a.agent_id} value={a.agent_id}>{a.agent_name}</option>)}
            </select>
            <span className={`badge${status === 'live' ? ' live' : status === 'ended' ? ' warn' : ''}`}>{statusLabel}</span>
            {status === 'live' && <strong className="num">{fmt.dur(durationMs)}</strong>}
            {status === 'live' && agentTalking && <span className="badge good">Agent talking</span>}
          </div>
          {error && <div className="result err" role="alert" style={{ marginTop: 12 }}>{error}</div>}
          {status === 'ended' && !error && lastCallId && (
            <p className="muted" style={{ margin: '12px 0 0' }}>Call ended{durationMs ? ` after ${fmt.dur(durationMs)}` : ''}. It will show up in your call history.</p>
          )}
          <div className="row" style={{ marginTop: 14, flexWrap: 'wrap' }}>
            {!busy ? (
              <button className="btn btn-primary" onClick={startTestCall} disabled={!agentId}>Start test call</button>
            ) : (
              <>
                <button className="btn" onClick={endTestCall}>End call</button>
                {status === 'live' && <button className="btn" onClick={toggleMute}>{muted ? 'Unmute' : 'Mute'}</button>}
              </>
            )}
            <span className="tiny muted">Uses your microphone. Test calls are billed per minute, like a normal call.</span>
          </div>
        </>
      )}
    </div>
  );
}
