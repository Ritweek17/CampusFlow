import type { CounterStatus, DeskState, TokenStatus } from '../../worker/lib/types';

type StatusValue = TokenStatus | CounterStatus | DeskState | 'PRIORITY' | 'RESERVED';

const STYLE_MAP: Record<StatusValue, { dot: string; text: string; label: string }> = {
  WAITING: {
    dot: 'bg-[#8A8A82]',
    text: 'text-[#6E6E68]',
    label: 'Waiting',
  },
  CALLED: {
    dot: 'bg-[#2C5F4F]',
    text: 'text-[#2C5F4F]',
    label: 'Called',
  },
  SERVING: {
    dot: 'bg-[#2C5F4F]',
    text: 'text-[#2C5F4F]',
    label: 'Serving',
  },
  SERVED: {
    dot: 'bg-[#2C5F4F]',
    text: 'text-[#2C5F4F]',
    label: 'Served',
  },
  SKIPPED: {
    dot: 'bg-[#A66E1B]',
    text: 'text-[#8C5A14]',
    label: 'Skipped',
  },
  CANCELLED: {
    dot: 'bg-[#B83737]',
    text: 'text-[#9E2B2B]',
    label: 'Cancelled',
  },
  OPEN: {
    dot: 'bg-[#2C5F4F]',
    text: 'text-[#2C5F4F]',
    label: 'Open',
  },
  PAUSED: {
    dot: 'bg-[#A66E1B]',
    text: 'text-[#8C5A14]',
    label: 'Paused',
  },
  CLOSED: {
    dot: 'bg-[#B83737]',
    text: 'text-[#9E2B2B]',
    label: 'Closed',
  },
  FULL: {
    dot: 'bg-[#B83737]',
    text: 'text-[#9E2B2B]',
    label: 'Temp Closed',
  },
  PRIORITY: {
    dot: 'bg-[#141413]',
    text: 'text-[#141413]',
    label: 'Priority',
  },
  RESERVED: {
    dot: 'bg-[#2C5F4F]',
    text: 'text-[#2C5F4F]',
    label: 'Reserved',
  },
};

export function StatusPill({ status, className = '' }: { status: StatusValue; className?: string }) {
  const cfg = STYLE_MAP[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${cfg.text} ${className}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${cfg.dot}`} aria-hidden="true" />
      {cfg.label}
    </span>
  );
}
