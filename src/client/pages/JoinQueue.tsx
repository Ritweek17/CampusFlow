import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bell,
  BookmarkCheck,
  CalendarClock,
  CheckCircle2,
  Clock,
  RefreshCw,
  Volume2,
  XCircle,
} from 'lucide-react';
import type { ServiceWithStats, TokenStatusDetail } from '../../worker/lib/types';
import { api } from '../lib/api';
import { useQueueSocket } from '../lib/socket';
import {
  formatCountdownMs,
  formatEstimatedTurnTime,
  formatEta,
  getLocalTimeZoneShort,
} from '../lib/format';
import {
  playCallChime,
  playProximityChime,
  triggerHapticAlert,
  unlockAudio,
} from '../lib/sound';
import { Layout } from '../components/Layout';
import { StatusPill } from '../components/StatusPill';
import { useToast } from '../components/Toast';
import { ACTIVE_TOKEN_STORAGE_KEY } from './Home';

const STEPS = ['Waiting', 'Called', 'Serving', 'Done'] as const;

function getStepIndex(status: TokenStatusDetail['status']): number {
  switch (status) {
    case 'WAITING':
      return 0;
    case 'CALLED':
      return 1;
    case 'SERVING':
      return 2;
    case 'SERVED':
      return 3;
    default:
      return 0;
  }
}

