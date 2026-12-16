import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  Clock,
  FileCheck2,
  LogOut,
  Megaphone,
  Play,
  SkipForward,
  User,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  CounterStatus,
  CounterWithDetails,
  DocumentRecord,
  ServiceWithStats,
  TokenStatusDetail,
} from '../../worker/lib/types';
import { api } from '../lib/api';
import { useQueueSocket } from '../lib/socket';
import {
  formatCountdownMs,
  formatEstimatedTurnTime,
  formatEta,
  formatStopwatch,
} from '../lib/format';
import { Layout } from '../components/Layout';
import { StatusPill } from '../components/StatusPill';
import { StaffLoginCard } from '../components/StaffLoginCard';
import { useToast } from '../components/Toast';

export function StaffDesk() {
  const { pushToast } = useToast();

  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);

  const [counters, setCounters] = useState<CounterWithDetails[]>([]);
  const [services, setServices] = useState<ServiceWithStats[]>([]);
  const [selectedCounterId, setSelectedCounterId] = useState<string>('');
  const [waitingQueue, setWaitingQueue] = useState<TokenStatusDetail[]>([]);
  const [skippedQueue, setSkippedQueue] = useState<TokenStatusDetail[]>([]);
  const [pendingDocs, setPendingDocs] = useState<DocumentRecord[]>([]);
  const [revokingCertId, setRevokingCertId] = useState<string | null>(null);
  const [revokeReasonInput, setRevokeReasonInput] = useState('');
  const [sidebarTab, setSidebarTab] = useState<'waiting' | 'skipped' | 'docs'>('waiting');

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [targetServiceId, setTargetServiceId] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    api
      .getMe()
      .then(({ user: u }) => setUser(u))
      .catch(() => setUser(null))
      .finally(() => setAuthChecking(false));
  }, []);

  const selectedCounter = useMemo(
    () => counters.find((c) => c.id === selectedCounterId) ?? counters[0] ?? null,
    [counters, selectedCounterId]
  );

  const fetchCountersAndServices = useCallback(async () => {
    if (!user) return;
    try {
      const [cRes, sRes, dRes] = await Promise.all([
        api.getCounters(),
        api.getServices(),
        api.getPendingDocs().catch(() => ({ documents: [] as DocumentRecord[] })),
      ]);
      const cList = Array.isArray(cRes?.counters) ? cRes.counters : null;
      const sList = Array.isArray(sRes?.services) ? sRes.services : null;
      if (cList) {
        setCounters(cList);
        setSelectedCounterId((prev) => {
          if (prev && cList.some((c) => c.id === prev)) return prev;
          const own = cList.find((c) => c.currentStaffId === user.id);
          return own?.id ?? cList[0]?.id ?? '';
        });
      }
      if (sList) {
        setServices(sList);
      }
      if (Array.isArray(dRes?.documents)) {
        setPendingDocs(dRes.documents);
      }
    } catch {
      // ignore transient error
    }
  }, [user]);

  const fetchSelectedQueue = useCallback(async () => {
    if (!user || !selectedCounter?.id) return;
    try {
      const qRes = await api.getCounterQueue(selectedCounter.id);
      if (Array.isArray(qRes?.waiting)) setWaitingQueue(qRes.waiting);
      if (Array.isArray(qRes?.skipped)) setSkippedQueue(qRes.skipped);
    } catch {
      // ignore
    }
  }, [user, selectedCounter?.id]);

  const refreshAll = useCallback(() => {
    fetchCountersAndServices();
    fetchSelectedQueue();
  }, [fetchCountersAndServices, fetchSelectedQueue]);

  useEffect(() => {
    if (user) {
      fetchCountersAndServices();
    }
  }, [user, fetchCountersAndServices]);

  useEffect(() => {
    if (user && selectedCounter?.id) {
      fetchSelectedQueue();
    }
  }, [user, selectedCounter?.id, fetchSelectedQueue]);

  const rooms = useMemo(() => {
    const list = ['display:campus'];
    if (selectedCounter?.serviceId) list.push(`service:${selectedCounter.serviceId}`);
    return list;
  }, [selectedCounter?.serviceId]);

  const socketState = useQueueSocket({
    rooms,
    enabled: Boolean(user),
    pollOnly: Boolean(user?.demo),
    onMessage: (msg) => {
      if (msg.type === 'queue:slot_freed') {
        pushToast('Slot Free — Queue Reopened', msg.message, 'success');
        refreshAll();
      } else if (
        msg.type === 'queue:updated' ||
        msg.type === 'display:refresh' ||
        msg.type === 'token:called' ||
        msg.type === 'token:updated'
      ) {
        refreshAll();
      }
    },
    onPollFallback: refreshAll,
  });

  const activeToken = selectedCounter?.currentToken ?? null;

  // Tick every 1s only while an active stopwatch or skipped grace countdown is visible
  const needsFastClock = Boolean(activeToken) || skippedQueue.length > 0;
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), needsFastClock ? 1000 : 30_000);
    return () => window.clearInterval(id);
  }, [needsFastClock]);

  const handleStatusChange = async (nextStatus: CounterStatus) => {
    if (!selectedCounter) return;
    setBusyAction(`status:${nextStatus}`);
    try {
      await api.updateCounterStatus(selectedCounter.id, nextStatus);
      pushToast(
        `${selectedCounter.name} set to ${nextStatus}`,
        nextStatus === 'OPEN'
          ? 'Ready to call waiting tokens.'
          : nextStatus === 'PAUSED'
          ? 'Counter paused — students see resume schedule.'
          : 'Counter closed — new tokens disabled until reopened.',
        nextStatus === 'OPEN' ? 'success' : 'default'
      );
      await refreshAll();
    } catch (err) {
      pushToast(
        'Status Update Failed',
        err instanceof Error ? err.message : 'Unable to update counter.',
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleCallNext = useCallback(async () => {
    if (!selectedCounter || busyAction) return;
    setBusyAction('call-next');
    try {
      const { token } = await api.callNextToken(selectedCounter.id);
      pushToast(
        `Called ${token.tokenCode}`,
        `Student ${token.studentIdentifier} notified to approach ${selectedCounter.name}.`,
        'success'
      );
      await refreshAll();
    } catch (err) {
      pushToast(
        'Cannot Call Next',
        err instanceof Error ? err.message : 'No waiting tokens available.',
        'warning'
      );
    } finally {
      setBusyAction(null);
    }
  }, [selectedCounter, busyAction, pushToast, refreshAll]);

  const handleTokenTransition = useCallback(
    async (nextState: 'SERVING' | 'SERVED' | 'SKIPPED') => {
      if (!activeToken || busyAction) return;
      setBusyAction(nextState);
      try {
        const result = await api.updateTokenState(activeToken.id, nextState);
        const label =
          nextState === 'SERVING'
            ? `Serving ${activeToken.tokenCode}`
            : nextState === 'SERVED'
            ? `Completed ${activeToken.tokenCode}`
            : `Skipped ${activeToken.tokenCode}`;
        pushToast(
          label,
          result.slotFreed
            ? 'Slot freed — queue has automatically reopened for students!'
            : nextState === 'SKIPPED'
            ? 'Student has 10 minutes to re-queue (+3 offset).'
            : nextState === 'SERVED'
            ? 'Queue count updated and service time recorded.'
            : 'Service timer started.',
          nextState === 'SKIPPED' ? 'warning' : 'success'
        );
        await refreshAll();
      } catch (err) {
        pushToast(
          'Action Rejected',
          err instanceof Error ? err.message : 'State transition not allowed.',
          'error'
        );
      } finally {
        setBusyAction(null);
      }
    },
    [activeToken, busyAction, pushToast, refreshAll]
  );

  const handleServeAndCallNext = useCallback(async () => {
    if (!activeToken || !selectedCounter || busyAction) return;
    setBusyAction('serve-next');
    try {
      const doneCode = activeToken.tokenCode;
      await api.updateTokenState(activeToken.id, 'SERVED');
      if (selectedCounter.status === 'OPEN' && waitingQueue.length > 0) {
        try {
          const { token: nextTok } = await api.callNextToken(selectedCounter.id);
          pushToast(
            `Completed ${doneCode} → Called ${nextTok.tokenCode}`,
            `Queue count decremented; ${nextTok.studentIdentifier} notified.`,
            'success'
          );
        } catch {
          pushToast(
            `Completed ${doneCode}`,
            'Queue count decremented. No more waiting tokens.',
            'success'
          );
        }
      } else {
        pushToast(`Completed ${doneCode}`, 'Queue count decremented.', 'success');
      }
      await refreshAll();
    } catch (err) {
      pushToast(
        'Action Failed',
        err instanceof Error ? err.message : 'Could not complete token.',
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  }, [activeToken, selectedCounter, waitingQueue.length, busyAction, pushToast, refreshAll]);

  const openTransferModal = useCallback(() => {
    if (!activeToken) return;
    const other = services.find((s) => s.id !== activeToken.serviceId && !s.isQueueFull);
    setTargetServiceId(other?.id ?? '');
    setTransferModalOpen(true);
  }, [activeToken, services]);

  const handleConfirmTransfer = async () => {
    if (!activeToken || !targetServiceId) return;
    setBusyAction('transfer');
    try {
      const { toServiceName } = await api.transferToken(activeToken.id, targetServiceId);
      pushToast(
        `Transferred ${activeToken.tokenCode}`,
        `Moved to ${toServiceName} with PRIORITY placement.`,
        'success'
      );
      setTransferModalOpen(false);
      await refreshAll();
    } catch (err) {
      pushToast(
        'Transfer Failed',
        err instanceof Error ? err.message : 'Unable to transfer token.',
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleRouteNextStage = async () => {
    if (!activeToken?.nextServiceId || busyAction) return;
    setBusyAction('route-next');
    try {
      const { toServiceName } = await api.transferToken(activeToken.id, activeToken.nextServiceId);
      pushToast(
        `Routed ${activeToken.tokenCode} to Next Stage`,
        `Moved to ${toServiceName} with PRIORITY placement.`,
        'success'
      );
      await refreshAll();
    } catch (err) {
      pushToast(
        'Routing Failed',
        err instanceof Error ? err.message : 'Unable to route token to next workflow stage.',
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleApproveDocument = async (certId: string) => {
    setBusyAction(`sign:${certId}`);
    try {
      const { certificate } = await api.signDoc(certId);
      pushToast(
        `Signed ${certificate.certId}`,
        `Digitally signed for ${certificate.studentName} (${certificate.rollNumber}).`,
        'success'
      );
      await refreshAll();
    } catch (err) {
      pushToast(
        'Signing Failed',
        err instanceof Error ? err.message : 'Unable to sign certificate.',
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevokeDocument = async (certId: string) => {
    const reason = revokeReasonInput.trim() || 'Rejected by Registrar Desk during verification.';
    setBusyAction(`revoke:${certId}`);
    try {
      await api.revokeDoc(certId, reason);
      pushToast(`Revoked ${certId}`, 'Certificate request rejected and marked revoked.', 'warning');
      setRevokingCertId(null);
      setRevokeReasonInput('');
      await refreshAll();
    } catch (err) {
      pushToast(
        'Revocation Failed',
        err instanceof Error ? err.message : 'Unable to revoke certificate.',
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleLogout = async () => {
    await api.logout();
    setUser(null);
    pushToast('Signed Out', 'You have signed out of the Staff Portal.');
  };

  useEffect(() => {
    if (!user || transferModalOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 'n' && !activeToken && selectedCounter?.status === 'OPEN') {
        e.preventDefault();
        handleCallNext();
      } else if (key === 's' && activeToken?.status === 'CALLED') {
        e.preventDefault();
        handleTokenTransition('SERVING');
      } else if (key === 'c' && (activeToken?.status === 'SERVING' || activeToken?.status === 'CALLED')) {
        e.preventDefault();
        handleTokenTransition('SERVED');
      } else if (key === 'k' && (activeToken?.status === 'SERVING' || activeToken?.status === 'CALLED')) {
        e.preventDefault();
        handleTokenTransition('SKIPPED');
      } else if (key === 't' && (activeToken?.status === 'SERVING' || activeToken?.status === 'CALLED')) {
        e.preventDefault();
        openTransferModal();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    user,
    transferModalOpen,
    activeToken,
    selectedCounter?.status,
    handleCallNext,
    handleTokenTransition,
    openTransferModal,
  ]);

  if (authChecking) {
    return (
      <Layout>
        <div className="mx-auto h-72 max-w-md animate-pulse rounded-3xl border border-[#E8DFD3] bg-white p-8" />
      </Layout>
    );
  }

  if (!user) {
    return (
      <Layout>
        <StaffLoginCard
          title="Staff Counter Desk"
          subtitle="Sign in with your campus staff or admin credentials to manage queues."
          onSuccess={(u) => {
            setUser(u);
            pushToast(`Welcome, ${u.name}`, 'Counter desk controls are now active.', 'success');
          }}
        />
      </Layout>
    );
  }

  const eligibleTransferServices = services.filter((s) => s.id !== activeToken?.serviceId);

  return (
    <Layout maxWidthClass="max-w-7xl">
      {user.demo && (
        <div className="mb-5 rounded-2xl border border-[#E8DFD3] bg-[#F5E7E0] px-4 py-3 text-sm text-[#85402F]">
          <strong>Demo sandbox</strong>
          <span className="ml-1">Full controls on sample queue data; live queues are untouched.</span>
        </div>
      )}
      {/* Staff Workspace Top Bar */}
      <div className="flex flex-col gap-4 pb-6 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="flex items-center gap-2 text-xs font-medium text-[#756E63]">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                socketState === 'connected' ? 'bg-[#A5543D]' : 'bg-[#A66E1B]'
              }`}
              aria-hidden="true"
            />
            <span>{socketState === 'connected' ? 'QueueHub Live' : 'Reconnecting...'}</span>
            <span aria-hidden="true" className="text-[#D4D4CC]">
              ·
            </span>
            <span>Operator: {user.name}</span>
          </p>
          <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight text-[#29251F] sm:text-4xl">
            Counter Control Desk
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {selectedCounter && (
            <div className="flex items-center gap-1 rounded-full border border-[#E8DFD3] bg-white p-1">
              {(['OPEN', 'PAUSED', 'CLOSED'] as CounterStatus[]).map((st) => {
                const active = selectedCounter.status === st;
                return (
                  <button
                    key={st}
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleStatusChange(st)}
                    className={`rounded-full px-3.5 py-1.5 font-mono text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? st === 'OPEN'
                          ? 'bg-[#A5543D] text-white'
                          : st === 'PAUSED'
                          ? 'bg-[#A66E1B] text-white'
                          : 'bg-[#B83737] text-white'
                        : 'text-[#756E63] hover:text-[#29251F]'
                    }`}
                  >
                    {st}
                  </button>
                );
              })}
            </div>
          )}

          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E8DFD3] bg-white px-4 py-2 text-xs font-medium text-[#29251F] hover:bg-[#F1EBE2] transition-colors whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </div>

      {/* Equal Counter Selector Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {counters.map((counter) => {
          const isSelected = counter.id === selectedCounter?.id;
          return (
            <button
              key={counter.id}
              type="button"
              onClick={() => setSelectedCounterId(counter.id)}
              className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 text-left transition-colors ${
                isSelected
                  ? 'border-[#29251F] bg-[#29251F] text-white'
                  : 'border-[#E8DFD3] bg-white text-[#29251F] hover:border-[#C9DBD3]'
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold whitespace-nowrap">{counter.name}</span>
                  <span
                    className={`font-mono text-[10px] font-semibold uppercase ${
                      isSelected ? 'text-[#8EC5B1]' : 'text-[#A5543D]'
                    }`}
                  >
                    {counter.serviceCodePrefix}
                  </span>
                  {counter.isQueueFull && (
                    <span className="rounded-full bg-[#B83737] px-1.5 py-0.5 font-mono text-[9px] font-semibold text-white">
                      FULL
                    </span>
                  )}
                </div>
                <p
                  className={`mt-0.5 truncate text-xs tabular-nums ${
                    isSelected ? 'text-[#A79D8F]' : 'text-[#756E63]'
                  }`}
                >
                  {counter.serviceName} · {counter.activeCount} active
                </p>
              </div>
              <span
                className={`h-2 w-2 rounded-full shrink-0 ${
                  counter.isQueueFull
                    ? 'bg-[#B83737]'
                    : counter.status === 'OPEN'
                    ? isSelected
                      ? 'bg-[#5CC49A]'
                      : 'bg-[#A5543D]'
                    : counter.status === 'PAUSED'
                    ? 'bg-[#A66E1B]'
                    : 'bg-[#B83737]'
                }`}
                aria-label={counter.isQueueFull ? 'FULL' : counter.status}
              />
            </button>
          );
        })}
      </div>

      {/* Main 2-Column Staff Workspace */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        <section className="cf-card rounded-3xl p-6 sm:p-8 lg:col-span-7">
          {selectedCounter ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F0E9DE] pb-4">
                <div>
                  <p className="font-display text-lg font-semibold text-[#29251F]">
                    {selectedCounter.name} · {selectedCounter.serviceName}
                  </p>
                  <p className="mt-0.5 text-xs text-[#756E63] tabular-nums">
                    {selectedCounter.currentStaffName
                      ? `Assigned to ${selectedCounter.currentStaffName}`
                      : 'Unassigned counter'}{' '}
                    ·{' '}
                    {selectedCounter.maxQueueCapacity >= 999
                      ? `${selectedCounter.activeCount} active`
                      : `${selectedCounter.activeCount}/${selectedCounter.maxQueueCapacity} active`}{' '}
                    ({selectedCounter.waitingCount} wait · {selectedCounter.inServiceCount} at
                    counter)
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  {selectedCounter.isQueueFull && <StatusPill status="FULL" />}
                  <StatusPill status={selectedCounter.status} />
                </div>
              </div>

              {activeToken ? (
                <div className="py-6">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusPill status={activeToken.status} />
                        {activeToken.priority === 1 && <StatusPill status="PRIORITY" />}
                        {activeToken.isReserved && <StatusPill status="RESERVED" />}
                        {activeToken.precheckReady && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#EDF3F0] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#2C5F4F]">
                            <CheckCircle2 className="h-3 w-3" />
                            READY
                          </span>
                        )}
                        {activeToken.delayCount > 0 && (
                          <span className="inline-flex items-center rounded-full bg-[#FAF4E8] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#A66E1B]">
                            DELAYED
                          </span>
                        )}
                      </div>
                      <p className="mt-3 font-mono text-6xl font-semibold tracking-tight tabular-nums text-[#29251F] sm:text-7xl">
                        {activeToken.tokenCode}
                      </p>
                    </div>

                    <div className="rounded-2xl border border-[#C9DBD3] bg-[#F5E7E0] px-4 py-3 text-right">
                      <p className="text-[11px] font-medium text-[#A5543D]">
                        {activeToken.status === 'SERVING' ? 'Serving Elapsed' : 'Called Elapsed'}
                      </p>
                      <p className="mt-0.5 font-mono text-2xl font-semibold tabular-nums text-[#29251F]">
                        {formatStopwatch(
                          activeToken.status === 'SERVING'
                            ? activeToken.servingStartedAt || activeToken.calledAt
                            : activeToken.calledAt,
                          nowMs
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="mt-5 flex flex-wrap items-center gap-4 rounded-2xl bg-[#F7F3ED] px-4 py-3 text-sm">
                    <span className="inline-flex items-center gap-2 font-mono font-semibold text-[#29251F]">
                      <User className="h-4 w-4 text-[#A5543D]" />
                      {activeToken.studentIdentifier}
                    </span>
                    {activeToken.studentName && (
                      <>
                        <span className="text-[#D4D4CC]" aria-hidden="true">
                          |
                        </span>
                        <span className="font-medium text-[#29251F]">
                          {activeToken.studentName}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {activeToken.status === 'CALLED' && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => handleTokenTransition('SERVING')}
                        className="flex min-h-[50px] items-center justify-between rounded-2xl bg-[#A5543D] px-4 py-3 text-sm font-medium text-white hover:bg-[#85402F] disabled:opacity-60 transition-colors"
                      >
                        <span className="inline-flex items-center gap-2">
                          <Play className="h-4 w-4" />
                          Start Serving
                        </span>
                        <kbd className="rounded-lg bg-white/15 px-2 py-0.5 font-mono text-[11px]">
                          S
                        </kbd>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => handleTokenTransition('SERVED')}
                      className={`flex min-h-[50px] items-center justify-between rounded-2xl px-4 py-3 text-sm font-medium text-white disabled:opacity-60 transition-colors ${
                        activeToken.status === 'SERVING' &&
                        !(selectedCounter.status === 'OPEN' && waitingQueue.length > 0)
                          ? 'bg-[#29251F] hover:bg-[#A5543D] sm:col-span-2'
                          : 'bg-[#29251F] hover:bg-[#2C2C29]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <Check className="h-4 w-4" />
                        Mark Served
                      </span>
                      <kbd className="rounded-lg bg-white/15 px-2 py-0.5 font-mono text-[11px]">
                        C
                      </kbd>
                    </button>

                    {selectedCounter.status === 'OPEN' && waitingQueue.length > 0 && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={handleServeAndCallNext}
                        className={`flex min-h-[50px] items-center justify-between rounded-2xl bg-[#A5543D] px-4 py-3 text-sm font-medium text-white hover:bg-[#85402F] disabled:opacity-60 transition-colors ${
                          activeToken.status === 'CALLED' ? 'sm:col-span-2' : ''
                        }`}
                      >
                        <span className="inline-flex items-center gap-2">
                          <Megaphone className="h-4 w-4" />
                          {busyAction === 'serve-next' ? 'Advancing...' : 'Served & Call Next'}
                        </span>
                        <span className="rounded-lg bg-white/15 px-2 py-0.5 font-mono text-[10px] tabular-nums">
                          {waitingQueue[0].tokenCode}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => handleTokenTransition('SKIPPED')}
                      className="flex min-h-[48px] items-center justify-between rounded-2xl bg-[#FAF4E8] px-4 py-2.5 text-sm font-medium text-[#8C5A14] hover:bg-[#F3E6CC] disabled:opacity-60 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2">
                        <SkipForward className="h-4 w-4" />
                        Skip (10m Grace)
                      </span>
                      <kbd className="rounded-lg bg-white px-2 py-0.5 font-mono text-[11px]">K</kbd>
                    </button>

                    <button
                      type="button"
                      disabled={busyAction !== null || eligibleTransferServices.length === 0}
                      onClick={openTransferModal}
                      className="flex min-h-[48px] items-center justify-between rounded-2xl border border-[#E8DFD3] bg-[#F7F3ED] px-4 py-2.5 text-sm font-medium text-[#29251F] hover:bg-[#F5E7E0] disabled:opacity-50 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2">
                        <ArrowRightLeft className="h-4 w-4 text-[#A5543D]" />
                        Transfer Desk
                      </span>
                      <kbd className="rounded-lg bg-white px-2 py-0.5 font-mono text-[11px]">T</kbd>
                    </button>

                    {activeToken.nextServiceId && activeToken.nextServiceName && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={handleRouteNextStage}
                        className="sm:col-span-2 flex min-h-[50px] items-center justify-between rounded-2xl border border-[#2C5F4F]/30 bg-[#EDF3F0] px-4 py-3 text-sm font-medium text-[#2C5F4F] hover:bg-[#DCEAE4] disabled:opacity-60 transition-colors"
                      >
                        <span className="inline-flex items-center gap-2">
                          <ArrowRight className="h-4 w-4" />
                          {busyAction === 'route-next'
                            ? 'Routing to Next Stage...'
                            : `Complete & Route to ${activeToken.nextServiceName}`}
                        </span>
                        <span className="rounded-full bg-[#2C5F4F] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                          PRIORITY {activeToken.nextServiceCodePrefix ?? ''}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="py-10 text-center">
                  <p className="text-xs font-medium text-[#A5543D]">Counter Ready</p>
                  <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#29251F]">
                    {selectedCounter.status !== 'OPEN'
                      ? `${selectedCounter.name} is ${selectedCounter.status}`
                      : waitingQueue.length > 0
                      ? `${waitingQueue.length} student${waitingQueue.length > 1 ? 's' : ''} waiting`
                      : 'Queue is currently clear'}
                  </h2>
                  <p className="mx-auto mt-2 max-w-sm text-sm text-[#756E63]">
                    {selectedCounter.status !== 'OPEN'
                      ? 'Switch the counter status to OPEN above to begin calling students.'
                      : waitingQueue.length > 0
                      ? `Next up: ${waitingQueue[0].tokenCode} (${waitingQueue[0].studentIdentifier}).`
                      : 'New tokens will appear automatically as students check in via QR.'}
                  </p>

                  <div className="mt-7 flex justify-center">
                    <button
                      type="button"
                      disabled={
                        busyAction !== null ||
                        selectedCounter.status !== 'OPEN' ||
                        waitingQueue.length === 0
                      }
                      onClick={handleCallNext}
                      className="inline-flex min-h-[52px] items-center gap-4 rounded-full bg-[#29251F] px-7 py-3 text-sm font-medium text-white hover:bg-[#A5543D] disabled:cursor-not-allowed disabled:opacity-45 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Megaphone className="h-4 w-4" />
                        {busyAction === 'call-next' ? 'Calling Next...' : 'Call Next Student'}
                      </span>
                      <kbd className="rounded-full bg-white/15 px-2 py-0.5 font-mono text-[11px]">
                        N
                      </kbd>
                    </button>
                  </div>
                </div>
              )}

              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-[#F0E9DE] pt-4 text-[11px] text-[#756E63]">
                <span className="font-medium text-[#29251F]">Shortcuts:</span>
                <span>
                  <kbd className="font-mono font-semibold text-[#29251F]">[N]</kbd> Call Next
                </span>
                <span>
                  <kbd className="font-mono font-semibold text-[#29251F]">[S]</kbd> Start Serving
                </span>
                <span>
                  <kbd className="font-mono font-semibold text-[#29251F]">[C]</kbd> Mark Served
                </span>
                <span>
                  <kbd className="font-mono font-semibold text-[#29251F]">[K]</kbd> Skip
                </span>
                <span>
                  <kbd className="font-mono font-semibold text-[#29251F]">[T]</kbd> Transfer
                </span>
              </div>
            </>
          ) : (
            <p className="py-10 text-center text-sm text-[#756E63]">No counters configured yet.</p>
          )}
        </section>

        {/* Right: Waiting, Skipped & Doc Approvals Card */}
        <aside className="cf-card rounded-3xl p-5 sm:p-6 lg:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0E9DE] pb-3.5">
            <div className="flex flex-wrap items-center gap-1 rounded-full bg-[#F1EBE2] p-1">
              <button
                type="button"
                onClick={() => setSidebarTab('waiting')}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  sidebarTab === 'waiting'
                    ? 'bg-[#29251F] text-white'
                    : 'text-[#756E63] hover:text-[#29251F]'
                }`}
              >
                Waiting ({waitingQueue.length})
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab('skipped')}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  sidebarTab === 'skipped'
                    ? 'bg-[#29251F] text-white'
                    : 'text-[#756E63] hover:text-[#29251F]'
                }`}
              >
                Skipped ({skippedQueue.length})
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab('docs')}
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  sidebarTab === 'docs'
                    ? 'bg-[#2C5F4F] text-white'
                    : 'text-[#756E63] hover:text-[#29251F]'
                }`}
              >
                <FileCheck2 className="h-3.5 w-3.5" />
                Doc Approvals ({pendingDocs.length})
              </button>
            </div>

            {selectedCounter && sidebarTab !== 'docs' && (
              <span className="font-mono text-xs font-semibold tabular-nums text-[#A5543D]">
                {selectedCounter.maxQueueCapacity >= 999
                  ? `${selectedCounter.activeCount} active`
                  : `${selectedCounter.activeCount}/${selectedCounter.maxQueueCapacity} active`}
              </span>
            )}
          </div>

          {sidebarTab === 'waiting' ? (
            waitingQueue.length === 0 ? (
              <div className="py-12 text-center text-sm text-[#756E63]">
                No students waiting in {selectedCounter?.serviceName ?? 'this queue'}.
              </div>
            ) : (
              <ul className="mt-3 divide-y divide-[#F0E9DE]">
                {waitingQueue.map((item, idx) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="w-5 font-mono text-xs tabular-nums text-[#A79D8F]">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="font-mono text-base font-semibold tabular-nums text-[#29251F]">
                          {item.tokenCode}
                        </span>
                        {item.priority === 1 && <StatusPill status="PRIORITY" />}
                        {item.isReserved && <StatusPill status="RESERVED" />}
                        {item.precheckReady && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#EDF3F0] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#2C5F4F]">
                            READY
                          </span>
                        )}
                        {item.delayCount > 0 && (
                          <span className="rounded-full bg-[#FAF4E8] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#A66E1B]">
                            DELAYED
                          </span>
                        )}
                        {item.requeueCount > 0 && (
                          <span className="font-mono text-[10px] font-semibold text-[#8C5A14]">
                            RE-QUEUED
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate pl-7 text-xs text-[#756E63]">
                        {item.studentIdentifier}
                        {item.studentName ? ` · ${item.studentName}` : ''}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="inline-flex items-center gap-1 font-mono text-xs font-medium tabular-nums text-[#29251F]">
                        <Clock className="h-3 w-3 text-[#A5543D]" />
                        {formatEstimatedTurnTime(item.etaSec, nowMs)}
                      </p>
                      <p className="font-mono text-[10px] tabular-nums text-[#756E63]">
                        {formatEta(item.etaSec)}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )
          ) : sidebarTab === 'skipped' ? (
            skippedQueue.length === 0 ? (
              <div className="py-12 text-center text-sm text-[#756E63]">
                No skipped tokens for today.
              </div>
            ) : (
              <ul className="mt-3 divide-y divide-[#F0E9DE]">
                {skippedQueue.map((item) => {
                  const remMs = item.graceExpiresAt
                    ? Math.max(0, Date.parse(item.graceExpiresAt) - nowMs)
                    : 0;
                  return (
                    <li key={item.id} className="flex items-center justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-base font-semibold tabular-nums text-[#29251F]">
                            {item.tokenCode}
                          </span>
                          <StatusPill status="SKIPPED" />
                        </div>
                        <p className="mt-0.5 truncate text-xs text-[#756E63]">
                          {item.studentIdentifier}
                          {item.studentName ? ` · ${item.studentName}` : ''}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="font-mono text-xs font-medium tabular-nums text-[#A66E1B]">
                          {remMs > 0 ? `${formatCountdownMs(remMs)} grace` : 'Expired'}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )
          ) : pendingDocs.length === 0 ? (
            <div className="py-12 text-center text-sm text-[#756E63]">
              No pending digital certificate approvals right now.
            </div>
          ) : (
            <ul className="mt-3 divide-y divide-[#F0E9DE]">
              {pendingDocs.map((doc) => {
                const isSigning = busyAction === `sign:${doc.certId}`;
                const isRevoking = busyAction === `revoke:${doc.certId}`;
                const showRevokeForm = revokingCertId === doc.certId;
                return (
                  <li key={doc.certId} className="py-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-[#29251F]">
                            {doc.certId}
                          </span>
                          <span className="rounded-full bg-[#FAF4E8] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#A66E1B]">
                            {doc.templateType}
                          </span>
                        </div>
                        <p className="mt-1 text-sm font-semibold text-[#29251F]">
                          {doc.studentName}{' '}
                          <span className="font-mono text-xs font-normal text-[#756E63]">
                            · {doc.rollNumber}
                          </span>
                        </p>
                        <p className="mt-0.5 text-xs text-[#756E63] line-clamp-2">
                          {doc.course} ({doc.semester}) — {doc.purpose}
                        </p>
                      </div>
                    </div>

                    {showRevokeForm ? (
                      <div className="rounded-2xl border border-[#F0C7C7] bg-[#FDF2F2] p-2.5 space-y-2">
                        <input
                          type="text"
                          value={revokeReasonInput}
                          onChange={(e) => setRevokeReasonInput(e.target.value)}
                          placeholder="Reason for revoking/rejecting request..."
                          className="block h-8 w-full rounded-lg border border-[#E8DFD3] bg-white px-2.5 text-xs text-[#29251F] focus:border-[#B83737] focus:outline-none"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setRevokingCertId(null);
                              setRevokeReasonInput('');
                            }}
                            className="px-2.5 py-1 text-[11px] font-medium text-[#756E63]"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => handleRevokeDocument(doc.certId)}
                            className="rounded-full bg-[#B83737] px-3 py-1 text-[11px] font-medium text-white hover:bg-[#9E2B2B] disabled:opacity-50"
                          >
                            {isRevoking ? 'Revoking...' : 'Confirm Revoke'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => handleApproveDocument(doc.certId)}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[#2C5F4F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#224B3E] disabled:opacity-50 transition-colors"
                        >
                          <Check className="h-3.5 w-3.5" />
                          {isSigning ? 'Signing...' : 'Approve & Sign'}
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => {
                            setRevokingCertId(doc.certId);
                            setRevokeReasonInput('');
                          }}
                          className="rounded-full border border-[#E8DFD3] bg-white px-3 py-1.5 text-xs font-medium text-[#B83737] hover:bg-[#FDF2F2] disabled:opacity-50 transition-colors"
                        >
                          Revoke
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </aside>
      </div>

      {/* Transfer Token Modal */}
      {transferModalOpen && activeToken && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="transfer-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#29251F]/55 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-md rounded-3xl border border-[#E8DFD3] bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="transfer-modal-title" className="font-display text-xl font-semibold text-[#29251F]">
                  Transfer Token {activeToken.tokenCode}
                </h2>
                <p className="mt-1 text-xs text-[#756E63]">
                  Preserves the student’s token code and places them at the front with priority.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTransferModalOpen(false)}
                aria-label="Close modal"
                className="rounded-full p-1 text-[#756E63] hover:bg-[#F1EBE2]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 space-y-2">
              <label className="block text-xs font-medium text-[#29251F]">
                Destination Service Desk
              </label>
              {eligibleTransferServices.map((svc) => (
                <button
                  key={svc.id}
                  type="button"
                  disabled={svc.isQueueFull}
                  onClick={() => setTargetServiceId(svc.id)}
                  className={`flex w-full items-center justify-between rounded-2xl border px-3.5 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
                    targetServiceId === svc.id
                      ? 'border-[#A5543D] bg-[#F5E7E0]'
                      : 'border-[#E8DFD3] bg-[#F7F3ED] hover:border-[#29251F]/30'
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-[#29251F]">{svc.name}</p>
                      {svc.isQueueFull && <StatusPill status="FULL" />}
                    </div>
                    <p className="text-xs tabular-nums text-[#756E63]">
                      {svc.activeCount}/{svc.maxQueueCapacity} active · {svc.waitingCount} wait ·{' '}
                      {svc.openCounters} open counter(s)
                    </p>
                  </div>
                  <span className="font-mono text-xs font-semibold text-[#A5543D]">
                    {svc.codePrefix}
                  </span>
                </button>
              ))}
            </div>

            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setTransferModalOpen(false)}
                className="rounded-full border border-[#E8DFD3] px-4 py-2 text-xs font-medium text-[#29251F] hover:bg-[#F1EBE2]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!targetServiceId || busyAction === 'transfer'}
                onClick={handleConfirmTransfer}
                className="rounded-full bg-[#29251F] px-4 py-2 text-xs font-medium text-white hover:bg-[#A5543D] disabled:opacity-60"
              >
                {busyAction === 'transfer' ? 'Transferring...' : 'Confirm Priority Transfer'}
              </button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
