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
  Download,
  FileCheck2,
  GitBranch,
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

  const [serviceModalOpen, setServiceModalOpen] = useState(false);
  const [editingService, setEditingService] = useState<ServiceWithStats | null>(null);
  const [svcName, setSvcName] = useState('');
  const [svcPrefix, setSvcPrefix] = useState('');
  const [svcDesc, setSvcDesc] = useState('');
  const [svcDefaultSec, setSvcDefaultSec] = useState(180);
  const [svcMaxCapacity, setSvcMaxCapacity] = useState(999);
  const [svcOpeningHours, setSvcOpeningHours] = useState('09:30 AM – 04:30 PM');
  const [svcNextOpenLabel, setSvcNextOpenLabel] = useState('Tomorrow 09:30 AM IST');
  const [svcNextServiceId, setSvcNextServiceId] = useState('');
  const [svcSubmitting, setSvcSubmitting] = useState(false);

  const [newCounterName, setNewCounterName] = useState('');
  const [newCounterServiceId, setNewCounterServiceId] = useState('');
  const [newCounterStatus, setNewCounterStatus] = useState<CounterStatus>('OPEN');
  const [counterSubmitting, setCounterSubmitting] = useState(false);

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
        setNewCounterServiceId((prev) =>
          servicesRes.services.some((s) => s.id === prev)
            ? prev
            : servicesRes.services[0]?.id || ''
        );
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
    pollOnly: Boolean(user?.demo),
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
    setSvcNextServiceId('');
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
    setSvcNextServiceId(svc.nextServiceId ?? '');
    setServiceModalOpen(true);
  };

  const handleSaveService = async (e: React.FormEvent) => {
    e.preventDefault();
    setSvcSubmitting(true);
    try {
      const clampedCapacity = Math.max(1, Math.min(999, Math.round(Number(svcMaxCapacity) || 999)));
      if (editingService) {
        const { services: updated, counters: updatedCounters } = await api.updateAdminService(
          editingService.id,
          {
            name: svcName.trim(),
            description: svcDesc.trim(),
            defaultServiceSec: Number(svcDefaultSec),
            maxQueueCapacity: clampedCapacity,
            openingHours: svcOpeningHours.trim(),
            nextOpenLabel: svcNextOpenLabel.trim(),
            nextServiceId: svcNextServiceId || null,
          }
        );
        setServices(updated);
        if (updatedCounters) setCounters(updatedCounters);
        pushToast('Service Updated', `${svcName} settings, hours & capacity saved.`, 'success');
      } else {
        const { services: updated, counters: updatedCounters } = await api.createAdminService({
          name: svcName.trim(),
          codePrefix: svcPrefix.trim().toUpperCase(),
          description: svcDesc.trim(),
          defaultServiceSec: Number(svcDefaultSec),
          maxQueueCapacity: clampedCapacity,
          openingHours: svcOpeningHours.trim(),
          nextOpenLabel: svcNextOpenLabel.trim(),
          nextServiceId: svcNextServiceId || null,
        });
        setServices(updated);
        if (updatedCounters) setCounters(updatedCounters);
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
      const { services: updated, counters: updatedCounters } = await api.updateAdminService(svc.id, {
        deskState: nextState,
      });
      setServices(updated);
      if (updatedCounters) {
        setCounters(updatedCounters);
      } else {
        const { counters: refreshedCounters } = await api.getCounters();
        setCounters(refreshedCounters);
      }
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
      const { services: updated, counters: updatedCounters } = await api.updateAdminService(svc.id, {
        isActive: !svc.isActive,
      });
      setServices(updated);
      if (updatedCounters) {
        setCounters(updatedCounters);
      } else {
        const { counters: refreshedCounters } = await api.getCounters();
        setCounters(refreshedCounters);
      }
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
      const { counters: updated, services: updatedServices } = await api.createAdminCounter({
        name: newCounterName.trim(),
        serviceId: newCounterServiceId,
        status: newCounterStatus,
      });
      setCounters(updated);
      if (updatedServices) setServices(updatedServices);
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
      const { counters: updated, services: updatedServices } = await api.deleteAdminCounter(
        counter.id
      );
      setCounters(updated);
      if (updatedServices) setServices(updatedServices);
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

  const handleDownloadAuditCsv = () => {
    const events = analytics?.recentEvents ?? [];
    if (events.length === 0) {
      pushToast('Nothing to Export', 'No recent audit events are available yet.', 'warning');
      return;
    }

    const csvCell = (val: unknown) => {
      const str = String(val ?? '');
      const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
      return `"${safe.replace(/"/g, '""')}"`;
    };

    const headers = ['Time (IST)', 'Timestamp (ISO)', 'Token Code', 'Service', 'Action', 'Actor'];
    const rows = events.map((ev) => [
      csvCell(formatIstTimeShort(ev.createdAt)),
      csvCell(ev.createdAt),
      csvCell(ev.tokenCode),
      csvCell(ev.serviceName),
      csvCell(ev.action),
      csvCell(ev.actorName),
    ]);
    const csvContent = [headers.map(csvCell).join(','), ...rows.map((r) => r.join(','))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `campusflow-audit-${analytics?.queueDate || 'today'}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    pushToast('CSV Downloaded', `Exported ${events.length} audit events.`, 'success');
  };

  if (authChecking) {
    return (
      <Layout>
        <div className="mx-auto h-72 max-w-md animate-pulse rounded-3xl border border-[#E8E8E3] bg-white p-8" />
      </Layout>
    );
  }

  if (!isAdmin) {
    return (
      <Layout>
        {user && user.role === 'STAFF' && (
          <div className="mx-auto mb-5 flex max-w-md items-center justify-between rounded-2xl bg-[#FAF4E8] px-4 py-3 text-xs">
            <span className="text-[#141413]">
              Signed in as <strong>{user.email}</strong> (STAFF). Admin access required.
            </span>
            <button
              type="button"
              onClick={handleLogout}
              className="ml-3 whitespace-nowrap font-medium text-[#2C5F4F] hover:underline"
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
      <div className="no-print flex flex-col gap-4 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-xs font-medium text-[#2C5F4F]">
            {analytics?.queueDate ?? ''} · IST Daily Operations
          </p>
          <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight text-[#141413] sm:text-4xl">
            Campus Operations & Analytics
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {confirmReseed ? (
            <div className="flex items-center gap-2 rounded-full bg-[#FDF2F2] px-3.5 py-1.5 text-xs">
              <span className="font-medium text-[#9E2B2B]">Reset demo queues?</span>
              <button
                type="button"
                onClick={() => setConfirmReseed(false)}
                className="font-medium text-[#6E6E68] hover:text-[#141413]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={reseeding}
                onClick={handleReseed}
                className="rounded-full bg-[#B83737] px-3 py-1 font-medium text-white hover:bg-[#9E2B2B]"
              >
                {reseeding ? 'Resetting...' : 'Confirm'}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmReseed(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E8E8E3] bg-white px-4 py-2 text-xs font-medium text-[#141413] hover:bg-[#F2F2EE] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Demo Data
            </button>
          )}

          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E8E8E3] bg-white px-4 py-2 text-xs font-medium text-[#141413] hover:bg-[#F2F2EE] transition-colors whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </div>

      {/* Serene 5-Column Hairline KPI Strip */}
      <section className="cf-card no-print mt-1 grid grid-cols-2 divide-y divide-[#EFEFEA] rounded-2xl sm:divide-y-0 sm:divide-x lg:grid-cols-5">
        <div className="p-5">
          <p className="text-xs font-medium text-[#6E6E68]">Served Today</p>
          <p className="mt-2 font-display text-3xl font-semibold tabular-nums text-[#141413]">
            {kpis?.servedToday ?? 0}
          </p>
          <p className="mt-1 text-xs tabular-nums text-[#9A9A92]">
            of {kpis?.totalIssuedToday ?? 0} issued today
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-[#2C5F4F]">Currently Waiting</p>
          <p className="mt-2 font-display text-3xl font-semibold tabular-nums text-[#2C5F4F]">
            {kpis?.waitingNow ?? 0}
          </p>
          <p className="mt-1 text-xs tabular-nums text-[#6E6E68]">
            {kpis?.activeNow ?? 0} active across desks
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-[#6E6E68]">Avg Service Time</p>
          <p className="mt-2 font-display text-3xl font-semibold tabular-nums text-[#141413]">
            {formatDurationShort(kpis?.avgServiceSec ?? 0)}
          </p>
          <p className="mt-1 text-xs text-[#9A9A92]">Rolling EMA across counters</p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-[#6E6E68]">No-Show Rate</p>
          <p className="mt-2 font-display text-3xl font-semibold tabular-nums text-[#141413]">
            {(kpis?.noShowRatePct ?? 0).toFixed(1)}%
          </p>
          <p className="mt-1 text-xs text-[#9A9A92]">Skipped vs concluded tokens</p>
        </div>

        <div className="col-span-2 bg-[#EDF3F0]/45 p-5 lg:col-span-1">
          <p className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2C5F4F]">
            <FileCheck2 className="h-3.5 w-3.5" />
            Zero-Queue Impact
          </p>
          <p className="mt-2 font-display text-3xl font-semibold tabular-nums text-[#141413]">
            {analytics?.zeroQueueImpact?.hoursSaved ?? 0}h
            <span className="ml-1.5 font-mono text-sm font-medium text-[#2C5F4F]">
              ({analytics?.zeroQueueImpact?.signedCertificates ?? 0} docs)
            </span>
          </p>
          <p className="mt-1 text-xs text-[#6E6E68]">
            Counter wait eliminated via digital certs
          </p>
        </div>
      </section>

      {/* Recharts Analytics Row (Architectural Charcoal, Deep Sage, Mist Sage) */}
      <section className="no-print mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="cf-card rounded-3xl p-6">
          <div className="mb-4">
            <h2 className="font-display text-lg font-semibold text-[#141413]">
              Hourly Peak Traffic (IST)
            </h2>
            <p className="text-xs text-[#6E6E68]">
              Tokens issued vs completed per hour across campus offices
            </p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics?.hourlyTraffic ?? []}
                margin={{ top: 8, right: 12, left: -18, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#EFEFEA" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#6E6E68', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  axisLine={{ stroke: '#E8E8E3' }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: '#6E6E68', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#141413',
                    borderColor: '#141413',
                    color: '#FFFFFF',
                    borderRadius: '14px',
                    fontSize: '12px',
                  }}
                  itemStyle={{ color: '#FFFFFF' }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar
                  dataKey="issued"
                  name="Tokens Issued"
                  fill="#141413"
                  radius={[6, 6, 6, 6]}
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="served"
                  name="Served"
                  fill="#2C5F4F"
                  radius={[6, 6, 6, 6]}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="cf-card rounded-3xl p-6">
          <div className="mb-4">
            <h2 className="font-display text-lg font-semibold text-[#141413]">
              Service Volume & Avg Service Time
            </h2>
            <p className="text-xs text-[#6E6E68]">
              Completed volume alongside rolling average duration (minutes)
            </p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics?.serviceBreakdown ?? []}
                margin={{ top: 8, right: 12, left: -18, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#EFEFEA" vertical={false} />
                <XAxis
                  dataKey="codePrefix"
                  tick={{ fill: '#6E6E68', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  axisLine={{ stroke: '#E8E8E3' }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: '#6E6E68', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#141413',
                    borderColor: '#141413',
                    color: '#FFFFFF',
                    borderRadius: '14px',
                    fontSize: '12px',
                  }}
                  itemStyle={{ color: '#FFFFFF' }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar
                  dataKey="served"
                  name="Served Today"
                  fill="#141413"
                  radius={[6, 6, 6, 6]}
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="waiting"
                  name="Waiting Now"
                  fill="#2C5F4F"
                  radius={[6, 6, 6, 6]}
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="avgWaitMin"
                  name="Avg Duration (min)"
                  fill="#B7CBC3"
                  radius={[6, 6, 6, 6]}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Management Tabs */}
      <section className="cf-card no-print mt-6 rounded-3xl p-6">
        <div className="flex flex-col gap-4 border-b border-[#EFEFEA] pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex w-fit items-center gap-1 rounded-full bg-[#F2F2EE] p-1">
            <button
              type="button"
              onClick={() => setActiveTab('services')}
              className={`rounded-full px-4 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTab === 'services'
                  ? 'bg-[#141413] text-white'
                  : 'text-[#6E6E68] hover:text-[#141413]'
              }`}
            >
              Services & QR Posters ({services.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('counters')}
              className={`rounded-full px-4 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTab === 'counters'
                  ? 'bg-[#141413] text-white'
                  : 'text-[#6E6E68] hover:text-[#141413]'
              }`}
            >
              Counters ({counters.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('audit')}
              className={`rounded-full px-4 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTab === 'audit'
                  ? 'bg-[#141413] text-white'
                  : 'text-[#6E6E68] hover:text-[#141413]'
              }`}
            >
              Recent Audit Log
            </button>
          </div>

          {activeTab === 'services' && (
            <button
              type="button"
              onClick={openCreateService}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#2C5F4F] px-4 py-2 text-xs font-medium text-white hover:bg-[#224B3E] transition-colors whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Service Desk
            </button>
          )}
          {activeTab === 'audit' && (
            <button
              type="button"
              onClick={handleDownloadAuditCsv}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E8E8E3] bg-white px-4 py-2 text-xs font-medium text-[#141413] hover:bg-[#EDF3F0] hover:text-[#2C5F4F] transition-colors whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Download CSV
            </button>
          )}
        </div>

        {/* TAB 1: SERVICES CRUD + QR POSTERS */}
        {activeTab === 'services' && (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#EFEFEA] text-xs font-medium text-[#6E6E68]">
                  <th className="py-3 pr-4">Service</th>
                  <th className="py-3 px-3">Prefix</th>
                  <th className="py-3 px-3">Schedule & Hours</th>
                  <th className="py-3 px-3 text-right">Active / Cap</th>
                  <th className="py-3 px-3 text-right">Avg Time</th>
                  <th className="py-3 px-3">Desk Status</th>
                  <th className="py-3 pl-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEFEA]">
                {services.map((svc) => (
                  <tr key={svc.id} className="hover:bg-[#F8F8F6]">
                    <td className="py-3.5 pr-4">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <p className="font-semibold text-[#141413]">{svc.name}</p>
                        <StatusPill status={svc.deskState} />
                        {svc.nextServiceCodePrefix && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#EDF3F0] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#2C5F4F]">
                            <GitBranch className="h-3 w-3" />
                            Next: {svc.nextServiceCodePrefix}
                          </span>
                        )}
                        {!svc.isActive && (
                          <span className="font-mono text-[10px] font-medium text-[#9A9A92]">
                            HIDDEN
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 max-w-sm truncate text-xs text-[#6E6E68]">
                        {svc.description || '—'}
                      </p>
                    </td>
                    <td className="py-3.5 px-3 font-mono font-semibold text-[#2C5F4F]">
                      {svc.codePrefix}
                    </td>
                    <td className="py-3.5 px-3 text-xs">
                      <p className="inline-flex items-center gap-1 font-mono font-medium text-[#141413]">
                        <Clock className="h-3 w-3 text-[#6E6E68]" />
                        {svc.openingHours}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#6E6E68]">Next: {svc.nextOpenLabel}</p>
                    </td>
                    <td className="py-3.5 px-3 text-right">
                      <p
                        className={`font-mono text-sm font-semibold tabular-nums ${
                          svc.isQueueFull ? 'text-[#B83737]' : 'text-[#141413]'
                        }`}
                      >
                        {svc.maxQueueCapacity >= 999
                          ? `${svc.activeCount} active`
                          : `${svc.activeCount} / ${svc.maxQueueCapacity}`}
                      </p>
                      <p className="font-mono text-[10px] tabular-nums text-[#6E6E68]">
                        {svc.waitingCount} wait · {svc.inServiceCount} active
                      </p>
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#6E6E68]">
                      {formatDurationShort(svc.rollingAvgSec)}
                    </td>
                    <td className="py-3.5 px-3">
                      <div className="inline-flex items-center gap-1 rounded-full bg-[#F2F2EE] p-0.5">
                        {(['OPEN', 'PAUSED', 'CLOSED'] as CounterStatus[]).map((st) => {
                          const active = svc.deskState === st;
                          return (
                            <button
                              key={st}
                              type="button"
                              disabled={updatingStatusId === svc.id}
                              onClick={() => handleChangeServiceDeskState(svc, st)}
                              className={`rounded-full px-2.5 py-1 font-mono text-[10px] font-medium transition-colors whitespace-nowrap ${
                                active
                                  ? st === 'OPEN'
                                    ? 'bg-[#2C5F4F] text-white'
                                    : st === 'PAUSED'
                                    ? 'bg-[#A66E1B] text-white'
                                    : 'bg-[#B83737] text-white'
                                  : 'text-[#6E6E68] hover:text-[#141413]'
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
                          className="rounded-full border border-[#E8E8E3] bg-white px-3 py-1.5 text-[11px] font-medium text-[#6E6E68] hover:border-[#141413] hover:text-[#141413] transition-colors whitespace-nowrap"
                        >
                          {svc.isActive ? 'Hide' : 'Show'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPosterService(svc)}
                          className="inline-flex items-center gap-1.5 rounded-full bg-[#EDF3F0] px-3 py-1.5 text-xs font-medium text-[#2C5F4F] hover:bg-[#DCEAE4] transition-colors whitespace-nowrap"
                        >
                          <QrCode className="h-3.5 w-3.5" />
                          QR Poster
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditService(svc)}
                          aria-label={`Edit ${svc.name}`}
                          className="rounded-full border border-[#E8E8E3] bg-white p-1.5 text-[#6E6E68] hover:border-[#141413] hover:text-[#141413]"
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
              className="grid grid-cols-1 gap-3 rounded-2xl border border-[#EFEFEA] bg-[#F8F8F6] p-4 sm:grid-cols-12 sm:items-end"
            >
              <div className="sm:col-span-4">
                <label className="block text-xs font-medium text-[#141413]">Counter Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g., Counter 5"
                  value={newCounterName}
                  onChange={(e) => setNewCounterName(e.target.value)}
                  className="mt-1 block h-10 w-full rounded-xl border border-[#E8E8E3] bg-white px-3 text-sm text-[#141413] focus:border-[#2C5F4F] focus:outline-none"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="block text-xs font-medium text-[#141413]">
                  Assigned Service
                </label>
                <select
                  value={newCounterServiceId}
                  onChange={(e) => setNewCounterServiceId(e.target.value)}
                  className="mt-1 block h-10 w-full rounded-xl border border-[#E8E8E3] bg-white px-3 text-sm text-[#141413] focus:border-[#2C5F4F] focus:outline-none"
                >
                  {services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.codePrefix})
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#141413]">Initial Status</label>
                <select
                  value={newCounterStatus}
                  onChange={(e) => setNewCounterStatus(e.target.value as CounterStatus)}
                  className="mt-1 block h-10 w-full rounded-xl border border-[#E8E8E3] bg-white px-3 text-sm text-[#141413] focus:border-[#2C5F4F] focus:outline-none"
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
                  className="flex h-10 w-full items-center justify-center gap-1.5 rounded-full bg-[#141413] px-4 text-xs font-medium text-white hover:bg-[#2C5F4F] disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Counter
                </button>
              </div>
            </form>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#EFEFEA] text-xs font-medium text-[#6E6E68]">
                    <th className="py-3 pr-4">Counter</th>
                    <th className="py-3 px-3">Assigned Desk</th>
                    <th className="py-3 px-3">Operator</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3">Active Token</th>
                    <th className="py-3 pl-4 text-right">Remove</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEFEA]">
                  {counters.map((cnt) => (
                    <tr key={cnt.id} className="hover:bg-[#F8F8F6]">
                      <td className="py-3.5 pr-4 font-semibold text-[#141413]">{cnt.name}</td>
                      <td className="py-3.5 px-3 text-[#6E6E68]">
                        <div>
                          <span className="mr-1.5 font-mono text-xs font-semibold text-[#2C5F4F]">
                            {cnt.serviceCodePrefix}
                          </span>
                          {cnt.serviceName}
                        </div>
                        <p className="mt-0.5 font-mono text-[10px] tabular-nums text-[#6E6E68]">
                          {cnt.maxQueueCapacity >= 999
                            ? `${cnt.activeCount} active (${cnt.waitingCount} wait)`
                            : `${cnt.activeCount}/${cnt.maxQueueCapacity} active (${cnt.waitingCount} wait)`}
                        </p>
                      </td>
                      <td className="py-3.5 px-3 text-xs text-[#6E6E68]">
                        {cnt.currentStaffName ?? 'Unassigned'}
                      </td>
                      <td className="py-3.5 px-3">
                        <div className="inline-flex items-center gap-1 rounded-full bg-[#F2F2EE] p-0.5">
                          {(['OPEN', 'PAUSED', 'CLOSED'] as CounterStatus[]).map((st) => {
                            const active = cnt.status === st;
                            return (
                              <button
                                key={st}
                                type="button"
                                disabled={updatingStatusId === cnt.id}
                                onClick={() => handleChangeCounterStatus(cnt, st)}
                                className={`rounded-full px-2.5 py-1 font-mono text-[10px] font-medium transition-colors whitespace-nowrap ${
                                  active
                                    ? st === 'OPEN'
                                      ? 'bg-[#2C5F4F] text-white'
                                      : st === 'PAUSED'
                                      ? 'bg-[#A66E1B] text-white'
                                      : 'bg-[#B83737] text-white'
                                    : 'text-[#6E6E68] hover:text-[#141413]'
                                }`}
                              >
                                {st}
                              </button>
                            );
                          })}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 font-mono text-xs font-semibold tabular-nums text-[#141413]">
                        {cnt.currentToken ? cnt.currentToken.tokenCode : '—'}
                      </td>
                      <td className="py-3.5 pl-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeleteCounter(cnt)}
                          aria-label={`Delete ${cnt.name}`}
                          className="rounded-full border border-[#E8E8E3] bg-white p-1.5 text-[#6E6E68] hover:border-[#B83737] hover:text-[#B83737] transition-colors"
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
                <tr className="border-b border-[#EFEFEA] font-medium text-[#6E6E68]">
                  <th className="py-2.5 pr-4">Time (IST)</th>
                  <th className="py-2.5 px-3">Token</th>
                  <th className="py-2.5 px-3">Service</th>
                  <th className="py-2.5 px-3">Action</th>
                  <th className="py-2.5 pl-3">Actor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEFEA]">
                {(analytics?.recentEvents ?? []).map((ev) => (
                  <tr key={ev.id} className="hover:bg-[#F8F8F6]">
                    <td className="py-2.5 pr-4 font-mono tabular-nums text-[#6E6E68]">
                      {formatIstTimeShort(ev.createdAt)}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-semibold tabular-nums text-[#141413]">
                      {ev.tokenCode}
                    </td>
                    <td className="py-2.5 px-3 text-[#141413]">{ev.serviceName}</td>
                    <td className="py-2.5 px-3 font-mono font-medium text-[#2C5F4F]">
                      {ev.action}
                    </td>
                    <td className="py-2.5 pl-3 text-[#6E6E68]">{ev.actorName}</td>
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
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#141413]/55 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-md rounded-3xl border border-[#E8E8E3] bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-semibold text-[#141413]">
                {editingService ? `Edit ${editingService.name}` : 'Create Campus Service'}
              </h2>
              <button
                type="button"
                onClick={() => setServiceModalOpen(false)}
                className="rounded-full p-1 text-[#6E6E68] hover:bg-[#F2F2EE]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveService} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#141413]">Service Name</label>
                <input
                  type="text"
                  required
                  value={svcName}
                  onChange={(e) => setSvcName(e.target.value)}
                  placeholder="e.g., Examination Cell"
                  className="mt-1 block h-10 w-full rounded-xl border border-[#E8E8E3] bg-[#F8F8F6] px-3 text-sm text-[#141413] focus:border-[#2C5F4F] focus:bg-white focus:outline-none"
                />
              </div>

              {!editingService && (
                <div>
                  <label className="block text-xs font-medium text-[#141413]">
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
                    className="mt-1 block h-10 w-full rounded-xl border border-[#E8E8E3] bg-[#F8F8F6] px-3 font-mono text-sm uppercase text-[#141413] focus:border-[#2C5F4F] focus:bg-white focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#141413]">Description</label>
                <textarea
                  rows={2}
                  value={svcDesc}
                  onChange={(e) => setSvcDesc(e.target.value)}
                  placeholder="Brief summary shown on student check-in cards"
                  className="mt-1 block w-full rounded-xl border border-[#E8E8E3] bg-[#F8F8F6] p-3 text-sm text-[#141413] focus:border-[#2C5F4F] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#141413]">
                    Operating Hours
                  </label>
                  <input
                    type="text"
                    required
                    value={svcOpeningHours}
                    onChange={(e) => setSvcOpeningHours(e.target.value)}
                    placeholder="09:30 AM – 04:30 PM"
                    className="mt-1 block h-10 w-full rounded-xl border border-[#E8E8E3] bg-[#F8F8F6] px-3 text-xs text-[#141413] focus:border-[#2C5F4F] focus:bg-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#141413]">
                    Next Opening / Resume
                  </label>
                  <input
                    type="text"
                    required
                    value={svcNextOpenLabel}
                    onChange={(e) => setSvcNextOpenLabel(e.target.value)}
                    placeholder="Tomorrow 09:30 AM IST"
                    className="mt-1 block h-10 w-full rounded-xl border border-[#E8E8E3] bg-[#F8F8F6] px-3 text-xs text-[#141413] focus:border-[#2C5F4F] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#141413]">
                    Avg Service Time (sec)
                  </label>
                  <input
                    type="number"
                    min={30}
                    max={1800}
                    required
                    value={svcDefaultSec}
                    onChange={(e) => setSvcDefaultSec(Number(e.target.value))}
                    className="mt-1 block h-10 w-full rounded-xl border border-[#E8E8E3] bg-[#F8F8F6] px-3 font-mono text-sm text-[#141413] focus:border-[#2C5F4F] focus:bg-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#141413]">
                    Max Queue Capacity (1–999)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={999}
                    required
                    value={svcMaxCapacity}
                    onChange={(e) => setSvcMaxCapacity(Number(e.target.value))}
                    className="mt-1 block h-10 w-full rounded-xl border border-[#E8E8E3] bg-[#F8F8F6] px-3 font-mono text-sm text-[#141413] focus:border-[#2C5F4F] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#141413]">
                  Next Workflow Stage (Optional)
                </label>
                <select
                  value={svcNextServiceId}
                  onChange={(e) => setSvcNextServiceId(e.target.value)}
                  className="mt-1 block h-10 w-full rounded-xl border border-[#E8E8E3] bg-[#F8F8F6] px-3 text-sm text-[#141413] focus:border-[#2C5F4F] focus:bg-white focus:outline-none"
                >
                  <option value="">None (Standalone Service)</option>
                  {services
                    .filter((s) => s.id !== editingService?.id)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.codePrefix} — {s.name}
                      </option>
                    ))}
                </select>
                <p className="mt-1 text-[11px] text-[#6E6E68]">
                  Allows staff to route completed students to the next counter in 1 click with
                  priority.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setServiceModalOpen(false)}
                  className="rounded-full border border-[#E8E8E3] px-4 py-2 text-xs font-medium text-[#141413] hover:bg-[#F2F2EE]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={svcSubmitting}
                  className="rounded-full bg-[#141413] px-4 py-2 text-xs font-medium text-white hover:bg-[#2C5F4F] disabled:opacity-60"
                >
                  {svcSubmitting ? 'Saving...' : editingService ? 'Save Changes' : 'Create Service'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <QRPosterModal service={posterService} onClose={() => setPosterService(null)} />
    </Layout>
  );
}
