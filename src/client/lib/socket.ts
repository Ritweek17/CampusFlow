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

/**
 * Connects to `/ws?room=...` with exponential-backoff reconnection,
 * instant cross-tab/focus sync, and a 3-second polling safety net so
 * Display Board, Staff Desk, Admin, and Student Portal never drift out of sync.
 */
export function useQueueSocket({
  rooms,
  enabled = true,
  pollOnly = false,
  onMessage,
  onPollFallback,
  pollIntervalMs = 3_000,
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
    let disposed = false;
    let attempt = 0;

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
        setState('connected');
        // Sync immediately upon reconnect so no state changes were missed
        onPollRef.current();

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
          if (parsed && parsed.type !== 'pong') {
            onMessageRef.current(parsed as QueueWsMessage);
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        if (pingTimer) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        setState('reconnecting');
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

    // Instant cross-tab, focus, and tab-visibility sync
    const unsubscribeCrossTab = subscribeCrossTabSync(() => {
      if (!disposed) {
        onPollRef.current();
      }
    });

    // Fast polling safety net ensures Display Board and all portals stay strictly synced
    const pollTimer = window.setInterval(() => {
      if (!disposed) {
        onPollRef.current();
      }
    }, pollIntervalMs);

    return () => {
      disposed = true;
      unsubscribeCrossTab();
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (pingTimer) window.clearInterval(pingTimer);
      window.clearInterval(pollTimer);
      try {
        ws?.close();
      } catch {
        // ignore
      }
    };
  }, [roomsKey, enabled, pollOnly, pollIntervalMs]);

  return state;
}
