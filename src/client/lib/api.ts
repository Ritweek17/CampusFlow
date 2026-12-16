import type {
  AuthUser,
  CounterStatus,
  CounterWithDetails,
  DisplaySnapshot,
  DocumentRecord,
  DocumentTemplateType,
  DocumentVerificationResult,
  ServiceWithStats,
  TokenStatusDetail,
} from '../../worker/lib/types';
import { notifyCrossTabSync } from './sync';

export interface AdminAnalyticsResponse {
  queueDate: string;
  kpis: {
    servedToday: number;
    waitingNow: number;
    activeNow: number;
    avgServiceSec: number;
    noShowRatePct: number;
    totalIssuedToday: number;
  };
  zeroQueueImpact: {
    signedCertificates: number;
    minutesSaved: number;
    hoursSaved: number;
  };
  hourlyTraffic: Array<{
    hour: number;
    label: string;
    issued: number;
    served: number;
  }>;
  serviceBreakdown: Array<{
    serviceId: string;
    serviceName: string;
    codePrefix: string;
    served: number;
    waiting: number;
    skipped: number;
    avgWaitSec: number;
    avgWaitMin: number;
    openCounters: number;
  }>;
  recentEvents: Array<{
    id: string;
    tokenId: string;
    tokenCode: string;
    studentIdentifier: string;
    serviceName: string;
    action: string;
    actorName: string;
    createdAt: string;
    metadata: Record<string, unknown> | null;
  }>;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

// Held strictly in JS module memory (never written to localStorage/sessionStorage)
// so embedded iframes with strict cookie policies stay authenticated throughout the SPA session.
let inMemoryBearerToken: string | null = null;
let authEpoch = 0;
const inFlightGets = new Map<string, Promise<unknown>>();
const TOKEN_SECRETS_STORAGE_KEY = 'campusflow_token_secrets';

function readTokenSecrets(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(TOKEN_SECRETS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}

export function saveTokenSecret(tokenId: string, tokenSecret: string): void {
  if (typeof window === 'undefined' || !tokenId || !tokenSecret) return;
  try {
    const map = readTokenSecrets();
    const entries = Object.entries({ ...map, [tokenId]: tokenSecret }).slice(-20);
    window.localStorage.setItem(TOKEN_SECRETS_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore storage quota errors
  }
}

export function getTokenSecret(tokenId: string): string | null {
  const map = readTokenSecrets();
  return typeof map[tokenId] === 'string' ? map[tokenId] : null;
}

export function tokenOwnershipHeaders(tokenId: string): Record<string, string> {
  const secret = getTokenSecret(tokenId);
  return secret ? { 'X-Token-Secret': secret } : {};
}

async function executeRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'CampusFlow',
  };
  if (inMemoryBearerToken) {
    headers.Authorization = `Bearer ${inMemoryBearerToken}`;
  }
  if (init?.headers && typeof init.headers === 'object' && !Array.isArray(init.headers)) {
    Object.assign(headers, init.headers as Record<string, string>);
  }

  const res = await fetch(path, {
    credentials: 'include',
    cache: 'no-store',
    ...init,
    headers,
  });

  const contentType = res.headers.get('content-type') || '';
  const text = await res.text();
  let data: Record<string, unknown> | null = null;
  if (text) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === 'object') {
        data = parsed as Record<string, unknown>;
      }
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    if (res.status === 401 && path !== '/api/auth/login') {
      inMemoryBearerToken = null;
      authEpoch += 1;
    }
    const message =
      data && typeof data.error === 'string'
        ? data.error
        : `Request failed (${res.status})`;
    throw new ApiError(message, res.status);
  }

  if (!data || !contentType.includes('application/json')) {
    throw new ApiError('Server is reconnecting — please retry in a moment.', res.status || 503);
  }

  if (method !== 'GET' && !path.startsWith('/api/auth/')) {
    notifyCrossTabSync(`${method} ${path}`);
  }
  return data as T;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase();
  if (method === 'GET') {
    const cacheKey = `${authEpoch}:${path}`;
    const existing = inFlightGets.get(cacheKey);
    if (existing) {
      return existing as Promise<T>;
    }
    const pending = executeRequest<T>(path, init).finally(() => {
      inFlightGets.delete(cacheKey);
    });
    inFlightGets.set(cacheKey, pending);
    return pending;
  }
  return executeRequest<T>(path, init);
}

