import React, { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Clock,
  LogOut,
  Pencil,
  Plus,
  QrCode,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  CounterStatus,
  CounterWithDetails,
  ServiceWithStats,
} from '../../worker/lib/types';
import { api, type AdminAnalyticsResponse } from '../lib/api';
import { useQueueSocket } from '../lib/socket';
import { formatDurationShort, formatIstTimeShort } from '../lib/format';
import { Layout } from '../components/Layout';
import { StatusPill } from '../components/StatusPill';
import { StaffLoginCard } from '../components/StaffLoginCard';
import { QRPosterModal } from '../components/QRPosterModal';
import { useToast } from '../components/Toast';

export function AdminDashboard() {
  const { pushToast } = useToast();

  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);

  const [analytics, setAnalytics] = useState<AdminAnalyticsResponse | null>(null);
  const [services, setServices] = useState<ServiceWithStats[]>([]);
  const [counters, setCounters] = useState<CounterWithDetails[]>([]);
  const [activeTab, setActiveTab] = useState<'services' | 'counters' | 'audit'>('services');

  const [posterService, setPosterService] = useState<ServiceWithStats | null>(null);

  // Add/Edit Service state
  const [serviceModalOpen, setServiceModalOpen] = useState(false);
  const [editingService, setEditingService] = useState<ServiceWithStats | null>(null);
  const [svcName, setSvcName] = useState('');
  const [svcPrefix, setSvcPrefix] = useState('');
  const [svcDesc, setSvcDesc] = useState('');
  const [svcDefaultSec, setSvcDefaultSec] = useState(180);
  const [svcMaxCapacity, setSvcMaxCapacity] = useState(999);
  const [svcOpeningHours, setSvcOpeningHours] = useState('09:30 AM – 04:30 PM');
  const [svcNextOpenLabel, setSvcNextOpenLabel] = useState('Tomorrow 09:30 AM IST');
  const [svcSubmitting, setSvcSubmitting] = useState(false);

  // Add Counter state
  const [newCounterName, setNewCounterName] = useState('');
  const [newCounterServiceId, setNewCounterServiceId] = useState('');
  const [newCounterStatus, setNewCounterStatus] = useState<CounterStatus>('OPEN');
  const [counterSubmitting, setCounterSubmitting] = useState(false);

  // Reseed inline confirmation
  const [confirmReseed, setConfirmReseed] = useState(false);
  const [reseeding, setReseeding] = useState(false);

  useEffect(() => {
    api
      .getMe()
      .then(({ user: u }) => setUser(u))
      .catch(() => setUser(null))
      .finally(() => setAuthChecking(false));
  }, []);

  const isAdmin = user?.role === 'ADMIN';

  const fetchAllAdminData = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const [analyticsRes, servicesRes, countersRes] = await Promise.all([
        api.getAdminAnalytics(),
        api.getAdminServices(),
        api.getCounters(),
      ]);
      if (analyticsRes && analyticsRes.kpis) {
        setAnalytics(analyticsRes);
      }
      if (Array.isArray(servicesRes?.services)) {
        setServices(servicesRes.services);
        setNewCounterServiceId((prev) => prev || servicesRes.services[0]?.id || '');
      }
      if (Array.isArray(countersRes?.counters)) {
        setCounters(countersRes.counters);
      }
    } catch {
      // ignore transient poll failures
    }
  }, [isAdmin]);

  useEffect(() => {
    if (isAdmin) {
      fetchAllAdminData();
    }
  }, [isAdmin, fetchAllAdminData]);

  useQueueSocket({
    rooms: ['display:campus'],
    enabled: isAdmin,
    onMessage: (msg) => {
      if (msg.type === 'queue:slot_freed') {
        pushToast('Slot Free — Queue Reopened', msg.message, 'success');
        fetchAllAdminData();
      } else if (
        msg.type === 'queue:updated' ||
        msg.type === 'display:refresh' ||
        msg.type === 'token:called'
      ) {
        fetchAllAdminData();
      }
    },
    onPollFallback: fetchAllAdminData,
  });

  const openCreateService = () => {
    setEditingService(null);
    setSvcName('');
    setSvcPrefix('');
    setSvcDesc('');
    setSvcDefaultSec(180);
    setSvcMaxCapacity(999);
    setSvcOpeningHours('09:30 AM – 04:30 PM');
    setSvcNextOpenLabel('Tomorrow 09:30 AM IST');
    setServiceModalOpen(true);
  };

  const openEditService = (svc: ServiceWithStats) => {
    setEditingService(svc);
    setSvcName(svc.name);
    setSvcPrefix(svc.codePrefix);
    setSvcDesc(svc.description);
    setSvcDefaultSec(svc.defaultServiceSec);
    setSvcMaxCapacity(svc.maxQueueCapacity);
    setSvcOpeningHours(svc.openingHours);
    setSvcNextOpenLabel(svc.nextOpenLabel);
    setServiceModalOpen(true);
  };

  const handleSaveService = async (e: React.FormEvent) => {
    e.preventDefault();
    setSvcSubmitting(true);
    try {
      const clampedCapacity = Math.max(1, Math.min(999, Math.round(Number(svcMaxCapacity) || 999)));
      if (editingService) {
        const { services: updated } = await api.updateAdminService(editingService.id, {
          name: svcName.trim(),
          description: svcDesc.trim(),
          defaultServiceSec: Number(svcDefaultSec),
          maxQueueCapacity: clampedCapacity,
          openingHours: svcOpeningHours.trim(),
          nextOpenLabel: svcNextOpenLabel.trim(),
        });
        setServices(updated);
        pushToast('Service Updated', `${svcName} settings, hours & capacity saved.`, 'success');
      } else {
        const { services: updated } = await api.createAdminService({
          name: svcName.trim(),
          codePrefix: svcPrefix.trim().toUpperCase(),
          description: svcDesc.trim(),
          defaultServiceSec: Number(svcDefaultSec),
          maxQueueCapacity: clampedCapacity,
          openingHours: svcOpeningHours.trim(),
          nextOpenLabel: svcNextOpenLabel.trim(),
        });
        setServices(updated);
        pushToast('Service Created', `${svcName} (${svcPrefix.toUpperCase()}) is now live.`, 'success');
      }
      setServiceModalOpen(false);
      fetchAllAdminData();
    } catch (err) {
      pushToast(
        'Save Failed',
        err instanceof Error ? err.message : 'Unable to save service.',
        'error'
      );
    } finally {
      setSvcSubmitting(false);
    }
  };

  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);

  const handleChangeServiceDeskState = async (svc: ServiceWithStats, nextState: CounterStatus) => {
    setUpdatingStatusId(svc.id);
    try {
      const { services: updated } = await api.updateAdminService(svc.id, {
        deskState: nextState,
      });
      setServices(updated);
      const { counters: refreshedCounters } = await api.getCounters();
      setCounters(refreshedCounters);
      pushToast(
        `${svc.name} is now ${nextState}`,
        nextState === 'OPEN'
          ? 'Desk is open and accepting tokens on the Student Portal.'
          : nextState === 'PAUSED'
          ? 'Desk is paused — students see the resume time.'
          : 'Desk is closed — new tokens are disabled until reopened.',
        nextState === 'OPEN' ? 'success' : 'default'
      );
    } catch (err) {
      pushToast(
        'Status Update Failed',
        err instanceof Error ? err.message : 'Could not update desk status.',
        'error'
      );
    } finally {
      setUpdatingStatusId(null);
    }
  };

  const handleChangeCounterStatus = async (cnt: CounterWithDetails, nextStatus: CounterStatus) => {
    setUpdatingStatusId(cnt.id);
    try {
      await api.updateCounterStatus(cnt.id, nextStatus);
      await fetchAllAdminData();
      pushToast(
        `${cnt.name} set to ${nextStatus}`,
        `${cnt.serviceName} portal status updated automatically.`,
        nextStatus === 'OPEN' ? 'success' : 'default'
      );
    } catch (err) {
      pushToast(
        'Status Update Failed',
        err instanceof Error ? err.message : 'Could not update counter status.',
        'error'
      );
    } finally {
      setUpdatingStatusId(null);
    }
  };

  const handleToggleServiceActive = async (svc: ServiceWithStats) => {
    try {
      const { services: updated } = await api.updateAdminService(svc.id, {
        isActive: !svc.isActive,
      });
      setServices(updated);
      const { counters: refreshedCounters } = await api.getCounters();
      setCounters(refreshedCounters);
      pushToast(
        svc.isActive ? 'Service Hidden' : 'Service Shown',
        `${svc.name} is now ${svc.isActive ? 'hidden from' : 'visible on'} the student portal.`
      );
    } catch (err) {
      pushToast(
        'Update Failed',
        err instanceof Error ? err.message : 'Could not toggle service.',
        'error'
      );
    }
  };

  const handleCreateCounter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCounterName.trim() || !newCounterServiceId) return;
    setCounterSubmitting(true);
    try {
      const { counters: updated } = await api.createAdminCounter({
        name: newCounterName.trim(),
        serviceId: newCounterServiceId,
        status: newCounterStatus,
      });
      setCounters(updated);
      setNewCounterName('');
      pushToast('Counter Added', `${newCounterName.trim()} is ready for staff assignment.`, 'success');
    } catch (err) {
      pushToast(
        'Add Counter Failed',
        err instanceof Error ? err.message : 'Unable to add counter.',
        'error'
      );
    } finally {
      setCounterSubmitting(false);
    }
  };

  const handleDeleteCounter = async (counter: CounterWithDetails) => {
    try {
      const { counters: updated } = await api.deleteAdminCounter(counter.id);
      setCounters(updated);
      pushToast('Counter Removed', `${counter.name} has been deleted.`);
    } catch (err) {
      pushToast(
        'Cannot Delete Counter',
        err instanceof Error ? err.message : 'Counter could not be removed.',
        'error'
      );
    }
  };

  const handleReseed = async () => {
    setReseeding(true);
    try {
      await api.reseedDemo();
      setConfirmReseed(false);
      await fetchAllAdminData();
      pushToast(
        'Demo Data Reset',
        'Queues, counters, schedules, and today’s IST analytics have been re-seeded.',
        'success'
      );
    } catch (err) {
      pushToast(
        'Reseed Failed',
        err instanceof Error ? err.message : 'Unable to reset demo dataset.',
        'error'
      );
    } finally {
      setReseeding(false);
    }
  };

  const handleLogout = async () => {
    await api.logout();
    setUser(null);
    pushToast('Signed Out', 'You have signed out of the Admin Console.');
  };

  if (authChecking) {
    return (
      <Layout>
        <div className="mx-auto h-72 max-w-md animate-pulse rounded-2xl border border-[#E2E8F0] bg-white p-8" />
      </Layout>
    );
  }

  if (!isAdmin) {
    return (
      <Layout>
        {user && user.role === 'STAFF' && (
          <div className="mx-auto mb-5 flex max-w-md items-center justify-between rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-xs">
            <span className="text-[#0F172A]">
              Signed in as <strong>{user.email}</strong> (STAFF). Admin access required.
            </span>
            <button
              type="button"
              onClick={handleLogout}
              className="ml-3 whitespace-nowrap font-semibold text-[#2563EB] hover:underline"
            >
              Switch Account
            </button>
          </div>
        )}
        <StaffLoginCard
          title="Admin Operations Console"
          subtitle="Sign in with an Admin account to view analytics, configure desks & hours, and print QR posters."
          requiredRole="ADMIN"
          onSuccess={(u) => {
            setUser(u);
            pushToast(`Welcome, ${u.name}`, 'Admin analytics and management unlocked.', 'success');
          }}
        />
      </Layout>
    );
  }

  const kpis = analytics?.kpis;

  return (
    <Layout maxWidthClass="max-w-7xl">
      {/* Header */}
      <div className="no-print flex flex-col gap-4 border-b border-[#E2E8F0] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-xs font-semibold text-[#2563EB]">
            {analytics?.queueDate ?? ''} · IST Daily Operations
          </p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-[#0F172A] sm:text-4xl">
            Campus Operations & Analytics
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {confirmReseed ? (
            <div className="flex items-center gap-2 rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-3 py-1.5 text-xs">
              <span className="font-semibold text-[#9F1239]">Reset demo queues?</span>
              <button
                type="button"
                onClick={() => setConfirmReseed(false)}
                className="font-medium text-[#475569] hover:text-[#0F172A]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={reseeding}
                onClick={handleReseed}
                className="rounded-md bg-[#E11D48] px-2.5 py-1 font-semibold text-white hover:bg-[#BE123C]"
              >
                {reseeding ? 'Resetting...' : 'Confirm'}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmReseed(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Demo Data
            </button>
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

      {/* 4-Column KPI Strip */}
      <section className="no-print mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
          <p className="text-xs font-semibold text-[#64748B]">Served Today</p>
          <p className="mt-2 font-mono text-3xl font-bold tabular-nums text-[#059669]">
            {kpis?.servedToday ?? 0}
          </p>
          <p className="mt-1 text-xs tabular-nums text-[#64748B]">
            of {kpis?.totalIssuedToday ?? 0} issued today
          </p>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
          <p className="text-xs font-semibold text-[#64748B]">Currently Waiting</p>
          <p className="mt-2 font-mono text-3xl font-bold tabular-nums text-[#2563EB]">
            {kpis?.waitingNow ?? 0}
          </p>
          <p className="mt-1 text-xs tabular-nums text-[#64748B]">
            {kpis?.activeNow ?? 0} active across desks
          </p>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
          <p className="text-xs font-semibold text-[#64748B]">Avg Service Time</p>
          <p className="mt-2 font-mono text-3xl font-bold tabular-nums text-[#0F172A]">
            {formatDurationShort(kpis?.avgServiceSec ?? 0)}
          </p>
          <p className="mt-1 text-xs text-[#64748B]">Rolling EMA across counters</p>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
          <p className="text-xs font-semibold text-[#64748B]">No-Show Rate</p>
          <p className="mt-2 font-mono text-3xl font-bold tabular-nums text-[#D97706]">
            {(kpis?.noShowRatePct ?? 0).toFixed(1)}%
          </p>
          <p className="mt-1 text-xs text-[#64748B]">Skipped vs concluded tokens</p>
        </div>
      </section>

      {/* Recharts Analytics Row */}
      <section className="no-print mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Chart 1: Hourly Peak Traffic */}
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs">
          <div className="mb-4">
            <h2 className="text-base font-bold text-[#0F172A]">Hourly Peak Traffic (IST)</h2>
            <p className="text-xs text-[#64748B]">
              Tokens issued vs completed per hour across campus offices
            </p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics?.hourlyTraffic ?? []}
                margin={{ top: 8, right: 12, left: -18, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  axisLine={{ stroke: '#E2E8F0' }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#E2E8F0',
                    borderRadius: '10px',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="issued" name="Tokens Issued" fill="#0F172A" radius={[4, 4, 0, 0]} />
                <Bar dataKey="served" name="Served" fill="#2563EB" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 2: Service Volume & Avg Wait Comparison */}
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs">
          <div className="mb-4">
            <h2 className="text-base font-bold text-[#0F172A]">
              Service Volume & Avg Service Time
            </h2>
            <p className="text-xs text-[#64748B]">
              Completed volume alongside rolling average duration (minutes)
            </p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics?.serviceBreakdown ?? []}
                margin={{ top: 8, right: 12, left: -18, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="codePrefix"
                  tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  axisLine={{ stroke: '#E2E8F0' }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#E2E8F0',
                    borderRadius: '10px',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="served" name="Served Today" fill="#059669" radius={[4, 4, 0, 0]} />
                <Bar dataKey="waiting" name="Waiting Now" fill="#2563EB" radius={[4, 4, 0, 0]} />
                <Bar
                  dataKey="avgWaitMin"
                  name="Avg Duration (min)"
                  fill="#D97706"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Management Tabs */}
      <section className="no-print mt-8 rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs">
        <div className="flex flex-col gap-4 border-b border-[#E2E8F0] pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex w-fit items-center gap-1 rounded-xl bg-[#F1F5F9] p-1">
            <button
              type="button"
              onClick={() => setActiveTab('services')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'services'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Services & QR Posters ({services.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('counters')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'counters'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Counters ({counters.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('audit')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'audit'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Recent Audit Log
            </button>
          </div>

          {activeTab === 'services' && (
            <button
              type="button"
              onClick={openCreateService}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#1D4ED8] transition-colors whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Service Desk
            </button>
          )}
        </div>

        {/* TAB 1: SERVICES CRUD + QR POSTERS */}
        {activeTab === 'services' && (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-xs font-semibold text-[#64748B]">
                  <th className="py-3 pr-4">Service</th>
                  <th className="py-3 px-3">Prefix</th>
                  <th className="py-3 px-3">Schedule & Hours</th>
                  <th className="py-3 px-3 text-right">Active / Cap</th>
                  <th className="py-3 px-3 text-right">Avg Time</th>
                  <th className="py-3 px-3">Desk Status</th>
                  <th className="py-3 pl-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {services.map((svc) => (
                  <tr key={svc.id} className="hover:bg-[#F8FAFC]">
                    <td className="py-3.5 pr-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-[#0F172A]">{svc.name}</p>
                        <StatusPill status={svc.deskState} />
                        {!svc.isActive && (
                          <span className="rounded-md border border-[#CBD5E1] bg-[#F1F5F9] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#64748B]">
                            HIDDEN
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 max-w-sm truncate text-xs text-[#64748B]">
                        {svc.description || '—'}
                      </p>
                    </td>
                    <td className="py-3.5 px-3 font-mono font-bold text-[#2563EB]">
                      {svc.codePrefix}
                    </td>
                    <td className="py-3.5 px-3 text-xs">
                      <p className="inline-flex items-center gap-1 font-mono font-medium text-[#0F172A]">
                        <Clock className="h-3 w-3 text-[#64748B]" />
                        {svc.openingHours}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#64748B]">
                        Next: {svc.nextOpenLabel}
                      </p>
                    </td>
                    <td className="py-3.5 px-3 text-right">
                      <p
                        className={`font-mono text-sm font-bold tabular-nums ${
                          svc.isQueueFull ? 'text-[#E11D48]' : 'text-[#0F172A]'
                        }`}
                      >
                        {svc.activeCount} / {svc.maxQueueCapacity}
                      </p>
                      <p className="font-mono text-[10px] tabular-nums text-[#64748B]">
                        {svc.waitingCount} wait · {svc.inServiceCount} active
                      </p>
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#64748B]">
                      {formatDurationShort(svc.rollingAvgSec)}
                    </td>
                    <td className="py-3.5 px-3">
                      <div className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-[#F1F5F9] p-0.5">
                        {(['OPEN', 'PAUSED', 'CLOSED'] as CounterStatus[]).map((st) => {
                          const active = svc.deskState === st;
                          return (
                            <button
                              key={st}
                              type="button"
                              disabled={updatingStatusId === svc.id}
                              onClick={() => handleChangeServiceDeskState(svc, st)}
                              className={`rounded-md px-2 py-1 font-mono text-[10px] font-bold transition-colors whitespace-nowrap ${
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
                    </td>
                    <td className="py-3.5 pl-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleToggleServiceActive(svc)}
                          className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#475569] hover:border-[#0F172A] hover:text-[#0F172A] transition-colors whitespace-nowrap"
                        >
                          {svc.isActive ? 'Hide' : 'Show'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPosterService(svc)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:border-[#2563EB] hover:text-[#2563EB] transition-colors whitespace-nowrap"
                        >
                          <QrCode className="h-3.5 w-3.5 text-[#2563EB]" />
                          QR Poster
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditService(svc)}
                          aria-label={`Edit ${svc.name}`}
                          className="rounded-lg border border-[#E2E8F0] bg-white p-1.5 text-[#64748B] hover:border-[#0F172A] hover:text-[#0F172A]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB 2: COUNTERS CRUD */}
        {activeTab === 'counters' && (
          <div className="mt-5 space-y-6">
            <form
              onSubmit={handleCreateCounter}
              className="grid grid-cols-1 gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 sm:grid-cols-12 sm:items-end"
            >
              <div className="sm:col-span-4">
                <label className="block text-xs font-semibold text-[#0F172A]">Counter Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g., Counter 5"
                  value={newCounterName}
                  onChange={(e) => setNewCounterName(e.target.value)}
                  className="mt-1 block h-10 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="block text-xs font-semibold text-[#0F172A]">
                  Assigned Service
                </label>
                <select
                  value={newCounterServiceId}
                  onChange={(e) => setNewCounterServiceId(e.target.value)}
                  className="mt-1 block h-10 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                >
                  {services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.codePrefix})
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#0F172A]">Initial Status</label>
                <select
                  value={newCounterStatus}
                  onChange={(e) => setNewCounterStatus(e.target.value as CounterStatus)}
                  className="mt-1 block h-10 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                >
                  <option value="OPEN">OPEN</option>
                  <option value="PAUSED">PAUSED</option>
                  <option value="CLOSED">CLOSED</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={counterSubmitting}
                  className="flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#2563EB] px-4 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Counter
                </button>
              </div>
            </form>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-xs font-semibold text-[#64748B]">
                    <th className="py-3 pr-4">Counter</th>
                    <th className="py-3 px-3">Assigned Desk</th>
                    <th className="py-3 px-3">Operator</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3">Active Token</th>
                    <th className="py-3 pl-4 text-right">Remove</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {counters.map((cnt) => (
                    <tr key={cnt.id} className="hover:bg-[#F8FAFC]">
                      <td className="py-3.5 pr-4 font-semibold text-[#0F172A]">{cnt.name}</td>
                      <td className="py-3.5 px-3 text-[#475569]">
                        <div>
                          <span className="mr-1.5 font-mono text-xs font-bold text-[#2563EB]">
                            {cnt.serviceCodePrefix}
                          </span>
                          {cnt.serviceName}
                        </div>
                        <p className="mt-0.5 font-mono text-[10px] tabular-nums text-[#64748B]">
                          {cnt.activeCount}/{cnt.maxQueueCapacity} active ({cnt.waitingCount} wait)
                        </p>
                      </td>
                      <td className="py-3.5 px-3 text-xs text-[#64748B]">
                        {cnt.currentStaffName ?? 'Unassigned'}
                      </td>
                      <td className="py-3.5 px-3">
                        <div className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-[#F1F5F9] p-0.5">
                          {(['OPEN', 'PAUSED', 'CLOSED'] as CounterStatus[]).map((st) => {
                            const active = cnt.status === st;
                            return (
                              <button
                                key={st}
                                type="button"
                                disabled={updatingStatusId === cnt.id}
                                onClick={() => handleChangeCounterStatus(cnt, st)}
                                className={`rounded-md px-2 py-1 font-mono text-[10px] font-bold transition-colors whitespace-nowrap ${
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
                      </td>
                      <td className="py-3.5 px-3 font-mono text-xs font-bold tabular-nums text-[#0F172A]">
                        {cnt.currentToken ? cnt.currentToken.tokenCode : '—'}
                      </td>
                      <td className="py-3.5 pl-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeleteCounter(cnt)}
                          aria-label={`Delete ${cnt.name}`}
                          className="rounded-lg border border-[#E2E8F0] bg-white p-1.5 text-[#64748B] hover:border-[#E11D48] hover:text-[#E11D48] transition-colors"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 3: AUDIT LOG */}
        {activeTab === 'audit' && (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] font-semibold text-[#64748B]">
                  <th className="py-2.5 pr-4">Time (IST)</th>
                  <th className="py-2.5 px-3">Token</th>
                  <th className="py-2.5 px-3">Service</th>
                  <th className="py-2.5 px-3">Action</th>
                  <th className="py-2.5 pl-3">Actor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {(analytics?.recentEvents ?? []).map((ev) => (
                  <tr key={ev.id} className="hover:bg-[#F8FAFC]">
                    <td className="py-2.5 pr-4 font-mono tabular-nums text-[#64748B]">
                      {formatIstTimeShort(ev.createdAt)}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-bold tabular-nums text-[#0F172A]">
                      {ev.tokenCode}
                    </td>
                    <td className="py-2.5 px-3 text-[#0F172A]">{ev.serviceName}</td>
                    <td className="py-2.5 px-3 font-mono font-semibold text-[#2563EB]">
                      {ev.action}
                    </td>
                    <td className="py-2.5 pl-3 text-[#64748B]">{ev.actorName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Add / Edit Service Modal */}
      {serviceModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/60 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#0F172A]">
                {editingService ? `Edit ${editingService.name}` : 'Create Campus Service'}
              </h2>
              <button
                type="button"
                onClick={() => setServiceModalOpen(false)}
                className="rounded-lg p-1 text-[#64748B] hover:bg-[#F1F5F9]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveService} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#0F172A]">Service Name</label>
                <input
                  type="text"
                  required
                  value={svcName}
                  onChange={(e) => setSvcName(e.target.value)}
                  placeholder="e.g., Examination Cell"
                  className="mt-1 block h-10 w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 text-sm text-[#0F172A] focus:border-[#2563EB] focus:bg-white focus:outline-none"
                />
              </div>

              {!editingService && (
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A]">
                    Token Code Prefix (2–5 chars)
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={5}
                    value={svcPrefix}
                    onChange={(e) => setSvcPrefix(e.target.value.toUpperCase())}
                    placeholder="e.g., EXM"
                    className="mt-1 block h-10 w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono text-sm uppercase text-[#0F172A] focus:border-[#2563EB] focus:bg-white focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#0F172A]">Description</label>
                <textarea
                  rows={2}
                  value={svcDesc}
                  onChange={(e) => setSvcDesc(e.target.value)}
                  placeholder="Brief summary shown on student check-in cards"
                  className="mt-1 block w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] p-3 text-sm text-[#0F172A] focus:border-[#2563EB] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A]">
                    Operating Hours
                  </label>
                  <input
                    type="text"
                    required
                    value={svcOpeningHours}
                    onChange={(e) => setSvcOpeningHours(e.target.value)}
                    placeholder="09:30 AM – 04:30 PM"
                    className="mt-1 block h-10 w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 text-xs text-[#0F172A] focus:border-[#2563EB] focus:bg-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#0F172A]">
                    Next Opening / Resume
                  </label>
                  <input
                    type="text"
                    required
                    value={svcNextOpenLabel}
                    onChange={(e) => setSvcNextOpenLabel(e.target.value)}
                    placeholder="Tomorrow 09:30 AM IST"
                    className="mt-1 block h-10 w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 text-xs text-[#0F172A] focus:border-[#2563EB] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A]">
                    Avg Service Time (sec)
                  </label>
                  <input
                    type="number"
                    min={30}
                    max={1800}
                    required
                    value={svcDefaultSec}
                    onChange={(e) => setSvcDefaultSec(Number(e.target.value))}
                    className="mt-1 block h-10 w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono text-sm text-[#0F172A] focus:border-[#2563EB] focus:bg-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#0F172A]">
                    Max Queue Capacity (1–999)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={999}
                    required
                    value={svcMaxCapacity}
                    onChange={(e) => setSvcMaxCapacity(Number(e.target.value))}
                    className="mt-1 block h-10 w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono text-sm text-[#0F172A] focus:border-[#2563EB] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setServiceModalOpen(false)}
                  className="rounded-lg border border-[#E2E8F0] px-4 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={svcSubmitting}
                  className="rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-60"
                >
                  {svcSubmitting ? 'Saving...' : editingService ? 'Save Changes' : 'Create Service'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable QR Poster Modal */}
      <QRPosterModal service={posterService} onClose={() => setPosterService(null)} />
    </Layout>
  );
}
