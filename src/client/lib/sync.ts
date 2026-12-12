const CHANNEL_NAME = 'campusflow_live_sync';
const STORAGE_PING_KEY = 'campusflow_sync_ping';

/**
 * Broadcasts an immediate cross-tab refresh signal whenever any queue,
 * counter, or service mutation succeeds in this browser session.
 */
export function notifyCrossTabSync(reason: string = 'mutation'): void {
  const payload = { ts: Date.now(), reason };
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(CHANNEL_NAME);
      ch.postMessage(payload);
      ch.close();
    }
  } catch {
    // ignore BroadcastChannel failures
  }
  try {
    window.localStorage.setItem(STORAGE_PING_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage failures
  }
}

/**
 * Subscribes to cross-tab sync events (BroadcastChannel + storage event + tab focus).
 */
export function subscribeCrossTabSync(onSync: () => void): () => void {
  let channel: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = () => onSync();
    }
  } catch {
    channel = null;
  }

  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_PING_KEY) {
      onSync();
    }
  };
  const onFocus = () => onSync();
  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      onSync();
    }
  };

  window.addEventListener('storage', onStorage);
  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onVisibility);

  return () => {
    try {
      channel?.close();
    } catch {
      // ignore
    }
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
