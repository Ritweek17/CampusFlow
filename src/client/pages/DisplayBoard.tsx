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
import {
  announceTokenCall,
  isSpeechSupported,
  playCallChime,
  stopVoiceAnnouncements,
  subscribeSpeechState,
  unlockAudio,
  type DisplayAudioMode,
} from '../lib/sound';
import {
  buildQrUrl,
  deriveSharedPublicOrigin,
  getSavedQrBaseUrl,
  isPrivatePreviewHost,
  normalizeBaseUrl,
  setSavedQrBaseUrl,
} from '../lib/qrUrl';
import { CapacityMeter } from '../components/CapacityMeter';
import { useToast } from '../components/Toast';

const DISPLAY_AUDIO_MODE_KEY = 'campusflow_display_audio_mode';

function loadSavedAudioMode(): DisplayAudioMode {
  if (typeof window === 'undefined') return 'voice';
  try {
    const raw = window.localStorage.getItem(DISPLAY_AUDIO_MODE_KEY);
    return raw === 'chime' ? 'chime' : 'voice';
  } catch {
    return 'voice';
  }
}

const DisplayClock = React.memo(function DisplayClock() {
  const [clock, setClock] = useState(() => formatIstClock());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setClock(formatIstClock());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <span className="font-mono text-sm sm:text-lg font-medium tabular-nums text-white whitespace-nowrap">
      {clock}
    </span>
  );
});

const MemoQrCanvas = React.memo(function MemoQrCanvas({
  value,
  size,
}: {
  value: string;
  size: number;
}) {
  return (
    <QRCodeCanvas
      value={value}
      size={size}
      level="M"
      marginSize={4}
      boostLevel={false}
      fgColor="#000000"
      bgColor="#FFFFFF"
      className="block [image-rendering:pixelated]"
    />
  );
});

