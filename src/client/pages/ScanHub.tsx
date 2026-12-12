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
  Ticket,
  Users,
  X,
} from 'lucide-react';
import type { DisplaySnapshot, ServiceWithStats, TokenStatusDetail } from '../../worker/lib/types';
import { api } from '../lib/api';
import { useQueueSocket } from '../lib/socket';
import { formatEstimatedTurnTime, formatEta } from '../lib/format';
import { unlockAudio } from '../lib/sound';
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

/**
 * Mobile-first QR Scan Landing Hub (`/scan`).
 * Uses the exact same live Display Snapshot as the TV Display Board so counter names,
 * Now Serving tokens, active/waiting counts, and statuses are 100% synced.
 * Tapping any counter opens an immediate booking sheet right in view.
 */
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

  // Build unified list of live counters + any active service that has no counter yet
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

  // Keep active modal's service stats fresh when live updates arrive
  const liveBookingOption = useMemo(() => {
    if (!bookingOption) return null;
    return options.find((o) => o.key === bookingOption.key) ?? bookingOption;
  }, [bookingOption, options]);

  const handleOpenBooking = (opt: CounterCardOption) => {
    setError(null);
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

      window.localStorage.setItem(ACTIVE_TOKEN_STORAGE_KEY, token.id);
      setIssuedToken(token);
      setBookingOption(null);
      setStudentIdentifier('');
      setStudentName('');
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
    <div className="min-h-screen bg-[#F8FAFC] px-4 py-6 text-[#0F172A] sm:px-6 sm:py-10">
      <div className="mx-auto w-full max-w-xl">
        {/* Compact Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
          <Link to="/" className="text-xl font-bold tracking-tight text-[#0F172A]">
            Campus<span className="text-[#2563EB]">Flow</span>
          </Link>
          <div className="flex items-center gap-2">
            <Link
              to="/display"
              className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#475569] hover:border-[#2563EB] hover:text-[#2563EB] transition-colors"
            >
              <Monitor className="h-3 w-3" />
              Display
            </Link>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-white px-2.5 py-1 font-mono text-[11px] font-semibold text-[#475569]">
              <span
                className={`h-2 w-2 rounded-full ${
                  socketState === 'connected' ? 'bg-[#059669]' : 'bg-[#D97706]'
                }`}
                aria-hidden="true"
              />
              Live Sync
            </span>
          </div>
        </div>

        {/* Instant Confirmation Ticket Card (shown right at top after booking) */}
        {issuedToken && (
          <div className="mt-5 rounded-2xl border-2 border-[#059669] bg-white p-5 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#059669]">
                  <CheckCircle2 className="h-5 w-5" />
                </div>
                <div>
                  <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#059669]">
                    {issuedToken.isReserved ? 'Reserved Token Confirmed' : 'Added to Live Queue'}
                  </p>
                  <p className="font-mono text-3xl font-extrabold tabular-nums text-[#0F172A]">
                    {issuedToken.tokenCode}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIssuedToken(null)}
                aria-label="Dismiss confirmation"
                className="rounded-lg p-1 text-[#64748B] hover:bg-[#F1F5F9]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-2 text-xs text-[#475569]">
              <strong>{issuedToken.serviceName}</strong> · ID{' '}
              <span className="font-mono font-semibold text-[#0F172A]">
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
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#2563EB] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] transition-colors whitespace-nowrap"
              >
                <Ticket className="h-3.5 w-3.5" />
                Track Live Ticket
              </button>
              <button
                type="button"
                onClick={() => setIssuedToken(null)}
                className="rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] whitespace-nowrap"
              >
                Book Another Counter
              </button>
            </div>
          </div>
        )}

        <div className="mt-5">
          <h1 className="text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl">
            Book a Counter Queue
          </h1>
          <p className="mt-1 text-sm text-[#475569]">
            Tap any counter below to join its live queue immediately or reserve a token for a closed
            desk.
          </p>
        </div>

        {/* Live Counters List (Synced 1:1 with Display Board) */}
        <div className="mt-5 space-y-3">
          {loading ? (
            [1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-28 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white"
              />
            ))
          ) : options.length === 0 ? (
            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center text-sm text-[#64748B]">
              No active counters available right now.
            </div>
          ) : (
            options.map((opt) => {
              const svc = opt.service;
              const isFull = svc.deskState === 'FULL';
              const isClosed = svc.deskState === 'CLOSED';
              const isPaused = svc.deskState === 'PAUSED';

              return (
                <div
                  key={opt.key}
                  className={`rounded-2xl border p-4 shadow-xs transition-all ${
                    isFull
                      ? 'border-[#FECDD3] bg-[#FFF1F2]/50'
                      : isClosed
                      ? 'border-[#E2E8F0] bg-white'
                      : 'border-[#E2E8F0] bg-white hover:border-[#93C5FD]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-[#0F172A] px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                          {opt.counterLabel}
                        </span>
                        <span className="rounded bg-[#EFF6FF] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#2563EB]">
                          {svc.codePrefix}
                        </span>
                        <StatusPill status={svc.deskState} />
                      </div>

                      <h2 className="mt-1.5 text-base font-bold text-[#0F172A]">{svc.name}</h2>

                      <p className="mt-0.5 text-xs text-[#64748B]">
                        {opt.nowServingCode
                          ? `Now Serving: ${opt.nowServingCode}`
                          : isClosed
                          ? `Opens: ${svc.nextOpenLabel}`
                          : isPaused
                          ? `Resumes: ${svc.nextOpenLabel}`
                          : 'Counter Ready · Immediate Check-In'}
                      </p>
                    </div>

                    <div className="shrink-0 text-right">
                      <p className="inline-flex items-center gap-1 font-mono text-sm font-bold tabular-nums text-[#0F172A]">
                        <Users className="h-3.5 w-3.5 text-[#2563EB]" />
                        {svc.activeCount} active
                      </p>
                      <p className="font-mono text-[11px] tabular-nums text-[#64748B]">
                        {svc.waitingCount} waiting · {svc.availableSlots} free
                      </p>
                      {!isFull && !isClosed && (
                        <p className="mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] font-semibold tabular-nums text-[#2563EB]">
                          <Clock className="h-3 w-3" />
                          Turn {formatEstimatedTurnTime(svc.estimatedWaitSec, nowMs)}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="mt-3.5 flex items-center justify-between gap-3 border-t border-[#E2E8F0] pt-3">
                    <span className="font-mono text-[11px] text-[#64748B]">
                      Hours: {svc.openingHours}
                    </span>

                    {isFull ? (
                      <span className="inline-flex items-center gap-1 rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-3 py-1.5 text-xs font-semibold text-[#BE123C]">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Queue Full ({svc.activeCount}/{svc.maxQueueCapacity})
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleOpenBooking(opt)}
                        className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors whitespace-nowrap ${
                          isClosed
                            ? 'bg-[#4F46E5] hover:bg-[#4338CA]'
                            : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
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

      {/* Instant In-View Booking Modal (Opens right on top when tapping ANY counter) */}
      {liveBookingOption && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => !submitting && setBookingOption(null)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#0F172A]/65 p-0 sm:items-center sm:p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-2xl sm:rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] pb-3.5">
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded bg-[#0F172A] px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                    {liveBookingOption.counterLabel}
                  </span>
                  <span className="rounded bg-[#EFF6FF] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#2563EB]">
                    {liveBookingOption.service.codePrefix}
                  </span>
                  <StatusPill status={liveBookingOption.service.deskState} />
                </div>
                <h2 className="mt-1.5 text-lg font-bold text-[#0F172A]">
                  {liveBookingOption.service.name}
                </h2>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setBookingOption(null)}
                aria-label="Close booking form"
                className="rounded-lg p-1.5 text-[#64748B] hover:bg-[#F1F5F9]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {liveBookingOption.service.deskState === 'CLOSED' ? (
              <div className="mt-3.5 flex items-start gap-2 rounded-xl border border-[#C7D2FE] bg-[#EEF2FF] p-3 text-xs text-[#3730A3]">
                <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-[#4F46E5]" />
                <span>
                  Desk is closed right now. Your token will be reserved for{' '}
                  <strong>{liveBookingOption.service.nextOpenLabel}</strong>.
                </span>
              </div>
            ) : liveBookingOption.service.deskState === 'PAUSED' ? (
              <div className="mt-3.5 flex items-start gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#B45309]">
                <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
                <span>
                  Temporarily paused (<strong>{liveBookingOption.service.nextOpenLabel}</strong>).
                  You can join now to hold your place when service resumes.
                </span>
              </div>
            ) : (
              <div className="mt-3.5 flex items-center justify-between rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs">
                <span className="text-[#475569]">
                  <strong className="font-mono text-[#0F172A]">
                    {liveBookingOption.service.activeCount}
                  </strong>{' '}
                  active in queue
                </span>
                <span className="font-mono font-bold tabular-nums text-[#2563EB]">
                  Est. Turn {formatEstimatedTurnTime(liveBookingOption.service.estimatedWaitSec, nowMs)}
                </span>
              </div>
            )}

            <form onSubmit={handleConfirmBooking} className="mt-4 space-y-3.5">
              <div>
                <label htmlFor="modal-roll" className="block text-xs font-semibold text-[#0F172A]">
                  Roll Number or Phone Number <span className="text-[#E11D48]">*</span>
                </label>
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
                  className="mt-1.5 block min-h-[46px] w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 font-mono text-sm text-[#0F172A] placeholder:font-sans placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                />
              </div>

              <div>
                <label htmlFor="modal-name" className="block text-xs font-semibold text-[#0F172A]">
                  Student Name <span className="font-normal text-[#64748B]">(Optional)</span>
                </label>
                <input
                  id="modal-name"
                  type="text"
                  maxLength={80}
                  placeholder="e.g., Rohan Sharma"
                  value={studentName}
                  onChange={(e) => setStudentName(e.target.value)}
                  className="mt-1.5 block min-h-[46px] w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                />
              </div>

              {error && (
                <div className="rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-3 py-2 text-xs font-medium text-[#BE123C]">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || liveBookingOption.service.deskState === 'FULL'}
                className={`flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg px-5 py-3 text-sm font-semibold text-white shadow-xs disabled:opacity-60 transition-colors ${
                  liveBookingOption.service.deskState === 'CLOSED'
                    ? 'bg-[#4F46E5] hover:bg-[#4338CA]'
                    : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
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
    </div>
  );
}
