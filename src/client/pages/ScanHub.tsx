import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  BookmarkCheck,
  CalendarClock,
  CheckCircle2,
  Clock,
  Monitor,
  Search,
  Ticket,
  Users,
  X,
} from 'lucide-react';
import type { DisplaySnapshot, ServiceWithStats, TokenStatusDetail } from '../../worker/lib/types';
import { api } from '../lib/api';
import { useQueueSocket } from '../lib/socket';
import { formatEstimatedTurnTime, formatEta } from '../lib/format';
import { unlockAudio } from '../lib/sound';
import {
  clearSavedStudentProfile,
  getSavedStudentProfile,
  saveStudentProfile,
} from '../lib/studentProfile';
import { CapacityMeter } from '../components/CapacityMeter';
import { FindPassModal } from '../components/FindPassModal';
import { StatusPill } from '../components/StatusPill';
import { useToast } from '../components/Toast';
import { ACTIVE_TOKEN_STORAGE_KEY } from './Home';

interface CounterCardOption {
  key: string;
  counterLabel: string;
  service: ServiceWithStats;
  nowServingCode: string | null;
  nowServingStatus: string | null;
}

export function ScanHub() {
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [snapshot, setSnapshot] = useState<DisplaySnapshot | null>(null);
  const [bookingOption, setBookingOption] = useState<CounterCardOption | null>(null);
  const [studentIdentifier, setStudentIdentifier] = useState('');
  const [studentName, setStudentName] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issuedToken, setIssuedToken] = useState<TokenStatusDetail | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [findPassOpen, setFindPassOpen] = useState(false);
  const [wasAutofilled, setWasAutofilled] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const fetchLiveBoard = useCallback(async () => {
    try {
      const data = await api.getDisplaySnapshot();
      if (data && Array.isArray(data.services) && Array.isArray(data.nowServing)) {
        setSnapshot(data);
        setError(null);
      }
    } catch {
      setError('Unable to load live campus counters. Please retry.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchLiveBoard();
  }, [fetchLiveBoard]);

  const socketState = useQueueSocket({
    rooms: ['display:campus'],
    onMessage: (msg) => {
      if (msg.type === 'queue:slot_freed') {
        pushToast('Slot Free — Queue Reopened', msg.message, 'success');
        fetchLiveBoard();
      } else if (
        msg.type === 'queue:updated' ||
        msg.type === 'display:refresh' ||
        msg.type === 'token:called' ||
        msg.type === 'token:updated'
      ) {
        fetchLiveBoard();
      }
    },
    onPollFallback: fetchLiveBoard,
  });

  const options: CounterCardOption[] = useMemo(() => {
    if (!snapshot) return [];
    const serviceById = new Map(snapshot.services.map((s) => [s.id, s]));
    const coveredServices = new Set<string>();
    const list: CounterCardOption[] = [];

    for (const c of snapshot.nowServing) {
      const svc = serviceById.get(c.serviceId);
      if (!svc) continue;
      coveredServices.add(svc.id);
      list.push({
        key: c.counterId,
        counterLabel: c.counterName,
        service: svc,
        nowServingCode: c.token?.tokenCode ?? null,
        nowServingStatus: c.token?.status ?? null,
      });
    }

    for (const svc of snapshot.services) {
      if (!coveredServices.has(svc.id)) {
        list.push({
          key: svc.id,
          counterLabel: `${svc.codePrefix} Desk`,
          service: svc,
          nowServingCode: null,
          nowServingStatus: null,
        });
      }
    }

    return list;
  }, [snapshot]);

  const liveBookingOption = useMemo(() => {
    if (!bookingOption) return null;
    return options.find((o) => o.key === bookingOption.key) ?? bookingOption;
  }, [bookingOption, options]);

  const handleOpenBooking = (opt: CounterCardOption) => {
    setError(null);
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
    setBookingOption(opt);
  };

  const handleConfirmBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!liveBookingOption) return;
    const svc = liveBookingOption.service;
    if (svc.deskState === 'FULL') return;

    unlockAudio();
    setError(null);
    setSubmitting(true);
    try {
      const isClosedReserve = svc.deskState === 'CLOSED';
      const { token, alreadyActive } = await api.joinQueue({
        serviceId: svc.id,
        studentIdentifier: studentIdentifier.trim(),
        studentName: studentName.trim() || undefined,
        reserveForClosed: isClosedReserve,
      });

      saveStudentProfile(studentIdentifier.trim(), studentName.trim() || undefined);
      window.localStorage.setItem(ACTIVE_TOKEN_STORAGE_KEY, token.id);
      setIssuedToken(token);
      setBookingOption(null);
      await fetchLiveBoard();

      pushToast(
        alreadyActive
          ? `Restored ${token.tokenCode}`
          : isClosedReserve
          ? `Reserved ${token.tokenCode}`
          : `Token ${token.tokenCode} Added!`,
        isClosedReserve
          ? `Reserved at ${liveBookingOption.counterLabel} for ${svc.nextOpenLabel}.`
          : `Added live to ${liveBookingOption.counterLabel} (${token.serviceName}).`,
        alreadyActive ? 'warning' : 'success'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to book queue right now.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F3ED] px-4 py-6 text-[#29251F] sm:px-6 sm:py-8">
      <div className="mx-auto w-full max-w-xl">
        {/* Quiet Minimal Header */}
        <header className="flex items-center justify-between gap-3 border-b border-[#E8DFD3] pb-4">
          <Link to="/" className="inline-flex items-center gap-2 font-display text-lg font-semibold">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#29251F] text-white">
              <span className="h-2.5 w-2.5 rounded-full border-2 border-white" />
            </span>
            <span>
              campus<span className="font-normal text-[#756E63]">flow</span>
            </span>
          </Link>

          <div className="flex items-center gap-2 text-xs">
            <span className="hidden sm:inline-flex items-center gap-1.5 text-[#756E63] mr-1">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  socketState === 'connected' ? 'bg-[#A5543D]' : 'bg-[#A66E1B]'
                }`}
              />
              Live Sync
            </span>
            <button
              type="button"
              onClick={() => setFindPassOpen(true)}
              className="inline-flex items-center gap-1 rounded-full border border-[#E8DFD3] bg-white px-3 py-1 font-medium text-[#29251F] hover:border-[#29251F] transition-colors whitespace-nowrap"
            >
              <Search className="h-3 w-3 text-[#A5543D]" />
              Find Pass
            </button>
            <Link
              to="/display"
              className="inline-flex items-center gap-1 rounded-full border border-[#E8DFD3] bg-white px-3 py-1 font-medium text-[#29251F] hover:border-[#29251F] transition-colors whitespace-nowrap"
            >
              <Monitor className="h-3 w-3" />
              Display
            </Link>
          </div>
        </header>

        {/* Instant Confirmation Ticket Card */}
        {issuedToken && (
          <div className="mt-5 rounded-3xl border border-[#C9DBD3] bg-[#F5E7E0] p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#A5543D] text-white">
                  <CheckCircle2 className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-xs font-medium text-[#A5543D]">
                    {issuedToken.isReserved ? 'Reserved Token Confirmed' : 'Added to Live Queue'}
                  </p>
                  <p className="font-mono text-3xl font-semibold tabular-nums text-[#29251F]">
                    {issuedToken.tokenCode}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIssuedToken(null)}
                aria-label="Dismiss confirmation"
                className="rounded-full p-1.5 text-[#756E63] hover:bg-white/70"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-2.5 text-xs text-[#454540]">
              <strong className="text-[#29251F]">{issuedToken.serviceName}</strong> · ID{' '}
              <span className="font-mono font-semibold text-[#29251F]">
                {issuedToken.studentIdentifier}
              </span>
              {issuedToken.deskState === 'CLOSED'
                ? ` · Opens ${issuedToken.deskNextOpenLabel}`
                : ` · Est. turn ${formatEstimatedTurnTime(issuedToken.etaSec, nowMs)} (${formatEta(
                    issuedToken.etaSec
                  )})`}
            </p>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  navigate(
                    `/join/${issuedToken.serviceId}?token=${encodeURIComponent(issuedToken.id)}`
                  )
                }
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[#29251F] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#A5543D] transition-colors whitespace-nowrap"
              >
                <Ticket className="h-3.5 w-3.5" />
                Track Live Ticket
              </button>
              <button
                type="button"
                onClick={() => setIssuedToken(null)}
                className="rounded-full border border-[#C9DBD3] bg-white px-4 py-2.5 text-xs font-medium text-[#29251F] hover:bg-[#F7F3ED] whitespace-nowrap"
              >
                Book Another
              </button>
            </div>
          </div>
        )}

        <div className="mt-7">
          <h1 className="font-display text-3xl font-semibold tracking-tight text-[#29251F]">
            Book a Counter Queue
          </h1>
          <p className="mt-1 text-sm text-[#756E63]">
            Tap any counter below to join live or reserve for a closed desk.
          </p>
        </div>

        {/* Live Counters List */}
        <div className="mt-5 space-y-3.5">
          {loading ? (
            [1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-32 animate-pulse rounded-3xl border border-[#E8DFD3] bg-white"
              />
            ))
          ) : options.length === 0 ? (
            <div className="cf-card rounded-3xl p-8 text-center text-sm text-[#756E63]">
              No active counters available right now.
            </div>
          ) : (
            options.map((opt, idx) => {
              const svc = opt.service;
              const isFull = svc.deskState === 'FULL';
              const isClosed = svc.deskState === 'CLOSED';
              const isPaused = svc.deskState === 'PAUSED';

              return (
                <div
                  key={opt.key}
                  style={{ animationDelay: `${Math.min(idx, 5) * 50}ms` }}
                  className={`cf-card cf-fade-up cf-card-interactive rounded-3xl p-5 ${
                    isFull ? 'border-[#F2D5D5] bg-[#FFFCFC]' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                        <span className="text-[#A79D8F]">{String(idx + 1).padStart(2, '0')}</span>
                        <span className="font-semibold text-[#29251F]">{opt.counterLabel}</span>
                        <span className="text-[#DED4C7]">·</span>
                        <span className="font-semibold text-[#A5543D]">{svc.codePrefix}</span>
                        <StatusPill status={svc.deskState} />
                      </div>

                      <h2 className="mt-1.5 font-display text-lg font-semibold text-[#29251F]">
                        {svc.name}
                      </h2>

                      <p className="mt-0.5 text-xs text-[#756E63]">
                        {opt.nowServingCode
                          ? `Now Serving: ${opt.nowServingCode}`
                          : isClosed
                          ? `Opens: ${svc.nextOpenLabel}`
                          : isPaused
                          ? `Resumes: ${svc.nextOpenLabel.replace(/^resumes[:\s]+/i, '')}`
                          : 'Counter Ready · Immediate Check-In'}
                      </p>
                    </div>

                    <div className="shrink-0 text-right">
                      <p className="inline-flex items-center gap-1 font-mono text-sm font-semibold tabular-nums text-[#29251F]">
                        <Users className="h-3.5 w-3.5 text-[#A5543D]" />
                        {svc.activeCount}
                      </p>
                      <p className="font-mono text-[10px] tabular-nums text-[#A79D8F]">
                        {svc.maxQueueCapacity >= 999
                          ? `${svc.waitingCount} wait · Open capacity`
                          : `${svc.waitingCount} wait · ${svc.availableSlots} free`}
                      </p>
                      {!isFull && !isClosed && !isPaused ? (
                        <p className="mt-0.5 inline-flex items-center gap-1 font-mono text-[10px] font-medium tabular-nums text-[#A5543D]">
                          <Clock className="h-3 w-3" />
                          {formatEstimatedTurnTime(svc.estimatedWaitSec, nowMs)}
                        </p>
                      ) : isPaused ? (
                        <p className="mt-0.5 inline-flex items-center gap-1 font-mono text-[10px] font-medium tabular-nums text-[#A66E1B]">
                          <CalendarClock className="h-3 w-3" />
                          Resumes {svc.nextOpenLabel.replace(/^resumes[:\s]+/i, '')}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  <CapacityMeter
                    activeCount={svc.activeCount}
                    maxQueueCapacity={svc.maxQueueCapacity}
                    isQueueFull={svc.isQueueFull}
                    compact
                    className="mt-4"
                  />

                  <div className="mt-3.5 flex items-center justify-between gap-3 border-t border-[#F0E9DE] pt-3.5">
                    <span className="font-mono text-[11px] text-[#A79D8F]">{svc.openingHours}</span>

                    {isFull ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#FDF2F2] px-3.5 py-1.5 text-xs font-medium text-[#9E2B2B]">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Full ({svc.activeCount}/{svc.maxQueueCapacity})
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleOpenBooking(opt)}
                        className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium text-white transition-colors whitespace-nowrap ${
                          isClosed
                            ? 'bg-[#A5543D] hover:bg-[#85402F]'
                            : 'bg-[#29251F] hover:bg-[#A5543D]'
                        }`}
                      >
                        {isClosed ? (
                          <>
                            <BookmarkCheck className="h-3.5 w-3.5" />
                            Reserve Token
                          </>
                        ) : (
                          <>
                            Book Queue
                            <ArrowRight className="h-3.5 w-3.5" />
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Instant In-View Booking Sheet Modal */}
      {liveBookingOption && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => !submitting && setBookingOption(null)}
          className="cf-backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-[#29251F]/50 p-0 sm:items-center sm:p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="cf-sheet-in w-full max-w-md rounded-t-3xl sm:rounded-3xl border border-[#E8DFD3] bg-white p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#F0E9DE] pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                  <span className="font-semibold text-[#29251F]">
                    {liveBookingOption.counterLabel}
                  </span>
                  <span className="text-[#DED4C7]">·</span>
                  <span className="font-semibold text-[#A5543D]">
                    {liveBookingOption.service.codePrefix}
                  </span>
                  <StatusPill status={liveBookingOption.service.deskState} />
                </div>
                <h2 className="mt-1.5 font-display text-xl font-semibold text-[#29251F]">
                  {liveBookingOption.service.name}
                </h2>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setBookingOption(null)}
                aria-label="Close booking form"
                className="rounded-full p-1.5 text-[#756E63] hover:bg-[#F1EBE2]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {liveBookingOption.service.deskState === 'CLOSED' ? (
              <div className="mt-4 flex items-start gap-2 rounded-2xl bg-[#F5E7E0] p-3.5 text-xs text-[#A5543D]">
                <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Desk is closed right now. Your token will be reserved for{' '}
                  <strong>{liveBookingOption.service.nextOpenLabel}</strong>.
                </span>
              </div>
            ) : liveBookingOption.service.deskState === 'PAUSED' ? (
              <div className="mt-4 flex items-start gap-2 rounded-2xl bg-[#FAF4E8] p-3.5 text-xs text-[#8C5A14]">
                <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Temporarily paused (<strong>{liveBookingOption.service.nextOpenLabel}</strong>).
                  You can join now to hold your place when service resumes.
                </span>
              </div>
            ) : (
              <div className="mt-4 flex items-center justify-between rounded-2xl bg-[#F7F3ED] px-4 py-3 text-xs">
                <span className="text-[#756E63]">
                  <strong className="font-mono text-[#29251F]">
                    {liveBookingOption.service.activeCount}
                  </strong>{' '}
                  active in queue
                </span>
                <span className="font-mono font-semibold tabular-nums text-[#A5543D]">
                  Est. Turn{' '}
                  {formatEstimatedTurnTime(liveBookingOption.service.estimatedWaitSec, nowMs)}
                </span>
              </div>
            )}

            <form onSubmit={handleConfirmBooking} className="mt-4 space-y-3.5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="modal-roll" className="block text-xs font-medium text-[#29251F]">
                    Roll Number or Phone Number <span className="text-[#B83737]">*</span>
                  </label>
                  {wasAutofilled && (
                    <button
                      type="button"
                      onClick={() => {
                        clearSavedStudentProfile();
                        setStudentIdentifier('');
                        setStudentName('');
                        setWasAutofilled(false);
                      }}
                      className="text-[11px] font-medium text-[#756E63] hover:text-[#29251F] underline underline-offset-2"
                    >
                      Clear saved
                    </button>
                  )}
                </div>
                <input
                  id="modal-roll"
                  type="text"
                  required
                  autoFocus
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
                <label htmlFor="modal-name" className="block text-xs font-medium text-[#29251F]">
                  Student Name <span className="font-normal text-[#756E63]">(Optional)</span>
                </label>
                <input
                  id="modal-name"
                  type="text"
                  maxLength={80}
                  placeholder="e.g., Rohan Sharma"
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
                disabled={submitting || liveBookingOption.service.deskState === 'FULL'}
                className={`flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-medium text-white disabled:opacity-60 transition-colors ${
                  liveBookingOption.service.deskState === 'CLOSED'
                    ? 'bg-[#A5543D] hover:bg-[#85402F]'
                    : 'bg-[#29251F] hover:bg-[#A5543D]'
                }`}
              >
                {liveBookingOption.service.deskState === 'CLOSED' ? (
                  <>
                    <BookmarkCheck className="h-4 w-4" />
                    {submitting
                      ? 'Reserving Token...'
                      : `Reserve ${liveBookingOption.service.codePrefix} Token`}
                  </>
                ) : (
                  <>
                    {submitting
                      ? 'Adding to Queue...'
                      : `Confirm & Add to ${liveBookingOption.counterLabel}`}
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>
          </div>
        </div>
      )}

      <FindPassModal open={findPassOpen} onClose={() => setFindPassOpen(false)} />
    </div>
  );
}