export function DisplayBoard() {
  const { pushToast } = useToast();

  const [snapshot, setSnapshot] = useState<DisplaySnapshot | null>(null);
  const [soundOn, setSoundOn] = useState(false);
  const [audioMode, setAudioMode] = useState<DisplayAudioMode>(() => loadSavedAudioMode());
  const [isSpeaking, setIsSpeaking] = useState(false);
  const speechAvailable = isSpeechSupported();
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

  const [bookModalOpen, setBookModalOpen] = useState(false);
  const [bookServiceId, setBookServiceId] = useState('');
  const [bookIdentifier, setBookIdentifier] = useState('');
  const [bookName, setBookName] = useState('');
  const [bookSubmitting, setBookSubmitting] = useState(false);
  const [bookError, setBookError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const compactQrWrapRef = useRef<HTMLDivElement | null>(null);
  const modalQrWrapRef = useRef<HTMLDivElement | null>(null);

  const [user, setUser] = useState<AuthUser | null>(null);
  const [manageMode, setManageMode] = useState(false);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginDemoKey, setLoginDemoKey] = useState<string | null>(null);

  const [busyCounterId, setBusyCounterId] = useState<string | null>(null);
  const [addServiceId, setAddServiceId] = useState<string>('');
  const [addingCounter, setAddingCounter] = useState(false);

  const soundOnRef = useRef(soundOn);
  soundOnRef.current = soundOn;
  const audioModeRef = useRef(audioMode);
  audioModeRef.current = audioMode;

  useEffect(() => {
    const unsubscribe = subscribeSpeechState(setIsSpeaking);
    return () => {
      unsubscribe();
      stopVoiceAnnouncements();
    };
  }, []);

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
      setNowMs(Date.now());
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [fetchSnapshot]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (qrZoomOpen) {
        setQrZoomOpen(false);
      } else if (loginModalOpen && !loginLoading) {
        setLoginModalOpen(false);
      } else if (bookModalOpen && !bookSubmitting) {
        setBookModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [qrZoomOpen, loginModalOpen, loginLoading, bookModalOpen, bookSubmitting]);

  const socketState = useQueueSocket({
    rooms: ['display:campus'],
    pollOnly: Boolean(user?.demo),
    onMessage: (msg) => {
      if (msg.type === 'token:called') {
        setLastCallBanner({
          tokenCode: msg.tokenCode,
          counterName: msg.counterName,
          serviceName: msg.serviceName,
        });
        if (soundOnRef.current) {
          announceTokenCall(msg.tokenCode, msg.counterName, {
            mode: audioModeRef.current,
          });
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
      stopVoiceAnnouncements();
      setSoundOn(false);
    }
  };

  const handleSetAudioMode = (nextMode: DisplayAudioMode) => {
    setAudioMode(nextMode);
    try {
      window.localStorage.setItem(DISPLAY_AUDIO_MODE_KEY, nextMode);
    } catch {
      // ignore storage errors
    }
    if (nextMode === 'chime') {
      stopVoiceAnnouncements();
    }
  };

  const handleTestAnnouncement = () => {
    unlockAudio();
    if (!soundOn) {
      setSoundOn(true);
    }
    const sampleToken =
      lastCallBanner?.tokenCode ??
      snapshot?.nowServing.find((c) => c.token)?.token?.tokenCode ??
      'FEE-019';
    const sampleCounter =
      lastCallBanner?.counterName ??
      snapshot?.nowServing.find((c) => c.token)?.counterName ??
      'Counter 2';
    announceTokenCall(sampleToken, sampleCounter, {
      mode: speechAvailable ? audioMode : 'chime',
    });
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

  const signInOperator = async (email: string, password: string) => {
    setLoginError(null);
    setLoginLoading(true);
    setLoginDemoKey(null);
    try {
      const { user: loggedIn } = await api.login(email.trim(), password);
      setUser(loggedIn);
      setLoginModalOpen(false);
      setManageMode(true);
      await fetchSnapshot();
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

  const signInDemoOperator = async (demoKey: 'admin' | 'staff1' | 'staff2') => {
    setLoginError(null);
    setLoginLoading(true);
    setLoginDemoKey(demoKey);
    try {
      const { user: loggedIn } = await api.loginDemo(demoKey);
      setUser(loggedIn);
      setLoginModalOpen(false);
      setManageMode(true);
      await fetchSnapshot();
      pushToast(
        'Demo Controls Unlocked',
        `Signed in to demo sandbox as ${loggedIn.name} (${loggedIn.role}).`,
        'success'
      );
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Demo sign-in failed.');
    } finally {
      setLoginLoading(false);
      setLoginDemoKey(null);
    }
  };

  const handleQuickLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    await signInOperator(loginEmail, loginPassword);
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
    <div className="flex min-h-screen lg:h-screen flex-col lg:overflow-hidden bg-[#141413] text-white">
      {/* Quiet Architectural Charcoal Top Bar */}
      <header className="flex min-h-16 flex-wrap shrink-0 items-center justify-between gap-2.5 sm:gap-4 border-b border-[#2C2C29] bg-[#141413] px-3 sm:px-6 py-2">
        <div className="flex items-center gap-2.5 sm:gap-4 min-w-0">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#2C2C29] bg-[#1C1C1A] px-2.5 sm:px-3 py-1 text-xs font-medium text-[#9A9A92] hover:text-white transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Portal
          </Link>
          <span className="font-display text-lg sm:text-xl font-semibold tracking-tight text-white whitespace-nowrap">
            campus<span className="font-normal text-[#9A9A92]">flow</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3 min-w-0">
          <div className="hidden lg:flex items-center gap-2 text-xs text-[#9A9A92]">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                socketState === 'connected' ? 'bg-[#5CC49A]' : 'bg-[#E8B04B]'
              }`}
              aria-hidden="true"
            />
            <span className="font-mono tabular-nums">{snapshot?.queueDate ?? ''} · IST</span>
          </div>

          <DisplayClock />

          <button
            type="button"
            onClick={handleToggleManageMode}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 sm:px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              manageMode
                ? 'border-white bg-white text-[#141413]'
                : 'border-[#2C2C29] bg-[#1C1C1A] text-[#E8E8E3] hover:border-[#8EC5B1]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>{manageMode ? 'Done' : 'Manage Counters'}</span>
          </button>

          {soundOn ? (
            <div className="inline-flex flex-wrap items-center gap-1 rounded-full border border-[#2C5F4F] bg-[#1B2E28] p-0.5 text-xs max-w-full">
              <button
                type="button"
                onClick={handleToggleSound}
                aria-label="Mute Lobby Display audio"
                className="inline-flex items-center gap-1.5 rounded-full bg-[#2C5F4F] px-2.5 sm:px-3 py-1 font-medium text-white hover:bg-[#224B3E] transition-colors whitespace-nowrap"
              >
                <Volume2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Sound On</span>
              </button>

              {speechAvailable && (
                <div
                  role="group"
                  aria-label="Announcement audio mode"
                  className="inline-flex items-center rounded-full bg-[#141413]/70 p-0.5"
                >
                  <button
                    type="button"
                    onClick={() => handleSetAudioMode('voice')}
                    className={`rounded-full px-2 sm:px-2.5 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      audioMode === 'voice'
                        ? 'bg-white text-[#141413]'
                        : 'text-[#A8C8BC] hover:text-white'
                    }`}
                  >
                    Voice
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSetAudioMode('chime')}
                    className={`rounded-full px-2 sm:px-2.5 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      audioMode === 'chime'
                        ? 'bg-white text-[#141413]'
                        : 'text-[#A8C8BC] hover:text-white'
                    }`}
                  >
                    Chime
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={handleTestAnnouncement}
                title="Play a sample lobby announcement"
                className="rounded-full px-2 sm:px-2.5 py-1 text-[11px] font-medium text-[#A8C8BC] hover:bg-white/10 hover:text-white transition-colors whitespace-nowrap"
              >
                Test
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleToggleSound}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#2C2C29] bg-[#1C1C1A] px-3 sm:px-3.5 py-1.5 text-xs font-medium text-[#E8E8E3] hover:border-[#8EC5B1] transition-colors whitespace-nowrap"
            >
              <VolumeX className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sound Off</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Split-Board: Architectural Charcoal Left / Pure White Right */}
      <div className="grid flex-1 grid-cols-1 lg:grid-cols-12 min-h-0">
        {/* LEFT PANEL (NOW SERVING) */}
        <section className="lg:col-span-8 flex flex-col bg-[#141413] p-5 sm:p-8 min-h-0 overflow-y-auto">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#2C2C29] pb-4">
            <div>
              <p className="text-xs font-medium text-[#9A9A92]">Live Counter Board</p>
              <h1 className="mt-1 font-display text-3xl sm:text-4xl font-semibold tracking-tight text-white">
                Now Serving
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {manageMode && isAdmin && (
                <div className="flex items-center gap-2 rounded-full border border-[#2C2C29] bg-[#1C1C1A] p-1.5 pl-3">
                  <select
                    aria-label="Service for new counter"
                    value={addServiceId}
                    onChange={(e) => setAddServiceId(e.target.value)}
                    className="rounded-full bg-[#141413] px-3 py-1 text-xs text-white border border-[#2C2C29] focus:border-[#2C5F4F] focus:outline-none"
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
                    className="inline-flex items-center gap-1 rounded-full bg-[#2C5F4F] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#224B3E] disabled:opacity-50 whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {addingCounter ? 'Adding...' : 'Add Counter'}
                  </button>
                </div>
              )}

              {lastCallBanner && (
                <div className="rounded-2xl border border-[#2C5F4F]/70 bg-[#1B2E28] px-4 py-2 text-right">
                  <div className="flex items-center justify-end gap-2">
                    {isSpeaking && (
                      <span
                        className="inline-flex h-3 items-end gap-[2px]"
                        aria-label="Announcing token over speakers"
                      >
                        <span
                          className="cf-voice-bar h-full w-[2px] rounded-full bg-[#8EC5B1]"
                          style={{ animationDelay: '0ms' }}
                        />
                        <span
                          className="cf-voice-bar h-full w-[2px] rounded-full bg-[#8EC5B1]"
                          style={{ animationDelay: '180ms' }}
                        />
                        <span
                          className="cf-voice-bar h-full w-[2px] rounded-full bg-[#8EC5B1]"
                          style={{ animationDelay: '340ms' }}
                        />
                      </span>
                    )}
                    <p className="font-mono text-[10px] uppercase tracking-wider text-[#8EC5B1]">
                      {isSpeaking ? 'Announcing' : 'Just Called'}
                    </p>
                  </div>
                  <p className="font-mono text-sm font-semibold text-white tabular-nums">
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
                  className={`flex flex-col justify-between rounded-3xl border p-6 transition-colors ${
                    isFlashing
                      ? 'animate-call-flash border-[#8EC5B1]'
                      : isCalled
                      ? 'border-[#2C5F4F] bg-[#1B2E28]'
                      : item.counterStatus === 'CLOSED'
                      ? 'border-[#242421] bg-[#171715]'
                      : 'border-[#2C2C29] bg-[#1C1C1A]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-mono text-xs font-medium text-[#9A9A92]">
                        {item.counterName} · {item.serviceCodePrefix}
                      </p>
                      <p className="mt-1 font-display text-xl font-semibold text-white">
                        {item.serviceName}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {item.isQueueFull && (
                        <span className="rounded-full bg-[#B83737] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                          FULL
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                          item.counterStatus === 'OPEN'
                            ? 'text-[#5CC49A]'
                            : item.counterStatus === 'PAUSED'
                            ? 'text-[#E8B04B]'
                            : 'text-[#E06C6C]'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            item.counterStatus === 'OPEN'
                              ? 'bg-[#5CC49A]'
                              : item.counterStatus === 'PAUSED'
                              ? 'bg-[#E8B04B]'
                              : 'bg-[#E06C6C]'
                          }`}
                        />
                        {item.counterStatus}
                      </span>
                      {manageMode && isAdmin && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRemoveCounter(item.counterId, item.counterName)}
                          title={`Remove ${item.counterName}`}
                          aria-label={`Remove ${item.counterName}`}
                          className="rounded-full bg-[#B83737]/20 p-1 text-[#E06C6C] hover:bg-[#B83737] hover:text-white transition-colors disabled:opacity-40"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {item.isQueueFull && (
                    <div className="mt-3 rounded-xl bg-[#B83737]/15 px-3 py-1.5 text-[11px] text-[#F4B4B4]">
                      Queue capacity reached ({item.activeCount}/{item.maxQueueCapacity}) — reopens
                      automatically when a slot frees.
                    </div>
                  )}

                  <div className="mt-6 flex items-end justify-between gap-3">
                    {item.token ? (
                      <div>
                        <p className="font-mono text-4xl font-semibold tracking-tight tabular-nums text-white xl:text-5xl">
                          {item.token.tokenCode}
                        </p>
                        <span
                          className={`mt-1 inline-block font-mono text-[11px] font-medium uppercase tracking-wider ${
                            isCalled ? 'text-[#8EC5B1]' : 'text-[#5CC49A]'
                          }`}
                        >
                          {isCalled ? 'PROCEED NOW' : 'SERVING'}
                        </span>
                      </div>
                    ) : item.counterStatus === 'CLOSED' ? (
                      <div>
                        <p className="font-mono text-sm font-medium text-[#E06C6C]">
                          Desk Closed · Reserve Open
                        </p>
                        <p className="mt-0.5 inline-flex items-center gap-1.5 text-xs text-[#9A9A92]">
                          <Clock className="h-3.5 w-3.5" />
                          Next: {item.nextOpenLabel}
                        </p>
                      </div>
                    ) : item.counterStatus === 'PAUSED' ? (
                      <div>
                        <p className="font-mono text-sm font-medium text-[#E8B04B]">
                          Temporarily Paused
                        </p>
                        <p className="mt-0.5 inline-flex items-center gap-1.5 text-xs text-[#9A9A92]">
                          <Clock className="h-3.5 w-3.5" />
                          {item.nextOpenLabel}
                        </p>
                      </div>
                    ) : (
                      <p className="font-mono text-3xl font-medium text-[#52524C] tabular-nums">
                        READY
                      </p>
                    )}

                    <div className="text-right">
                      <span className="inline-flex items-center gap-1.5 font-mono text-xs font-medium tabular-nums text-[#E8E8E3]">
                        <Users className="h-3.5 w-3.5 text-[#8EC5B1]" />
                        {item.activeCount} active · {item.waitingCount} wait
                      </span>
                      <p className="mt-0.5 font-mono text-[10px] tabular-nums text-[#9A9A92]">
                        {item.openingHours}
                      </p>
                    </div>
                  </div>

                  <CapacityMeter
                    activeCount={item.activeCount}
                    maxQueueCapacity={item.maxQueueCapacity}
                    isQueueFull={item.isQueueFull}
                    variant="dark"
                    compact
                    className="mt-4"
                  />

                  {manageMode && (
                    <div className="mt-4 flex items-center gap-1.5 border-t border-[#2C2C29] pt-3.5">
                      {(['OPEN', 'PAUSED', 'CLOSED'] as CounterStatus[]).map((st) => {
                        const active = item.counterStatus === st;
                        const label =
                          st === 'OPEN' ? 'On (Open)' : st === 'PAUSED' ? 'Pause' : 'Off (Closed)';
                        return (
                          <button
                            key={st}
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleSetCounterStatus(item.counterId, st)}
                            className={`flex-1 rounded-full px-2 py-1.5 font-mono text-[11px] font-medium transition-colors whitespace-nowrap ${
                              active
                                ? st === 'OPEN'
                                  ? 'bg-[#2C5F4F] text-white'
                                  : st === 'PAUSED'
                                  ? 'bg-[#A66E1B] text-white'
                                  : 'bg-[#B83737] text-white'
                                : 'bg-[#141413] text-[#9A9A92] border border-[#2C2C29] hover:text-white'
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

        {/* RIGHT PANEL (PURE WHITE — UP NEXT + LARGE HIGH-CONTRAST QR) */}
        <aside className="lg:col-span-4 flex flex-col justify-between border-t border-[#E8E8E3] lg:border-t-0 lg:border-l bg-white p-5 sm:p-6 text-[#141413] min-h-0">
          <div className="flex flex-col min-h-0 flex-1">
            <div className="flex items-baseline justify-between border-b border-[#EFEFEA] pb-3">
              <div>
                <p className="text-xs font-medium text-[#2C5F4F]">Waiting Queue</p>
                <h2 className="mt-0.5 font-display text-2xl font-semibold tracking-tight text-[#141413]">
                  Up Next
                </h2>
              </div>
              <span className="font-mono text-xs font-medium text-[#6E6E68] tabular-nums">
                {snapshot?.upNext.length ?? 0} queued
              </span>
            </div>

            <div className="mt-2 flex-1 overflow-y-auto pr-1">
              {(snapshot?.upNext.length ?? 0) === 0 ? (
                <div className="py-8 text-center text-sm text-[#6E6E68]">
                  No tokens waiting right now. Scan below to check in immediately.
                </div>
              ) : (
                <ul className="divide-y divide-[#EFEFEA]">
                  {(snapshot?.upNext ?? []).map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-lg font-semibold tabular-nums text-[#141413]">
                            {item.tokenCode}
                          </span>
                          {item.priority === 1 && (
                            <span className="font-mono text-[10px] font-semibold text-[#2C5F4F]">
                              PRIORITY
                            </span>
                          )}
                          {item.isReserved && (
                            <span className="font-mono text-[10px] font-semibold text-[#6E6E68]">
                              RESERVED
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#6E6E68] truncate">{item.serviceName}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="font-mono text-xs font-semibold tabular-nums text-[#141413]">
                          {formatEstimatedTurnTime(item.etaSec, nowMs)}
                        </p>
                        <p className="font-mono text-[10px] font-medium tabular-nums text-[#2C5F4F]">
                          {formatEta(item.etaSec)}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* LARGE High-Contrast Scannable QR Card */}
          <div className="mt-4 rounded-3xl border border-[#E8E8E3] bg-[#F8F8F6] p-4 shrink-0">
            <div className="flex flex-col items-center text-center">
              <div className="flex w-full items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#2C5F4F]">Phone QR Check-In</span>
                <button
                  type="button"
                  onClick={() => {
                    setQrBaseDraft(customQrBaseUrl || derivedSharedOrigin || window.location.origin);
                    setQrUrlEditorOpen((v) => !v);
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-[#E8E8E3] bg-white px-2.5 py-0.5 text-[10px] font-medium text-[#6E6E68] hover:border-[#141413] hover:text-[#141413] transition-colors"
                >
                  <Globe className="h-3 w-3" />
                  {customQrBaseUrl ? 'Custom URL' : 'QR Link'}
                </button>
              </div>

              <button
                type="button"
                onClick={() => setQrZoomOpen(true)}
                title="Click to enlarge QR code full-screen for easier camera scanning"
                className="group relative mt-3 rounded-2xl border-2 border-[#141413] bg-white p-2.5 hover:border-[#2C5F4F] transition-colors"
              >
                <div ref={compactQrWrapRef} className="leading-none">
                  <MemoQrCanvas value={scanUrl} size={196} />
                </div>
                <span className="absolute bottom-2.5 right-2.5 rounded-lg bg-[#141413]/85 p-1 text-white opacity-0 group-hover:opacity-100 transition-opacity">
                  <Maximize2 className="h-3.5 w-3.5" />
                </span>
              </button>

              <p className="mt-2.5 font-display text-sm font-semibold text-[#141413]">
                Scan to Pick Any Live Queue
              </p>

              {usingPrivatePreviewUrl && (
                <div className="mt-2 w-full rounded-xl bg-[#FAF4E8] px-2.5 py-2 text-left text-[11px] leading-snug text-[#8C5A14]">
                  <div className="flex items-start gap-1.5">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#A66E1B]" />
                    <span>
                      Private preview link active — external phones need your published/shared URL.{' '}
                      <button
                        type="button"
                        onClick={() => {
                          setQrBaseDraft(derivedSharedOrigin || '');
                          setQrUrlEditorOpen(true);
                        }}
                        className="font-semibold underline"
                      >
                        Set public URL
                      </button>
                    </span>
                  </div>
                </div>
              )}

              {qrUrlEditorOpen && (
                <div className="mt-2.5 w-full rounded-2xl border border-[#E8E8E3] bg-white p-2.5 text-left">
                  <label className="block text-[10px] font-semibold uppercase tracking-wider text-[#6E6E68]">
                    Public Base URL for QR Codes
                  </label>
                  <input
                    type="url"
                    value={qrBaseDraft}
                    onChange={(e) => setQrBaseDraft(e.target.value)}
                    placeholder="https://your-public-app-url"
                    className="mt-1 block h-8 w-full rounded-lg border border-[#E8E8E3] bg-[#F8F8F6] px-2 font-mono text-[11px] text-[#141413] focus:border-[#2C5F4F] focus:bg-white focus:outline-none"
                  />
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                    {derivedSharedOrigin && (
                      <button
                        type="button"
                        onClick={() => handleSaveQrBaseUrl(derivedSharedOrigin)}
                        className="rounded-full bg-[#EDF3F0] px-2.5 py-1 text-[10px] font-medium text-[#2C5F4F]"
                      >
                        Use Shared URL
                      </button>
                    )}
                    <div className="ml-auto flex items-center gap-1.5">
                      {customQrBaseUrl && (
                        <button
                          type="button"
                          onClick={() => handleSaveQrBaseUrl('')}
                          className="px-2 py-1 text-[10px] font-medium text-[#6E6E68] hover:text-[#141413]"
                        >
                          Reset
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={verifyingQrUrl}
                        onClick={() => handleSaveQrBaseUrl(qrBaseDraft)}
                        className="inline-flex items-center gap-1 rounded-full bg-[#141413] px-3 py-1 text-[10px] font-medium text-white hover:bg-[#2C5F4F] disabled:opacity-60"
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
                  className="inline-flex items-center gap-1 rounded-full bg-[#2C5F4F] px-3 py-1.5 text-[11px] font-medium text-white hover:bg-[#224B3E] transition-colors whitespace-nowrap"
                >
                  <Ticket className="h-3 w-3" />
                  Book Queue
                </button>
                <button
                  type="button"
                  onClick={() => setQrZoomOpen(true)}
                  className="inline-flex items-center gap-1 rounded-full bg-[#141413] px-3 py-1.5 text-[11px] font-medium text-white hover:bg-[#2C5F4F] transition-colors whitespace-nowrap"
                >
                  <Maximize2 className="h-3 w-3" />
                  Enlarge
                </button>
                <button
                  type="button"
                  onClick={handleDownloadQrPng}
                  className="inline-flex items-center gap-1 rounded-full border border-[#E8E8E3] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#141413] hover:bg-[#F2F2EE] transition-colors whitespace-nowrap"
                >
                  <Download className="h-3 w-3" />
                  PNG
                </button>
                <button
                  type="button"
                  onClick={handleCopyScanUrl}
                  className="inline-flex items-center gap-1 rounded-full border border-[#E8E8E3] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#141413] hover:bg-[#F2F2EE] transition-colors whitespace-nowrap"
                >
                  <Copy className="h-3 w-3" />
                  Copy
                </button>
                <Link
                  to={qrTargetPath}
                  className="inline-flex items-center gap-1 rounded-full bg-[#EDF3F0] px-3 py-1.5 text-[11px] font-medium text-[#2C5F4F] hover:bg-[#DCEAE4] transition-colors whitespace-nowrap"
                >
                  Open
                  <ExternalLink className="h-3 w-3" />
                </Link>
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* Full-Screen High-Contrast QR Zoom Modal */}
      {qrZoomOpen && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setQrZoomOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#141413]/75 p-4 backdrop-blur-sm overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-3xl border border-[#E8E8E3] bg-white p-6 text-center text-[#141413] shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#2C5F4F]">Scan With Phone Camera</span>
              <button
                type="button"
                onClick={() => setQrZoomOpen(false)}
                aria-label="Close enlarged QR"
                className="rounded-full p-1.5 text-[#6E6E68] hover:bg-[#F2F2EE]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
              <button
                type="button"
                onClick={() => setQrTargetPath('/scan')}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  qrTargetPath === '/scan'
                    ? 'bg-[#141413] text-white'
                    : 'bg-[#F2F2EE] text-[#6E6E68] hover:text-[#141413]'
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
                    className={`rounded-full px-3 py-1 font-mono text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[#2C5F4F] text-white'
                        : 'bg-[#F2F2EE] text-[#6E6E68] hover:text-[#141413]'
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
                className="rounded-2xl border-2 border-[#141413] bg-white p-3 leading-none"
              >
                <MemoQrCanvas value={scanUrl} size={300} />
              </div>
            </div>

            <p className="font-display text-lg font-semibold text-[#141413]">
              {qrTargetPath === '/scan'
                ? 'Join Any Live Campus Queue'
                : `Direct Join: ${
                    snapshot?.services.find((s) => `/join/${s.id}` === qrTargetPath)?.name ??
                    'Campus Desk'
                  }`}
            </p>
            <p className="mt-1 break-all font-mono text-[11px] text-[#6E6E68]">{scanUrl}</p>

            {usingPrivatePreviewUrl && (
              <div className="mt-3 rounded-2xl bg-[#FAF4E8] p-3 text-left text-xs text-[#8C5A14]">
                <p className="font-semibold">Using a private preview URL</p>
                <p className="mt-0.5 leading-relaxed">
                  Phones not signed into your preview session cannot open private preview links.
                  Publish/share the app or enter your public URL below.
                </p>
                <div className="mt-2 flex items-center gap-2">
                  <input
                    type="url"
                    value={qrBaseDraft}
                    onChange={(e) => setQrBaseDraft(e.target.value)}
                    placeholder={derivedSharedOrigin || 'https://your-public-app-url'}
                    className="h-8 flex-1 rounded-lg border border-[#E8D5B0] bg-white px-2.5 font-mono text-[11px] text-[#141413] focus:border-[#2C5F4F] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      handleSaveQrBaseUrl(qrBaseDraft || derivedSharedOrigin || '')
                    }
                    className="rounded-full bg-[#141413] px-3 py-1.5 text-[11px] font-medium text-white whitespace-nowrap"
                  >
                    Apply URL
                  </button>
                </div>
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const matchedSvc = snapshot?.services.find(
                    (s) => `/join/${s.id}` === qrTargetPath
                  );
                  setQrZoomOpen(false);
                  handleOpenBookModal(matchedSvc?.id);
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#141413] px-4 py-2 text-xs font-medium text-white hover:bg-[#2C5F4F]"
              >
                <Ticket className="h-3.5 w-3.5" />
                Book Queue Now
              </button>
              <button
                type="button"
                onClick={handleDownloadQrPng}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#E8E8E3] bg-[#F8F8F6] px-3.5 py-2 text-xs font-medium text-[#141413] hover:bg-[#EDF3F0]"
              >
                <Download className="h-3.5 w-3.5" />
                PNG
              </button>
              <button
                type="button"
                onClick={handleCopyScanUrl}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#E8E8E3] bg-[#F8F8F6] px-3.5 py-2 text-xs font-medium text-[#141413] hover:bg-[#EDF3F0]"
              >
                <Copy className="h-3.5 w-3.5" />
                Copy
              </button>
              <Link
                to={qrTargetPath}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#2C5F4F] px-4 py-2 text-xs font-medium text-white hover:bg-[#224B3E]"
              >
                Open Check-In
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Instant Walk-In Queue Booking Modal */}
      {bookModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => !bookSubmitting && setBookModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#141413]/70 p-4 backdrop-blur-sm overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl border border-[#E8E8E3] bg-white p-6 text-[#141413] shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#EFEFEA] pb-3.5">
              <div>
                <p className="text-xs font-medium text-[#2C5F4F]">Walk-In Queue Booking</p>
                <h2 className="mt-0.5 font-display text-xl font-semibold text-[#141413]">
                  Add to Any Counter Queue
                </h2>
              </div>
              <button
                type="button"
                disabled={bookSubmitting}
                onClick={() => setBookModalOpen(false)}
                aria-label="Close booking modal"
                className="rounded-full p-1 text-[#6E6E68] hover:bg-[#F2F2EE]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleQuickBookSubmit} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#141413]">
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
                        className={`flex w-full items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-left transition-colors disabled:opacity-50 ${
                          selected
                            ? 'border-[#2C5F4F] bg-[#EDF3F0]'
                            : 'border-[#E8E8E3] bg-[#F8F8F6] hover:border-[#141413]/30'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-mono text-[10px]">
                            {matchedCounter && (
                              <span className="font-semibold text-[#141413]">
                                {matchedCounter.counterName} ·
                              </span>
                            )}
                            <span className="font-semibold text-[#2C5F4F]">{svc.codePrefix}</span>
                            <span className="uppercase text-[#6E6E68]">· {svc.deskState}</span>
                          </div>
                          <p className="mt-0.5 truncate text-xs font-semibold text-[#141413]">
                            {svc.name}
                          </p>
                        </div>
                        <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                          <p className="font-semibold text-[#141413]">{svc.activeCount} active</p>
                          <p className="text-[10px] text-[#6E6E68]">
                            {isFull ? 'Full' : isClosed ? 'Reserve' : formatEta(svc.estimatedWaitSec)}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#141413]">
                  Roll Number or Phone Number <span className="text-[#B83737]">*</span>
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
                  className="mt-1 block h-11 w-full rounded-xl border border-[#E8E8E3] bg-[#F8F8F6] px-3.5 font-mono text-sm text-[#141413] focus:border-[#2C5F4F] focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#141413]">
                  Student Name <span className="font-normal text-[#6E6E68]">(Optional)</span>
                </label>
                <input
                  type="text"
                  maxLength={80}
                  placeholder="e.g., Rohan Sharma"
                  value={bookName}
                  onChange={(e) => setBookName(e.target.value)}
                  className="mt-1 block h-11 w-full rounded-xl border border-[#E8E8E3] bg-[#F8F8F6] px-3.5 text-sm text-[#141413] focus:border-[#2C5F4F] focus:bg-white focus:outline-none"
                />
              </div>

              {bookError && (
                <p className="rounded-xl bg-[#FDF2F2] px-3.5 py-2 text-xs font-medium text-[#9E2B2B]">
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
                    className={`flex h-11 w-full items-center justify-center gap-2 rounded-full text-xs font-medium text-white transition-colors disabled:opacity-50 ${
                      isClosed
                        ? 'bg-[#2C5F4F] hover:bg-[#224B3E]'
                        : 'bg-[#141413] hover:bg-[#2C5F4F]'
                    }`}
                  >
                    {isClosed ? (
                      <>
                        <BookmarkCheck className="h-4 w-4" />
                        {bookSubmitting ? 'Reserving...' : `Reserve ${chosen?.codePrefix ?? ''} Token`}
                      </>
                    ) : (
                      <>
                        {bookSubmitting
                          ? 'Adding to Queue...'
                          : `Add to ${chosen?.codePrefix ?? ''} Queue Now`}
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

      {/* Operator Quick Sign-In Modal */}
      {loginModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#141413]/75 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm rounded-3xl border border-[#2C2C29] bg-[#1C1C1A] p-6 text-white shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold">Unlock Display Controls</h2>
              <button
                type="button"
                onClick={() => setLoginModalOpen(false)}
                className="rounded-full p-1 text-[#9A9A92] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-[#9A9A92]">
              Sign in as Admin (add/remove & toggle counters) or Staff (toggle On/Pause/Off).
            </p>

            <form onSubmit={handleQuickLogin} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#E8E8E3]">Email</label>
                <input
                  type="email"
                  required
                  autoComplete="username"
                  placeholder="operator@campus.edu"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  className="mt-1 block h-10 w-full rounded-xl border border-[#2C2C29] bg-[#141413] px-3 text-sm text-white focus:border-[#2C5F4F] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#E8E8E3]">Password</label>
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  className="mt-1 block h-10 w-full rounded-xl border border-[#2C2C29] bg-[#141413] px-3 text-sm text-white focus:border-[#2C5F4F] focus:outline-none"
                />
              </div>

              {loginError && <p className="text-xs font-medium text-[#E06C6C]">{loginError}</p>}

              <div className="space-y-1.5">
                <p className="text-[10px] font-medium uppercase tracking-wider text-[#9A9A92]">
                  One-Click Demo Sandbox
                </p>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  {(
                    [
                      { key: 'admin', label: 'Admin' },
                      { key: 'staff1', label: 'Staff 1' },
                      { key: 'staff2', label: 'Staff 2' },
                    ] as const
                  ).map((acct) => (
                    <button
                      key={acct.key}
                      type="button"
                      disabled={loginLoading}
                      onClick={() => void signInDemoOperator(acct.key)}
                      className="rounded-full border border-[#2C2C29] bg-[#141413] px-3 py-1 text-[#E8E8E3] hover:border-[#8EC5B1] disabled:opacity-50"
                    >
                      {loginDemoKey === acct.key ? 'Signing in...' : acct.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={loginLoading}
                className="flex h-10 w-full items-center justify-center rounded-full bg-[#2C5F4F] text-xs font-medium text-white hover:bg-[#224B3E] disabled:opacity-60"
              >
                {loginLoading && !loginDemoKey ? 'Signing in...' : 'Unlock Controls'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
