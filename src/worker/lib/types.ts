export type UserRole = 'ADMIN' | 'STAFF';
export type CounterStatus = 'OPEN' | 'PAUSED' | 'CLOSED';
export type DeskState = CounterStatus | 'FULL';
export type TokenStatus =
  | 'WAITING'
  | 'CALLED'
  | 'SERVING'
  | 'SERVED'
  | 'SKIPPED'
  | 'CANCELLED';

export type TokenEventAction =
  | 'CREATED'
  | 'CALLED'
  | 'SERVING'
  | 'SERVED'
  | 'SKIPPED'
  | 'REQUEUED'
  | 'TRANSFERRED'
  | 'CANCELLED';

export interface UserRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  role: UserRole;
  created_at: string;
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  demo?: boolean;
}

export type DocumentTemplateType = 'BONAFIDE' | 'NOC' | 'CHARACTER';
export type DocumentStatus = 'PENDING' | 'SIGNED' | 'REVOKED';

export interface DocumentRecord {
  id: string;
  certId: string;
  templateType: DocumentTemplateType;
  studentName: string;
  guardianName: string;
  rollNumber: string;
  course: string;
  semester: string;
  session: string;
  purpose: string;
  status: DocumentStatus;
  signerName: string | null;
  signerDesignation: string | null;
  signatureHash: string | null;
  signatureShortHash: string | null;
  issuedAt: string | null;
  revokedAt: string | null;
  revokeReason: string | null;
  createdAt: string;
}

export interface DocumentVerificationResult {
  status: 'VALID' | 'REVOKED' | 'INVALID';
  certificate: DocumentRecord | null;
  signatureShortHash: string | null;
  verifiedAt: string;
  reason?: string;
}

export interface ServiceRow {
  id: string;
  name: string;
  code_prefix: string;
  description: string | null;
  default_service_sec: number;
  rolling_avg_sec: number;
  opening_hours?: string | null;
  next_open_label?: string | null;
  max_queue_capacity?: number;
  next_service_id?: string | null;
  is_active: number;
  created_at: string;
}

export interface ServiceWithStats {
  id: string;
  name: string;
  codePrefix: string;
  description: string;
  defaultServiceSec: number;
  rollingAvgSec: number;
  openingHours: string;
  nextOpenLabel: string;
  maxQueueCapacity: number;
  availableSlots: number;
  isQueueFull: boolean;
  nextServiceId?: string | null;
  nextServiceName?: string | null;
  nextServiceCodePrefix?: string | null;
  isActive: boolean;
  waitingCount: number;
  inServiceCount: number;
  activeCount: number;
  openCounters: number;
  pausedCounters: number;
  totalCounters: number;
  deskState: DeskState;
  estimatedWaitSec: number;
}

export interface CounterRow {
  id: string;
  name: string;
  service_id: string;
  current_staff_id: string | null;
  status: CounterStatus;
  created_at: string;
}

export interface TokenRow {
  id: string;
  token_code: string;
  sequence_number: number;
  queue_date: string;
  student_identifier: string;
  student_name: string | null;
  service_id: string;
  counter_id: string | null;
  status: TokenStatus;
  priority: number;
  is_reserved?: number;
  requeue_count: number;
  delay_count?: number;
  precheck_ready?: number;
  sort_timestamp: number;
  created_at: string;
  called_at: string | null;
  serving_started_at: string | null;
  completed_at: string | null;
  skipped_at: string | null;
}

export interface TokenEventRow {
  id: string;
  token_id: string;
  action: TokenEventAction;
  actor_id: string | null;
  metadata: string | null;
  created_at: string;
}

export interface TokenStatusDetail {
  id: string;
  tokenCode: string;
  sequenceNumber: number;
  queueDate: string;
  studentIdentifier: string;
  studentName: string | null;
  serviceId: string;
  serviceName: string;
  serviceCodePrefix: string;
  nextServiceId?: string | null;
  nextServiceName?: string | null;
  nextServiceCodePrefix?: string | null;
  counterId: string | null;
  counterName: string | null;
  status: TokenStatus;
  priority: number;
  isReserved: boolean;
  deskState: DeskState;
  deskOpeningHours: string;
  deskNextOpenLabel: string;
  requeueCount: number;
  delayCount: number;
  precheckReady: boolean;
  positionAhead: number;
  etaSec: number;
  createdAt: string;
  calledAt: string | null;
  servingStartedAt: string | null;
  completedAt: string | null;
  skippedAt: string | null;
  graceExpiresAt: string | null;
  canRequeue: boolean;
}

