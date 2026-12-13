import type { CounterStatus, DeskState, TokenStatus } from '../../worker/lib/types';

type StatusValue = TokenStatus | CounterStatus | DeskState | 'PRIORITY' | 'RESERVED';

const STYLE_MAP: Record<StatusValue, { dot: string; text: string; label: string }> = {
  WAITING: {
    dot: 'bg-[#8A8A82]',
    text: 'text-[#756E63]',
    label: 'Waiting',
  },
  CALLED: {
    dot: 'bg-[#A5543D]',
    text: 'text-[#A5543D]',
    label: 'Called',
  },
  SERVING: {
    dot: 'bg-[#A5543D]',
    text: 'text-[#A5543D]',
    label: 'Serving',
  },
  SERVED: {
    dot: 'bg-[#A5543D]',
    text: 'text-[#A5543D]',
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
    dot: 'bg-[#A5543D]',
    text: 'text-[#A5543D]',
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
    dot: 'bg-[#29251F]',
    text: 'text-[#29251F]',
    label: 'Priority',
  },
  RESERVED: {
    dot: 'bg-[#A5543D]',
    text: 'text-[#A5543D]',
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
