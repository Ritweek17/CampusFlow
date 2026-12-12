import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, CalendarClock, Clock, Users } from 'lucide-react';
import type { ServiceWithStats } from '../../worker/lib/types';
import { api } from '../lib/api';
import { useQueueSocket } from '../lib/socket';
import { formatEstimatedTurnTime, formatEta } from '../lib/format';
import { unlockAudio } from '../lib/sound';
import { StatusPill } from '../components/StatusPill';
import { useToast } from '../components/Toast';
import { ACTIVE_TOKEN_STORAGE_KEY } from './Home';

/**
 * Mobile-first QR Scan Landing Hub (`/scan`).
 * Opened when a student scans the QR code on the Lobby TV Display Board.
 * Shows all campus desks with live queue counts, status badges, operating hours,
 * and closed-desk next-opening schedules, letting students check in on one screen.
 */
export function ScanHub() {
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [services, setServices] = useState<ServiceWithStats[]>([]);
  const [selectedServiceId, setSelectedServiceId] = useState<string>('');
  const [studentIdentifier, setStudentIdentifier] = useState('');
  const [studentName, setStudentName] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15000);
    return () => window.clearInterval(id);
  }, []);

  const fetchServices = useCallback(async () => {
    try {
      const { services: list } = await api.getServices();
      setServices(list);
      setSelectedServiceId((prev) => {
        if (prev && list.some((s) => s.id === prev)) return prev;
        const firstOpen = list.find((s) => s.deskState === 'OPEN');
        const firstAvailable = list.find((s) => s.deskState !== 'CLOSED');
        return firstOpen?.id ?? firstAvailable?.id ?? list[0]?.id ?? '';
      });
    } catch {
      setError('Unable to load live campus queues. Please retry.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchServices();
  }, [fetchServices]);

  const socketState = useQueueSocket({
    rooms: ['display:campus'],
    onMessage: (msg) => {
      if (msg.type === 'queue:updated' || msg.type === 'display:refresh' || msg.type === 'token:called') {
        fetchServices();
      }
    },
    onPollFallback: fetchServices,
  });

  const selectedService = services.find((s) => s.id === selectedServiceId) ?? null;
  const openAlternative = services.find((s) => s.deskState === 'OPEN') ?? null;

  const handleQuickJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedServiceId || selectedService?.deskState === 'CLOSED') return;
    unlockAudio();
    setError(null);
    setSubmitting(true);
    try {
      const { token, alreadyActive } = await api.joinQueue({
        serviceId: selectedServiceId,
        studentIdentifier: studentIdentifier.trim(),
        studentName: studentName.trim() || undefined,
      });

      window.localStorage.setItem(ACTIVE_TOKEN_STORAGE_KEY, token.id);
      pushToast(
        alreadyActive ? `Restored ${token.tokenCode}` : `Token ${token.tokenCode} Issued`,
        `Queued live for ${token.serviceName}.`,
        alreadyActive ? 'warning' : 'success'
      );
      navigate(`/join/${token.serviceId}?token=${encodeURIComponent(token.id)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to join queue.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] px-4 py-6 sm:px-6 sm:py-10">
      <div className="mx-auto w-full max-w-lg">
        {/* Compact Header */}
        <div className="flex items-center justify-between gap-4 border-b border-[#E2E8F0] pb-4">
          <Link to="/" className="text-xl font-bold tracking-tight text-[#0F172A]">
            Campus<span className="text-[#2563EB]">Flow</span>
          </Link>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-white px-2.5 py-1 font-mono text-[11px] font-semibold text-[#475569]">
            <span
              className={`h-2 w-2 rounded-full ${
                socketState === 'connected' ? 'bg-[#059669]' : 'bg-[#D97706]'
              }`}
              aria-hidden="true"
            />
            {socketState === 'connected' ? 'Live Sync' : 'Syncing'}
          </span>
        </div>

        <div className="mt-5">
          <h1 className="text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl">
            Select a Campus Queue
          </h1>
          <p className="mt-1 text-sm text-[#475569]">
            Tap an open desk below and enter your Roll Number or Phone to get your digital token
            instantly.
          </p>
        </div>

        {/* Live Desks List */}
        <div className="mt-5 space-y-2.5">
          {loading ? (
            [1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-24 animate-pulse rounded-xl border border-[#E2E8F0] bg-white"
              />
            ))
          ) : (
            services.map((svc) => {
              const selected = svc.id === selectedServiceId;
              const isClosed = svc.deskState === 'CLOSED';
              const isPaused = svc.deskState === 'PAUSED';

              return (
                <button
                  key={svc.id}
                  type="button"
                  onClick={() => {
                    setSelectedServiceId(svc.id);
                    setError(null);
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl border p-4 text-left transition-all ${
                    selected
                      ? isClosed
                        ? 'border-[#E11D48] bg-[#FFF1F2]/60 ring-1 ring-[#E11D48]'
                        : 'border-[#2563EB] bg-white ring-2 ring-[#2563EB]/20 shadow-xs'
                      : isClosed
                      ? 'border-[#E2E8F0] bg-[#F1F5F9]/70 opacity-85 hover:opacity-100'
                      : 'border-[#E2E8F0] bg-white hover:border-[#93C5FD]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-[#EFF6FF] px-1.5 py-0.5 font-mono text-xs font-bold text-[#2563EB]">
                        {svc.codePrefix}
                      </span>
                      <StatusPill status={svc.deskState} />
                    </div>
                    <p className="mt-1.5 text-base font-bold text-[#0F172A] truncate">
                      {svc.name}
                    </p>
                    <p className="mt-0.5 text-[11px] font-medium text-[#64748B] truncate">
                      {isClosed
                        ? `Opens: ${svc.nextOpenLabel}`
                        : isPaused
                        ? `${svc.nextOpenLabel} · Hours ${svc.openingHours}`
                        : `Hours: ${svc.openingHours}`}
                    </p>
                  </div>

                  <div className="text-right shrink-0">
                    <p className="inline-flex items-center gap-1 font-mono text-sm font-bold tabular-nums text-[#0F172A]">
                      <Users className="h-3.5 w-3.5 text-[#64748B]" />
                      {svc.waitingCount}
                    </p>
                    <p className="mt-0.5 block font-mono text-[11px] font-semibold tabular-nums text-[#2563EB]">
                      <Clock className="mr-1 inline h-3 w-3" />
                      {isClosed
                        ? 'Closed'
                        : `Turn ${formatEstimatedTurnTime(svc.estimatedWaitSec, nowMs)}`}
                    </p>
                    {!isClosed && (
                      <p className="font-mono text-[10px] tabular-nums text-[#64748B]">
                        {formatEta(svc.estimatedWaitSec)}
                      </p>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Selected Desk Action Area */}
        {selectedService && selectedService.deskState === 'CLOSED' ? (
          <div className="mt-5 rounded-2xl border border-[#FECDD3] bg-white p-5 shadow-xs">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FFF1F2] text-[#E11D48]">
                <CalendarClock className="h-5 w-5" />
              </div>
              <div>
                <p className="font-mono text-xs font-bold uppercase tracking-wider text-[#E11D48]">
                  Desk Currently Closed
                </p>
                <h2 className="mt-1 text-lg font-bold text-[#0F172A]">
                  {selectedService.name} is not accepting tokens right now
                </h2>
                <div className="mt-3 space-y-1.5 rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-3 text-xs text-[#9F1239]">
                  <p>
                    <span className="font-semibold">Next Opening:</span>{' '}
                    {selectedService.nextOpenLabel}
                  </p>
                  <p>
                    <span className="font-semibold">Regular Hours:</span>{' '}
                    {selectedService.openingHours}
                  </p>
                </div>
              </div>
            </div>

            {openAlternative && (
              <button
                type="button"
                onClick={() => setSelectedServiceId(openAlternative.id)}
                className="mt-4 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1D4ED8] transition-colors"
              >
                Switch to Open Desk ({openAlternative.name})
                <ArrowRight className="h-4 w-4" />
              </button>
            )}
          </div>
        ) : selectedService ? (
          <form
            onSubmit={handleQuickJoin}
            className="mt-5 space-y-4 rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
              <div>
                <span className="text-xs font-semibold text-[#64748B]">Joining Queue</span>
                <p className="font-mono text-xs font-bold text-[#2563EB]">
                  {selectedService.codePrefix} · {selectedService.name}
                </p>
              </div>
              <div className="text-right">
                <p className="font-mono text-xs font-bold tabular-nums text-[#0F172A]">
                  Turn {formatEstimatedTurnTime(selectedService.estimatedWaitSec, nowMs)}
                </p>
                <p className="font-mono text-[10px] tabular-nums text-[#64748B]">
                  Est. {formatEta(selectedService.estimatedWaitSec)}
                </p>
              </div>
            </div>

            {selectedService.deskState === 'PAUSED' && (
              <div className="flex items-start gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#B45309]">
                <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
                <span>
                  Counter is temporarily paused (<strong>{selectedService.nextOpenLabel}</strong>).
                  You can reserve your token now and you’ll be called as soon as service resumes.
                </span>
              </div>
            )}

            <div>
              <label htmlFor="scan-roll" className="block text-xs font-semibold text-[#0F172A]">
                Roll Number or Phone Number <span className="text-[#E11D48]">*</span>
              </label>
              <input
                id="scan-roll"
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
              <label htmlFor="scan-name" className="block text-xs font-semibold text-[#0F172A]">
                Student Name <span className="font-normal text-[#64748B]">(Optional)</span>
              </label>
              <input
                id="scan-name"
                type="text"
                maxLength={80}
                placeholder="e.g., Rohan Sharma"
                value={studentName}
                onChange={(e) => setStudentName(e.target.value)}
                className="mt-1.5 block min-h-[48px] w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
              />
            </div>

            {error && (
              <div className="rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-3.5 py-2.5 text-xs font-medium text-[#BE123C]">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-5 py-3 text-sm font-semibold text-white shadow-xs hover:bg-[#1D4ED8] disabled:opacity-60 transition-colors"
            >
              {submitting ? 'Adding to Queue...' : `Get ${selectedService.codePrefix} Token Now`}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        ) : null}
      </div>
    </div>
  );
}
