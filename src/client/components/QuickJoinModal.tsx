import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, BookmarkCheck, CalendarClock, X } from 'lucide-react';
import type { ServiceWithStats, TokenStatusDetail } from '../../worker/lib/types';
import { api } from '../lib/api';
import { formatEstimatedTurnTime, formatEta } from '../lib/format';
import { unlockAudio } from '../lib/sound';
import {
  clearSavedStudentProfile,
  getSavedStudentProfile,
  saveStudentProfile,
} from '../lib/studentProfile';
import { CapacityMeter } from './CapacityMeter';
import { StatusPill } from './StatusPill';
import { useToast } from './Toast';
import { ACTIVE_TOKEN_STORAGE_KEY } from '../pages/Home';

interface QuickJoinModalProps {
  service: ServiceWithStats | null;
  nowMs: number;
  onClose: () => void;
  onJoined?: (token: TokenStatusDetail) => void;
}

export const QuickJoinModal: React.FC<QuickJoinModalProps> = ({
  service,
  nowMs,
  onClose,
  onJoined,
}) => {
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [studentIdentifier, setStudentIdentifier] = useState('');
  const [studentName, setStudentName] = useState('');
  const [wasAutofilled, setWasAutofilled] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!service) return;
    const saved = getSavedStudentProfile();
    if (saved) {
      setStudentIdentifier(saved.studentIdentifier);
      setStudentName(saved.studentName ?? '');
      setWasAutofilled(true);
    } else {
      setStudentIdentifier('');
      setStudentName('');
      setWasAutofilled(false);
    }
    setError(null);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [service, submitting, onClose]);

  if (!service) return null;

  const isClosed = service.deskState === 'CLOSED';
  const isPaused = service.deskState === 'PAUSED';
  const isFull = service.deskState === 'FULL';

  const handleClearSaved = () => {
    clearSavedStudentProfile();
    setStudentIdentifier('');
    setStudentName('');
    setWasAutofilled(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isFull) return;

    unlockAudio();
    setError(null);
    setSubmitting(true);
    try {
      const { token, alreadyActive } = await api.joinQueue({
        serviceId: service.id,
        studentIdentifier: studentIdentifier.trim(),
        studentName: studentName.trim() || undefined,
        reserveForClosed: isClosed,
      });

      saveStudentProfile(studentIdentifier.trim(), studentName.trim() || undefined);
      window.localStorage.setItem(ACTIVE_TOKEN_STORAGE_KEY, token.id);
      onJoined?.(token);

      pushToast(
        alreadyActive
          ? `Restored ${token.tokenCode}`
          : isClosed
          ? `Reserved ${token.tokenCode}`
          : `Token ${token.tokenCode} Issued`,
        isClosed
          ? `Reserved for ${service.name} (${service.nextOpenLabel}).`
          : `You are queued for ${service.name}.`,
        alreadyActive ? 'warning' : 'success'
      );

      onClose();
      navigate(`/join/${token.serviceId}?token=${encodeURIComponent(token.id)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to join queue right now.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-join-title"
      onClick={() => !submitting && onClose()}
      className="cf-backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-[#29251F]/45 p-0 sm:items-center sm:p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="cf-sheet-in w-full max-w-md rounded-t-3xl sm:rounded-3xl border border-[#E8DFD3] bg-white p-6 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#F0E9DE] pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
              <span className="rounded-md bg-[#F1EBE2] px-2 py-0.5 font-semibold text-[#29251F]">
                {service.codePrefix}
              </span>
              <StatusPill status={service.deskState} />
            </div>
            <h2
              id="quick-join-title"
              className="mt-2 font-display text-xl font-semibold text-[#29251F]"
            >
              {service.name}
            </h2>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close Quick Join"
            className="rounded-full p-1.5 text-[#756E63] hover:bg-[#F1EBE2] transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Live Context Summary */}
        <div className="mt-4 space-y-3">
          {isClosed ? (
            <div className="flex items-start gap-2 rounded-2xl bg-[#F5E7E0] p-3.5 text-xs text-[#A5543D]">
              <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Desk is closed right now. Your token will be reserved for{' '}
                <strong className="font-semibold">{service.nextOpenLabel}</strong>.
              </span>
            </div>
          ) : isPaused ? (
            <div className="flex items-start gap-2 rounded-2xl bg-[#FAF4E8] p-3.5 text-xs text-[#8C5A14]">
              <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Briefly paused (<strong className="font-semibold">{service.nextOpenLabel}</strong>).
                Join now to hold your place when service resumes.
              </span>
            </div>
          ) : (
            <div className="flex items-center justify-between rounded-2xl bg-[#F7F3ED] px-4 py-3 text-xs">
              <span className="text-[#756E63]">
                <strong className="font-mono font-semibold tabular-nums text-[#29251F]">
                  {service.waitingCount}
                </strong>{' '}
                waiting · {formatEta(service.estimatedWaitSec)}
              </span>
              <span className="font-mono font-semibold tabular-nums text-[#A5543D]">
                Turn {formatEstimatedTurnTime(service.estimatedWaitSec, nowMs)}
              </span>
            </div>
          )}

          <CapacityMeter
            activeCount={service.activeCount}
            maxQueueCapacity={service.maxQueueCapacity}
            isQueueFull={service.isQueueFull}
            compact
          />
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="quick-join-id" className="block text-xs font-medium text-[#29251F]">
                Roll Number or Phone <span className="text-[#B83737]">*</span>
              </label>
              {wasAutofilled && (
                <button
                  type="button"
                  onClick={handleClearSaved}
                  className="text-[11px] font-medium text-[#756E63] hover:text-[#29251F] underline underline-offset-2"
                >
                  Clear saved
                </button>
              )}
            </div>
            <input
              id="quick-join-id"
              type="text"
              required
              autoFocus={!wasAutofilled}
              minLength={3}
              maxLength={40}
              autoComplete="off"
              placeholder="e.g., CS24B042 or 9876543210"
              value={studentIdentifier}
              onChange={(e) => setStudentIdentifier(e.target.value)}
              className="mt-1.5 block min-h-[44px] w-full rounded-xl border border-[#E8DFD3] bg-[#F7F3ED] px-3.5 py-2 font-mono text-sm text-[#29251F] placeholder:font-sans placeholder:text-[#A79D8F] focus:border-[#29251F] focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="quick-join-name" className="block text-xs font-medium text-[#29251F]">
              Student Name <span className="font-normal text-[#756E63]">(Optional)</span>
            </label>
            <input
              id="quick-join-name"
              type="text"
              maxLength={80}
              placeholder="e.g., Aanya Deshmukh"
              value={studentName}
              onChange={(e) => setStudentName(e.target.value)}
              className="mt-1.5 block min-h-[44px] w-full rounded-xl border border-[#E8DFD3] bg-[#F7F3ED] px-3.5 py-2 text-sm text-[#29251F] placeholder:font-sans placeholder:text-[#A79D8F] focus:border-[#29251F] focus:bg-white focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-xl bg-[#FDF2F2] px-3.5 py-2.5 text-xs font-medium text-[#9E2B2B]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || isFull}
            className={`flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-medium text-white disabled:opacity-60 transition-colors ${
              isClosed
                ? 'bg-[#A5543D] hover:bg-[#85402F]'
                : isPaused
                ? 'bg-[#A66E1B] hover:bg-[#8C5A14]'
                : 'bg-[#29251F] hover:bg-[#A5543D]'
            }`}
          >
            {isClosed ? (
              <>
                <BookmarkCheck className="h-4 w-4" />
                {submitting ? 'Reserving Token...' : `Reserve ${service.codePrefix} Token`}
              </>
            ) : (
              <>
                {submitting
                  ? 'Issuing Token...'
                  : wasAutofilled
                  ? `Confirm ${service.codePrefix} Token`
                  : `Get ${service.codePrefix} Token`}
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
};