export function JoinQueue() {
  const { serviceId } = useParams<{ serviceId: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [services, setServices] = useState<ServiceWithStats[]>([]);
  const [studentIdentifier, setStudentIdentifier] = useState('');
  const [studentName, setStudentName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [token, setToken] = useState<TokenStatusDetail | null>(null);
  const [otherActiveToken, setOtherActiveToken] = useState<TokenStatusDetail | null>(null);
  const [hydrating, setHydrating] = useState(true);
  const [proximityBanner, setProximityBanner] = useState<string | null>(null);
  const [transferBanner, setTransferBanner] = useState<string | null>(null);
  const [slotFreedBanner, setSlotFreedBanner] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [soundEnabled, setSoundEnabled] = useState(true);

  const prevStatusRef = useRef<TokenStatusDetail['status'] | null>(null);

  const currentService = useMemo(
    () => services.find((s) => s.id === (token?.serviceId ?? serviceId)) ?? services[0] ?? null,
    [services, token?.serviceId, serviceId]
  );

  const openServices = useMemo(
    () => services.filter((s) => s.deskState === 'OPEN' && s.id !== currentService?.id),
    [services, currentService?.id]
  );

  const fetchServices = useCallback(async () => {
    try {
      const res = await api.getServices();
      if (Array.isArray(res?.services)) {
        setServices(res.services);
      }
    } catch {
      // ignore transient error
    }
  }, []);

  const refreshToken = useCallback(async (id: string) => {
    try {
      const res = await api.getTokenStatus(id);
      const fresh = res?.token;
      if (!fresh) return;
      setToken(fresh);
      if (fresh.status === 'SERVED' || fresh.status === 'CANCELLED') {
        window.localStorage.removeItem(ACTIVE_TOKEN_STORAGE_KEY);
      }
    } catch {
      window.localStorage.removeItem(ACTIVE_TOKEN_STORAGE_KEY);
      setToken(null);
    }
  }, []);

  // Initial load: fetch services + restore active token matching this service (or ?token=...)
  useEffect(() => {
    fetchServices();
    setFormError(null);
    const queryTokenId = searchParams.get('token');
    const storedId = queryTokenId || window.localStorage.getItem(ACTIVE_TOKEN_STORAGE_KEY);
    if (!storedId) {
      setToken(null);
      setOtherActiveToken(null);
      setHydrating(false);
      return;
    }
    setHydrating(true);
    api
      .getTokenStatus(storedId)
      .then(({ token: restored }) => {
        if (['WAITING', 'CALLED', 'SERVING', 'SKIPPED'].includes(restored.status)) {
          if (queryTokenId || !serviceId || restored.serviceId === serviceId) {
            setToken(restored);
            setOtherActiveToken(null);
          } else {
            setToken(null);
            setOtherActiveToken(restored);
          }
        } else {
          window.localStorage.removeItem(ACTIVE_TOKEN_STORAGE_KEY);
          setToken(null);
          setOtherActiveToken(null);
        }
      })
      .catch(() => {
        window.localStorage.removeItem(ACTIVE_TOKEN_STORAGE_KEY);
        setToken(null);
        setOtherActiveToken(null);
      })
      .finally(() => setHydrating(false));
  }, [fetchServices, serviceId, searchParams]);

  // Trigger audio + vibration whenever token transitions into CALLED
  useEffect(() => {
    if (!token) {
      prevStatusRef.current = null;
      return;
    }
    const prev = prevStatusRef.current;
    if (prev && prev !== 'CALLED' && token.status === 'CALLED') {
      if (soundEnabled) playCallChime();
      triggerHapticAlert();
      pushToast(
        `Token ${token.tokenCode} Called!`,
        `Proceed immediately to ${token.counterName ?? 'your assigned counter'}.`,
        'success'
      );
    }
    prevStatusRef.current = token.status;
  }, [token, soundEnabled, pushToast]);

  // Live clock ticker for grace countdown (1s) and projected local turn time (10s)
  useEffect(() => {
    const intervalMs = token?.status === 'SKIPPED' ? 1000 : 10000;
    const id = window.setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [token?.status]);

  const localTzLabel = useMemo(() => getLocalTimeZoneShort(), []);

  // WebSocket rooms: watch active token + service queue
  const rooms = useMemo(() => {
    const r: string[] = [];
    if (token?.id) r.push(`token:${token.id}`);
    const targetSvc = token?.serviceId ?? serviceId;
    if (targetSvc) r.push(`service:${targetSvc}`);
    return r;
  }, [token?.id, token?.serviceId, serviceId]);

  const handlePollFallback = useCallback(() => {
    fetchServices();
    if (token?.id) {
      refreshToken(token.id);
    }
  }, [fetchServices, refreshToken, token?.id]);

  const socketState = useQueueSocket({
    rooms,
    enabled: rooms.length > 0,
    onMessage: (msg) => {
      if (msg.type === 'queue:slot_freed') {
        setSlotFreedBanner(msg.message);
        pushToast('Slot Free — Queue Reopened', msg.message, 'success');
        fetchServices();
        if (token?.id) refreshToken(token.id);
      } else if (msg.type === 'queue:updated' || msg.type === 'display:refresh') {
        fetchServices();
        if (token?.id) refreshToken(token.id);
      } else if (msg.type === 'token:called' && token?.id === msg.tokenId) {
        refreshToken(token.id);
      } else if (msg.type === 'token:updated' && token?.id === msg.tokenId) {
        refreshToken(token.id);
      } else if (msg.type === 'token:position_alert' && token?.id === msg.tokenId) {
        setProximityBanner(msg.message);
        if (soundEnabled) playProximityChime();
      } else if (msg.type === 'token:transferred' && token?.id === msg.tokenId) {
        setTransferBanner(msg.message);
        if (soundEnabled) playProximityChime();
        refreshToken(token.id);
      }
    },
    onPollFallback: handlePollFallback,
  });

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    unlockAudio();
    const targetSvcId = serviceId || currentService?.id;
    if (!targetSvcId || currentService?.deskState === 'FULL') return;

    const isClosedReserve = currentService?.deskState === 'CLOSED';
    setFormError(null);
    setSlotFreedBanner(null);
    setSubmitting(true);
    try {
      const { token: created, alreadyActive } = await api.joinQueue({
        serviceId: targetSvcId,
        studentIdentifier: studentIdentifier.trim(),
        studentName: studentName.trim() || undefined,
        reserveForClosed: isClosedReserve,
      });

      window.localStorage.setItem(ACTIVE_TOKEN_STORAGE_KEY, created.id);
      setToken(created);
      setProximityBanner(null);
      setTransferBanner(null);

      if (alreadyActive) {
        pushToast(
          'Existing Active Token Restored',
          `You already have token ${created.tokenCode} in this queue.`,
          'warning'
        );
      } else if (isClosedReserve) {
        pushToast(
          `Reserved Token ${created.tokenCode}`,
          `Booked for ${created.serviceName} (${created.deskNextOpenLabel}).`,
          'success'
        );
      } else {
        pushToast(
          `Token ${created.tokenCode} Issued`,
          `You are queued for ${created.serviceName}.`,
          'success'
        );
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not join queue.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequeue = async () => {
    if (!token) return;
    unlockAudio();
    setActionLoading(true);
    try {
      const { token: updated } = await api.requeueToken(token.id);
      setToken(updated);
      pushToast(
        'Re-queued Successfully',
        `Token ${updated.tokenCode} placed back in queue (+3 grace position).`,
        'success'
      );
    } catch (err) {
      pushToast(
        'Re-queue Unavailable',
        err instanceof Error ? err.message : 'Unable to re-queue token.',
        'error'
      );
    } finally {
      setActionLoading(false);
    }
  };

  const handleCancel = async () => {
    if (!token) return;
    setActionLoading(true);
    try {
      const { token: cancelled } = await api.cancelToken(token.id);
      window.localStorage.removeItem(ACTIVE_TOKEN_STORAGE_KEY);
      setToken(cancelled);
      setConfirmCancel(false);
      pushToast('Token Cancelled', 'Your place in the queue has been released.');
    } catch (err) {
      pushToast(
        'Cancel Failed',
        err instanceof Error ? err.message : 'Unable to cancel token.',
        'error'
      );
    } finally {
      setActionLoading(false);
    }
  };

  const handleResetTicket = () => {
    window.localStorage.removeItem(ACTIVE_TOKEN_STORAGE_KEY);
    setToken(null);
    setProximityBanner(null);
    setTransferBanner(null);
    setConfirmCancel(false);
  };

  const graceRemainingMs = useMemo(() => {
    if (token?.status !== 'SKIPPED' || !token.graceExpiresAt) return 0;
    return Math.max(0, Date.parse(token.graceExpiresAt) - nowMs);
  }, [token?.status, token?.graceExpiresAt, nowMs]);

  return (
    <Layout maxWidthClass="max-w-5xl">
      <div className="mb-5 flex items-center justify-between gap-4">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#475569] hover:text-[#2563EB] transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          All Campus Desks
        </Link>

        <button
          type="button"
          onClick={() => {
            unlockAudio();
            setSoundEnabled((v) => !v);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] transition-colors"
        >
          <Volume2 className={`h-3.5 w-3.5 ${soundEnabled ? 'text-[#2563EB]' : 'text-[#94A3B8]'}`} />
          {soundEnabled ? 'Alert Chime On' : 'Alert Chime Muted'}
        </button>
      </div>

      {hydrating ? (
        <div className="mx-auto h-80 max-w-lg animate-pulse rounded-2xl border border-[#E2E8F0] bg-white p-8" />
      ) : token ? (
        /* ================= ACTIVE TOKEN LIVE TICKET ================= */
        <div className="mx-auto max-w-xl">
          {/* CALLED High-Contrast Banner */}
          {token.status === 'CALLED' && (
            <div className="mb-4 rounded-2xl border border-[#1D4ED8] bg-[#2563EB] p-5 text-white shadow-sm">
              <div className="flex items-start gap-3">
                <Bell className="mt-0.5 h-5 w-5 shrink-0 text-[#FDE047]" />
                <div>
                  <p className="font-mono text-xs font-bold uppercase tracking-widest text-[#DBEAFE]">
                    Your Turn Now
                  </p>
                  <h2 className="mt-1 text-xl font-bold">
                    Please proceed to {token.counterName ?? 'your assigned counter'}
                  </h2>
                  <p className="mt-1 text-sm text-[#EFF6FF]">
                    Present your Roll Number ({token.studentIdentifier}) at the desk immediately.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Proximity <= 2 Banner */}
          {token.status === 'WAITING' && (proximityBanner || token.positionAhead <= 1) && (
            <div className="mb-4 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-3 text-sm text-[#0F172A]">
              <p className="font-semibold text-[#1D4ED8]">Heads up — almost your turn</p>
              <p className="mt-0.5 text-xs text-[#334155]">
                {proximityBanner ??
                  (token.positionAhead === 0
                    ? 'You are next in line. Please stay near the counter area.'
                    : 'Only 1 person is ahead of you. Please head toward the waiting area.')}
              </p>
            </div>
          )}

          {/* Transferred Priority Notice */}
          {(transferBanner || token.priority === 1) && token.status === 'WAITING' && (
            <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-[#93C5FD] bg-white px-4 py-3 text-xs shadow-xs">
              <div>
                <p className="font-semibold text-[#0F172A]">Transferred with Priority Placement</p>
                <p className="mt-0.5 text-[#475569]">
                  {transferBanner ??
                    `Your original code ${token.tokenCode} has been prioritized at ${token.serviceName}.`}
                </p>
              </div>
              <StatusPill status="PRIORITY" />
            </div>
          )}

          {/* Main Ticket Surface */}
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs sm:p-8">
            <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
              <div>
                <p className="text-sm font-semibold text-[#0F172A]">{token.serviceName}</p>
                <p className="mt-0.5 font-mono text-xs text-[#64748B]">
                  {token.studentIdentifier}
                  {token.studentName ? ` · ${token.studentName}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {token.isReserved && <StatusPill status="RESERVED" />}
                <StatusPill status={token.status} />
              </div>
            </div>

            {/* Giant Monospace Token Code */}
            <div className="py-7 text-center">
              <p className="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-[#64748B]">
                {token.isReserved && token.deskState === 'CLOSED'
                  ? 'Reserved Queue Token'
                  : 'Digital Queue Token'}
              </p>
              <p className="mt-2 font-mono text-6xl font-extrabold tracking-tight tabular-nums text-[#0F172A] sm:text-7xl">
                {token.tokenCode}
              </p>

              {/* Live Connection Indicator */}
              <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1 text-xs text-[#475569]">
                <span
                  className={`h-2 w-2 rounded-full ${
                    socketState === 'connected' ? 'bg-[#059669]' : 'bg-[#D97706]'
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {socketState === 'connected'
                    ? 'Live updates connected'
                    : 'Reconnecting (15s auto-sync active)'}
                </span>
              </div>
            </div>

            {/* Waiting Metrics */}
            {token.status === 'WAITING' && token.deskState === 'CLOSED' ? (
              <div className="rounded-xl border border-[#C7D2FE] bg-[#EEF2FF] p-4 text-center">
                <p className="font-mono text-xs font-bold uppercase tracking-wider text-[#4338CA]">
                  Reserved for Next Opening
                </p>
                <p className="mt-1 text-base font-bold text-[#0F172A]">
                  {token.deskNextOpenLabel}
                </p>
                <p className="mt-1 text-xs text-[#3730A3]">
                  Position #{token.positionAhead + 1} in the opening queue · Regular Hours:{' '}
                  {token.deskOpeningHours}. Your live turn clock activates automatically once staff
                  open this desk.
                </p>
              </div>
            ) : token.status === 'WAITING' ? (
              <div className="grid grid-cols-2 divide-x divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]">
                <div className="p-4 text-center">
                  <p className="text-xs font-medium text-[#64748B]">Queue Position</p>
                  <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#0F172A]">
                    {token.positionAhead === 0 ? 'Next' : `${token.positionAhead} ahead`}
                  </p>
                  <p className="mt-1 text-[11px] font-medium text-[#64748B]">
                    Wait {formatEta(token.etaSec)}
                  </p>
                </div>
                <div className="p-4 text-center">
                  <p className="text-xs font-medium text-[#64748B]">Estimated Turn</p>
                  <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#2563EB]">
                    {formatEstimatedTurnTime(token.etaSec, nowMs)}
                  </p>
                  <p className="mt-1 text-[11px] font-medium text-[#64748B]">
                    {token.etaSec > 0
                      ? `Your local time${localTzLabel ? ` (${localTzLabel})` : ''}`
                      : 'Ready for call'}
                  </p>
                </div>
              </div>
            ) : null}

            {/* Serving State Card */}
            {token.status === 'SERVING' && (
              <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-4 text-center">
                <p className="text-sm font-semibold text-[#047857]">
                  Currently being served at {token.counterName ?? 'Counter'}
                </p>
                <p className="mt-1 text-xs text-[#065F46]">
                  Keep this screen open in case your token is transferred to another desk.
                </p>
              </div>
            )}

            {/* SKIPPED Grace-Period Card with 10-min Countdown + Re-queue */}
            {token.status === 'SKIPPED' && (
              <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="font-mono text-xs font-bold uppercase tracking-wider text-[#B45309]">
                      Turn Missed — Grace Period Active
                    </p>
                    <p className="mt-1 text-sm text-[#0F172A]">
                      You can reclaim your spot once (+3 queue offset) before the countdown ends.
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="font-mono text-2xl font-bold tabular-nums text-[#D97706]">
                      {formatCountdownMs(graceRemainingMs)}
                    </p>
                    <p className="text-[11px] text-[#92400E]">remaining</p>
                  </div>
                </div>

                <div className="mt-4">
                  {token.canRequeue && graceRemainingMs > 0 ? (
                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={handleRequeue}
                      className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg bg-[#D97706] px-4 py-3 text-sm font-semibold text-white hover:bg-[#B45309] disabled:opacity-60 transition-colors"
                    >
                      <RefreshCw className="h-4 w-4" />
                      {actionLoading ? 'Re-queuing...' : "I'm Here — Re-queue (+3)"}
                    </button>
                  ) : (
                    <div className="rounded-lg border border-[#E2E8F0] bg-white p-3 text-xs text-[#475569]">
                      {token.requeueCount >= 1
                        ? 'Your one-time grace re-queue has already been used. Please generate a fresh token.'
                        : 'The 10-minute grace window has expired. Please generate a fresh token.'}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Completed / Cancelled States */}
            {token.status === 'SERVED' && (
              <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-5 text-center">
                <CheckCircle2 className="mx-auto h-7 w-7 text-[#059669]" />
                <p className="mt-2 text-base font-bold text-[#0F172A]">Service Complete</p>
                <p className="mt-1 text-xs text-[#047857]">
                  Thank you for using CampusFlow. You may close this page or join another desk.
                </p>
              </div>
            )}

            {token.status === 'CANCELLED' && (
              <div className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-5 text-center">
                <XCircle className="mx-auto h-7 w-7 text-[#E11D48]" />
                <p className="mt-2 text-base font-bold text-[#0F172A]">Token Cancelled</p>
                <p className="mt-1 text-xs text-[#BE123C]">
                  Your slot has been released back to the queue.
                </p>
              </div>
            )}

            {/* Horizontal 4-Stage Progress Stepper */}
            {token.status !== 'SKIPPED' && token.status !== 'CANCELLED' && (
              <div className="mt-7">
                <div className="grid grid-cols-4 gap-2">
                  {STEPS.map((label, idx) => {
                    const activeIdx = getStepIndex(token.status);
                    const reached = idx <= activeIdx;
                    const isCurrent = idx === activeIdx;
                    return (
                      <div key={label} className="flex flex-col gap-1.5">
                        <div
                          className={`h-1.5 rounded-full transition-colors ${
                            reached
                              ? isCurrent && token.status === 'CALLED'
                                ? 'bg-[#2563EB]'
                                : 'bg-[#059669]'
                              : 'bg-[#E2E8F0]'
                          }`}
                        />
                        <span
                          className={`text-[11px] font-semibold ${
                            reached ? 'text-[#0F172A]' : 'text-[#94A3B8]'
                          }`}
                        >
                          {label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Ticket Footer Actions */}
            <div className="mt-7 border-t border-[#E2E8F0] pt-5">
              {token.status === 'WAITING' || token.status === 'SKIPPED' ? (
                confirmCancel ? (
                  <div className="flex flex-col gap-2 rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-3 sm:flex-row sm:items-center sm:justify-between">
                    <span className="text-xs font-semibold text-[#9F1239]">
                      Release your spot in this queue?
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmCancel(false)}
                        className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A]"
                      >
                        Keep Spot
                      </button>
                      <button
                        type="button"
                        disabled={actionLoading}
                        onClick={handleCancel}
                        className="rounded-lg bg-[#E11D48] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#BE123C]"
                      >
                        Yes, Cancel Token
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-4">
                      <button
                        type="button"
                        onClick={() => refreshToken(token.id)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#475569] hover:text-[#2563EB]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Refresh Status
                      </button>
                      <button
                        type="button"
                        onClick={handleResetTicket}
                        className="text-xs font-semibold text-[#475569] hover:text-[#0F172A]"
                      >
                        New Token
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setConfirmCancel(true)}
                      className="text-xs font-semibold text-[#E11D48] hover:underline"
                    >
                      Cancel Token
                    </button>
                  </div>
                )
              ) : token.status === 'SERVED' || token.status === 'CANCELLED' ? (
                <button
                  type="button"
                  onClick={handleResetTicket}
                  className="flex min-h-[46px] w-full items-center justify-center rounded-lg bg-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1D4ED8] transition-colors"
                >
                  Generate New Token
                </button>
              ) : (
                <div className="flex items-center justify-between gap-3 text-xs text-[#64748B]">
                  <span>Need another desk? Ask staff to transfer your token.</span>
                  <button
                    type="button"
                    onClick={handleResetTicket}
                    className="font-semibold text-[#0F172A] hover:text-[#2563EB] whitespace-nowrap"
                  >
                    New Token
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* ================= CHECK-IN FORM (MOBILE-FIRST + DESKTOP SPLIT) ================= */
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          {/* Primary Check-In Form */}
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs sm:p-8 lg:col-span-7">
            {otherActiveToken && (
              <div className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 text-xs">
                <span className="text-[#0F172A]">
                  You have active token{' '}
                  <strong className="font-mono text-[#1D4ED8]">{otherActiveToken.tokenCode}</strong>{' '}
                  at {otherActiveToken.serviceName}.
                </span>
                <button
                  type="button"
                  onClick={() =>
                    navigate(
                      `/join/${otherActiveToken.serviceId}?token=${encodeURIComponent(
                        otherActiveToken.id
                      )}`
                    )
                  }
                  className="font-semibold text-[#2563EB] hover:underline whitespace-nowrap"
                >
                  View Ticket
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="rounded-md bg-[#EFF6FF] px-2 py-0.5 font-mono text-xs font-bold tracking-wider text-[#2563EB]">
                  {currentService?.codePrefix ?? 'QUEUE'} CHECK-IN
                </span>
                {currentService && <StatusPill status={currentService.deskState} />}
              </div>
              {currentService &&
                currentService.deskState !== 'CLOSED' &&
                currentService.deskState !== 'FULL' && (
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold tabular-nums text-[#475569]">
                    <Clock className="h-3.5 w-3.5 text-[#2563EB]" />
                    {formatEta(currentService.estimatedWaitSec)} · Turn{' '}
                    {formatEstimatedTurnTime(currentService.estimatedWaitSec, nowMs)}
                  </span>
                )}
            </div>

            <h1 className="mt-3 text-3xl font-bold leading-tight tracking-tight text-[#0F172A]">
              {currentService?.name ?? 'Join Campus Queue'}
            </h1>
            <p className="mt-2 text-sm text-[#475569]">
              {currentService?.description ??
                'Enter your Roll Number or phone number to receive a live digital token.'}
            </p>

            {/* Auto-reopened green notice when a full queue frees a slot */}
            {slotFreedBanner && currentService?.deskState !== 'FULL' && (
              <div className="mt-4 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 text-xs font-semibold text-[#047857]">
                {slotFreedBanner}
              </div>
            )}

            {/* Quick Service Switcher */}
            {services.length > 1 && (
              <div className="mt-5">
                <label className="block text-xs font-semibold text-[#64748B]">
                  Selected Service Desk
                </label>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {services.map((svc) => {
                    const active = svc.id === (serviceId ?? currentService?.id);
                    return (
                      <button
                        key={svc.id}
                        type="button"
                        onClick={() => navigate(`/join/${svc.id}`)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                          active
                            ? 'border-[#2563EB] bg-[#2563EB] text-white'
                            : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] hover:border-[#93C5FD] hover:bg-white'
                        }`}
                      >
                        <span className="font-mono">{svc.codePrefix}</span>
                        <span>{svc.name}</span>
                        {svc.deskState === 'FULL' ? (
                          <span
                            className={`rounded px-1 text-[10px] font-mono ${
                              active ? 'bg-white/20 text-white' : 'bg-[#FFF1F2] text-[#BE123C]'
                            }`}
                          >
                            FULL
                          </span>
                        ) : svc.deskState === 'CLOSED' ? (
                          <span
                            className={`rounded px-1 text-[10px] font-mono ${
                              active ? 'bg-white/20 text-white' : 'bg-[#EEF2FF] text-[#4338CA]'
                            }`}
                          >
                            RESERVE
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* FULL QUEUE (999/999) TEMPORARILY CLOSED GUARD */}
            {currentService && currentService.deskState === 'FULL' ? (
              <div className="mt-6 rounded-2xl border border-[#FECDD3] bg-[#FFF1F2]/70 p-5">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#E11D48]" />
                  <div>
                    <h2 className="text-base font-bold text-[#9F1239]">
                      Temporarily Closed — Queue Full ({currentService.activeCount}/
                      {currentService.maxQueueCapacity})
                    </h2>
                    <p className="mt-1 text-sm text-[#881337]">
                      All {currentService.maxQueueCapacity} active queue slots for{' '}
                      <strong>{currentService.name}</strong> are currently occupied. As soon as a
                      candidate is served and a slot becomes free, this queue will automatically
                      reopen right here.
                    </p>
                  </div>
                </div>

                {openServices.length > 0 && (
                  <div className="mt-4 border-t border-[#FECDD3] pt-4">
                    <p className="text-xs font-semibold text-[#9F1239]">
                      Other campus desks open right now:
                    </p>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {openServices.map((openSvc) => (
                        <button
                          key={openSvc.id}
                          type="button"
                          onClick={() => navigate(`/join/${openSvc.id}`)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] transition-colors"
                        >
                          {openSvc.name}
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <>
                {currentService?.deskState === 'CLOSED' && (
                  <div className="mt-5 rounded-xl border border-[#C7D2FE] bg-[#EEF2FF] p-4 text-xs text-[#3730A3]">
                    <div className="flex items-start gap-2.5">
                      <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-[#4F46E5]" />
                      <div>
                        <p className="font-bold text-[#312E81]">
                          Desk Currently Closed — Reserve Token Available
                        </p>
                        <p className="mt-1 leading-relaxed">
                          Next Opening: <strong>{currentService.nextOpenLabel}</strong> · Operating
                          Hours: <span className="font-mono">{currentService.openingHours}</span>.
                          Submit below to reserve your token ahead of opening.
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {currentService?.deskState === 'PAUSED' && (
                  <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3.5 text-xs text-[#B45309]">
                    <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
                    <span>
                      <strong>Desk briefly paused ({currentService.nextOpenLabel}).</strong> You can
                      still reserve your token now and you’ll be called once service resumes.
                    </span>
                  </div>
                )}

                <form onSubmit={handleJoinSubmit} className="mt-6 space-y-4">
                  <div>
                    <label
                      htmlFor="studentIdentifier"
                      className="block text-xs font-semibold text-[#0F172A]"
                    >
                      Roll Number or Phone Number <span className="text-[#E11D48]">*</span>
                    </label>
                    <input
                      id="studentIdentifier"
                      type="text"
                      required
                      minLength={3}
                      maxLength={40}
                      autoComplete="off"
                      placeholder="e.g., CS24B042 or 9876543210"
                      value={studentIdentifier}
                      onChange={(e) => setStudentIdentifier(e.target.value)}
                      className="mt-1.5 block min-h-[48px] w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 font-mono text-sm text-[#0F172A] placeholder:font-sans placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="studentName"
                      className="block text-xs font-semibold text-[#0F172A]"
                    >
                      Student Name <span className="font-normal text-[#64748B]">(Optional)</span>
                    </label>
                    <input
                      id="studentName"
                      type="text"
                      maxLength={80}
                      placeholder="e.g., Aanya Deshmukh"
                      value={studentName}
                      onChange={(e) => setStudentName(e.target.value)}
                      className="mt-1.5 block min-h-[48px] w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                    />
                  </div>

                  {formError && (
                    <div className="rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-3.5 py-2.5 text-xs font-medium text-[#BE123C]">
                      {formError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting || !currentService}
                    className={`flex min-h-[50px] w-full items-center justify-center gap-2 rounded-lg px-5 py-3 text-sm font-semibold text-white shadow-xs disabled:opacity-60 transition-colors ${
                      currentService?.deskState === 'CLOSED'
                        ? 'bg-[#4F46E5] hover:bg-[#4338CA]'
                        : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
                    }`}
                  >
                    {currentService?.deskState === 'CLOSED' ? (
                      <>
                        <BookmarkCheck className="h-4 w-4" />
                        {submitting ? 'Reserving Token...' : 'Reserve Token for Next Opening'}
                      </>
                    ) : submitting ? (
                      'Generating Token...'
                    ) : (
                      'Generate Digital Token'
                    )}
                  </button>
                </form>
              </>
            )}
          </div>

          {/* Right Context Panel: Live Desk Status & Schedule */}
          <aside className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs lg:col-span-5">
            <h2 className="text-sm font-bold text-[#0F172A]">Live Queue & Schedule</h2>
            {currentService ? (
              <div className="mt-4 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                    <p className="text-xs font-medium text-[#64748B]">Active Queue</p>
                    <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#0F172A]">
                      {currentService.activeCount}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#64748B] tabular-nums">
                      {currentService.waitingCount} waiting · {currentService.availableSlots}/
                      {currentService.maxQueueCapacity} free
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-3.5">
                    <p className="text-xs font-medium text-[#1D4ED8]">
                      {currentService.deskState === 'CLOSED' ? 'Next Opening' : 'Estimated Turn'}
                    </p>
                    <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#2563EB]">
                      {currentService.deskState === 'FULL'
                        ? 'Full'
                        : currentService.deskState === 'CLOSED'
                        ? currentService.nextOpenLabel
                        : formatEstimatedTurnTime(currentService.estimatedWaitSec, nowMs)}
                    </p>
                    {currentService.deskState !== 'CLOSED' &&
                      currentService.deskState !== 'FULL' && (
                        <p className="mt-0.5 text-[11px] font-medium text-[#1D4ED8]/80">
                          {formatEta(currentService.estimatedWaitSec)}
                          {localTzLabel ? ` · ${localTzLabel}` : ''}
                        </p>
                      )}
                  </div>
                </div>

                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[#64748B]">Operating Hours</span>
                    <span className="font-mono font-semibold text-[#0F172A]">
                      {currentService.openingHours}
                    </span>
                  </div>
                  {currentService.deskState !== 'OPEN' && (
                    <div className="mt-2 flex items-center justify-between gap-2 border-t border-[#E2E8F0] pt-2">
                      <span className="font-medium text-[#64748B]">
                        {currentService.deskState === 'CLOSED' ? 'Next Opening' : 'Resumes'}
                      </span>
                      <span
                        className={`font-semibold ${
                          currentService.deskState === 'CLOSED'
                            ? 'text-[#BE123C]'
                            : 'text-[#B45309]'
                        }`}
                      >
                        {currentService.nextOpenLabel}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            ) : null}

            <div className="mt-6 space-y-3 border-t border-[#E2E8F0] pt-5 text-xs leading-relaxed text-[#475569]">
              <p className="font-bold text-[#0F172A]">Good to know before joining</p>
              <p>
                <strong className="text-[#0F172A]">01. Automatic restore:</strong> Your ticket stays
                saved on this browser even if you lock your phone or refresh.
              </p>
              <p>
                <strong className="text-[#0F172A]">02. Live alerts:</strong> You receive an early
                alert when 2 people remain ahead of you, plus an audio chime when called.
              </p>
              <p>
                <strong className="text-[#0F172A]">03. 10-minute grace window:</strong> Miss your
                call? Tap Re-queue within 10 minutes to rejoin 3 spots ahead without restarting.
              </p>
            </div>
          </aside>
        </div>
      )}
    </Layout>
  );
}
