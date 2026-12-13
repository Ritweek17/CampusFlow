const CHANNEL_NAME = 'campusflow_live_sync';
const STORAGE_PING_KEY = 'campusflow_sync_ping';
const TAB_ID = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

let sharedChannel: BroadcastChannel | null = null;
function getSharedChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!sharedChannel) {
    try {
      sharedChannel = new BroadcastChannel(CHANNEL_NAME);
    } catch {
      sharedChannel = null;
    }
  }
  return sharedChannel;
}

/**
 * Broadcasts an immediate cross-tab refresh signal whenever any queue,
 * counter, or service mutation succeeds in this browser session.
 */
export function notifyCrossTabSync(reason: string = 'mutation'): void {
  const payload = { ts: Date.now(), reason, sender: TAB_ID };
  try {
    getSharedChannel()?.postMessage(payload);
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
 * Subscribes to cross-tab sync events (BroadcastChannel + storage event + tab visibility)
 * with coalescing so simultaneous focus/visibility/storage signals trigger only one refresh.
 */
export function subscribeCrossTabSync(onSync: () => void): () => void {
  let channel: BroadcastChannel | null = null;
  let pendingTimer: number | null = null;
  let lastTriggerAt = 0;

  const scheduleSync = () => {
    const now = Date.now();
    if (now - lastTriggerAt < 200) return;
    if (pendingTimer !== null) return;
    pendingTimer = window.setTimeout(() => {
      pendingTimer = null;
      lastTriggerAt = Date.now();
      onSync();
    }, 80);
  };

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent) => {
        const data = event.data as { sender?: string } | null;
        if (data?.sender === TAB_ID) return;
        scheduleSync();
      };
    }
  } catch {
    channel = null;
  }

  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_PING_KEY && e.newValue) {
      try {
        const parsed = JSON.parse(e.newValue) as { sender?: string };
        if (parsed?.sender === TAB_ID) return;
      } catch {
        // ignore parse errors
      }
      scheduleSync();
    }
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      scheduleSync();
    }
  };

  window.addEventListener('storage', onStorage);
  document.addEventListener('visibilitychange', onVisibility);

  return () => {
    if (pendingTimer !== null) {
      window.clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    try {
      channel?.close();
    } catch {
      // ignore
    }
    window.removeEventListener('storage', onStorage);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
