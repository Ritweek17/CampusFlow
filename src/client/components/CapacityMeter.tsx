import React from 'react';

interface CapacityMeterProps {
  activeCount: number;
  maxQueueCapacity: number;
  isQueueFull?: boolean;
  variant?: 'light' | 'dark';
  compact?: boolean;
  className?: string;
}

export const CapacityMeter: React.FC<CapacityMeterProps> = ({
  activeCount,
  maxQueueCapacity,
  isQueueFull = false,
  variant = 'light',
  compact = false,
  className = '',
}) => {
  const safeMax = Math.max(1, maxQueueCapacity);
  const isUnlimitedStyle = safeMax >= 999;

  // For effectively unlimited queues (999), scale gently against a 24-person visual baseline
  const rawRatio = isUnlimitedStyle
    ? Math.min(0.85, activeCount / 24)
    : Math.min(1, activeCount / safeMax);
  const pct = isUnlimitedStyle
    ? Math.min(99, Math.round((activeCount / 24) * 100))
    : Math.min(100, Math.round((activeCount / safeMax) * 100));

  const isFull = isQueueFull || (!isUnlimitedStyle && activeCount >= safeMax);
  const isBusy = !isFull && !isUnlimitedStyle && rawRatio >= 0.75;
  const availableSlots = Math.max(0, safeMax - activeCount);

  const fillColorClass = isFull
    ? variant === 'dark'
      ? 'bg-[#E56A6A]'
      : 'bg-[#B83737]'
    : isBusy
    ? variant === 'dark'
      ? 'bg-[#E3A64B]'
      : 'bg-[#A66E1B]'
    : variant === 'dark'
    ? 'bg-[#4FA68B]'
    : 'bg-[#2C5F4F]';

  const trackColorClass =
    variant === 'dark' ? 'bg-white/[0.08]' : 'bg-[#ECECE7]';

  const labelToneClass = isFull
    ? variant === 'dark'
      ? 'text-[#F09A9A]'
      : 'text-[#B83737]'
    : isBusy
    ? variant === 'dark'
      ? 'text-[#E9BE78]'
      : 'text-[#8F5B12]'
    : variant === 'dark'
    ? 'text-white/55'
    : 'text-[#73726C]';

  const rightTextClass =
    variant === 'dark' ? 'text-white/75' : 'text-[#3F3E3B]';

  const statusText = isFull
    ? 'Queue full'
    : isUnlimitedStyle
    ? activeCount === 0
      ? 'No queue'
      : `${activeCount} active`
    : `${availableSlots} of ${safeMax} open`;

  const meterFraction = activeCount === 0 ? 0 : Math.max(0.04, rawRatio);

  return (
    <div className={className}>
      <div
        className={`flex items-center justify-between gap-2 ${
          compact ? 'text-[11px] mb-1.5' : 'text-[11.5px] mb-1.5'
        }`}
      >
        <span className={`font-medium ${labelToneClass}`}>
          {isFull ? 'At capacity' : isBusy ? 'Filling fast' : 'Desk capacity'}
        </span>
        <span className={`font-mono tabular-nums font-medium ${rightTextClass}`}>
          {statusText}
          {!isUnlimitedStyle && (
            <span className={variant === 'dark' ? 'text-white/40 ml-1.5' : 'text-[#8C8B84] ml-1.5'}>
              {pct}%
            </span>
          )}
        </span>
      </div>
      <div
        className={`w-full h-1 rounded-full overflow-hidden ${trackColorClass}`}
        role="progressbar"
        aria-valuenow={isUnlimitedStyle ? activeCount : pct}
        aria-valuemin={0}
        aria-valuemax={isUnlimitedStyle ? 24 : 100}
        aria-label={`Desk capacity: ${statusText}`}
      >
        <div
          className={`h-full w-full rounded-full origin-left cf-capacity-fill ${fillColorClass}`}
          style={{ transform: `scaleX(${meterFraction})` }}
        />
      </div>
    </div>
  );
};
