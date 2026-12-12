import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { QRCodeCanvas } from 'qrcode.react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookmarkCheck,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Maximize2,
  Minus,
  Plus,
  SlidersHorizontal,
  Ticket,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { AuthUser, CounterStatus, DisplaySnapshot } from '../../worker/lib/types';
import { api } from '../lib/api';
import { useQueueSocket } from '../lib/socket';
import { formatEstimatedTurnTime, formatEta, formatIstClock } from '../lib/format';
import { playCallChime, unlockAudio } from '../lib/sound';
import {
  buildQrUrl,
  deriveSharedPublicOrigin,
  getSavedQrBaseUrl,
  isPrivatePreviewHost,
  normalizeBaseUrl,
  setSavedQrBaseUrl,
} from '../lib/qrUrl';
import { useToast } from '../components/Toast';

export function DisplayBoard() {
  const { pushToast } = useToast();

  const [snapshot, setSnapshot] = useState<DisplaySnapshot | null>(null);
  const [clock, setClock] = useState(() => formatIstClock());
  const [soundOn, setSoundOn] = useState(false);
  const [flashingCounterIds, setFlashingCounterIds] = useState<Record<string, number>>({});
  const [lastCallBanner, setLastCallBanner] = useState<{
    tokenCode: string;
    counterName: string;
    serviceName: string;
  } | null>(null);
  const [qrZoomOpen, setQrZoomOpen] = useState(false);
  const [qrTargetPath, setQrTargetPath] = useState<string>('/scan');
  const [customQrBaseUrl, setCustomQrBaseUrl] = useState<string>(() => getSavedQrBaseUrl());
  const [qrBaseDraft, setQrBaseDraft] = useState<string>(() => getSavedQrBaseUrl());
  const [qrUrlEditorOpen, setQrUrlEditorOpen] = useState(false);
  const [verifyingQrUrl, setVerifyingQrUrl] = useState(false);

  // Instant Quick-Book modal right from Display Mode (mirrors /scan counter booking)
  const [bookModalOpen, setBookModalOpen] = useState(false);
  const [bookServiceId, setBookServiceId] = useState('');
  const [bookIdentifier, setBookIdentifier] = useState('');
  const [bookName, setBookName] = useState('');
  const [bookSubmitting, setBookSubmitting] = useState(false);
  const [bookError, setBookError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const compactQrWrapRef = useRef<HTMLDivElement | null>(null);
  const modalQrWrapRef = useRef<HTMLDivElement | null>(null);

  // Operator controls (OPEN / PAUSED / CLOSED + Increase/Decrease Counters)
  const [user, setUser] = useState<AuthUser | null>(null);
  const [manageMode, setManageMode] = useState(false);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [loginEmail, setLoginEmail] = useState('admin@campus.edu');
  const [loginPassword, setLoginPassword] = useState('Admin@123');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginLoading, setLoginLoading] = useState(false);

  const [busyCounterId, setBusyCounterId] = useState<string | null>(null);
  const [addServiceId, setAddServiceId] = useState<string>('');
  const [addingCounter, setAddingCounter] = useState(false);

  const soundOnRef = useRef(soundOn);
  soundOnRef.current = soundOn;

  const fetchSnapshot = useCallback(async () => {
    try {
      const data = await api.getDisplaySnapshot();
      if (data && Array.isArray(data.nowServing) && Array.isArray(data.services)) {
        setSnapshot(data);
        setAddServiceId((prev) => prev || data.services[0]?.id || '');
      }
    } catch {
      // keep previous snapshot on transient failure
    }
  }, []);

  useEffect(() => {
    fetchSnapshot();
    api
      .getMe()
      .then(({ user: u }) => setUser(u))
      .catch(() => setUser(null));
    const timer = window.setInterval(() => {
      setClock(formatIstClock());
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [fetchSnapshot]);

  const socketState = useQueueSocket({
    rooms: ['display:campus'],
    onMessage: (msg) => {
      if (msg.type === 'token:called') {
        setLastCallBanner({
          tokenCode: msg.tokenCode,
          counterName: msg.counterName,
          serviceName: msg.serviceName,
        });
        if (soundOnRef.current) {
          playCallChime();
        }
        setSnapshot((prev) => {
          if (prev) {
            const matched = prev.nowServing.find((c) => c.counterName === msg.counterName);
            if (matched) {
              setFlashingCounterIds((f) => ({ ...f, [matched.counterId]: Date.now() }));
            }
          }
          return prev;
        });
        fetchSnapshot();
      } else if (msg.type === 'queue:slot_freed') {
        pushToast('Slot Free — Queue Reopened', msg.message, 'success');
        fetchSnapshot();
      } else if (
        msg.type === 'display:refresh' ||
        msg.type === 'queue:updated' ||
        msg.type === 'token:updated'
      ) {
        fetchSnapshot();
      }
    },
    onPollFallback: fetchSnapshot,
  });

  const handleToggleSound = () => {
    if (!soundOn) {
      unlockAudio();
      playCallChime();
      setSoundOn(true);
    } else {
      setSoundOn(false);
    }
  };

  const handleToggleManageMode = () => {
    if (manageMode) {
      setManageMode(false);
      return;
    }
    if (!user) {
      setLoginModalOpen(true);
      return;
    }
    setManageMode(true);
  };

  const handleQuickLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setLoginLoading(true);
    try {
      const { user: loggedIn } = await api.login(loginEmail.trim(), loginPassword);
      setUser(loggedIn);
      setLoginModalOpen(false);
      setManageMode(true);
      pushToast(
        'Counter Controls Unlocked',
        `Signed in as ${loggedIn.name} (${loggedIn.role}).`,
        'success'
      );
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setLoginLoading(false);
    }
  };

  const handleSetCounterStatus = async (counterId: string, status: CounterStatus) => {
    setBusyCounterId(counterId);
    try {
      await api.updateCounterStatus(counterId, status);
      await fetchSnapshot();
      pushToast(
        'Counter Updated',
        `Status switched to ${status}.`,
        status === 'OPEN' ? 'success' : status === 'PAUSED' ? 'warning' : 'default'
      );
    } catch (err) {
      pushToast(
        'Update Failed',
        err instanceof Error ? err.message : 'Unable to update counter status.',
        'error'
      );
    } finally {
      setBusyCounterId(null);
    }
  };

  const handleAddCounter = async () => {
    const svcId = addServiceId || snapshot?.services[0]?.id;
    if (!svcId) return;
    setAddingCounter(true);
    try {
      const nextNum = (snapshot?.nowServing.length ?? 0) + 1;
      await api.createAdminCounter({
        name: `Counter ${nextNum}`,
        serviceId: svcId,
        status: 'OPEN',
      });
      await fetchSnapshot();
      pushToast(`Counter ${nextNum} Added`, 'New counter is OPEN and live on the board.', 'success');
    } catch (err) {
      pushToast(
        'Cannot Add Counter',
        err instanceof Error ? err.message : 'Admin account required to add counters.',
        'error'
      );
    } finally {
      setAddingCounter(false);
    }
  };

  const handleRemoveCounter = async (counterId: string, counterName: string) => {
    setBusyCounterId(counterId);
    try {
      await api.deleteAdminCounter(counterId);
      await fetchSnapshot();
      pushToast(`${counterName} Removed`, 'Counter removed from the live display.');
    } catch (err) {
      pushToast(
        'Cannot Remove Counter',
        err instanceof Error ? err.message : 'Complete active token or sign in as Admin.',
        'error'
      );
    } finally {
      setBusyCounterId(null);
    }
  };

  const scanUrl = buildQrUrl(qrTargetPath, customQrBaseUrl);
  const derivedSharedOrigin = deriveSharedPublicOrigin();
  const usingPrivatePreviewUrl = !customQrBaseUrl && isPrivatePreviewHost();
  const isAdmin = user?.role === 'ADMIN';

  const handleCopyScanUrl = () => {
    navigator.clipboard
      ?.writeText(scanUrl)
      .then(() => pushToast('Link Copied', 'Mobile check-in URL copied to clipboard.', 'success'))
      .catch(() => undefined);
  };

  const handleSaveQrBaseUrl = async (nextRaw: string) => {
    const normalized = normalizeBaseUrl(nextRaw);
    if (!normalized) {
      setSavedQrBaseUrl('');
      setCustomQrBaseUrl('');
      setQrBaseDraft('');
      setQrUrlEditorOpen(false);
      pushToast('QR URL Reset', `QR codes now use ${window.location.origin}`, 'success');
      return;
    }

    // Verify URL is reachable before pointing the Display QR to it (prevents dead 404 shared links)
    setVerifyingQrUrl(true);
    try {
      const checkRes = await fetch(`${normalized}/api/health`, {
        method: 'GET',
        cache: 'no-store',
      }).catch(() => null);
      if (checkRes && checkRes.status === 404) {
        pushToast(
          'URL Not Published Yet (404)',
          'Publish/Share the app first so that public link goes live, or keep the current URL.',
          'warning'
        );
        return;
      }
      const saved = setSavedQrBaseUrl(normalized);
      setCustomQrBaseUrl(saved);
      setQrBaseDraft(saved);
      setQrUrlEditorOpen(false);
      pushToast('Public QR URL Saved', `QR codes now point to ${saved}`, 'success');
    } finally {
      setVerifyingQrUrl(false);
    }
  };

  const handleOpenBookModal = (preselectedServiceId?: string) => {
    const firstNonFull =
      snapshot?.services.find((s) => s.id === preselectedServiceId) ??
      snapshot?.services.find((s) => s.deskState === 'OPEN') ??
      snapshot?.services.find((s) => s.deskState !== 'FULL') ??
      snapshot?.services[0];
    setBookServiceId(firstNonFull?.id ?? '');
    setBookError(null);
    setBookModalOpen(true);
  };

  const handleQuickBookSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetSvc = snapshot?.services.find((s) => s.id === bookServiceId);
    if (!targetSvc) return;
    if (targetSvc.deskState === 'FULL') {
      setBookError(`${targetSvc.name} is temporarily closed (queue full).`);
      return;
    }

    setBookSubmitting(true);
    setBookError(null);
    try {
      const isClosedReserve = targetSvc.deskState === 'CLOSED';
      const { token, alreadyActive } = await api.joinQueue({
        serviceId: targetSvc.id,
        studentIdentifier: bookIdentifier.trim(),
        studentName: bookName.trim() || undefined,
        reserveForClosed: isClosedReserve,
      });
      await fetchSnapshot();
      setBookModalOpen(false);
      setBookIdentifier('');
      setBookName('');
      pushToast(
        alreadyActive
          ? `Existing Token ${token.tokenCode}`
          : isClosedReserve
          ? `Reserved ${token.tokenCode}`
          : `Added ${token.tokenCode} to Queue`,
        `${token.serviceName} updated live across Display Board & Staff Desk.`,
        alreadyActive ? 'warning' : 'success'
      );
    } catch (err) {
      setBookError(err instanceof Error ? err.message : 'Unable to book queue.');
    } finally {
      setBookSubmitting(false);
    }
  };

  const handleDownloadQrPng = () => {
    const container = modalQrWrapRef.current ?? compactQrWrapRef.current;
    const canvas = container?.querySelector('canvas');
    if (!canvas) return;
    const dataUrl = canvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = 'campusflow-queue-qr.png';
    link.click();
    pushToast('QR Downloaded', 'High-contrast PNG saved for printing or sharing.', 'success');
  };

  return (
    <div className="flex min-h-screen lg:h-screen flex-col lg:overflow-hidden bg-[#0B1120] text-[#F8FAFC]">
      {/* Sleek Midnight Navy Top Bar */}
      <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-[#1E293B] bg-[#0B1120] px-4 sm:px-6">
        <div className="flex items-center gap-4">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#94A3B8] hover:text-white transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Portal
          </Link>
          <span className="h-4 w-px bg-[#1E293B]" aria-hidden="true" />
          <span className="text-xl font-bold tracking-tight text-white whitespace-nowrap">
            Campus<span className="text-[#3B82F6]">Flow</span>
          </span>
        </div>

        <div className="flex items-center gap-3 sm:gap-4">
          <div className="hidden md:flex items-center gap-2 text-xs text-[#94A3B8]">
            <span
              className={`h-2 w-2 rounded-full ${
                socketState === 'connected' ? 'bg-[#10B981]' : 'bg-[#F59E0B]'
              }`}
              aria-hidden="true"
            />
            <span className="font-mono tabular-nums">
              {snapshot?.queueDate ?? ''} · IST
            </span>
          </div>

          <span className="font-mono text-sm sm:text-lg font-semibold tabular-nums text-white whitespace-nowrap">
            {clock}
          </span>

          <button
            type="button"
            onClick={handleToggleManageMode}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              manageMode
                ? 'border-white bg-white text-[#0F172A]'
                : 'border-[#334155] bg-[#151F32] text-[#E2E8F0] hover:border-[#3B82F6]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            {manageMode ? 'Done Managing' : 'Manage Counters'}
          </button>

          <button
            type="button"
            onClick={handleToggleSound}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              soundOn
                ? 'border-[#2563EB] bg-[#2563EB] text-white'
                : 'border-[#334155] bg-[#151F32] text-[#E2E8F0] hover:border-[#3B82F6]'
            }`}
          >
            {soundOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{soundOn ? 'Sound On' : 'Sound Off'}</span>
          </button>
        </div>
      </header>

      {/* Main Split-Board: 65% Deep Midnight Navy Left / 35% Pure White Right */}
      <div className="grid flex-1 grid-cols-1 lg:grid-cols-12 min-h-0">
        {/* LEFT PANEL (65% — NOW SERVING) */}
        <section className="lg:col-span-8 flex flex-col bg-[#0B1120] p-5 sm:p-8 min-h-0 overflow-y-auto">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#1E293B] pb-4">
            <div>
              <p className="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-[#60A5FA]">
                Live Counter Board
              </p>
              <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-white">
                Now Serving
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {/* Admin Increase Counter Control (when Manage Mode is active) */}
              {manageMode && isAdmin && (
                <div className="flex items-center gap-2 rounded-xl border border-[#334155] bg-[#151F32] p-1.5">
                  <select
                    aria-label="Service for new counter"
                    value={addServiceId}
                    onChange={(e) => setAddServiceId(e.target.value)}
                    className="rounded-lg bg-[#0B1120] px-2.5 py-1.5 text-xs text-white border border-[#334155] focus:border-[#3B82F6] focus:outline-none"
                  >
                    {(snapshot?.services ?? []).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.codePrefix} — {s.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={addingCounter}
                    onClick={handleAddCounter}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {addingCounter ? 'Adding...' : 'Add Counter'}
                  </button>
                </div>
              )}

              {lastCallBanner && (
                <div className="rounded-xl border border-[#3B82F6]/50 bg-[#1E3A8A]/40 px-4 py-2 text-right">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#93C5FD]">
                    Just Called
                  </p>
                  <p className="font-mono text-sm font-bold text-white tabular-nums">
                    {lastCallBanner.tokenCode} → {lastCallBanner.counterName}
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="mt-6 grid flex-1 grid-cols-1 gap-4 sm:grid-cols-2 content-start">
            {(snapshot?.nowServing ?? []).map((item) => {
              const flashStamp = flashingCounterIds[item.counterId] ?? 0;
              const isFlashing = flashStamp > 0 && Date.now() - flashStamp < 3000;
              const isCalled = item.token?.status === 'CALLED';
              const isBusy = busyCounterId === item.counterId;

              return (
                <div
                  key={`${item.counterId}-${flashStamp}`}
                  className={`flex flex-col justify-between rounded-2xl border p-5 sm:p-6 transition-colors ${
                    isFlashing
                      ? 'animate-call-flash border-[#60A5FA]'
                      : isCalled
                      ? 'border-[#3B82F6] bg-[#172554]/55'
                      : item.counterStatus === 'CLOSED'
                      ? 'border-[#1E293B] bg-[#111827]/70'
                      : 'border-[#24324B] bg-[#151F32]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-mono text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">
                        {item.counterName} · {item.serviceCodePrefix}
                      </p>
                      <p className="mt-0.5 text-base font-bold text-white">
                        {item.serviceName}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {item.isQueueFull && (
                        <span className="rounded-md border border-[#F43F5E]/50 bg-[#E11D48] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-white">
                          TEMP CLOSED · FULL
                        </span>
                      )}
                      <span
                        className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${
                          item.counterStatus === 'OPEN'
                            ? 'border-[#10B981]/40 bg-[#10B981]/15 text-[#34D399]'
                            : item.counterStatus === 'PAUSED'
                            ? 'border-[#F59E0B]/40 bg-[#F59E0B]/15 text-[#FBBF24]'
                            : 'border-[#F43F5E]/40 bg-[#F43F5E]/15 text-[#FB7185]'
                        }`}
                      >
                        {item.counterStatus}
                      </span>
                      {manageMode && isAdmin && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRemoveCounter(item.counterId, item.counterName)}
                          title={`Remove ${item.counterName}`}
                          aria-label={`Remove ${item.counterName}`}
                          className="rounded-md border border-[#F43F5E]/40 bg-[#F43F5E]/15 p-1 text-[#FB7185] hover:bg-[#E11D48] hover:text-white transition-colors disabled:opacity-40"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {item.isQueueFull && (
                    <div className="mt-3 rounded-lg border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-3 py-1.5 text-[11px] text-[#FDA4AF]">
                      Queue capacity reached ({item.activeCount}/{item.maxQueueCapacity}) — reopens
                      automatically when a slot frees.
                    </div>
                  )}

                  <div className="mt-5 flex items-end justify-between gap-3">
                    {item.token ? (
                      <div>
                        <p className="font-mono text-4xl font-bold tracking-tight tabular-nums text-white xl:text-5xl">
                          {item.token.tokenCode}
                        </p>
                        <span
                          className={`mt-1 inline-block font-mono text-[11px] font-semibold uppercase tracking-wider ${
                            isCalled ? 'text-[#60A5FA]' : 'text-[#34D399]'
                          }`}
                        >
                          {isCalled ? 'PROCEED NOW' : 'SERVING'}
                        </span>
                      </div>
                    ) : item.counterStatus === 'CLOSED' ? (
                      <div>
                        <p className="font-mono text-sm font-semibold text-[#FB7185]">
                          Desk Closed · Reserve Open
                        </p>
                        <p className="mt-0.5 inline-flex items-center gap-1.5 text-xs text-[#94A3B8]">
                          <Clock className="h-3.5 w-3.5 text-[#94A3B8]" />
                          Next: {item.nextOpenLabel}
                        </p>
                      </div>
                    ) : item.counterStatus === 'PAUSED' ? (
                      <div>
                        <p className="font-mono text-sm font-semibold text-[#FBBF24]">
                          Temporarily Paused
                        </p>
                        <p className="mt-0.5 inline-flex items-center gap-1.5 text-xs text-[#94A3B8]">
                          <Clock className="h-3.5 w-3.5 text-[#94A3B8]" />
                          {item.nextOpenLabel}
                        </p>
                      </div>
                    ) : (
                      <p className="font-mono text-3xl font-semibold text-[#475569] tabular-nums">
                        READY
                      </p>
                    )}

                    <div className="text-right">
                      <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold tabular-nums text-[#E2E8F0]">
                        <Users className="h-3.5 w-3.5 text-[#60A5FA]" />
                        {item.activeCount} active · {item.waitingCount} wait
                      </span>
                      <p className="mt-0.5 font-mono text-[10px] tabular-nums text-[#94A3B8]">
                        {item.activeCount}/{item.maxQueueCapacity} slots · {item.openingHours}
                      </p>
                    </div>
                  </div>

                  {/* Inline Counter ON / PAUSE / OFF Controls (visible in Manage Mode) */}
                  {manageMode && (
                    <div className="mt-4 flex items-center gap-1.5 border-t border-[#24324B] pt-3.5">
                      {(['OPEN', 'PAUSED', 'CLOSED'] as CounterStatus[]).map((st) => {
                        const active = item.counterStatus === st;
                        const label = st === 'OPEN' ? 'On (Open)' : st === 'PAUSED' ? 'Pause' : 'Off (Closed)';
                        return (
                          <button
                            key={st}
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleSetCounterStatus(item.counterId, st)}
                            className={`flex-1 rounded-lg px-2 py-1.5 font-mono text-[11px] font-semibold transition-colors whitespace-nowrap ${
                              active
                                ? st === 'OPEN'
                                  ? 'bg-[#059669] text-white'
                                  : st === 'PAUSED'
                                  ? 'bg-[#D97706] text-white'
                                  : 'bg-[#E11D48] text-white'
                                : 'bg-[#0B1120] text-[#94A3B8] border border-[#24324B] hover:text-white'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* RIGHT PANEL (35% — UP NEXT + LARGE INSTANT-SCAN QR) */}
        <aside className="lg:col-span-4 flex flex-col justify-between border-t border-[#E2E8F0] lg:border-t-0 lg:border-l bg-white p-5 sm:p-6 text-[#0F172A] min-h-0">
          <div className="flex flex-col min-h-0 flex-1">
            <div className="flex items-baseline justify-between border-b border-[#E2E8F0] pb-3">
              <div>
                <p className="font-mono text-[11px] font-bold uppercase tracking-[0.2em] text-[#2563EB]">
                  Waiting Queue
                </p>
                <h2 className="mt-0.5 text-2xl font-bold tracking-tight text-[#0F172A]">
                  Up Next
                </h2>
              </div>
              <span className="font-mono text-xs font-semibold text-[#475569] tabular-nums">
                {snapshot?.upNext.length ?? 0} queued
              </span>
            </div>

            <div className="mt-2 flex-1 overflow-y-auto pr-1">
              {(snapshot?.upNext.length ?? 0) === 0 ? (
                <div className="py-8 text-center text-sm text-[#475569]">
                  No tokens waiting right now. Scan below to check in immediately.
                </div>
              ) : (
                <ul className="divide-y divide-[#E2E8F0]">
                  {(snapshot?.upNext ?? []).map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-lg font-bold tabular-nums text-[#0F172A]">
                            {item.tokenCode}
                          </span>
                          {item.priority === 1 && (
                            <span className="rounded border border-[#BFDBFE] bg-[#EFF6FF] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#1D4ED8]">
                              PRIORITY
                            </span>
                          )}
                          {item.isReserved && (
                            <span className="rounded border border-[#C7D2FE] bg-[#EEF2FF] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#4338CA]">
                              RESERVED
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#475569] truncate">{item.serviceName}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="font-mono text-xs font-bold tabular-nums text-[#0F172A]">
                          {formatEstimatedTurnTime(item.etaSec, nowMs)}
                        </p>
                        <p className="font-mono text-[10px] font-semibold tabular-nums text-[#2563EB]">
                          {formatEta(item.etaSec)}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* LARGE High-Contrast Scannable QR Card (Stacked pixel-sharp Canvas + 4-module quiet zone) */}
          <div className="mt-4 rounded-2xl border border-[#CBD5E1] bg-[#F8FAFC] p-4 shrink-0">
            <div className="flex flex-col items-center text-center">
              <div className="flex w-full items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-[#2563EB]">
                  Phone QR Check-In
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setQrBaseDraft(customQrBaseUrl || derivedSharedOrigin || window.location.origin);
                    setQrUrlEditorOpen((v) => !v);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#475569] hover:border-[#2563EB] hover:text-[#2563EB] transition-colors"
                >
                  <Globe className="h-3 w-3" />
                  {customQrBaseUrl ? 'Custom URL' : 'QR Link'}
                </button>
              </div>

              <button
                type="button"
                onClick={() => setQrZoomOpen(true)}
                title="Click to enlarge QR code full-screen for easier camera scanning"
                className="group relative mt-3 rounded-2xl border-2 border-[#0F172A] bg-white p-2.5 shadow-xs hover:border-[#2563EB] transition-colors"
              >
                <div ref={compactQrWrapRef} className="leading-none">
                  <QRCodeCanvas
                    value={scanUrl}
                    size={196}
                    level="M"
                    marginSize={4}
                    boostLevel={false}
                    fgColor="#000000"
                    bgColor="#FFFFFF"
                    className="block [image-rendering:pixelated]"
                  />
                </div>
                <span className="absolute bottom-2.5 right-2.5 rounded-md bg-[#0F172A]/85 p-1 text-white opacity-0 group-hover:opacity-100 transition-opacity">
                  <Maximize2 className="h-3.5 w-3.5" />
                </span>
              </button>

              <p className="mt-2.5 text-sm font-bold text-[#0F172A]">
                Scan to Pick Any Live Queue
              </p>

              {usingPrivatePreviewUrl && (
                <div className="mt-2 w-full rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-2 text-left text-[11px] leading-snug text-[#92400E]">
                  <div className="flex items-start gap-1.5">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D97706]" />
                    <span>
                      Private preview link active — external phones need your published/shared URL.{' '}
                      <button
                        type="button"
                        onClick={() => {
                          setQrBaseDraft(derivedSharedOrigin || '');
                          setQrUrlEditorOpen(true);
                        }}
                        className="font-bold underline hover:text-[#78350F]"
                      >
                        Set public URL
                      </button>
                    </span>
                  </div>
                </div>
              )}

              {qrUrlEditorOpen && (
                <div className="mt-2.5 w-full rounded-xl border border-[#CBD5E1] bg-white p-2.5 text-left">
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-[#475569]">
                    Public Base URL for QR Codes
                  </label>
                  <input
                    type="url"
                    value={qrBaseDraft}
                    onChange={(e) => setQrBaseDraft(e.target.value)}
                    placeholder="https://your-public-app-url"
                    className="mt-1 block h-8 w-full rounded-md border border-[#CBD5E1] bg-[#F8FAFC] px-2 font-mono text-[11px] text-[#0F172A] focus:border-[#2563EB] focus:bg-white focus:outline-none"
                  />
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                    {derivedSharedOrigin && (
                      <button
                        type="button"
                        onClick={() => handleSaveQrBaseUrl(derivedSharedOrigin)}
                        className="rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-1 text-[10px] font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE]"
                      >
                        Use Shared URL
                      </button>
                    )}
                    <div className="ml-auto flex items-center gap-1.5">
                      {customQrBaseUrl && (
                        <button
                          type="button"
                          onClick={() => handleSaveQrBaseUrl('')}
                          className="rounded-md px-2 py-1 text-[10px] font-semibold text-[#64748B] hover:text-[#0F172A]"
                        >
                          Reset
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={verifyingQrUrl}
                        onClick={() => handleSaveQrBaseUrl(qrBaseDraft)}
                        className="inline-flex items-center gap-1 rounded-md bg-[#2563EB] px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-60"
                      >
                        <Check className="h-3 w-3" />
                        {verifyingQrUrl ? 'Checking...' : 'Save'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleOpenBookModal()}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#059669] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#047857] transition-colors whitespace-nowrap"
                >
                  <Ticket className="h-3 w-3" />
                  Book Queue
                </button>
                <button
                  type="button"
                  onClick={() => setQrZoomOpen(true)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#2563EB] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1D4ED8] transition-colors whitespace-nowrap"
                >
                  <Maximize2 className="h-3 w-3" />
                  Enlarge QR
                </button>
                <button
                  type="button"
                  onClick={handleDownloadQrPng}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#0F172A] hover:bg-[#F1F5F9] transition-colors whitespace-nowrap"
                >
                  <Download className="h-3 w-3" />
                  PNG
                </button>
                <button
                  type="button"
                  onClick={handleCopyScanUrl}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#0F172A] hover:bg-[#F1F5F9] transition-colors whitespace-nowrap"
                >
                  <Copy className="h-3 w-3" />
                  Copy
                </button>
                <Link
                  to={qrTargetPath}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1.5 text-[11px] font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] transition-colors whitespace-nowrap"
                >
                  Open
                  <ExternalLink className="h-3 w-3" />
                </Link>
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* Full-Screen High-Contrast QR Zoom Modal for Effortless Camera Scan */}
      {qrZoomOpen && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setQrZoomOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1120]/85 p-4 backdrop-blur-sm overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-[#E2E8F0] bg-white p-6 text-center text-[#0F172A] shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-bold uppercase tracking-widest text-[#2563EB]">
                Scan With Phone Camera
              </span>
              <button
                type="button"
                onClick={() => setQrZoomOpen(false)}
                aria-label="Close enlarged QR"
                className="rounded-lg p-1.5 text-[#475569] hover:bg-[#F1F5F9]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Target Queue Picker (All Desks vs Direct Single Desk) */}
            <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
              <button
                type="button"
                onClick={() => setQrTargetPath('/scan')}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                  qrTargetPath === '/scan'
                    ? 'bg-[#0F172A] text-white'
                    : 'border border-[#CBD5E1] bg-[#F8FAFC] text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                All Desks Hub
              </button>
              {(snapshot?.services ?? []).map((svc) => {
                const path = `/join/${svc.id}`;
                const active = qrTargetPath === path;
                return (
                  <button
                    key={svc.id}
                    type="button"
                    onClick={() => setQrTargetPath(path)}
                    className={`rounded-lg px-2.5 py-1 font-mono text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-[#2563EB] text-white'
                        : 'border border-[#CBD5E1] bg-[#F8FAFC] text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    {svc.codePrefix}
                  </button>
                );
              })}
            </div>

            <div className="my-5 flex justify-center">
              <div
                ref={modalQrWrapRef}
                className="rounded-2xl border-2 border-[#0F172A] bg-white p-3 leading-none"
              >
                <QRCodeCanvas
                  value={scanUrl}
                  size={300}
                  level="M"
                  marginSize={4}
                  boostLevel={false}
                  fgColor="#000000"
                  bgColor="#FFFFFF"
                  className="block [image-rendering:pixelated]"
                />
              </div>
            </div>

            <p className="text-base font-bold text-[#0F172A]">
              {qrTargetPath === '/scan'
                ? 'Join Any Live Campus Queue'
                : `Direct Join: ${
                    snapshot?.services.find((s) => `/join/${s.id}` === qrTargetPath)?.name ??
                    'Campus Desk'
                  }`}
            </p>
            <p className="mt-1 break-all font-mono text-[11px] text-[#475569]">{scanUrl}</p>

            {usingPrivatePreviewUrl && (
              <div className="mt-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-left text-xs text-[#92400E]">
                <p className="font-semibold">Using a private preview URL</p>
                <p className="mt-0.5 leading-relaxed">
                  Phones not signed into your preview session cannot open private preview links.
                  Publish/share the app or enter your public URL below so any student can scan
                  freely.
                </p>
                <div className="mt-2 flex items-center gap-2">
                  <input
                    type="url"
                    value={qrBaseDraft}
                    onChange={(e) => setQrBaseDraft(e.target.value)}
                    placeholder={derivedSharedOrigin || 'https://your-public-app-url'}
                    className="h-8 flex-1 rounded-md border border-[#FCD34D] bg-white px-2.5 font-mono text-[11px] text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      handleSaveQrBaseUrl(qrBaseDraft || derivedSharedOrigin || '')
                    }
                    className="rounded-md bg-[#0F172A] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1E293B] whitespace-nowrap"
                  >
                    Apply URL
                  </button>
                </div>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const matchedSvc = snapshot?.services.find(
                    (s) => `/join/${s.id}` === qrTargetPath
                  );
                  setQrZoomOpen(false);
                  handleOpenBookModal(matchedSvc?.id);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#059669] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#047857]"
              >
                <Ticket className="h-3.5 w-3.5" />
                Book Queue Now
              </button>
              <button
                type="button"
                onClick={handleDownloadQrPng}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9]"
              >
                <Download className="h-3.5 w-3.5" />
                Download PNG
              </button>
              <button
                type="button"
                onClick={handleCopyScanUrl}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9]"
              >
                <Copy className="h-3.5 w-3.5" />
                Copy Link
              </button>
              <Link
                to={qrTargetPath}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
              >
                Open Check-In Page
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Instant Counter Queue Booking Modal right from Display Board */}
      {bookModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => !bookSubmitting && setBookModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1120]/80 p-4 backdrop-blur-sm overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 text-[#0F172A] shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] pb-3.5">
              <div>
                <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-[#2563EB]">
                  Walk-In Queue Booking
                </p>
                <h2 className="mt-0.5 text-lg font-bold text-[#0F172A]">
                  Add to Any Counter Queue
                </h2>
              </div>
              <button
                type="button"
                disabled={bookSubmitting}
                onClick={() => setBookModalOpen(false)}
                aria-label="Close booking modal"
                className="rounded-lg p-1 text-[#64748B] hover:bg-[#F1F5F9]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleQuickBookSubmit} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#0F172A]">
                  Select Counter / Desk
                </label>
                <div className="mt-1.5 space-y-2 max-h-48 overflow-y-auto pr-0.5">
                  {(snapshot?.services ?? []).map((svc) => {
                    const matchedCounter = snapshot?.nowServing.find((c) => c.serviceId === svc.id);
                    const selected = bookServiceId === svc.id;
                    const isFull = svc.deskState === 'FULL';
                    const isClosed = svc.deskState === 'CLOSED';
                    return (
                      <button
                        key={svc.id}
                        type="button"
                        disabled={isFull}
                        onClick={() => {
                          setBookServiceId(svc.id);
                          setBookError(null);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition-colors disabled:opacity-50 ${
                          selected
                            ? 'border-[#2563EB] bg-[#EFF6FF]'
                            : 'border-[#E2E8F0] bg-[#F8FAFC] hover:border-[#93C5FD]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            {matchedCounter && (
                              <span className="rounded bg-[#0F172A] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                                {matchedCounter.counterName}
                              </span>
                            )}
                            <span className="font-mono text-[11px] font-bold text-[#2563EB]">
                              {svc.codePrefix}
                            </span>
                            <span className="text-[10px] font-semibold uppercase text-[#64748B]">
                              {svc.deskState}
                            </span>
                          </div>
                          <p className="mt-0.5 truncate text-xs font-bold text-[#0F172A]">
                            {svc.name}
                          </p>
                        </div>
                        <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                          <p className="font-bold text-[#0F172A]">{svc.activeCount} active</p>
                          <p className="text-[10px] text-[#64748B]">
                            {isFull ? 'Full' : isClosed ? 'Reserve' : formatEta(svc.estimatedWaitSec)}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0F172A]">
                  Roll Number or Phone Number <span className="text-[#E11D48]">*</span>
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={40}
                  autoComplete="off"
                  placeholder="e.g., CS24B042 or 9876543210"
                  value={bookIdentifier}
                  onChange={(e) => setBookIdentifier(e.target.value)}
                  className="mt-1 block h-10 w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono text-sm text-[#0F172A] focus:border-[#2563EB] focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0F172A]">
                  Student Name <span className="font-normal text-[#64748B]">(Optional)</span>
                </label>
                <input
                  type="text"
                  maxLength={80}
                  placeholder="e.g., Rohan Sharma"
                  value={bookName}
                  onChange={(e) => setBookName(e.target.value)}
                  className="mt-1 block h-10 w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 text-sm text-[#0F172A] focus:border-[#2563EB] focus:bg-white focus:outline-none"
                />
              </div>

              {bookError && (
                <p className="rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-3 py-2 text-xs font-medium text-[#BE123C]">
                  {bookError}
                </p>
              )}

              {(() => {
                const chosen = snapshot?.services.find((s) => s.id === bookServiceId);
                const isClosed = chosen?.deskState === 'CLOSED';
                return (
                  <button
                    type="submit"
                    disabled={bookSubmitting || !chosen || chosen.deskState === 'FULL'}
                    className={`flex h-11 w-full items-center justify-center gap-2 rounded-lg text-xs font-semibold text-white transition-colors disabled:opacity-50 ${
                      isClosed
                        ? 'bg-[#4F46E5] hover:bg-[#4338CA]'
                        : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
                    }`}
                  >
                    {isClosed ? (
                      <>
                        <BookmarkCheck className="h-4 w-4" />
                        {bookSubmitting ? 'Reserving...' : `Reserve ${chosen?.codePrefix ?? ''} Token`}
                      </>
                    ) : (
                      <>
                        {bookSubmitting ? 'Adding to Queue...' : `Add to ${chosen?.codePrefix ?? ''} Queue Now`}
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </button>
                );
              })()}
            </form>
          </div>
        </div>
      )}

      {/* Operator Quick Sign-In Modal for Display Mode Counter Controls */}
      {loginModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="w-full max-w-sm rounded-2xl border border-[#334155] bg-[#151F32] p-6 text-white shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold">Unlock Display Counter Controls</h2>
              <button
                type="button"
                onClick={() => setLoginModalOpen(false)}
                className="rounded p-1 text-[#94A3B8] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-[#94A3B8]">
              Sign in as Admin (add/remove & toggle counters) or Staff (toggle On/Pause/Off).
            </p>

            <form onSubmit={handleQuickLogin} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#E2E8F0]">Email</label>
                <input
                  type="email"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  className="mt-1 block h-10 w-full rounded-lg border border-[#334155] bg-[#0B1120] px-3 text-sm text-white focus:border-[#3B82F6] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#E2E8F0]">Password</label>
                <input
                  type="password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  className="mt-1 block h-10 w-full rounded-lg border border-[#334155] bg-[#0B1120] px-3 text-sm text-white focus:border-[#3B82F6] focus:outline-none"
                />
              </div>

              {loginError && (
                <p className="text-xs font-medium text-[#FB7185]">{loginError}</p>
              )}

              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setLoginEmail('admin@campus.edu');
                    setLoginPassword('Admin@123');
                  }}
                  className="rounded-lg border border-[#334155] bg-[#0B1120] px-2.5 py-1 text-[#E2E8F0] hover:border-[#3B82F6]"
                >
                  Admin Demo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLoginEmail('staff1@campus.edu');
                    setLoginPassword('Staff@123');
                  }}
                  className="rounded-lg border border-[#334155] bg-[#0B1120] px-2.5 py-1 text-[#E2E8F0] hover:border-[#3B82F6]"
                >
                  Staff Demo
                </button>
              </div>

              <button
                type="submit"
                disabled={loginLoading}
                className="flex h-10 w-full items-center justify-center rounded-lg bg-[#2563EB] text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-60"
              >
                {loginLoading ? 'Signing in...' : 'Unlock Controls'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
