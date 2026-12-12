const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Returns the current date string (YYYY-MM-DD) in IST (Asia/Kolkata, UTC+5:30).
 */
export function getIstQueueDate(nowMs: number = Date.now()): string {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const day = String(ist.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Returns the 0..23 hour in IST for a given ISO/SQLite timestamp string or epoch ms.
 */
export function getIstHour(input: string | number): number {
  const ms = typeof input === 'number' ? input : parseTimestampMs(input);
  const ist = new Date(ms + IST_OFFSET_MS);
  return ist.getUTCHours();
}

/**
 * Returns current UTC ISO string (stored consistently in SQLite/D1).
 */
export function nowIso(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString();
}

/**
 * Parses either an ISO 8601 string or SQLite `datetime('now')` UTC string into epoch ms.
 */
export function parseTimestampMs(ts: string | null | undefined): number {
  if (!ts) return Date.now();
  if (ts.includes('T')) {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? Date.now() : parsed;
  }
  const parsed = Date.parse(ts.replace(' ', 'T') + 'Z');
  return Number.isNaN(parsed) ? Date.now() : parsed;
}

/**
 * Returns epoch ms for a specific IST hour/minute on the given YYYY-MM-DD queueDate.
 */
export function istTimeToUtcIso(queueDate: string, hour: number, minute: number): string {
  const [y, m, d] = queueDate.split('-').map(Number);
  const utcMs = Date.UTC(y, m - 1, d, hour, minute, 0) - IST_OFFSET_MS;
  return new Date(utcMs).toISOString();
}