export interface CounterWithDetails {
  id: string;
  name: string;
  serviceId: string;
  serviceName: string;
  serviceCodePrefix: string;
  nextServiceId?: string | null;
  nextServiceName?: string | null;
  nextServiceCodePrefix?: string | null;
  openingHours: string;
  nextOpenLabel: string;
  maxQueueCapacity: number;
  isQueueFull: boolean;
  currentStaffId: string | null;
  currentStaffName: string | null;
  status: CounterStatus;
  currentToken: TokenStatusDetail | null;
  waitingCount: number;
  inServiceCount: number;
  activeCount: number;
}

export interface DisplaySnapshot {
  queueDate: string;
  serverTimeIso: string;
  nowServing: Array<{
    counterId: string;
    counterName: string;
    counterStatus: CounterStatus;
    serviceId: string;
    serviceName: string;
    serviceCodePrefix: string;
    openingHours: string;
    nextOpenLabel: string;
    waitingCount: number;
    inServiceCount: number;
    activeCount: number;
    maxQueueCapacity: number;
    isQueueFull: boolean;
    token: {
      id: string;
      tokenCode: string;
      status: TokenStatus;
      studentName: string | null;
      calledAt: string | null;
      servingStartedAt: string | null;
    } | null;
  }>;
  upNext: Array<{
    id: string;
    tokenCode: string;
    serviceId: string;
    serviceName: string;
    serviceCodePrefix: string;
    priority: number;
    isReserved: boolean;
    etaSec: number;
    positionInService: number;
  }>;
  services: ServiceWithStats[];
}

export type QueueWsMessage =
  | {
      type: 'queue:updated';
      serviceId: string;
      waitingCount: number;
      rollingAvgSec: number;
    }
  | {
      type: 'queue:slot_freed';
      serviceId: string;
      serviceName: string;
      availableSlots: number;
      maxQueueCapacity: number;
      message: string;
    }
  | {
      type: 'token:called';
      tokenId: string;
      tokenCode: string;
      counterName: string;
      serviceName: string;
      serviceId: string;
    }
  | {
      type: 'token:updated';
      tokenId: string;
      status: TokenStatus;
      position: number;
      etaSec: number;
      counterName: string | null;
      message?: string;
    }
  | {
      type: 'token:position_alert';
      tokenId: string;
      position: number;
      message: string;
    }
  | {
      type: 'token:transferred';
      tokenId: string;
      tokenCode: string;
      fromServiceName: string;
      toServiceId: string;
      toServiceName: string;
      message: string;
    }
  | {
      type: 'display:refresh';
    };

/**
 * Minimal D1-compatible database interface shared across Cloudflare D1
 * and our local Node.js SQLite adapter.
 */
export interface D1LikePreparedStatement {
  bind(...values: unknown[]): D1LikePreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean; meta?: Record<string, unknown> }>;
}

export interface D1LikeDatabase {
  prepare(query: string): D1LikePreparedStatement;
  exec?(query: string): Promise<unknown>;
}

/**
 * Abstract coordinator implemented by Cloudflare Durable Object `QueueHub`
 * in Workers and by `LocalQueueHub` in the Node.js preview server.
 */
export type JoinQueueResult =
  | { ok: true; token: TokenStatusDetail; alreadyActive: boolean }
  | { ok: false; status: number; error: string };

export interface QueueHubCoordinator {
  joinQueueToken(
    serviceId: string,
    studentIdentifier: string,
    studentName?: string,
    reserveForClosed?: boolean
  ): Promise<JoinQueueResult>;
  callNext(counterId: string, actorId: string): Promise<
    | { ok: true; token: TokenStatusDetail; counterName: string; serviceName: string }
    | { ok: false; status: number; error: string }
  >;
  transferToken(
    tokenId: string,
    targetServiceId: string,
    actorId: string
  ): Promise<
    | {
        ok: true;
        token: TokenStatusDetail;
        fromServiceId: string;
        fromServiceName: string;
        toServiceName: string;
        sourceSlotFreed?: boolean;
        sourceAvailableSlots?: number;
        sourceMaxCapacity?: number;
      }
    | { ok: false; status: number; error: string }
  >;
  requeueToken(tokenId: string): Promise<
    | { ok: true; token: TokenStatusDetail }
    | { ok: false; status: number; error: string }
  >;
  delayToken(tokenId: string): Promise<
    | { ok: true; token: TokenStatusDetail; shiftedSlots: number }
    | { ok: false; status: number; error: string }
  >;
  broadcast(rooms: string[], message: QueueWsMessage): Promise<void>;
}

export interface AppBindings {
  DB: D1LikeDatabase;
  DEMO_DB?: D1LikeDatabase;
  QUEUE_HUB_CLIENT: QueueHubCoordinator;
  JWT_SECRET?: string;
  DOCS_SIGNING_SECRET?: string;
  CAMPUS_TIMEZONE?: string;
  DEMO_SEED_ENABLED?: string;
  DEMO_ACCESS_ENABLED?: string;
}
