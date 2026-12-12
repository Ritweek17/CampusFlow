import type { CounterStatus, DeskState, TokenStatus } from '../../worker/lib/types';

type StatusValue = TokenStatus | CounterStatus | DeskState | 'PRIORITY' | 'RESERVED';

const STYLE_MAP: Record<StatusValue, { dot: string; text: string; bg: string; label: string }> = {
  WAITING: {
    dot: 'bg-[#64748B]',
    text: 'text-[#334155]',
    bg: 'bg-[#F1F5F9] border-[#CBD5E1]',
    label: 'WAITING',
  },
  CALLED: {
    dot: 'bg-[#2563EB]',
    text: 'text-[#1D4ED8]',
    bg: 'bg-[#EFF6FF] border-[#BFDBFE]',
    label: 'CALLED',
  },
  SERVING: {
    dot: 'bg-[#059669]',
    text: 'text-[#047857]',
    bg: 'bg-[#ECFDF5] border-[#A7F3D0]',
    label: 'SERVING',
  },
  SERVED: {
    dot: 'bg-[#059669]',
    text: 'text-[#047857]',
    bg: 'bg-[#F0FDF4] border-[#BBF7D0]',
    label: 'SERVED',
  },
  SKIPPED: {
    dot: 'bg-[#D97706]',
    text: 'text-[#B45309]',
    bg: 'bg-[#FFFBEB] border-[#FDE68A]',
    label: 'SKIPPED',
  },
  CANCELLED: {
    dot: 'bg-[#E11D48]',
    text: 'text-[#BE123C]',
    bg: 'bg-[#FFF1F2] border-[#FECDD3]',
    label: 'CANCELLED',
  },
  OPEN: {
    dot: 'bg-[#059669]',
    text: 'text-[#047857]',
    bg: 'bg-[#ECFDF5] border-[#A7F3D0]',
    label: 'OPEN',
  },
  PAUSED: {
    dot: 'bg-[#D97706]',
    text: 'text-[#B45309]',
    bg: 'bg-[#FFFBEB] border-[#FDE68A]',
    label: 'PAUSED',
  },
  CLOSED: {
    dot: 'bg-[#E11D48]',
    text: 'text-[#BE123C]',
    bg: 'bg-[#FFF1F2] border-[#FECDD3]',
    label: 'CLOSED',
  },
  FULL: {
    dot: 'bg-[#E11D48]',
    text: 'text-[#BE123C]',
    bg: 'bg-[#FFF1F2] border-[#FECDD3]',
    label: 'TEMP CLOSED · FULL',
  },
  PRIORITY: {
    dot: 'bg-[#2563EB]',
    text: 'text-[#1D4ED8]',
    bg: 'bg-[#EFF6FF] border-[#93C5FD]',
    label: 'PRIORITY',
  },
  RESERVED: {
    dot: 'bg-[#4F46E5]',
    text: 'text-[#4338CA]',
    bg: 'bg-[#EEF2FF] border-[#C7D2FE]',
    label: 'RESERVED',
  },
};

export function StatusPill({ status, className = '' }: { status: StatusValue; className?: string }) {
  const cfg = STYLE_MAP[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider whitespace-nowrap shrink-0 ${cfg.bg} ${cfg.text} ${className}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${cfg.dot}`} aria-hidden="true" />
      {cfg.label}
    </span>
  );
}
