import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bell,
  BookmarkCheck,
  CalendarClock,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Link2,
  RefreshCw,
  TimerReset,
  Volume2,
  XCircle,
} from 'lucide-react';
import type { ServiceWithStats, TokenStatusDetail } from '../../worker/lib/types';
import { api, ApiError } from '../lib/api';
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
import { getSavedStudentProfile, saveStudentProfile } from '../lib/studentProfile';
import { CapacityMeter } from '../components/CapacityMeter';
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
  const [studentIdentifier, setStudentIdentifier] = useState(
    () => getSavedStudentProfile()?.studentIdentifier ?? ''
  );
  const [studentName, setStudentName] = useState(
    () => getSavedStudentProfile()?.studentName ?? ''
  );
  const [submitting, setSubmitting] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [copiedPassLink, setCopiedPassLink] = useState(false);

  const [token, setToken] = useState<TokenStatusDetail | null>(null);
  const [otherActiveToken, setOtherActiveToken] = useState<TokenStatusDetail | null>(null);
  const [hydrating, setHydrating] = useState(true);
  const [proximityBanner, setProximityBanner] = useState<string | null>(null);
  const [transferBanner, setTransferBanner] = useState<string | null>(null);
  const [slotFreedBanner, setSlotFreedBanner] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [checkedDocs, setCheckedDocs] = useState<boolean[]>([false, false, false]);

  const prevStatusRef = useRef<TokenStatusDetail['status'] | null>(null);

  const currentService = useMemo(
    () => services.find((s) => s.id === (token?.serviceId ?? serviceId)) ?? services[0] ?? null,
    [services, token?.serviceId, serviceId]
  );

  const openServices = useMemo(
    () => services.filter((s) => s.deskState === 'OPEN' && s.id !== currentService?.id),
    [services, currentService?.id]
  );

  const precheckItems = useMemo(() => {
    const prefix = token?.serviceCodePrefix ?? currentService?.codePrefix ?? 'DOC';
    switch (prefix) {
      case 'FEE':
        return [
          'Student ID card & Roll Number ready',
          'Fee challan / UPI transaction reference open',
          'Previous semester receipt (if installment)',
        ];
      case 'BON':
        return [
          'Student ID card ready for attestation check',
          'Bank / Passport / Visa purpose details confirmed',
          'Exact spelling of Father / Guardian name verified',
        ];
      case 'SCH':
        return [
          'NSP / State Scholarship printout signed',
          'Income & Caste / Merit certificates ready',
          'Bank passbook front-page copy attached',
        ];
      default:
        return [
          'Original marksheets / migration documents ready',
          'Valid Campus ID Card in hand',
          '1 set of self-attested photocopies arranged',
        ];
    }
  }, [token?.serviceCodePrefix, currentService?.codePrefix]);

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
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        window.localStorage.removeItem(ACTIVE_TOKEN_STORAGE_KEY);
        setToken(null);
      }
    }
  }, []);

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
      .catch((err) => {
        if (err instanceof ApiError && err.status === 404) {
          window.localStorage.removeItem(ACTIVE_TOKEN_STORAGE_KEY);
          setToken(null);
          setOtherActiveToken(null);
        }
      })
      .finally(() => setHydrating(false));
  }, [fetchServices, serviceId, searchParams]);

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

  useEffect(() => {
    const intervalMs = token?.status === 'SKIPPED' ? 1000 : 10000;
    const id = window.setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [token?.status]);

  const localTzLabel = useMemo(() => getLocalTimeZoneShort(), []);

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

      saveStudentProfile(studentIdentifier.trim(), studentName.trim() || undefined);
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

  const handleDelayThreeSlots = async () => {
    if (!token) return;
    unlockAudio();
    setActionLoading(true);
    try {
      const { token: updated, shiftedSlots } = await api.delayToken(token.id);
      setToken(updated);
      pushToast(
        `Moved +${shiftedSlots} Slot${shiftedSlots === 1 ? '' : 's'} Back`,
        `Token ${updated.tokenCode} is now #${updated.positionAhead + 1} in queue.`,
        'success'
      );
    } catch (err) {
      pushToast(
        'Delay Unavailable',
        err instanceof Error ? err.message : 'Unable to delay token right now.',
        'error'
      );
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmPrecheck = async () => {
    if (!token) return;
    setActionLoading(true);
    try {
      const { token: updated } = await api.markTokenPrecheckReady(token.id);
      setToken(updated);
      pushToast(
        'Counter Ready Confirmed',
        'Staff Desk now sees your green READY badge for faster counter processing.',
        'success'
      );
    } catch (err) {
      pushToast(
        'Pre-Check Failed',
        err instanceof Error ? err.message : 'Could not update readiness.',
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
    setCheckedDocs([false, false, false]);
  };

  const handleCopyPassLink = async () => {
    if (!token) return;
    const url = `${window.location.origin}/join/${token.serviceId}?token=${encodeURIComponent(
      token.id
    )}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedPassLink(true);
      pushToast('Pass Link Copied', 'Open this link on any device to view your live pass.', 'success');
      window.setTimeout(() => setCopiedPassLink(false), 2200);
    } catch {
      pushToast('Copy Unavailable', 'Use your browser address bar to share this pass link.', 'warning');
    }
  };

  const graceRemainingMs = useMemo(() => {
    if (token?.status !== 'SKIPPED' || !token.graceExpiresAt) return 0;
    return Math.max(0, Date.parse(token.graceExpiresAt) - nowMs);
  }, [token?.status, token?.graceExpiresAt, nowMs]);

  return (
    <Layout maxWidthClass="max-w-5xl">
      <div className="mb-6 flex items-center justify-between gap-4">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#756E63] hover:text-[#29251F] transition-colors"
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
          className="inline-flex items-center gap-1.5 rounded-full border border-[#E8DFD3] bg-white px-3.5 py-1.5 text-xs font-medium text-[#29251F] hover:border-[#29251F] transition-colors"
        >
          <Volume2 className={`h-3.5 w-3.5 ${soundEnabled ? 'text-[#A5543D]' : 'text-[#A79D8F]'}`} />
          {soundEnabled ? 'Alert Chime On' : 'Alert Chime Muted'}
        </button>
      </div>

      {hydrating ? (
        <div className="mx-auto h-80 max-w-lg animate-pulse rounded-3xl border border-[#E8DFD3] bg-white p-8" />
      ) : token ? (
        /* ================= SERENE MINIMALIST BOARDING PASS TICKET ================= */
        <div className="mx-auto max-w-lg">
          {token.status === 'CALLED' && (
            <div className="mb-4 rounded-2xl bg-[#A5543D] p-5 text-white">
              <div className="flex items-start gap-3">
                <Bell className="mt-0.5 h-5 w-5 shrink-0" />
                <div>
                  <p className="font-mono text-[11px] font-semibold uppercase tracking-widest text-white/80">
                    Your Turn Now
                  </p>
                  <h2 className="mt-1 font-display text-2xl font-semibold">
                    Proceed to {token.counterName ?? 'your assigned counter'}
                  </h2>
                  <p className="mt-1 text-xs text-white/85">
                    Present your Roll Number ({token.studentIdentifier}) at the desk.
                  </p>
                </div>
              </div>
            </div>
          )}

          {token.status === 'WAITING' && (proximityBanner || token.positionAhead <= 1) && (
            <div className="mb-4 rounded-2xl border border-[#C9DBD3] bg-[#F5E7E0] px-4 py-3 text-sm text-[#29251F]">
              <p className="font-medium text-[#A5543D]">Almost your turn</p>
              <p className="mt-0.5 text-xs text-[#454540]">
                {proximityBanner ??
                  (token.positionAhead === 0
                    ? 'You are next in line. Please stay near the counter.'
                    : 'Only 1 person is ahead of you. Please head toward the waiting area.')}
              </p>
            </div>
          )}

          {(transferBanner || token.priority === 1) && token.status === 'WAITING' && (
            <div className="cf-card mb-4 flex items-center justify-between gap-3 rounded-2xl px-4 py-3 text-xs">
              <div>
                <p className="font-medium text-[#29251F]">Transferred with Priority Placement</p>
                <p className="mt-0.5 text-[#756E63]">
                  {transferBanner ??
                    `Your code ${token.tokenCode} has been prioritized at ${token.serviceName}.`}
                </p>
              </div>
              <StatusPill status="PRIORITY" />
            </div>
          )}

          {/* Crisp Perforated Paper Pass */}
          <div className="cf-card cf-fade-up overflow-hidden rounded-3xl">
            <div className="bg-[#29251F] px-6 py-5 text-white sm:px-8">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#A79D8F]">
                    CampusFlow Pass
                  </p>
                  <p className="mt-1 font-display text-2xl font-semibold text-white">
                    {token.serviceName}
                  </p>
                  <p className="mt-0.5 font-mono text-xs text-[#A3A39C]">
                    {token.studentIdentifier}
                    {token.studentName ? ` · ${token.studentName}` : ''}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className="rounded-full bg-white/12 px-3 py-1 font-mono text-[10px] font-medium uppercase tracking-wider text-white">
                    {token.status}
                  </span>
                  {token.isReserved && (
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#9BD0BC]">
                      RESERVED
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Perforated Tear Line */}
            <div className="relative flex items-center justify-between bg-white px-6">
              <span
                aria-hidden="true"
                className="-ml-9 h-6 w-6 rounded-full border border-[#E8DFD3] bg-[#F7F3ED]"
              />
              <div className="mx-2 flex-1 border-b border-dashed border-[#E8DFD3]" />
              <span
                aria-hidden="true"
                className="-mr-9 h-6 w-6 rounded-full border border-[#E8DFD3] bg-[#F7F3ED]"
              />
            </div>

            <div className="px-6 pb-6 pt-3 sm:px-8 sm:pb-8">
              <div className="py-5 text-center">
                <p className="text-xs text-[#756E63]">
                  {token.isReserved && token.deskState === 'CLOSED'
                    ? 'Reserved Queue Token'
                    : 'Digital Queue Token'}
                </p>
                <p className="mt-1.5 font-mono text-6xl font-semibold tracking-tight tabular-nums text-[#29251F] sm:text-7xl">
                  {token.tokenCode}
                </p>

                <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-[#756E63]">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      socketState === 'connected' ? 'bg-[#A5543D]' : 'bg-[#A66E1B]'
                    }`}
                  />
                  {socketState === 'connected'
                    ? 'Live updates connected'
                    : 'Reconnecting · 5s auto-sync'}
                </p>
              </div>

              {/* Multi-Stage Workflow Progress Stepper when chained or transferred */}
              {(token.priority === 1 || transferBanner || token.nextServiceName) &&
                token.status !== 'CANCELLED' && (
                  <div className="mb-4 rounded-2xl border border-[#E8DFD3] bg-[#F7F3ED] p-3.5 text-xs">
                    <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#756E63]">
                      Multi-Stage Campus Workflow
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {token.priority === 1 || transferBanner ? (
                        <>
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#EDF5F1] px-2.5 py-1 font-medium text-[#2C5F4F]">
                            <Check className="h-3 w-3" />
                            Stage 1 Complete
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 text-[#A79D8F]" />
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#29251F] px-2.5 py-1 font-medium text-white">
                            Stage 2 Priority: {token.serviceName}
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#29251F] px-2.5 py-1 font-medium text-white">
                            Stage 1: {token.serviceName}
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 text-[#A79D8F]" />
                          <span className="inline-flex items-center gap-1 rounded-full border border-[#E8DFD3] bg-white px-2.5 py-1 font-medium text-[#756E63]">
                            Stage 2: {token.nextServiceName}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                )}

              {token.status === 'WAITING' && token.deskState === 'CLOSED' ? (
                <div className="rounded-2xl bg-[#F5E7E0] p-4 text-center">
                  <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#A5543D]">
                    Reserved for Next Opening
                  </p>
                  <p className="mt-1 font-display text-lg font-semibold text-[#29251F]">
                    {token.deskNextOpenLabel}
                  </p>
                  <p className="mt-1 text-xs text-[#A5543D]">
                    Position #{token.positionAhead + 1} · Hours: {token.deskOpeningHours}
                  </p>
                </div>
              ) : token.status === 'WAITING' && token.deskState === 'PAUSED' ? (
                <div className="rounded-2xl bg-[#FAF4E8] p-4 text-center">
                  <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#8C5A14]">
                    Desk Temporarily Paused — Spot Held
                  </p>
                  <p className="mt-1 font-display text-lg font-semibold text-[#29251F]">
                    Resumes {token.deskNextOpenLabel.replace(/^resumes[:\s]+/i, '')}
                  </p>
                  <p className="mt-1 text-xs text-[#8C5A14]">
                    Position #{token.positionAhead + 1} · Hours: {token.deskOpeningHours}
                  </p>
                </div>
              ) : token.status === 'WAITING' ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 divide-x divide-[#E8DFD3] rounded-2xl bg-[#F7F3ED]">
                    <div className="p-4 text-center">
                      <p className="text-xs text-[#756E63]">Queue Position</p>
                      <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#29251F]">
                        {token.positionAhead === 0 ? 'Next' : `${token.positionAhead} ahead`}
                      </p>
                      <p className="mt-1 text-[11px] text-[#A79D8F]">Wait {formatEta(token.etaSec)}</p>
                    </div>
                    <div className="p-4 text-center">
                      <p className="text-xs text-[#756E63]">Estimated Turn</p>
                      <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#A5543D]">
                        {formatEstimatedTurnTime(token.etaSec, nowMs)}
                      </p>
                      <p className="mt-1 text-[11px] text-[#A79D8F]">
                        {token.etaSec > 0
                          ? `Local time${localTzLabel ? ` (${localTzLabel})` : ''}`
                          : 'Ready for call'}
                      </p>
                    </div>
                  </div>

                  {/* Proactive +3 Slot Class Delay */}
                  {token.delayCount < 1 ? (
                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={handleDelayThreeSlots}
                      className="flex w-full items-center justify-center gap-2 rounded-2xl border border-[#E8DFD3] bg-[#FFFEFC] px-4 py-2.5 text-xs font-medium text-[#29251F] hover:border-[#A66E1B] hover:bg-[#FAF4E8] hover:text-[#8C5A14] disabled:opacity-60 transition-colors"
                    >
                      <TimerReset className="h-3.5 w-3.5 text-[#A66E1B]" />
                      {actionLoading ? 'Shifting Queue Slot...' : 'Stuck in Class? Delay +3 Slots'}
                    </button>
                  ) : (
                    <p className="text-center font-mono text-[11px] text-[#8C5A14]">
                      One-time +3 slot delay used · Spot safely moved back
                    </p>
                  )}

                  {/* Wait-Time Document Pre-Check Checklist */}
                  <div className="rounded-2xl border border-[#E8DFD3] bg-[#FFFEFC] p-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <ClipboardCheck className="h-4 w-4 text-[#A5543D]" />
                        <p className="text-xs font-semibold text-[#29251F]">
                          Wait-Time Document Pre-Check
                        </p>
                      </div>
                      {token.precheckReady && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#EDF5F1] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#2C5F4F]">
                          <Check className="h-3 w-3" />
                          Counter Ready
                        </span>
                      )}
                    </div>

                    {token.precheckReady ? (
                      <p className="mt-2 text-xs text-[#2C5F4F]">
                        Your documents are marked ready on the Staff Desk. Proceed swiftly when
                        called.
                      </p>
                    ) : (
                      <>
                        <div className="mt-3 space-y-2">
                          {precheckItems.map((label, idx) => (
                            <label
                              key={label}
                              className="flex items-start gap-2.5 text-xs text-[#29251F] cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={checkedDocs[idx]}
                                onChange={() =>
                                  setCheckedDocs((prev) =>
                                    prev.map((val, i) => (i === idx ? !val : val))
                                  )
                                }
                                className="mt-0.5 h-4 w-4 rounded border-[#DED4C7] accent-[#2C5F4F]"
                              />
                              <span>{label}</span>
                            </label>
                          ))}
                        </div>
                        <button
                          type="button"
                          disabled={!checkedDocs.every(Boolean) || actionLoading}
                          onClick={handleConfirmPrecheck}
                          className="mt-3 flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-full bg-[#2C5F4F] px-4 py-2 text-xs font-medium text-white hover:bg-[#224A3E] disabled:bg-[#E8DFD3] disabled:text-[#756E63] transition-colors"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {checkedDocs.every(Boolean)
                            ? 'Mark Counter Ready for Staff'
                            : 'Tick all 3 items to mark Counter Ready'}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ) : null}

              {token.status === 'SERVING' && (
                <div className="rounded-2xl bg-[#F5E7E0] p-4 text-center">
                  <p className="text-sm font-medium text-[#A5543D]">
                    Currently being served at {token.counterName ?? 'Counter'}
                  </p>
                  <p className="mt-1 text-xs text-[#454540]">
                    Keep this screen open in case your token is transferred.
                  </p>
                </div>
              )}

              {token.status === 'SKIPPED' && (
                <div className="rounded-2xl bg-[#FAF4E8] p-5">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#8C5A14]">
                        Turn Missed — Grace Period Active
                      </p>
                      <p className="mt-1 text-sm text-[#29251F]">
                        Reclaim your spot once (+3 queue offset) before the countdown ends.
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-mono text-2xl font-semibold tabular-nums text-[#A66E1B]">
                        {formatCountdownMs(graceRemainingMs)}
                      </p>
                      <p className="text-[11px] text-[#8C5A14]">remaining</p>
                    </div>
                  </div>

                  <div className="mt-4">
                    {token.canRequeue && graceRemainingMs > 0 ? (
                      <button
                        type="button"
                        disabled={actionLoading}
                        onClick={handleRequeue}
                        className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full bg-[#A66E1B] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#8C5A14] disabled:opacity-60 transition-colors"
                      >
                        <RefreshCw className="h-4 w-4" />
                        {actionLoading ? 'Re-queuing...' : "I'm Here — Re-queue (+3)"}
                      </button>
                    ) : (
                      <div className="rounded-xl bg-white p-3 text-xs text-[#756E63]">
                        {token.requeueCount >= 1
                          ? 'Your one-time grace re-queue has already been used. Please generate a fresh token.'
                          : 'The 10-minute grace window has expired. Please generate a fresh token.'}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {token.status === 'SERVED' && (
                <div className="rounded-2xl bg-[#F5E7E0] p-5 text-center">
                  <CheckCircle2 className="mx-auto h-7 w-7 text-[#A5543D]" />
                  <p className="mt-2 font-display text-xl font-semibold text-[#29251F]">
                    Service Complete
                  </p>
                  <p className="mt-1 text-xs text-[#A5543D]">
                    Thank you for using CampusFlow. You may close this page or join another desk.
                  </p>
                </div>
              )}

              {token.status === 'CANCELLED' && (
                <div className="rounded-2xl bg-[#FDF2F2] p-5 text-center">
                  <XCircle className="mx-auto h-7 w-7 text-[#B83737]" />
                  <p className="mt-2 font-display text-xl font-semibold text-[#29251F]">
                    Token Cancelled
                  </p>
                  <p className="mt-1 text-xs text-[#9E2B2B]">
                    Your slot has been released back to the queue.
                  </p>
                </div>
              )}

              {/* Minimal 4-Step Hairline Progress */}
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
                                  ? 'bg-[#A5543D]'
                                  : 'bg-[#29251F]'
                                : 'bg-[#F0E9DE]'
                            }`}
                          />
                          <span
                            className={`text-[11px] font-medium ${
                              reached ? 'text-[#29251F]' : 'text-[#A79D8F]'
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

              <div className="mt-7 border-t border-[#F0E9DE] pt-5">
                {token.status === 'WAITING' || token.status === 'SKIPPED' ? (
                  confirmCancel ? (
                    <div className="flex flex-col gap-2 rounded-2xl bg-[#FDF2F2] p-3.5 sm:flex-row sm:items-center sm:justify-between">
                      <span className="text-xs font-medium text-[#9E2B2B]">
                        Release your spot in this queue?
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmCancel(false)}
                          className="rounded-full bg-white px-3.5 py-1.5 text-xs font-medium text-[#29251F]"
                        >
                          Keep Spot
                        </button>
                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={handleCancel}
                          className="rounded-full bg-[#B83737] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#9E2B2B]"
                        >
                          Yes, Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-4">
                        <button
                          type="button"
                          onClick={() => refreshToken(token.id)}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#756E63] hover:text-[#29251F] transition-colors"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Refresh
                        </button>
                        <button
                          type="button"
                          onClick={handleCopyPassLink}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#756E63] hover:text-[#29251F] transition-colors"
                        >
                          {copiedPassLink ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-[#A5543D]" />
                              <span className="text-[#A5543D]">Copied</span>
                            </>
                          ) : (
                            <>
                              <Link2 className="h-3.5 w-3.5" />
                              Copy Link
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={handleResetTicket}
                          className="text-xs font-medium text-[#756E63] hover:text-[#29251F] transition-colors"
                        >
                          New Token
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => setConfirmCancel(true)}
                        className="text-xs font-medium text-[#B83737] hover:underline"
                      >
                        Cancel Token
                      </button>
                    </div>
                  )
                ) : token.status === 'SERVED' || token.status === 'CANCELLED' ? (
                  <button
                    type="button"
                    onClick={handleResetTicket}
                    className="flex min-h-[46px] w-full items-center justify-center rounded-full bg-[#29251F] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#A5543D] transition-colors"
                  >
                    Generate New Token
                  </button>
                ) : (
                  <div className="flex items-center justify-between gap-3 text-xs text-[#756E63]">
                    <span>Need another desk? Ask staff to transfer your token.</span>
                    <button
                      type="button"
                      onClick={handleResetTicket}
                      className="font-medium text-[#29251F] hover:text-[#A5543D] whitespace-nowrap"
                    >
                      New Token
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* ================= CHECK-IN FORM (CALM 2-COLUMN MINIMAL SPLIT) ================= */
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          <div className="cf-card rounded-3xl p-6 sm:p-8 lg:col-span-7">
            {otherActiveToken && (
              <div className="mb-5 flex items-center justify-between gap-3 rounded-2xl bg-[#F5E7E0] px-4 py-3 text-xs">
                <span className="text-[#29251F]">
                  Active token{' '}
                  <strong className="font-mono text-[#A5543D]">{otherActiveToken.tokenCode}</strong>{' '}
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
                  className="font-medium text-[#A5543D] hover:underline whitespace-nowrap"
                >
                  View Pass
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="rounded-md bg-[#F1EBE2] px-2.5 py-0.5 font-mono text-xs font-semibold text-[#29251F]">
                  {currentService?.codePrefix ?? 'QUEUE'}
                </span>
                {currentService && <StatusPill status={currentService.deskState} />}
              </div>
              {currentService &&
                currentService.deskState !== 'CLOSED' &&
                currentService.deskState !== 'PAUSED' &&
                currentService.deskState !== 'FULL' && (
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs text-[#756E63] tabular-nums">
                    <Clock className="h-3.5 w-3.5 text-[#A5543D]" />
                    {formatEta(currentService.estimatedWaitSec)} · Turn{' '}
                    {formatEstimatedTurnTime(currentService.estimatedWaitSec, nowMs)}
                  </span>
                )}
            </div>

            <h1 className="mt-4 font-display text-3xl font-semibold leading-tight tracking-tight text-[#29251F]">
              {currentService?.name ?? 'Join Campus Queue'}
            </h1>
            <p className="mt-2 text-sm text-[#756E63]">
              {currentService?.description ??
                'Enter your Roll Number or phone number to receive a live digital token.'}
            </p>

            {slotFreedBanner && currentService?.deskState !== 'FULL' && (
              <div className="mt-4 rounded-2xl bg-[#F5E7E0] px-4 py-3 text-xs font-medium text-[#A5543D]">
                {slotFreedBanner}
              </div>
            )}

            {services.length > 1 && (
              <div className="mt-6">
                <label className="block text-xs text-[#756E63]">Service Desk</label>
                <div className="mt-2 flex flex-wrap gap-2">
                  {services.map((svc) => {
                    const active = svc.id === (serviceId ?? currentService?.id);
                    return (
                      <button
                        key={svc.id}
                        type="button"
                        onClick={() => navigate(`/join/${svc.id}`)}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'border-[#29251F] bg-[#29251F] text-white'
                            : 'border-[#E8DFD3] bg-[#F7F3ED] text-[#29251F] hover:border-[#29251F]/40'
                        }`}
                      >
                        <span className="font-mono">{svc.codePrefix}</span>
                        <span>{svc.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {currentService && currentService.deskState === 'FULL' ? (
              <div className="mt-6 rounded-2xl bg-[#FDF2F2] p-5">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#B83737]" />
                  <div>
                    <h2 className="font-display text-lg font-semibold text-[#9E2B2B]">
                      Temporarily Closed — Queue Full ({currentService.activeCount}/
                      {currentService.maxQueueCapacity})
                    </h2>
                    <p className="mt-1 text-sm text-[#7A2222]">
                      All {currentService.maxQueueCapacity} active slots for{' '}
                      <strong>{currentService.name}</strong> are occupied. It reopens automatically
                      as soon as a slot frees.
                    </p>
                  </div>
                </div>

                {openServices.length > 0 && (
                  <div className="mt-4 border-t border-[#F2D5D5] pt-4">
                    <p className="text-xs font-medium text-[#9E2B2B]">Open desks right now:</p>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {openServices.map((openSvc) => (
                        <button
                          key={openSvc.id}
                          type="button"
                          onClick={() => navigate(`/join/${openSvc.id}`)}
                          className="inline-flex items-center gap-1.5 rounded-full bg-[#29251F] px-4 py-2 text-xs font-medium text-white hover:bg-[#A5543D] transition-colors"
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
                  <div className="mt-5 rounded-2xl bg-[#F5E7E0] p-4 text-xs text-[#A5543D]">
                    <div className="flex items-start gap-2.5">
                      <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" />
                      <div>
                        <p className="font-semibold">Desk Closed — Reserve Token Available</p>
                        <p className="mt-1 leading-relaxed">
                          Next Opening: <strong>{currentService.nextOpenLabel}</strong> · Hours:{' '}
                          <span className="font-mono">{currentService.openingHours}</span>.
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {currentService?.deskState === 'PAUSED' && (
                  <div className="mt-5 flex items-start gap-2.5 rounded-2xl bg-[#FAF4E8] p-3.5 text-xs text-[#8C5A14]">
                    <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      <strong>Desk briefly paused ({currentService.nextOpenLabel}).</strong> You can
                      still reserve your token now.
                    </span>
                  </div>
                )}

                <form onSubmit={handleJoinSubmit} className="mt-6 space-y-4">
                  <div>
                    <label
                      htmlFor="studentIdentifier"
                      className="block text-xs font-medium text-[#29251F]"
                    >
                      Roll Number or Phone Number <span className="text-[#B83737]">*</span>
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
                      className="mt-1.5 block min-h-[46px] w-full rounded-xl border border-[#E8DFD3] bg-[#F7F3ED] px-3.5 py-2.5 font-mono text-sm text-[#29251F] placeholder:font-sans placeholder:text-[#A79D8F] focus:border-[#29251F] focus:bg-white focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="studentName"
                      className="block text-xs font-medium text-[#29251F]"
                    >
                      Student Name <span className="font-normal text-[#756E63]">(Optional)</span>
                    </label>
                    <input
                      id="studentName"
                      type="text"
                      maxLength={80}
                      placeholder="e.g., Aanya Deshmukh"
                      value={studentName}
                      onChange={(e) => setStudentName(e.target.value)}
                      className="mt-1.5 block min-h-[46px] w-full rounded-xl border border-[#E8DFD3] bg-[#F7F3ED] px-3.5 py-2.5 text-sm text-[#29251F] placeholder:font-sans placeholder:text-[#A79D8F] focus:border-[#29251F] focus:bg-white focus:outline-none"
                    />
                  </div>

                  {formError && (
                    <div className="rounded-xl bg-[#FDF2F2] px-3.5 py-2.5 text-xs font-medium text-[#9E2B2B]">
                      {formError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting || !currentService}
                    className={`flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-medium text-white disabled:opacity-60 transition-colors ${
                      currentService?.deskState === 'CLOSED'
                        ? 'bg-[#A5543D] hover:bg-[#85402F]'
                        : 'bg-[#29251F] hover:bg-[#A5543D]'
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

          {/* Right Context Panel */}
          <aside className="space-y-4 lg:col-span-5">
            {currentService && (
              <div className="cf-card rounded-3xl p-6">
                <h2 className="font-display text-base font-semibold text-[#29251F]">
                  Live Queue & Schedule
                </h2>

                <div className="mt-4 grid grid-cols-2 gap-3">
                  <div className="rounded-2xl bg-[#F7F3ED] p-4">
                    <p className="text-xs text-[#756E63]">Active Queue</p>
                    <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#29251F]">
                      {currentService.activeCount}
                    </p>
                    <p className="mt-0.5 font-mono text-[10px] text-[#A79D8F] tabular-nums">
                      {currentService.maxQueueCapacity >= 999
                        ? `${currentService.waitingCount} wait · Open capacity`
                        : `${currentService.waitingCount} wait · ${currentService.availableSlots} free`}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[#F5E7E0] p-4">
                    <p className="text-xs text-[#A5543D]">
                      {currentService.deskState === 'CLOSED'
                        ? 'Next Opening'
                        : currentService.deskState === 'PAUSED'
                        ? 'Resumes'
                        : 'Estimated Turn'}
                    </p>
                    <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#29251F]">
                      {currentService.deskState === 'FULL'
                        ? 'Full'
                        : currentService.deskState === 'CLOSED' ||
                          currentService.deskState === 'PAUSED'
                        ? currentService.nextOpenLabel.replace(/^resumes[:\s]+/i, '')
                        : formatEstimatedTurnTime(currentService.estimatedWaitSec, nowMs)}
                    </p>
                    {currentService.deskState !== 'CLOSED' &&
                      currentService.deskState !== 'PAUSED' &&
                      currentService.deskState !== 'FULL' && (
                        <p className="mt-0.5 font-mono text-[10px] text-[#A5543D]">
                          {formatEta(currentService.estimatedWaitSec)}
                          {localTzLabel ? ` · ${localTzLabel}` : ''}
                        </p>
                      )}
                  </div>
                </div>

                <CapacityMeter
                  activeCount={currentService.activeCount}
                  maxQueueCapacity={currentService.maxQueueCapacity}
                  isQueueFull={currentService.isQueueFull}
                  compact
                  className="mt-4"
                />

                <div className="mt-3 rounded-2xl bg-[#F7F3ED] p-3.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#756E63]">Operating Hours</span>
                    <span className="font-mono font-medium text-[#29251F]">
                      {currentService.openingHours}
                    </span>
                  </div>
                  {currentService.deskState !== 'OPEN' && (
                    <div className="mt-2 flex items-center justify-between gap-2 border-t border-[#E8DFD3] pt-2">
                      <span className="text-[#756E63]">
                        {currentService.deskState === 'CLOSED' ? 'Next Opening' : 'Resumes'}
                      </span>
                      <span className="font-medium text-[#A5543D]">
                        {currentService.nextOpenLabel}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="cf-card rounded-3xl p-6 text-xs leading-relaxed text-[#756E63]">
              <p className="font-display text-base font-semibold text-[#29251F]">
                Before you join
              </p>
              <div className="mt-3 space-y-2.5">
                <p>
                  <strong className="font-medium text-[#29251F]">01. Auto-restore:</strong> Your
                  pass remains saved in this browser even if you lock your phone.
                </p>
                <p>
                  <strong className="font-medium text-[#29251F]">02. Live alerts:</strong> Get a
                  heads-up when 2 people remain ahead and a chime when called.
                </p>
                <p>
                  <strong className="font-medium text-[#29251F]">03. 10-min grace:</strong> Miss
                  your call? Tap Re-queue within 10 minutes to rejoin 3 spots ahead.
                </p>
              </div>
            </div>
          </aside>
        </div>
      )}
    </Layout>
  );
}
