import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  BookmarkCheck,
  CalendarClock,
  Clock,
  Monitor,
  QrCode,
  Ticket,
  Users,
} from 'lucide-react';
import type { ServiceWithStats, TokenStatusDetail } from '../../worker/lib/types';
import { api } from '../lib/api';
import { useQueueSocket } from '../lib/socket';
import { formatEstimatedTurnTime, formatEta } from '../lib/format';
import { Layout } from '../components/Layout';
import { StatusPill } from '../components/StatusPill';
import { useToast } from '../components/Toast';

export const ACTIVE_TOKEN_STORAGE_KEY = 'campusflow_active_token_id';

export function Home() {
  const { pushToast } = useToast();
  const [services, setServices] = useState<ServiceWithStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savedToken, setSavedToken] = useState<TokenStatusDetail | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15000);
    return () => window.clearInterval(id);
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

  useEffect(() => {
    fetchServices();

    const storedTokenId = window.localStorage.getItem(ACTIVE_TOKEN_STORAGE_KEY);
    if (storedTokenId) {
      api
        .getTokenStatus(storedTokenId)
        .then(({ token }) => {
          if (token && ['WAITING', 'CALLED', 'SERVING', 'SKIPPED'].includes(token.status)) {
            setSavedToken(token);
          } else {
            window.localStorage.removeItem(ACTIVE_TOKEN_STORAGE_KEY);
          }
        })
        .catch(() => {
          window.localStorage.removeItem(ACTIVE_TOKEN_STORAGE_KEY);
        });
    }
  }, [fetchServices]);

  const socketState = useQueueSocket({
    rooms: ['display:campus'],
    onMessage: (msg) => {
      if (msg.type === 'queue:slot_freed') {
        pushToast('Slot Free — Queue Reopened', msg.message, 'success');
        fetchServices();
      } else if (
        msg.type === 'queue:updated' ||
        msg.type === 'display:refresh' ||
        msg.type === 'token:called'
      ) {
        fetchServices();
      }
    },
    onPollFallback: fetchServices,
  });

  const safeServices = Array.isArray(services) ? services : [];
  const totalActive = safeServices.reduce((acc, s) => acc + (s.activeCount ?? 0), 0);
  const totalOpenCounters = safeServices.reduce((acc, s) => acc + (s.openCounters ?? 0), 0);
  const openServices = safeServices.filter((s) => s.deskState === 'OPEN');
  const fastestWait =
    openServices.length > 0 ? Math.min(...openServices.map((s) => s.estimatedWaitSec)) : 0;

  return (
    <Layout>
      {/* Crisp Modern Hero Banner */}
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs sm:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1 text-xs font-medium text-[#475569]">
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  socketState === 'connected' ? 'bg-[#059669]' : 'bg-[#D97706]'
                }`}
                aria-hidden="true"
              />
              <span>
                {socketState === 'connected' ? 'Live campus queue feed' : 'Syncing queue feed'}
              </span>
              <span aria-hidden="true" className="text-[#CBD5E1]">
                ·
              </span>
              <span>Administrative Block</span>
            </div>
            <h1 className="mt-4 text-3xl font-bold leading-[1.12] tracking-tight text-[#0F172A] sm:text-4xl lg:text-[42px]">
              Skip the corridor wait. Join any campus desk in seconds.
            </h1>
            <p className="mt-3 text-base leading-relaxed text-[#475569]">
              Pick an open office below, reserve a token for a closed desk’s next opening, or scan
              the lobby QR code for live local-time turn estimates—no login required.
            </p>
          </div>

          {/* Live Summary Metrics */}
          <div className="grid grid-cols-3 gap-3 border-t border-[#E2E8F0] pt-5 lg:border-t-0 lg:pt-0 lg:shrink-0">
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
              <p className="text-[11px] font-semibold text-[#64748B]">Active Queue</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#0F172A]">
                {totalActive}
              </p>
            </div>
            <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3">
              <p className="text-[11px] font-semibold text-[#047857]">Open Desks</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#059669]">
                {totalOpenCounters}
              </p>
            </div>
            <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-3">
              <p className="text-[11px] font-semibold text-[#1D4ED8]">Fastest Turn</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#2563EB]">
                {openServices.length > 0 ? formatEstimatedTurnTime(fastestWait, nowMs) : '—'}
              </p>
              {openServices.length > 0 && (
                <p className="text-[10px] font-semibold text-[#1D4ED8]/80">
                  {formatEta(fastestWait)}
                </p>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Active Ticket Resume Strip */}
      {savedToken && (
        <section className="mt-6 rounded-2xl border border-[#BFDBFE] bg-[#EFF6FF] p-4 shadow-xs sm:p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#2563EB] text-white shadow-xs">
                <Ticket className="h-5 w-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-lg font-bold tabular-nums text-[#0F172A]">
                    {savedToken.tokenCode}
                  </span>
                  <StatusPill status={savedToken.status} />
                  {savedToken.isReserved && <StatusPill status="RESERVED" />}
                </div>
                <p className="mt-0.5 text-sm text-[#475569]">
                  Active ticket for{' '}
                  <span className="font-semibold text-[#0F172A]">{savedToken.serviceName}</span>
                  {savedToken.status === 'WAITING'
                    ? savedToken.deskState === 'CLOSED'
                      ? ` · Reserved for ${savedToken.deskNextOpenLabel}`
                      : ` · ${savedToken.positionAhead} ahead · Est. turn ${formatEstimatedTurnTime(
                          savedToken.etaSec,
                          nowMs
                        )} (${formatEta(savedToken.etaSec)})`
                    : savedToken.counterName
                    ? ` · Proceed to ${savedToken.counterName}`
                    : ''}
                </p>
              </div>
            </div>
            <Link
              to={`/join/${savedToken.serviceId}`}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-[#1D4ED8] transition-colors whitespace-nowrap shrink-0"
            >
              Open Live Ticket
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </section>
      )}

      {/* Services Directory Grid */}
      <section className="mt-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-[#0F172A]">
              Campus Service Desks
            </h2>
            <p className="text-xs text-[#64748B]">
              Real-time queue counts synced directly with staff counters, slot capacity, and schedules
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link
              to="/scan"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:border-[#2563EB] hover:text-[#2563EB] transition-colors whitespace-nowrap"
            >
              <QrCode className="h-3.5 w-3.5" />
              Quick Mobile Check-In
            </Link>
            <Link
              to="/display"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#475569] hover:border-[#0F172A] hover:text-[#0F172A] transition-colors whitespace-nowrap"
            >
              <Monitor className="h-3.5 w-3.5" />
              Lobby TV Display
            </Link>
          </div>
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-4 text-sm font-medium text-[#BE123C]">
            {error}
          </div>
        )}

        {loading ? (
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-56 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white p-6"
              />
            ))}
          </div>
        ) : safeServices.length === 0 ? (
          <div className="mt-4 rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center">
            <p className="text-base font-semibold text-[#0F172A]">No active services right now</p>
            <p className="mt-1 text-sm text-[#64748B]">
              Administrators can activate campus desks from the Admin panel.
            </p>
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            {safeServices.map((service) => {
              const isFull = service.deskState === 'FULL';
              const isClosed = service.deskState === 'CLOSED';
              const isPaused = service.deskState === 'PAUSED';

              return (
                <article
                  key={service.id}
                  className={`flex flex-col justify-between rounded-2xl border p-6 transition-all ${
                    isFull
                      ? 'border-[#FECDD3] bg-[#FFF1F2]/40'
                      : isClosed
                      ? 'border-[#E2E8F0] bg-[#F8FAFC]'
                      : 'border-[#E2E8F0] bg-white shadow-xs hover:border-[#93C5FD] hover:shadow-sm'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-md bg-[#EFF6FF] px-2 py-0.5 font-mono text-xs font-bold tracking-wider text-[#2563EB]">
                            {service.codePrefix}
                          </span>
                          <StatusPill status={service.deskState} />
                          <span className="text-xs font-medium text-[#64748B]">
                            {isFull
                              ? `${service.activeCount}/${service.maxQueueCapacity} slots full`
                              : service.openCounters > 0
                              ? `${service.openCounters} counter${service.openCounters > 1 ? 's' : ''} live`
                              : isPaused
                              ? 'Temporarily paused'
                              : 'Reservation open'}
                          </span>
                        </div>
                        <h3 className="mt-2.5 text-xl font-bold tracking-tight text-[#0F172A]">
                          {service.name}
                        </h3>
                      </div>

                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-right shrink-0">
                        <p className="font-mono text-2xl font-bold tabular-nums text-[#0F172A]">
                          {service.activeCount}
                        </p>
                        <p className="text-[11px] font-medium text-[#64748B]">
                          {service.waitingCount} wait · {service.inServiceCount} active
                        </p>
                      </div>
                    </div>

                    <p className="mt-2.5 text-sm leading-relaxed text-[#475569]">
                      {service.description || 'General student administrative assistance.'}
                    </p>

                    {/* Operating Hours + Slot Availability */}
                    <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-[#F1F5F9] px-2.5 py-1 font-medium text-[#334155]">
                        <Clock className="h-3.5 w-3.5 text-[#64748B]" />
                        Hours: {service.openingHours}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#F1F5F9] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#334155] tabular-nums">
                        {service.availableSlots}/{service.maxQueueCapacity} slots free
                      </span>
                    </div>

                    {isFull && (
                      <div className="mt-3 flex items-start gap-2 rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-3 py-2 text-xs font-medium text-[#BE123C]">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#E11D48]" />
                        <span>
                          <strong>Temporarily closed — queue full ({service.activeCount}/{service.maxQueueCapacity}).</strong>{' '}
                          Automatically reopens as soon as a slot becomes free.
                        </span>
                      </div>
                    )}

                    {isClosed && (
                      <div className="mt-3 flex items-center gap-2 rounded-lg border border-[#C7D2FE] bg-[#EEF2FF] px-3 py-2 text-xs font-medium text-[#3730A3]">
                        <CalendarClock className="h-4 w-4 shrink-0 text-[#4F46E5]" />
                        <span>
                          Closed now · Next opens:{' '}
                          <strong className="font-semibold">{service.nextOpenLabel}</strong> — you
                          can reserve a token ahead.
                        </span>
                      </div>
                    )}

                    {isPaused && (
                      <div className="mt-3 flex items-center gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs font-medium text-[#B45309]">
                        <CalendarClock className="h-4 w-4 shrink-0 text-[#D97706]" />
                        <span>
                          Desk paused ·{' '}
                          <strong className="font-semibold">{service.nextOpenLabel}</strong>{' '}
                          (pre-queue open)
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-4">
                    <div className="flex flex-wrap items-center gap-3 text-xs text-[#64748B]">
                      <span className="inline-flex items-center gap-1.5 font-mono font-semibold tabular-nums text-[#0F172A]">
                        <Clock className="h-3.5 w-3.5 text-[#2563EB]" />
                        {isFull
                          ? 'Queue Full'
                          : isClosed
                          ? service.nextOpenLabel
                          : `${formatEta(service.estimatedWaitSec)} · Turn ${formatEstimatedTurnTime(
                              service.estimatedWaitSec,
                              nowMs
                            )}`}
                      </span>
                      <span aria-hidden="true" className="text-[#CBD5E1]">
                        ·
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                        <Users className="h-3.5 w-3.5 text-[#64748B]" />~
                        {Math.max(1, Math.round(service.rollingAvgSec / 60))}m / student
                      </span>
                    </div>

                    {isFull ? (
                      <span className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-[#FECDD3] bg-white px-4 py-2 text-xs font-semibold text-[#BE123C] opacity-80 whitespace-nowrap shrink-0">
                        Temporarily Closed
                      </span>
                    ) : isClosed ? (
                      <Link
                        to={`/join/${service.id}`}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#4F46E5] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#4338CA] transition-colors whitespace-nowrap shrink-0"
                      >
                        <BookmarkCheck className="h-3.5 w-3.5" />
                        Reserve Token
                      </Link>
                    ) : (
                      <Link
                        to={`/join/${service.id}`}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors whitespace-nowrap shrink-0 ${
                          isPaused
                            ? 'bg-[#D97706] hover:bg-[#B45309]'
                            : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
                        }`}
                      >
                        {isPaused ? 'Reserve Token' : 'Get Token'}
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </Layout>
  );
}
