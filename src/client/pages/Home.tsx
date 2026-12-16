import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BookmarkCheck,
  CalendarClock,
  Monitor,
  QrCode,
  Search,
  Ticket,
} from 'lucide-react';
import type { ServiceWithStats, TokenStatusDetail } from '../../worker/lib/types';
import { api, ApiError } from '../lib/api';
import { useQueueSocket } from '../lib/socket';
import { formatEstimatedTurnTime, formatEta } from '../lib/format';
import { CapacityMeter } from '../components/CapacityMeter';
import { FindPassModal } from '../components/FindPassModal';
import { Layout } from '../components/Layout';
import { QuickJoinModal } from '../components/QuickJoinModal';
import { StatusPill } from '../components/StatusPill';
import { useToast } from '../components/Toast';

export const ACTIVE_TOKEN_STORAGE_KEY = 'campusflow_active_token_id';

type DeskFilter = 'all' | 'open' | 'shortest';

export function Home() {
  const { pushToast } = useToast();
  const [services, setServices] = useState<ServiceWithStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savedToken, setSavedToken] = useState<TokenStatusDetail | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [deskFilter, setDeskFilter] = useState<DeskFilter>('all');
  const [findPassOpen, setFindPassOpen] = useState(false);
  const [quickJoinServiceId, setQuickJoinServiceId] = useState<string | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15000);
    return () => window.clearInterval(id);
  }, []);

  const refreshSavedToken = useCallback(async () => {
    const storedTokenId = window.localStorage.getItem(ACTIVE_TOKEN_STORAGE_KEY);
    if (!storedTokenId) {
      setSavedToken(null);
      return;
    }
    try {
      const { token } = await api.getTokenStatus(storedTokenId);
      if (token && ['WAITING', 'CALLED', 'SERVING', 'SKIPPED'].includes(token.status)) {
        setSavedToken(token);
      } else {
        window.localStorage.removeItem(ACTIVE_TOKEN_STORAGE_KEY);
        setSavedToken(null);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        window.localStorage.removeItem(ACTIVE_TOKEN_STORAGE_KEY);
        setSavedToken(null);
      }
    }
  }, []);

  const fetchServices = useCallback(async () => {
    try {
      const res = await api.getServices();
      if (Array.isArray(res?.services)) {
        setServices(res.services);
        setError(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load campus queues.');
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshAll = useCallback(() => {
    fetchServices();
    refreshSavedToken();
  }, [fetchServices, refreshSavedToken]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  const socketState = useQueueSocket({
    rooms: ['display:campus'],
    onMessage: (msg) => {
      if (msg.type === 'queue:slot_freed') {
        pushToast('Slot Free — Queue Reopened', msg.message, 'success');
        refreshAll();
      } else if (
        msg.type === 'queue:updated' ||
        msg.type === 'display:refresh' ||
        msg.type === 'token:called'
      ) {
        refreshAll();
      }
    },
    onPollFallback: refreshAll,
  });

  const safeServices = useMemo(() => (Array.isArray(services) ? services : []), [services]);
  const totalActive = safeServices.reduce((acc, s) => acc + (s.activeCount ?? 0), 0);
  const totalOpenCounters = safeServices.reduce((acc, s) => acc + (s.openCounters ?? 0), 0);
  const openServices = safeServices.filter((s) => s.deskState === 'OPEN');
  const fastestWait =
    openServices.length > 0 ? Math.min(...openServices.map((s) => s.estimatedWaitSec)) : 0;

  const filteredServices = useMemo(() => {
    if (deskFilter === 'open') {
      return safeServices.filter((s) => s.deskState === 'OPEN');
    }
    if (deskFilter === 'shortest') {
      return [...safeServices].sort((a, b) => {
        const rank = (s: ServiceWithStats) =>
          s.deskState === 'OPEN' ? 0 : s.deskState === 'PAUSED' ? 1 : s.deskState === 'CLOSED' ? 2 : 3;
        const diff = rank(a) - rank(b);
        if (diff !== 0) return diff;
        return a.estimatedWaitSec - b.estimatedWaitSec;
      });
    }
    return safeServices;
  }, [safeServices, deskFilter]);

  const quickJoinService = useMemo(
    () => (quickJoinServiceId ? safeServices.find((s) => s.id === quickJoinServiceId) ?? null : null),
    [quickJoinServiceId, safeServices]
  );

  return (
    <Layout>
      {/* Serene Minimalist Header & Single Unified Stat Strip */}
      <section className="flex flex-col gap-6 pb-8 border-b border-[#E8DFD3]">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="inline-flex items-center gap-2 text-xs text-[#756E63]">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  socketState === 'connected' ? 'bg-[#A5543D]' : 'bg-[#A66E1B]'
                }`}
                aria-hidden="true"
              />
              <span>{socketState === 'connected' ? 'Live queue sync' : 'Syncing queues'}</span>
              <span aria-hidden="true" className="text-[#DED4C7]">
                ·
              </span>
              <span>Administrative Block</span>
            </p>
            <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#29251F] sm:text-4xl">
              Campus Queue Portal
            </h1>
            <p className="mt-1.5 text-sm text-[#756E63]">
              Choose a service desk to join live or reserve a token ahead of opening.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setFindPassOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E8DFD3] bg-white px-4 py-2 text-xs font-medium text-[#29251F] transition-colors hover:border-[#29251F] whitespace-nowrap"
            >
              <Search className="h-3.5 w-3.5 text-[#A5543D]" />
              Find Pass
            </button>
            <Link
              to="/scan"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E8DFD3] bg-white px-4 py-2 text-xs font-medium text-[#29251F] transition-colors hover:border-[#29251F] whitespace-nowrap"
            >
              <QrCode className="h-3.5 w-3.5 text-[#A5543D]" />
              QR Check-In
            </Link>
            <Link
              to="/display"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E8DFD3] bg-white px-4 py-2 text-xs font-medium text-[#29251F] transition-colors hover:border-[#29251F] whitespace-nowrap"
            >
              <Monitor className="h-3.5 w-3.5 text-[#756E63]" />
              Lobby TV
            </Link>
          </div>
        </div>

        {/* Single Calm Hairline Metric Strip (Replaces Cluttered Multi-Card Stack) */}
        <div className="cf-card grid grid-cols-1 divide-y divide-[#E8DFD3] rounded-2xl sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <div className="px-5 py-4">
            <p className="text-xs text-[#756E63]">Active in Queue</p>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-display text-2xl font-semibold tabular-nums text-[#29251F]">
                {totalActive}
              </span>
              <span className="text-xs text-[#A79D8F]">students across all desks</span>
            </div>
          </div>

          <div className="px-5 py-4">
            <p className="text-xs text-[#756E63]">Open Counters</p>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-display text-2xl font-semibold tabular-nums text-[#29251F]">
                {totalOpenCounters}
              </span>
              <span className="text-xs text-[#A79D8F]">
                {openServices.length} of {safeServices.length || 4} offices open
              </span>
            </div>
          </div>

          <div className="px-5 py-4">
            <p className="text-xs text-[#756E63]">Fastest Estimated Turn</p>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-display text-2xl font-semibold tabular-nums text-[#A5543D]">
                {openServices.length > 0 ? formatEstimatedTurnTime(fastestWait, nowMs) : '—'}
              </span>
              <span className="text-xs text-[#A79D8F]">
                {openServices.length > 0 ? formatEta(fastestWait) : 'All closed'}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Active Ticket Resume Banner (Only shown when user has an active token) */}
      {savedToken && (
        <section className="cf-card mt-6 rounded-2xl p-4 sm:px-6 sm:py-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F5E7E0] text-[#A5543D]">
                <Ticket className="h-4 w-4" />
              </span>
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="font-mono text-base font-semibold tabular-nums text-[#29251F]">
                    {savedToken.tokenCode}
                  </span>
                  <StatusPill status={savedToken.status} />
                  {savedToken.isReserved && <StatusPill status="RESERVED" />}
                </div>
                <p className="mt-0.5 text-xs text-[#756E63]">
                  <span className="font-medium text-[#29251F]">{savedToken.serviceName}</span>
                  {savedToken.status === 'WAITING'
                    ? savedToken.deskState === 'CLOSED'
                      ? ` · Reserved for ${savedToken.deskNextOpenLabel}`
                      : savedToken.deskState === 'PAUSED'
                      ? ` · Paused (${savedToken.deskNextOpenLabel.replace(/^resumes[:\s]+/i, '')})`
                      : ` · ${savedToken.positionAhead} ahead · Est. ${formatEstimatedTurnTime(
                          savedToken.etaSec,
                          nowMs
                        )}`
                    : savedToken.counterName
                    ? ` · Proceed to ${savedToken.counterName}`
                    : ''}
                </p>
              </div>
            </div>
            <Link
              to={`/join/${savedToken.serviceId}`}
              className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#29251F] px-4 py-2 text-xs font-medium text-white hover:bg-[#A5543D] transition-colors whitespace-nowrap shrink-0"
            >
              View Live Pass
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </section>
      )}

      {/* Strictly Evenly Equal 2x2 Campus Service Desks */}
      <section className="mt-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-baseline gap-3">
            <h2 className="font-display text-lg font-semibold text-[#29251F]">
              Campus Service Desks
            </h2>
            <span className="font-mono text-xs text-[#A79D8F] tabular-nums">
              {filteredServices.length} {filteredServices.length === 1 ? 'desk' : 'desks'}
            </span>
          </div>

          <div
            role="tablist"
            aria-label="Filter campus desks"
            className="inline-flex items-center self-start rounded-full border border-[#E8DFD3] bg-white p-0.5 text-xs"
          >
            {(
              [
                { id: 'all', label: 'All Desks' },
                { id: 'open', label: `Open Now (${openServices.length})` },
                { id: 'shortest', label: 'Shortest Wait' },
              ] as const
            ).map((tab) => {
              const active = deskFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setDeskFilter(tab.id)}
                  className={`rounded-full px-3 py-1 font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#29251F] text-white'
                      : 'text-[#756E63] hover:text-[#29251F]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {error && (
          <div className="mt-4 rounded-2xl border border-[#F2D5D5] bg-[#FDF2F2] p-4 text-sm text-[#9E2B2B]">
            {error}
          </div>
        )}

        {loading ? (
          <div className="mt-4 grid grid-cols-1 gap-5 md:grid-cols-2 md:auto-rows-fr">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-64 animate-pulse rounded-3xl border border-[#E8DFD3] bg-white p-6"
              />
            ))}
          </div>
        ) : filteredServices.length === 0 ? (
          <div className="cf-card mt-4 rounded-3xl p-10 text-center">
            <p className="font-display text-lg font-semibold text-[#29251F]">
              {deskFilter === 'open' ? 'No desks currently open' : 'No active services right now'}
            </p>
            <p className="mt-1 text-sm text-[#756E63]">
              {deskFilter === 'open'
                ? 'Switch to All Desks to reserve a token ahead of the next opening.'
                : 'Administrators can activate campus desks from the Admin panel.'}
            </p>
            {deskFilter === 'open' && (
              <button
                type="button"
                onClick={() => setDeskFilter('all')}
                className="mt-4 inline-flex items-center rounded-full bg-[#29251F] px-4 py-2 text-xs font-medium text-white hover:bg-[#A5543D] transition-colors"
              >
                Show All Desks
              </button>
            )}
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-5 md:grid-cols-2 md:auto-rows-fr">
            {filteredServices.map((service, idx) => {
              const isFull = service.deskState === 'FULL';
              const isClosed = service.deskState === 'CLOSED';
              const isPaused = service.deskState === 'PAUSED';

              return (
                <article
                  key={service.id}
                  style={{ animationDelay: `${Math.min(idx, 5) * 55}ms` }}
                  className={`cf-card cf-fade-up cf-card-interactive group flex h-full flex-col justify-between rounded-3xl p-6 sm:p-7 ${
                    isFull ? 'border-[#F2D5D5] bg-[#FFFCFC]' : ''
                  }`}
                >
                  <div>
                    {/* Quiet Minimal Header: Index · Prefix + Status + Arrow */}
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono text-xs text-[#A79D8F]">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="rounded-md bg-[#F1EBE2] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#29251F]">
                          {service.codePrefix}
                        </span>
                        <StatusPill status={service.deskState} />
                      </div>

                      {!isFull && (
                        <Link
                          to={`/join/${service.id}`}
                          aria-label={`Open ${service.name}`}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#A79D8F] transition-colors group-hover:bg-[#29251F] group-hover:text-white"
                        >
                          <ArrowUpRight className="h-4 w-4" />
                        </Link>
                      )}
                    </div>

                    {/* Title & Calm Description */}
                    <h3 className="mt-4 font-display text-xl font-semibold tracking-tight text-[#29251F]">
                      {service.name}
                    </h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-[#756E63] line-clamp-2 min-h-[42px]">
                      {service.description || 'General student administrative assistance.'}
                    </p>

                    {/* Clean Hairline Metrics Row */}
                    <div className="mt-6 grid grid-cols-2 gap-4 border-t border-[#F0E9DE] pt-5">
                      <div>
                        <p className="text-[11px] text-[#A79D8F]">Active Queue</p>
                        <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#29251F]">
                          {service.activeCount}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-[#756E63] tabular-nums">
                          {service.waitingCount} wait · {service.inServiceCount} active
                        </p>
                      </div>
                      <div className="border-l border-[#F0E9DE] pl-4">
                        <p className="text-[11px] text-[#A79D8F]">
                          {isClosed ? 'Next Opening' : isPaused ? 'Resumes' : 'Estimated Turn'}
                        </p>
                        <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#A5543D]">
                          {isFull
                            ? 'Full'
                            : isClosed
                            ? service.nextOpenLabel.split(' ')[0]
                            : isPaused
                            ? service.nextOpenLabel.replace(/^resumes[:\s]+/i, '')
                            : formatEstimatedTurnTime(service.estimatedWaitSec, nowMs)}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-[#756E63] truncate">
                          {isFull
                            ? 'Auto-reopens soon'
                            : isClosed
                            ? service.nextOpenLabel
                            : isPaused
                            ? 'Desk paused · Hold spot'
                            : `${formatEta(service.estimatedWaitSec)} · ~${Math.max(
                                1,
                                Math.round(service.rollingAvgSec / 60)
                              )}m avg`}
                        </p>
                      </div>
                    </div>

                    <CapacityMeter
                      activeCount={service.activeCount}
                      maxQueueCapacity={service.maxQueueCapacity}
                      isQueueFull={service.isQueueFull}
                      className="mt-5"
                    />

                    {/* Minimal Contextual Notice (Only when Full / Closed / Paused) */}
                    {isFull && (
                      <div className="mt-4 flex items-start gap-2 rounded-xl bg-[#FDF2F2] px-3.5 py-2.5 text-xs text-[#9E2B2B]">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>
                          Temporarily closed ({service.activeCount}/{service.maxQueueCapacity}).
                          Reopens automatically when a slot frees.
                        </span>
                      </div>
                    )}

                    {isClosed && (
                      <div className="mt-4 flex items-center gap-2 rounded-xl bg-[#F5E7E0] px-3.5 py-2.5 text-xs text-[#A5543D]">
                        <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          Closed now · Reserve for{' '}
                          <strong className="font-semibold">{service.nextOpenLabel}</strong>
                        </span>
                      </div>
                    )}

                    {isPaused && (
                      <div className="mt-4 flex items-center gap-2 rounded-xl bg-[#FAF4E8] px-3.5 py-2.5 text-xs text-[#8C5A14]">
                        <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          Briefly paused ·{' '}
                          <strong className="font-semibold">{service.nextOpenLabel}</strong>
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Quiet Footer Bar */}
                  <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[#F0E9DE] pt-4">
                    <div className="font-mono text-[11px] text-[#A79D8F] tabular-nums">
                      <span>{service.openingHours}</span>
                      <span aria-hidden="true" className="mx-1.5 text-[#DED4C7]">
                        ·
                      </span>
                      <span>
                        {service.maxQueueCapacity >= 999
                          ? 'Open capacity'
                          : `${service.availableSlots}/${service.maxQueueCapacity} free`}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {service.codePrefix === 'BON' && (
                        <Link
                          to="/docs?template=bonafide"
                          className="inline-flex items-center gap-1 rounded-full border border-[#C9DBD3] bg-[#EDF5F1] px-3.5 py-2 text-xs font-medium text-[#2C5F4F] hover:bg-[#2C5F4F] hover:text-white transition-colors whitespace-nowrap shrink-0"
                        >
                          Generate Digitally →
                        </Link>
                      )}

                      {isFull ? (
                        <span className="inline-flex cursor-not-allowed items-center rounded-full bg-[#FDF2F2] px-4 py-1.5 text-xs font-medium text-[#9E2B2B] whitespace-nowrap shrink-0">
                          Temporarily Closed
                        </span>
                      ) : isClosed ? (
                        <button
                          type="button"
                          onClick={() => setQuickJoinServiceId(service.id)}
                          className="inline-flex items-center gap-1.5 rounded-full bg-[#A5543D] px-4 py-2 text-xs font-medium text-white hover:bg-[#85402F] transition-colors whitespace-nowrap shrink-0"
                        >
                          <BookmarkCheck className="h-3.5 w-3.5" />
                          Reserve Token
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setQuickJoinServiceId(service.id)}
                          className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 ${
                            isPaused
                              ? 'bg-[#A66E1B] hover:bg-[#8C5A14]'
                              : 'bg-[#29251F] hover:bg-[#A5543D]'
                          }`}
                        >
                          {isPaused ? 'Reserve Token' : 'Quick Join'}
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <FindPassModal open={findPassOpen} onClose={() => setFindPassOpen(false)} />
      <QuickJoinModal
        service={quickJoinService}
        nowMs={nowMs}
        onClose={() => setQuickJoinServiceId(null)}
        onJoined={(token) => setSavedToken(token)}
      />
    </Layout>
  );
}
