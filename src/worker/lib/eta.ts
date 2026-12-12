import type { TokenStatus } from './types.ts';

export const GRACE_PERIOD_MS = 10 * 60 * 1000; // 10 minutes
export const MIN_SERVICE_DURATION_SEC = 30;
export const MAX_SERVICE_DURATION_SEC = 1800;

export function clampServiceDuration(durationSec: number): number {
  if (!Number.isFinite(durationSec)) return 180;
  return Math.max(MIN_SERVICE_DURATION_SEC, Math.min(MAX_SERVICE_DURATION_SEC, Math.round(durationSec)));
}

/**
 * Exponential Moving Average (alpha = 0.3) for service duration prediction.
 */
export function computeRollingAvgSec(previousAvgSec: number, durationSec: number): number {
  const clamped = clampServiceDuration(durationSec);
  const prev = previousAvgSec > 0 ? previousAvgSec : 180;
  return Math.round(0.3 * clamped + 0.7 * prev);
}

/**
 * Computes estimated wait time in seconds for a WAITING token.
 */
export function computeEtaSec(
  tokensAhead: number,
  rollingAvgSec: number,
  openCountersForService: number
): number {
  if (tokensAhead <= 0) return 0;
  const divisors = Math.max(1, openCountersForService);
  return Math.round((tokensAhead * Math.max(30, rollingAvgSec)) / divisors);
}

/**
 * Strict Token State Machine transitions.
 * Note: TRANSFERRED is handled via dedicated transfer operation from SERVING -> WAITING (priority=1).
 */
const VALID_DIRECT_TRANSITIONS: Record<TokenStatus, TokenStatus[]> = {
  WAITING: ['CALLED', 'CANCELLED'],
  CALLED: ['SERVING', 'SKIPPED', 'SERVED'],
  SERVING: ['SERVED', 'SKIPPED'],
  SKIPPED: ['WAITING', 'CANCELLED'],
  SERVED: [],
  CANCELLED: [],
};

export function isValidStatusTransition(from: TokenStatus, to: TokenStatus): boolean {
  return VALID_DIRECT_TRANSITIONS[from]?.includes(to) ?? false;
}

export function formatTokenCode(codePrefix: string, sequenceNumber: number): string {
  return `${codePrefix.toUpperCase()}-${String(sequenceNumber).padStart(3, '0')}`;
}
