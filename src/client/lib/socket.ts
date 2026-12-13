import { useEffect, useRef, useState } from 'react';
import type { QueueWsMessage } from '../../worker/lib/types';
import { subscribeCrossTabSync } from './sync';

export type SocketConnectionState = 'connected' | 'reconnecting' | 'offline';

interface UseQueueSocketOptions {
  rooms: string[];
  enabled?: boolean;
  pollOnly?: boolean;
  onMessage: (msg: QueueWsMessage) => void;
  onPollFallback: () => void;
  pollIntervalMs?: number;
}

const CONNECTED_HEARTBEAT_MS = 30_000;
const FALLBACK_POLL_MS = 5_000;

/**
 * Connects to `/ws?room=...` with exponential-backoff reconnection,
 * coalesced burst event delivery, and adaptive visibility-aware polling:
 * - While WebSocket is live: gentle 30s safety-net heartbeat (paused in hidden tabs).
 * - While reconnecting/offline: 5s fallback polling while tab is visible.
 */
export function useQueueSocket({
  rooms,
  enabled = true,
  pollOnly = false,
  onMessage,
  onPollFallback,
  pollIntervalMs = FALLBACK_POLL_MS,
}: UseQueueSocketOptions): SocketConnectionState {
  const [state, setState] = useState<SocketConnectionState>('reconnecting');
  const onMessageRef = useRef(onMessage);
  const onPollRef = useRef(onPollFallback);

  onMessageRef.current = onMessage;
  onPollRef.current = onPollFallback;

  const roomsKey = rooms.filter(Boolean).sort().join(',');

  useEffect(() => {
    if (!enabled || !roomsKey) {
      setState('offline');
      return;
    }

    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let pollTimer: number | null = null;
    let refreshCoalesceTimer: number | null = null;
    let disposed = false;
    let attempt = 0;
    let isConnected = false;
    let hasConnectedOnce = false;

    const scheduleAdaptivePoll = () => {
      if (pollTimer !== null) {
        window.clearTimeout(pollTimer);
        pollTimer = null;
      }
      if (disposed) return;

      const interval = isConnected ? CONNECTED_HEARTBEAT_MS : pollIntervalMs;
      pollTimer = window.setTimeout(() => {
        if (disposed) return;
        if (document.visibilityState === 'visible') {
          onPollRef.current();
        }
        scheduleAdaptivePoll();
      }, interval);
    };

    const triggerCoalescedRefresh = () => {
      if (refreshCoalesceTimer !== null) return;
      refreshCoalesceTimer = window.setTimeout(() => {
        refreshCoalesceTimer = null;
        if (!disposed) {
          onPollRef.current();
        }
      }, 90);
    };

    const connect = () => {
      if (disposed) return;

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const params = new URLSearchParams();
      for (const room of roomsKey.split(',')) {
        params.append('room', room);
      }
      const wsUrl = `${protocol}//${window.location.host}/ws?${params.toString()}`;

      try {
        ws = new WebSocket(wsUrl);
      } catch {
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        if (disposed) return;
        attempt = 0;
        isConnected = true;
        setState('connected');
        // Only run catch-up sync after a drop/reconnect (initial mount already fetches)
        if (hasConnectedOnce) {
          triggerCoalescedRefresh();
        }
        hasConnectedOnce = true;
        scheduleAdaptivePoll();

        if (pingTimer) window.clearInterval(pingTimer);
        pingTimer = window.setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send('ping');
          }
        }, 25_000);
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const parsed = JSON.parse(String(event.data)) as QueueWsMessage | { type: 'pong' };
          if (!parsed || parsed.type === 'pong') return;
          const msg = parsed as QueueWsMessage;
          // Coalesce pure refresh signals so rapid server broadcasts collapse to one fetch
          if (msg.type === 'display:refresh' || msg.type === 'queue:updated') {
            triggerCoalescedRefresh();
          } else {
            onMessageRef.current(msg);
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        isConnected = false;
        if (pingTimer) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        setState('reconnecting');
        scheduleAdaptivePoll();
        scheduleReconnect();
      };

      ws.onerror = () => {
        if (disposed) return;
        try {
          ws?.close();
        } catch {
          // ignore
        }
      };
    };

    const scheduleReconnect = () => {
      if (disposed) return;
      const delay = Math.min(10_000, 1000 * Math.pow(2, attempt));
      attempt = Math.min(attempt + 1, 4);
      reconnectTimer = window.setTimeout(connect, delay);
    };

    if (pollOnly) {
      setState('offline');
    } else {
      connect();
    }
    scheduleAdaptivePoll();

    // Instant cross-tab and tab-visibility sync (already coalesced in sync.ts)
    const unsubscribeCrossTab = subscribeCrossTabSync(() => {
      if (!disposed) {
        triggerCoalescedRefresh();
      }
    });

    return () => {
      disposed = true;
      unsubscribeCrossTab();
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (pingTimer) window.clearInterval(pingTimer);
      if (pollTimer) window.clearTimeout(pollTimer);
      if (refreshCoalesceTimer) window.clearTimeout(refreshCoalesceTimer);
      try {
        ws?.close();
      } catch {
        // ignore
      }
    };
  }, [roomsKey, enabled, pollOnly, pollIntervalMs]);

  return state;
}
