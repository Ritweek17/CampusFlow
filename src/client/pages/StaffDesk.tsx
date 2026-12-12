import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Check,
  Clock,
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
  const [sidebarTab, setSidebarTab] = useState<'waiting' | 'skipped'>('waiting');

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [targetServiceId, setTargetServiceId] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  // 1-second stopwatch & grace countdown ticker
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Verify auth session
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
      const [cRes, sRes] = await Promise.all([api.getCounters(), api.getServices()]);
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
    const other = services.find((s) => s.id !== activeToken.serviceId);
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

  const handleLogout = async () => {
    await api.logout();
    setUser(null);
    pushToast('Signed Out', 'You have signed out of the Staff Portal.');
  };

  // Global keyboard shortcuts: [N] Call Next, [S] Start Serving, [C] Complete/Served, [K] Skip, [T] Transfer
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
        <div className="mx-auto h-72 max-w-md animate-pulse rounded-2xl border border-[#E2E8F0] bg-white p-8" />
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
      {/* Staff Workspace Top Bar */}
      <div className="flex flex-col gap-4 border-b border-[#E2E8F0] pb-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-[#64748B]">
            <span
              className={`h-2 w-2 rounded-full ${
                socketState === 'connected' ? 'bg-[#059669]' : 'bg-[#D97706]'
              }`}
              aria-hidden="true"
            />
            <span>{socketState === 'connected' ? 'QueueHub Live' : 'Reconnecting...'}</span>
            <span aria-hidden="true">·</span>
            <span>Operator: {user.name}</span>
          </div>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-[#0F172A]">
            Counter Control Desk
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Status Toggle for Selected Counter */}
          {selectedCounter && (
            <div className="flex items-center gap-1 rounded-xl border border-[#E2E8F0] bg-[#F1F5F9] p-1">
              {(['OPEN', 'PAUSED', 'CLOSED'] as CounterStatus[]).map((st) => {
                const active = selectedCounter.status === st;
                return (
                  <button
                    key={st}
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleStatusChange(st)}
                    className={`rounded-lg px-3 py-1.5 font-mono text-xs font-semibold transition-colors whitespace-nowrap ${
                      active
                        ? st === 'OPEN'
                          ? 'bg-[#059669] text-white shadow-xs'
                          : st === 'PAUSED'
                          ? 'bg-[#D97706] text-white shadow-xs'
                          : 'bg-[#E11D48] text-white shadow-xs'
                        : 'text-[#475569] hover:text-[#0F172A]'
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
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] transition-colors whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </div>

      {/* Counter Selector Bar */}
      <div className="mt-5 flex flex-wrap items-center gap-2.5">
        {counters.map((counter) => {
          const isSelected = counter.id === selectedCounter?.id;
          return (
            <button
              key={counter.id}
              type="button"
              onClick={() => setSelectedCounterId(counter.id)}
              className={`flex items-center gap-3 rounded-xl border px-4 py-2.5 text-left transition-all ${
                isSelected
                  ? 'border-[#0F172A] bg-[#0F172A] text-white shadow-xs'
                  : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:border-[#93C5FD]'
              }`}
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold whitespace-nowrap">{counter.name}</span>
                  <span
                    className={`font-mono text-[10px] font-bold uppercase ${
                      isSelected ? 'text-[#60A5FA]' : 'text-[#2563EB]'
                    }`}
                  >
                    {counter.serviceCodePrefix}
                  </span>
                  {counter.isQueueFull && (
                    <span className="rounded bg-[#E11D48] px-1.5 py-0.5 font-mono text-[9px] font-bold text-white">
                      FULL
                    </span>
                  )}
                </div>
                <p
                  className={`text-[11px] tabular-nums ${
                    isSelected ? 'text-[#CBD5E1]' : 'text-[#64748B]'
                  }`}
                >
                  {counter.serviceName} · {counter.activeCount} active ({counter.waitingCount} wait)
                </p>
              </div>
              <span
                className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                  counter.isQueueFull
                    ? 'bg-[#F43F5E]'
                    : counter.status === 'OPEN'
                    ? 'bg-[#10B981]'
                    : counter.status === 'PAUSED'
                    ? 'bg-[#F59E0B]'
                    : 'bg-[#F43F5E]'
                }`}
                aria-label={counter.isQueueFull ? 'FULL' : counter.status}
              />
            </button>
          );
        })}
      </div>

      {/* Main 2-Column Staff Workspace */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Left: Active Token Spotlight & Keyboard Actions */}
        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs sm:p-8 lg:col-span-7">
          {selectedCounter ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
                <div>
                  <p className="text-sm font-bold text-[#0F172A]">
                    {selectedCounter.name} · {selectedCounter.serviceName}
                  </p>
                  <p className="mt-0.5 text-xs text-[#64748B] tabular-nums">
                    {selectedCounter.currentStaffName
                      ? `Assigned to ${selectedCounter.currentStaffName}`
                      : 'Unassigned counter'}{' '}
                    · {selectedCounter.activeCount}/{selectedCounter.maxQueueCapacity} active (
                    {selectedCounter.waitingCount} wait · {selectedCounter.inServiceCount} at counter)
                  </p>
                </div>
                <div className="flex items-center gap-2">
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
                      </div>
                      <p className="mt-3 font-mono text-6xl font-extrabold tracking-tight tabular-nums text-[#0F172A] sm:text-7xl">
                        {activeToken.tokenCode}
                      </p>
                    </div>

                    <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 text-right">
                      <p className="text-[11px] font-semibold text-[#64748B]">
                        {activeToken.status === 'SERVING' ? 'Serving Elapsed' : 'Called Elapsed'}
                      </p>
                      <p className="mt-0.5 font-mono text-2xl font-bold tabular-nums text-[#2563EB]">
                        {formatStopwatch(
                          activeToken.status === 'SERVING'
                            ? activeToken.servingStartedAt || activeToken.calledAt
                            : activeToken.calledAt,
                          nowMs
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Student Details */}
                  <div className="mt-5 flex flex-wrap items-center gap-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 text-sm">
                    <span className="inline-flex items-center gap-2 font-mono font-semibold text-[#0F172A]">
                      <User className="h-4 w-4 text-[#64748B]" />
                      {activeToken.studentIdentifier}
                    </span>
                    {activeToken.studentName && (
                      <>
                        <span className="text-[#CBD5E1]" aria-hidden="true">
                          |
                        </span>
                        <span className="font-medium text-[#0F172A]">{activeToken.studentName}</span>
                      </>
                    )}
                  </div>

                  {/* Action Buttons with Keyboard Shortcut Keycaps */}
                  <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {activeToken.status === 'CALLED' && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => handleTokenTransition('SERVING')}
                        className="flex min-h-[50px] items-center justify-between rounded-xl bg-[#059669] px-4 py-3 text-sm font-semibold text-white shadow-xs hover:bg-[#047857] disabled:opacity-60 transition-colors"
                      >
                        <span className="inline-flex items-center gap-2">
                          <Play className="h-4 w-4" />
                          Start Serving
                        </span>
                        <kbd className="rounded border border-white/25 bg-white/15 px-1.5 py-0.5 font-mono text-[11px]">
                          S
                        </kbd>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => handleTokenTransition('SERVED')}
                      className={`flex min-h-[50px] items-center justify-between rounded-xl px-4 py-3 text-sm font-semibold text-white shadow-xs disabled:opacity-60 transition-colors ${
                        activeToken.status === 'SERVING' && !(selectedCounter.status === 'OPEN' && waitingQueue.length > 0)
                          ? 'bg-[#059669] hover:bg-[#047857] sm:col-span-2'
                          : 'bg-[#0F172A] hover:bg-[#1E293B]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <Check className="h-4 w-4" />
                        Mark Served
                      </span>
                      <kbd className="rounded border border-white/25 bg-white/15 px-1.5 py-0.5 font-mono text-[11px]">
                        C
                      </kbd>
                    </button>

                    {selectedCounter.status === 'OPEN' && waitingQueue.length > 0 && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={handleServeAndCallNext}
                        className={`flex min-h-[50px] items-center justify-between rounded-xl bg-[#2563EB] px-4 py-3 text-sm font-semibold text-white shadow-xs hover:bg-[#1D4ED8] disabled:opacity-60 transition-colors ${
                          activeToken.status === 'CALLED' ? 'sm:col-span-2' : ''
                        }`}
                      >
                        <span className="inline-flex items-center gap-2">
                          <Megaphone className="h-4 w-4" />
                          {busyAction === 'serve-next' ? 'Advancing...' : 'Served & Call Next'}
                        </span>
                        <span className="rounded border border-white/25 bg-white/15 px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
                          {waitingQueue[0].tokenCode}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => handleTokenTransition('SKIPPED')}
                      className="flex min-h-[48px] items-center justify-between rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-2.5 text-sm font-semibold text-[#B45309] hover:bg-[#FEF3C7] disabled:opacity-60 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2">
                        <SkipForward className="h-4 w-4" />
                        Skip (10m Grace)
                      </span>
                      <kbd className="rounded border border-[#FDE68A] bg-white px-1.5 py-0.5 font-mono text-[11px]">
                        K
                      </kbd>
                    </button>

                    <button
                      type="button"
                      disabled={busyAction !== null || eligibleTransferServices.length === 0}
                      onClick={openTransferModal}
                      className="flex min-h-[48px] items-center justify-between rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5 text-sm font-semibold text-[#0F172A] hover:border-[#93C5FD] hover:bg-[#EFF6FF] disabled:opacity-50 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2">
                        <ArrowRightLeft className="h-4 w-4 text-[#2563EB]" />
                        Transfer Desk
                      </span>
                      <kbd className="rounded border border-[#E2E8F0] bg-white px-1.5 py-0.5 font-mono text-[11px]">
                        T
                      </kbd>
                    </button>
                  </div>
                </div>
              ) : (
                /* Idle Counter Spotlight */
                <div className="py-10 text-center">
                  <p className="font-mono text-xs font-semibold uppercase tracking-widest text-[#64748B]">
                    Counter Ready
                  </p>
                  <h2 className="mt-2 text-3xl font-bold tracking-tight text-[#0F172A]">
                    {selectedCounter.status !== 'OPEN'
                      ? `${selectedCounter.name} is ${selectedCounter.status}`
                      : waitingQueue.length > 0
                      ? `${waitingQueue.length} student${waitingQueue.length > 1 ? 's' : ''} waiting`
                      : 'Queue is currently clear'}
                  </h2>
                  <p className="mx-auto mt-2 max-w-sm text-sm text-[#475569]">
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
                      className="inline-flex min-h-[52px] items-center gap-4 rounded-xl bg-[#2563EB] px-7 py-3 text-sm font-semibold text-white shadow-xs hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-45 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Megaphone className="h-4 w-4" />
                        {busyAction === 'call-next' ? 'Calling Next...' : 'Call Next Student'}
                      </span>
                      <kbd className="rounded border border-white/30 bg-white/15 px-1.5 py-0.5 font-mono text-[11px]">
                        N
                      </kbd>
                    </button>
                  </div>
                </div>
              )}

              {/* Keyboard Shortcuts Reference Strip */}
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-[#E2E8F0] pt-4 text-[11px] text-[#64748B]">
                <span className="font-semibold text-[#0F172A]">Shortcuts:</span>
                <span>
                  <kbd className="font-mono font-semibold text-[#0F172A]">[N]</kbd> Call Next
                </span>
                <span>
                  <kbd className="font-mono font-semibold text-[#0F172A]">[S]</kbd> Start Serving
                </span>
                <span>
                  <kbd className="font-mono font-semibold text-[#0F172A]">[C]</kbd> Mark Served
                </span>
                <span>
                  <kbd className="font-mono font-semibold text-[#0F172A]">[K]</kbd> Skip
                </span>
                <span>
                  <kbd className="font-mono font-semibold text-[#0F172A]">[T]</kbd> Transfer
                </span>
              </div>
            </>
          ) : (
            <p className="py-8 text-center text-sm text-[#64748B]">No counters configured yet.</p>
          )}
        </section>

        {/* Right: Live Waiting & Skipped Queue Sidebar */}
        <aside className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs lg:col-span-5">
          <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3.5">
            <div className="flex items-center gap-1 rounded-lg bg-[#F1F5F9] p-1">
              <button
                type="button"
                onClick={() => setSidebarTab('waiting')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  sidebarTab === 'waiting'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                Waiting ({waitingQueue.length})
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab('skipped')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  sidebarTab === 'skipped'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                Skipped ({skippedQueue.length})
              </button>
            </div>

            {selectedCounter && (
              <span className="rounded bg-[#EFF6FF] px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-[#2563EB]">
                {selectedCounter.activeCount}/{selectedCounter.maxQueueCapacity} active
              </span>
            )}
          </div>

          {sidebarTab === 'waiting' ? (
            waitingQueue.length === 0 ? (
              <div className="py-12 text-center text-sm text-[#64748B]">
                No students waiting in {selectedCounter?.serviceName ?? 'this queue'}.
              </div>
            ) : (
              <ul className="mt-3 divide-y divide-[#E2E8F0]">
                {waitingQueue.map((item, idx) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="w-5 font-mono text-xs tabular-nums text-[#64748B]">
                          #{idx + 1}
                        </span>
                        <span className="font-mono text-base font-bold tabular-nums text-[#0F172A]">
                          {item.tokenCode}
                        </span>
                        {item.priority === 1 && <StatusPill status="PRIORITY" />}
                        {item.isReserved && <StatusPill status="RESERVED" />}
                        {item.requeueCount > 0 && (
                          <span className="rounded bg-[#FFFBEB] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#B45309]">
                            RE-QUEUED
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate pl-7 text-xs text-[#64748B]">
                        {item.studentIdentifier}
                        {item.studentName ? ` · ${item.studentName}` : ''}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="inline-flex items-center gap-1 font-mono text-xs font-semibold tabular-nums text-[#0F172A]">
                        <Clock className="h-3 w-3 text-[#2563EB]" />
                        {formatEstimatedTurnTime(item.etaSec, nowMs)}
                      </p>
                      <p className="font-mono text-[10px] tabular-nums text-[#64748B]">
                        {formatEta(item.etaSec)}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )
          ) : skippedQueue.length === 0 ? (
            <div className="py-12 text-center text-sm text-[#64748B]">
              No skipped tokens for today.
            </div>
          ) : (
            <ul className="mt-3 divide-y divide-[#E2E8F0]">
              {skippedQueue.map((item) => {
                const remMs = item.graceExpiresAt
                  ? Math.max(0, Date.parse(item.graceExpiresAt) - nowMs)
                  : 0;
                return (
                  <li key={item.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-base font-bold tabular-nums text-[#0F172A]">
                          {item.tokenCode}
                        </span>
                        <StatusPill status="SKIPPED" />
                      </div>
                      <p className="mt-0.5 truncate text-xs text-[#64748B]">
                        {item.studentIdentifier}
                        {item.studentName ? ` · ${item.studentName}` : ''}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-mono text-xs font-semibold tabular-nums text-[#D97706]">
                        {remMs > 0 ? `${formatCountdownMs(remMs)} grace` : 'Expired'}
                      </p>
                    </div>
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/60 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="transfer-modal-title" className="text-lg font-bold text-[#0F172A]">
                  Transfer Token {activeToken.tokenCode}
                </h2>
                <p className="mt-1 text-xs text-[#64748B]">
                  Preserves the student’s token code and places them at the front of the target desk
                  with priority.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTransferModalOpen(false)}
                aria-label="Close modal"
                className="rounded-lg p-1 text-[#64748B] hover:bg-[#F1F5F9]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 space-y-2">
              <label className="block text-xs font-semibold text-[#0F172A]">
                Destination Service Desk
              </label>
              {eligibleTransferServices.map((svc) => (
                <button
                  key={svc.id}
                  type="button"
                  disabled={svc.isQueueFull}
                  onClick={() => setTargetServiceId(svc.id)}
                  className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
                    targetServiceId === svc.id
                      ? 'border-[#2563EB] bg-[#EFF6FF]'
                      : 'border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9]'
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-[#0F172A]">{svc.name}</p>
                      {svc.isQueueFull && <StatusPill status="FULL" />}
                    </div>
                    <p className="text-xs tabular-nums text-[#64748B]">
                      {svc.activeCount}/{svc.maxQueueCapacity} active · {svc.waitingCount} wait ·{' '}
                      {svc.openCounters} open counter(s)
                    </p>
                  </div>
                  <span className="rounded bg-white px-2 py-0.5 font-mono text-xs font-bold text-[#2563EB]">
                    {svc.codePrefix}
                  </span>
                </button>
              ))}
            </div>

            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setTransferModalOpen(false)}
                className="rounded-lg border border-[#E2E8F0] px-4 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!targetServiceId || busyAction === 'transfer'}
                onClick={handleConfirmTransfer}
                className="rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-60"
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