export const api = {
  // Health
  getHealth: () =>
    request<{ ok: boolean; database: string; servicesCount: number; queueDateIst: string }>(
      '/api/health'
    ),

  // Auth
  login: async (email: string, password: string) => {
    const res = await request<{ user: AuthUser; token?: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    if (typeof res.token === 'string' && res.token.length > 0) {
      inMemoryBearerToken = res.token;
      authEpoch += 1;
    }
    return { user: res.user };
  },
  loginDemo: async (role: 'admin' | 'staff1' | 'staff2') => {
    const res = await request<{ user: AuthUser; token?: string }>('/api/auth/demo-login', {
      method: 'POST',
      body: JSON.stringify({ role }),
    });
    if (typeof res.token === 'string' && res.token.length > 0) {
      inMemoryBearerToken = res.token;
      authEpoch += 1;
    }
    return { user: res.user };
  },
  logout: async () => {
    inMemoryBearerToken = null;
    authEpoch += 1;
    return request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },
  getMe: () => request<{ user: AuthUser | null }>('/api/auth/me'),

  // Public services & student tokens
  getServices: () => request<{ services: ServiceWithStats[] }>('/api/services'),
  joinQueue: async (payload: {
    serviceId: string;
    studentIdentifier: string;
    studentName?: string;
    reserveForClosed?: boolean;
  }) => {
    const res = await request<{
      token: TokenStatusDetail;
      alreadyActive: boolean;
      tokenSecret?: string;
    }>('/api/tokens/join', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.tokenSecret) {
      saveTokenSecret(res.token.id, res.tokenSecret);
    }
    return { token: res.token, alreadyActive: res.alreadyActive };
  },
  lookupTokens: (q: string) =>
    request<{ tokens: TokenStatusDetail[] }>(`/api/tokens/lookup?q=${encodeURIComponent(q)}`),
  getTokenStatus: (tokenId: string) =>
    request<{ token: TokenStatusDetail }>(`/api/tokens/${encodeURIComponent(tokenId)}/status`),
  cancelToken: (tokenId: string) =>
    request<{ token: TokenStatusDetail }>(`/api/tokens/${encodeURIComponent(tokenId)}/cancel`, {
      method: 'POST',
      headers: tokenOwnershipHeaders(tokenId),
    }),
  requeueToken: (tokenId: string) =>
    request<{ token: TokenStatusDetail }>(`/api/tokens/${encodeURIComponent(tokenId)}/requeue`, {
      method: 'POST',
      headers: tokenOwnershipHeaders(tokenId),
    }),
  delayToken: (tokenId: string) =>
    request<{ token: TokenStatusDetail; shiftedSlots: number }>(
      `/api/tokens/${encodeURIComponent(tokenId)}/delay`,
      {
        method: 'POST',
        headers: tokenOwnershipHeaders(tokenId),
      }
    ),
  markTokenPrecheckReady: (tokenId: string) =>
    request<{ token: TokenStatusDetail }>(`/api/tokens/${encodeURIComponent(tokenId)}/ready`, {
      method: 'POST',
      headers: tokenOwnershipHeaders(tokenId),
    }),

  // Digital Document Studio & Verification
  generateDoc: (payload: {
    templateType: DocumentTemplateType;
    studentName: string;
    guardianName: string;
    rollNumber: string;
    course: string;
    semester: string;
    session: string;
    purpose: string;
    instantDemoSign?: boolean;
  }) =>
    request<{ certificate: DocumentRecord }>('/api/docs/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  verifyDoc: (certId: string) =>
    request<DocumentVerificationResult>(
      `/api/docs/verify/${encodeURIComponent(certId.trim())}`
    ),
  getPendingDocs: () => request<{ documents: DocumentRecord[] }>('/api/docs/pending'),
  signDoc: (certId: string) =>
    request<{ certificate: DocumentRecord }>(
      `/api/docs/${encodeURIComponent(certId)}/sign`,
      { method: 'PATCH' }
    ),
  revokeDoc: (certId: string, reason: string) =>
    request<{ certificate: DocumentRecord }>(
      `/api/docs/${encodeURIComponent(certId)}/revoke`,
      {
        method: 'PATCH',
        body: JSON.stringify({ reason }),
      }
    ),

  // Staff counters & token state
  getCounters: () => request<{ counters: CounterWithDetails[] }>('/api/counters'),
  getCounterQueue: (counterId: string) =>
    request<{ waiting: TokenStatusDetail[]; skipped: TokenStatusDetail[] }>(
      `/api/counters/${encodeURIComponent(counterId)}/queue`
    ),
  updateCounterStatus: (counterId: string, status: CounterStatus) =>
    request<{ counter: CounterWithDetails | null }>(
      `/api/counters/${encodeURIComponent(counterId)}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }
    ),
  callNextToken: (counterId: string) =>
    request<{ token: TokenStatusDetail }>(
      `/api/counters/${encodeURIComponent(counterId)}/call-next`,
      { method: 'POST' }
    ),
  updateTokenState: (tokenId: string, status: 'SERVING' | 'SERVED' | 'SKIPPED') =>
    request<{ token: TokenStatusDetail; rollingAvgSec: number; slotFreed?: boolean }>(
      `/api/tokens/${encodeURIComponent(tokenId)}/state`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }
    ),
  transferToken: (tokenId: string, targetServiceId: string) =>
    request<{ token: TokenStatusDetail; fromServiceName: string; toServiceName: string }>(
      `/api/tokens/${encodeURIComponent(tokenId)}/transfer`,
      {
        method: 'POST',
        body: JSON.stringify({ targetServiceId }),
      }
    ),

  // Display Board
  getDisplaySnapshot: () => request<DisplaySnapshot>('/api/display/snapshot'),

  // Admin
  getAdminServices: () => request<{ services: ServiceWithStats[] }>('/api/admin/services'),
  createAdminService: (payload: {
    name: string;
    codePrefix: string;
    description: string;
    defaultServiceSec: number;
    openingHours?: string;
    nextOpenLabel?: string;
    maxQueueCapacity?: number;
    nextServiceId?: string | null;
  }) =>
    request<{
      service: ServiceWithStats;
      services: ServiceWithStats[];
      counters?: CounterWithDetails[];
    }>('/api/admin/services', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateAdminService: (
    id: string,
    payload: {
      name?: string;
      description?: string;
      defaultServiceSec?: number;
      openingHours?: string;
      nextOpenLabel?: string;
      maxQueueCapacity?: number;
      nextServiceId?: string | null;
      isActive?: boolean;
      deskState?: CounterStatus;
    }
  ) =>
    request<{
      service: ServiceWithStats;
      services: ServiceWithStats[];
      counters?: CounterWithDetails[];
    }>(`/api/admin/services/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  createAdminCounter: (payload: {
    name: string;
    serviceId: string;
    status?: CounterStatus;
  }) =>
    request<{
      counter: CounterWithDetails;
      counters: CounterWithDetails[];
      services?: ServiceWithStats[];
    }>('/api/admin/counters', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteAdminCounter: (id: string) =>
    request<{
      ok: boolean;
      counters: CounterWithDetails[];
      services?: ServiceWithStats[];
    }>(`/api/admin/counters/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getAdminAnalytics: () => request<AdminAnalyticsResponse>('/api/admin/analytics'),
  reseedDemo: () =>
    request<{ ok: boolean; queueDate: string }>('/api/admin/reseed', { method: 'POST' }),
};
