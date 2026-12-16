import type {
  CounterRow,
  CounterStatus,
  CounterWithDetails,
  D1LikeDatabase,
  DeskState,
  DisplaySnapshot,
  DocumentRecord,
  DocumentStatus,
  DocumentTemplateType,
  DocumentVerificationResult,
  ServiceRow,
  ServiceWithStats,
  TokenEventAction,
  TokenRow,
  TokenStatus,
  TokenStatusDetail,
  UserRow,
} from './types.ts';
import {
  formatShortSignatureHash,
  generateId,
  getDocsSigningSecret,
  hashPassword,
  signDocumentPayload,
  verifyDocumentPayload,
} from './crypto.ts';
import {
  computeEtaSec,
  computeRollingAvgSec,
  formatTokenCode,
  GRACE_PERIOD_MS,
  isValidStatusTransition,
} from './eta.ts';
import { getIstHour, getIstQueueDate, istTimeToUtcIso, nowIso, parseTimestampMs } from './time.ts';
import { maskStudentIdentifier, maskStudentName, sanitizeText } from './sanitize.ts';

export async function logTokenEvent(
  db: D1LikeDatabase,
  tokenId: string,
  action: TokenEventAction,
  actorId: string | null = null,
  metadata: Record<string, unknown> | null = null
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO token_events (id, token_id, action, actor_id, metadata, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(
      generateId('evt'),
      tokenId,
      action,
      actorId,
      metadata ? JSON.stringify(metadata) : null,
      nowIso()
    )
    .run();
}

export async function findUserByEmail(db: D1LikeDatabase, email: string): Promise<UserRow | null> {
  return db
    .prepare(`SELECT * FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1`)
    .bind(email.trim())
    .first<UserRow>();
}

export async function findUserById(db: D1LikeDatabase, id: string): Promise<UserRow | null> {
  return db.prepare(`SELECT * FROM users WHERE id = ? LIMIT 1`).bind(id).first<UserRow>();
}

export async function getServiceById(db: D1LikeDatabase, id: string): Promise<ServiceRow | null> {
  return db.prepare(`SELECT * FROM services WHERE id = ? LIMIT 1`).bind(id).first<ServiceRow>();
}

export async function countOpenCountersForService(
  db: D1LikeDatabase,
  serviceId: string
): Promise<number> {
  const row = await db
    .prepare(`SELECT COUNT(*) as cnt FROM counters WHERE service_id = ? AND status = 'OPEN'`)
    .bind(serviceId)
    .first<{ cnt: number }>();
  return Number(row?.cnt ?? 0);
}

export async function countWaitingForService(
  db: D1LikeDatabase,
  serviceId: string,
  queueDate: string = getIstQueueDate()
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) as cnt FROM tokens
       WHERE service_id = ? AND queue_date = ? AND status = 'WAITING'`
    )
    .bind(serviceId, queueDate)
    .first<{ cnt: number }>();
  return Number(row?.cnt ?? 0);
}

export async function countInServiceForService(
  db: D1LikeDatabase,
  serviceId: string,
  queueDate: string = getIstQueueDate()
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) as cnt FROM tokens
       WHERE service_id = ? AND queue_date = ? AND status IN ('CALLED', 'SERVING')`
    )
    .bind(serviceId, queueDate)
    .first<{ cnt: number }>();
  return Number(row?.cnt ?? 0);
}

export async function countActiveForService(
  db: D1LikeDatabase,
  serviceId: string,
  queueDate: string = getIstQueueDate()
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) as cnt FROM tokens
       WHERE service_id = ? AND queue_date = ? AND status IN ('WAITING', 'CALLED', 'SERVING')`
    )
    .bind(serviceId, queueDate)
    .first<{ cnt: number }>();
  return Number(row?.cnt ?? 0);
}

export async function computeServiceDeskState(
  db: D1LikeDatabase,
  serviceId: string,
  maxQueueCapacity: number,
  queueDate: string = getIstQueueDate()
): Promise<{
  openCounters: number;
  pausedCounters: number;
  totalCounters: number;
  waitingCount: number;
  inServiceCount: number;
  activeCount: number;
  isQueueFull: boolean;
  deskState: DeskState;
}> {
  const waitingCount = await countWaitingForService(db, serviceId, queueDate);
  const inServiceCount = await countInServiceForService(db, serviceId, queueDate);
  const activeCount = waitingCount + inServiceCount;
  const openCounters = await countOpenCountersForService(db, serviceId);
  const pausedRow = await db
    .prepare(`SELECT COUNT(*) as cnt FROM counters WHERE service_id = ? AND status = 'PAUSED'`)
    .bind(serviceId)
    .first<{ cnt: number }>();
  const pausedCounters = Number(pausedRow?.cnt ?? 0);
  const totalRow = await db
    .prepare(`SELECT COUNT(*) as cnt FROM counters WHERE service_id = ?`)
    .bind(serviceId)
    .first<{ cnt: number }>();
  const totalCounters = Number(totalRow?.cnt ?? 0);

  const isQueueFull = activeCount >= maxQueueCapacity;

  const deskState: DeskState = isQueueFull
    ? 'FULL'
    : openCounters > 0
    ? 'OPEN'
    : pausedCounters > 0
    ? 'PAUSED'
    : totalCounters === 0
    ? 'OPEN'
    : 'CLOSED';

  return {
    openCounters,
    pausedCounters,
    totalCounters,
    waitingCount,
    inServiceCount,
    activeCount,
    isQueueFull,
    deskState,
  };
}

interface AggregatedCounts {
  waitingByService: Map<string, number>;
  inServiceByService: Map<string, number>;
  openCountersByService: Map<string, number>;
  pausedCountersByService: Map<string, number>;
  totalCountersByService: Map<string, number>;
}

async function fetchAggregatedServiceStats(
  db: D1LikeDatabase,
  queueDate: string
): Promise<AggregatedCounts> {
  const [tokenAgg, counterAgg] = await Promise.all([
    db
      .prepare(
        `SELECT service_id, status, COUNT(*) as cnt
         FROM tokens
         WHERE queue_date = ? AND status IN ('WAITING', 'CALLED', 'SERVING')
         GROUP BY service_id, status`
      )
      .bind(queueDate)
      .all<{ service_id: string; status: TokenStatus; cnt: number }>(),
    db
      .prepare(
        `SELECT service_id, status, COUNT(*) as cnt
         FROM counters
         GROUP BY service_id, status`
      )
      .all<{ service_id: string; status: CounterStatus; cnt: number }>(),
  ]);

  const waitingByService = new Map<string, number>();
  const inServiceByService = new Map<string, number>();
  for (const r of tokenAgg.results) {
    const cnt = Number(r.cnt ?? 0);
    if (r.status === 'WAITING') {
      waitingByService.set(r.service_id, (waitingByService.get(r.service_id) ?? 0) + cnt);
    } else {
      inServiceByService.set(r.service_id, (inServiceByService.get(r.service_id) ?? 0) + cnt);
    }
  }

  const openCountersByService = new Map<string, number>();
  const pausedCountersByService = new Map<string, number>();
  const totalCountersByService = new Map<string, number>();
  for (const r of counterAgg.results) {
    const cnt = Number(r.cnt ?? 0);
    totalCountersByService.set(r.service_id, (totalCountersByService.get(r.service_id) ?? 0) + cnt);
    if (r.status === 'OPEN') {
      openCountersByService.set(r.service_id, (openCountersByService.get(r.service_id) ?? 0) + cnt);
    } else if (r.status === 'PAUSED') {
      pausedCountersByService.set(
        r.service_id,
        (pausedCountersByService.get(r.service_id) ?? 0) + cnt
      );
    }
  }

  return {
    waitingByService,
    inServiceByService,
    openCountersByService,
    pausedCountersByService,
    totalCountersByService,
  };
}

function deriveServiceDeskState(
  serviceId: string,
  maxQueueCapacity: number,
  agg: AggregatedCounts
) {
  const waitingCount = agg.waitingByService.get(serviceId) ?? 0;
  const inServiceCount = agg.inServiceByService.get(serviceId) ?? 0;
  const activeCount = waitingCount + inServiceCount;
  const openCounters = agg.openCountersByService.get(serviceId) ?? 0;
  const pausedCounters = agg.pausedCountersByService.get(serviceId) ?? 0;
  const totalCounters = agg.totalCountersByService.get(serviceId) ?? 0;
  const isQueueFull = activeCount >= maxQueueCapacity;

  const deskState: DeskState = isQueueFull
    ? 'FULL'
    : openCounters > 0
    ? 'OPEN'
    : pausedCounters > 0
    ? 'PAUSED'
    : totalCounters === 0
    ? 'OPEN'
    : 'CLOSED';

  return {
    openCounters,
    pausedCounters,
    totalCounters,
    waitingCount,
    inServiceCount,
    activeCount,
    isQueueFull,
    deskState,
  };
}

function mapServiceRowWithAgg(
  svc: ServiceRow,
  agg: AggregatedCounts,
  serviceLookup: Map<string, ServiceRow>
): ServiceWithStats {
  const maxQueueCapacity = Math.max(1, Math.min(999, Number(svc.max_queue_capacity ?? 999)));
  const stats = deriveServiceDeskState(svc.id, maxQueueCapacity, agg);
  const nextSvc = svc.next_service_id ? serviceLookup.get(svc.next_service_id) ?? null : null;

  return {
    id: svc.id,
    name: svc.name,
    codePrefix: svc.code_prefix,
    description: svc.description ?? '',
    defaultServiceSec: Number(svc.default_service_sec),
    rollingAvgSec: Number(svc.rolling_avg_sec),
    openingHours: svc.opening_hours ?? '09:30 AM – 04:30 PM',
    nextOpenLabel: svc.next_open_label ?? 'Tomorrow 09:30 AM IST',
    maxQueueCapacity,
    availableSlots: Math.max(0, maxQueueCapacity - stats.activeCount),
    isQueueFull: stats.isQueueFull,
    nextServiceId: nextSvc?.id ?? null,
    nextServiceName: nextSvc?.name ?? null,
    nextServiceCodePrefix: nextSvc?.code_prefix ?? null,
    isActive: Number(svc.is_active) === 1,
    waitingCount: stats.waitingCount,
    inServiceCount: stats.inServiceCount,
    activeCount: stats.activeCount,
    openCounters: stats.openCounters,
    pausedCounters: stats.pausedCounters,
    totalCounters: stats.totalCounters,
    deskState: stats.deskState,
    estimatedWaitSec: computeEtaSec(
      stats.waitingCount + 1,
      Number(svc.rolling_avg_sec),
      stats.openCounters
    ),
  };
}

export async function listServicesWithStats(
  db: D1LikeDatabase,
  includeInactive: boolean = false,
  precomputedAgg?: AggregatedCounts
): Promise<ServiceWithStats[]> {
  const queueDate = getIstQueueDate();
  const [{ results: allServices }, agg] = await Promise.all([
    db.prepare(`SELECT * FROM services ORDER BY created_at ASC`).all<ServiceRow>(),
    precomputedAgg ? Promise.resolve(precomputedAgg) : fetchAggregatedServiceStats(db, queueDate),
  ]);

  const serviceLookup = new Map(allServices.map((s) => [s.id, s]));
  const visible = includeInactive
    ? allServices
    : allServices.filter((s) => Number(s.is_active) === 1);

  return visible.map((svc) => mapServiceRowWithAgg(svc, agg, serviceLookup));
}

export async function getTokensAheadCount(
  db: D1LikeDatabase,
  token: TokenRow
): Promise<number> {
  if (token.status !== 'WAITING') return 0;
  const row = await db
    .prepare(
      `SELECT COUNT(*) as cnt FROM tokens
       WHERE service_id = ?
         AND queue_date = ?
         AND status = 'WAITING'
         AND id != ?
         AND (
           priority > ?
           OR (priority = ? AND sort_timestamp < ?)
           OR (priority = ? AND sort_timestamp = ? AND created_at < ?)
         )`
    )
    .bind(
      token.service_id,
      token.queue_date,
      token.id,
      token.priority,
      token.priority,
      token.sort_timestamp,
      token.priority,
      token.sort_timestamp,
      token.created_at
    )
    .first<{ cnt: number }>();
  return Number(row?.cnt ?? 0);
}

export async function buildTokenStatusDetail(
  db: D1LikeDatabase,
  token: TokenRow
): Promise<TokenStatusDetail> {
  const service = await getServiceById(db, token.service_id);
  const nextService = service?.next_service_id
    ? await getServiceById(db, service.next_service_id)
    : null;
  const counter = token.counter_id
    ? await db
        .prepare(`SELECT id, name FROM counters WHERE id = ? LIMIT 1`)
        .bind(token.counter_id)
        .first<{ id: string; name: string }>()
    : null;

  const positionAhead = await getTokensAheadCount(db, token);
  const maxQueueCapacity = Math.max(1, Math.min(999, Number(service?.max_queue_capacity ?? 999)));
  const deskStats = await computeServiceDeskState(db, token.service_id, maxQueueCapacity, token.queue_date);
  const rollingAvg = Number(service?.rolling_avg_sec ?? 180);
  const etaSec =
    token.status === 'WAITING'
      ? computeEtaSec(positionAhead + 1, rollingAvg, deskStats.openCounters)
      : 0;

  let graceExpiresAt: string | null = null;
  let canRequeue = false;
  if (token.status === 'SKIPPED' && token.skipped_at) {
    const skippedMs = parseTimestampMs(token.skipped_at);
    const expiresMs = skippedMs + GRACE_PERIOD_MS;
    graceExpiresAt = new Date(expiresMs).toISOString();
    canRequeue = Number(token.requeue_count) === 0 && Date.now() <= expiresMs;
  }

  return {
    id: token.id,
    tokenCode: token.token_code,
    sequenceNumber: Number(token.sequence_number),
    queueDate: token.queue_date,
    studentIdentifier: token.student_identifier,
    studentName: token.student_name,
    serviceId: token.service_id,
    serviceName: service?.name ?? 'Unknown Service',
    serviceCodePrefix: service?.code_prefix ?? 'TKN',
    nextServiceId: nextService && Number(nextService.is_active) === 1 ? nextService.id : null,
    nextServiceName: nextService && Number(nextService.is_active) === 1 ? nextService.name : null,
    nextServiceCodePrefix:
      nextService && Number(nextService.is_active) === 1 ? nextService.code_prefix : null,
    counterId: token.counter_id,
    counterName: counter?.name ?? null,
    status: token.status,
    priority: Number(token.priority),
    isReserved: Number(token.is_reserved ?? 0) === 1,
    deskState: deskStats.deskState,
    deskOpeningHours: service?.opening_hours ?? '09:30 AM – 04:30 PM',
    deskNextOpenLabel: service?.next_open_label ?? 'Tomorrow 09:30 AM IST',
    requeueCount: Number(token.requeue_count),
    delayCount: Number(token.delay_count ?? 0),
    precheckReady: Number(token.precheck_ready ?? 0) === 1,
    positionAhead,
    etaSec,
    createdAt: token.created_at,
    calledAt: token.called_at,
    servingStartedAt: token.serving_started_at,
    completedAt: token.completed_at,
    skippedAt: token.skipped_at,
    graceExpiresAt,
    canRequeue,
  };
}

export async function getTokenStatusById(
  db: D1LikeDatabase,
  tokenId: string
): Promise<TokenStatusDetail | null> {
  const token = await db
    .prepare(`SELECT * FROM tokens WHERE id = ? LIMIT 1`)
    .bind(tokenId)
    .first<TokenRow>();
  if (!token) return null;
  return buildTokenStatusDetail(db, token);
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export async function lookupTokensByQuery(
  db: D1LikeDatabase,
  rawQuery: string
): Promise<TokenStatusDetail[]> {
  const cleaned = rawQuery.trim();
  if (cleaned.length < 2) return [];

  const queueDate = getIstQueueDate();
  const normalizedUpper = cleaned.toUpperCase();
  const usePartial = cleaned.length >= 3;
  const escapedPartial = `%${escapeLikePattern(normalizedUpper)}%`;

  const { results: rows } = usePartial
    ? await db
        .prepare(
          `SELECT * FROM tokens
           WHERE queue_date = ?
             AND (
               UPPER(token_code) = ?
               OR UPPER(student_identifier) = ?
               OR UPPER(token_code) LIKE ? ESCAPE '\\'
               OR UPPER(student_identifier) LIKE ? ESCAPE '\\'
             )
           ORDER BY
             CASE status
               WHEN 'CALLED' THEN 0
               WHEN 'SERVING' THEN 1
               WHEN 'WAITING' THEN 2
               WHEN 'SKIPPED' THEN 3
               ELSE 4
             END ASC,
             created_at DESC
           LIMIT 5`
        )
        .bind(queueDate, normalizedUpper, normalizedUpper, escapedPartial, escapedPartial)
        .all<TokenRow>()
    : await db
        .prepare(
          `SELECT * FROM tokens
           WHERE queue_date = ?
             AND (UPPER(token_code) = ? OR UPPER(student_identifier) = ?)
           ORDER BY
             CASE status
               WHEN 'CALLED' THEN 0
               WHEN 'SERVING' THEN 1
               WHEN 'WAITING' THEN 2
               WHEN 'SKIPPED' THEN 3
               ELSE 4
             END ASC,
             created_at DESC
           LIMIT 5`
        )
        .bind(queueDate, normalizedUpper, normalizedUpper)
        .all<TokenRow>();

  const out: TokenStatusDetail[] = [];
  for (const row of rows) {
    const detail = await buildTokenStatusDetail(db, row);
    out.push({
      ...detail,
      studentIdentifier: maskStudentIdentifier(detail.studentIdentifier),
      studentName: maskStudentName(detail.studentName),
    });
  }
  return out;
}

export async function getNextSequenceNumber(
  db: D1LikeDatabase,
  serviceId: string,
  queueDate: string
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COALESCE(MAX(sequence_number), 0) as max_seq
       FROM tokens
       WHERE service_id = ? AND queue_date = ?`
    )
    .bind(serviceId, queueDate)
    .first<{ max_seq: number }>();
  return Number(row?.max_seq ?? 0) + 1;
}

/**
 * Allocates the visible token slot number (1..maxQueueCapacity, default 999) based on
 * currently active tokens (WAITING / CALLED / SERVING):
 * - If active queue is empty (0 candidates), resets cleanly back to slot 1 (e.g. DOC-001).
 * - If activeCount >= maxQueueCapacity, marks queue as FULL (Temporarily Closed).
 * - Otherwise increments from the highest active slot up to maxQueueCapacity, or wraps to
 *   the lowest freed slot in 1..maxQueueCapacity so slots recycle automatically as staff serve.
 */
async function allocateActiveDisplaySlot(
  db: D1LikeDatabase,
  serviceId: string,
  codePrefix: string,
  queueDate: string,
  maxQueueCapacity: number
): Promise<{ full: true; activeCount: number } | { full: false; slot: number; activeCount: number }> {
  const { results: activeRows } = await db
    .prepare(
      `SELECT token_code FROM tokens
       WHERE service_id = ? AND queue_date = ? AND status IN ('WAITING', 'CALLED', 'SERVING')`
    )
    .bind(serviceId, queueDate)
    .all<{ token_code: string }>();

  const activeCount = activeRows.length;
  if (activeCount >= maxQueueCapacity) {
    return { full: true, activeCount };
  }
  if (activeCount === 0) {
    return { full: false, slot: 1, activeCount: 0 };
  }

  const prefixUpper = `${codePrefix.toUpperCase()}-`;
  const usedSlots = new Set<number>();
  let maxUsed = 0;

  for (const r of activeRows) {
    if (r.token_code.toUpperCase().startsWith(prefixUpper)) {
      const num = Number.parseInt(r.token_code.slice(prefixUpper.length), 10);
      if (Number.isFinite(num) && num >= 1 && num <= maxQueueCapacity) {
        usedSlots.add(num);
        if (num > maxUsed) maxUsed = num;
      }
    }
  }

  if (maxUsed < maxQueueCapacity) {
    return { full: false, slot: maxUsed + 1, activeCount };
  }

  for (let candidate = 1; candidate <= maxQueueCapacity; candidate++) {
    if (!usedSlots.has(candidate)) {
      return { full: false, slot: candidate, activeCount };
    }
  }

  return { full: true, activeCount };
}

export async function joinQueueToken(
  db: D1LikeDatabase,
  serviceId: string,
  studentIdentifier: string,
  studentName?: string,
  reserveForClosed: boolean = false
): Promise<
  | { ok: true; token: TokenStatusDetail; alreadyActive: boolean }
  | { ok: false; status: number; error: string }
> {
  const service = await getServiceById(db, serviceId);
  if (!service || Number(service.is_active) !== 1) {
    return { ok: false, status: 404, error: 'Selected service is unavailable or inactive.' };
  }

  const queueDate = getIstQueueDate();
  const normalizedId = studentIdentifier.trim().toUpperCase();
  const cleanName = studentName?.trim() || null;

  // Duplicate prevention: only ONE active token per student_identifier + service_id + queue_date
  const existing = await db
    .prepare(
      `SELECT * FROM tokens
       WHERE LOWER(student_identifier) = LOWER(?)
         AND service_id = ?
         AND queue_date = ?
         AND status IN ('WAITING', 'CALLED', 'SERVING')
       ORDER BY created_at DESC
       LIMIT 1`
    )
    .bind(normalizedId, serviceId, queueDate)
    .first<TokenRow>();

  if (existing) {
    const detail = await buildTokenStatusDetail(db, existing);
    return { ok: true, token: detail, alreadyActive: true };
  }

  const maxQueueCapacity = Math.max(1, Math.min(999, Number(service.max_queue_capacity ?? 999)));
  const slotAlloc = await allocateActiveDisplaySlot(
    db,
    serviceId,
    service.code_prefix,
    queueDate,
    maxQueueCapacity
  );

  if (slotAlloc.full) {
    return {
      ok: false,
      status: 409,
      error: `${service.name} is temporarily closed — queue is full (${maxQueueCapacity}/${maxQueueCapacity} slots occupied). It will reopen automatically as soon as a slot frees up.`,
    };
  }

  // Check counter state for closed-desk handling & reservation
  const counterCounts = await db
    .prepare(
      `SELECT
         COUNT(*) as total,
         SUM(CASE WHEN status = 'OPEN' THEN 1 ELSE 0 END) as open_cnt,
         SUM(CASE WHEN status = 'PAUSED' THEN 1 ELSE 0 END) as paused_cnt
       FROM counters
       WHERE service_id = ?`
    )
    .bind(serviceId)
    .first<{ total: number; open_cnt: number | null; paused_cnt: number | null }>();

  const totalCounters = Number(counterCounts?.total ?? 0);
  const openCnt = Number(counterCounts?.open_cnt ?? 0);
  const pausedCnt = Number(counterCounts?.paused_cnt ?? 0);
  const isDeskClosed = totalCounters > 0 && openCnt === 0 && pausedCnt === 0;

  if (isDeskClosed && !reserveForClosed) {
    const hours = service.opening_hours ?? '09:30 AM – 04:30 PM';
    const nextOpen = service.next_open_label ?? 'Tomorrow 09:30 AM IST';
    return {
      ok: false,
      status: 409,
      error: `${service.name} is currently closed. Next opening: ${nextOpen} (Hours: ${hours}). Use Reserve Token to book your spot for the next opening.`,
    };
  }

  const isReservedFlag = isDeskClosed && reserveForClosed ? 1 : 0;
  const seq = await getNextSequenceNumber(db, serviceId, queueDate);
  const tokenCode = formatTokenCode(service.code_prefix, slotAlloc.slot);
  const id = generateId('tkn');
  const now = nowIso();
  const sortTs = Date.now();

  await db
    .prepare(
      `INSERT INTO tokens (
         id, token_code, sequence_number, queue_date,
         student_identifier, student_name, service_id, counter_id,
         status, priority, is_reserved, requeue_count, sort_timestamp, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'WAITING', 0, ?, 0, ?, ?)`
    )
    .bind(id, tokenCode, seq, queueDate, normalizedId, cleanName, serviceId, isReservedFlag, sortTs, now)
    .run();

  await logTokenEvent(db, id, 'CREATED', null, {
    serviceId,
    tokenCode,
    studentIdentifier: normalizedId,
    isReserved: isReservedFlag === 1,
  });

  const created = await db.prepare(`SELECT * FROM tokens WHERE id = ?`).bind(id).first<TokenRow>();
  if (!created) {
    return { ok: false, status: 500, error: 'Failed to create token.' };
  }
  const detail = await buildTokenStatusDetail(db, created);
  return { ok: true, token: detail, alreadyActive: false };
}

export async function getWaitingTokensForService(
  db: D1LikeDatabase,
  serviceId: string,
  queueDate: string = getIstQueueDate()
): Promise<TokenRow[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM tokens
       WHERE service_id = ? AND queue_date = ? AND status = 'WAITING'
       ORDER BY priority DESC, sort_timestamp ASC, created_at ASC`
    )
    .bind(serviceId, queueDate)
    .all<TokenRow>();
  return results;
}

export async function getSkippedTokensForService(
  db: D1LikeDatabase,
  serviceId: string,
  queueDate: string = getIstQueueDate()
): Promise<TokenRow[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM tokens
       WHERE service_id = ? AND queue_date = ? AND status = 'SKIPPED'
       ORDER BY skipped_at DESC`
    )
    .bind(serviceId, queueDate)
    .all<TokenRow>();
  return results;
}

function buildTokenDetailFromContext(
  token: TokenRow,
  service: {
    name: string;
    codePrefix: string;
    nextServiceId?: string | null;
    nextServiceName?: string | null;
    nextServiceCodePrefix?: string | null;
    rollingAvgSec: number;
    openingHours: string;
    nextOpenLabel: string;
    deskState: DeskState;
    openCounters: number;
  },
  counterName: string | null,
  positionAhead: number
): TokenStatusDetail {
  const etaSec =
    token.status === 'WAITING'
      ? computeEtaSec(positionAhead + 1, service.rollingAvgSec, service.openCounters)
      : 0;

  let graceExpiresAt: string | null = null;
  let canRequeue = false;
  if (token.status === 'SKIPPED' && token.skipped_at) {
    const skippedMs = parseTimestampMs(token.skipped_at);
    const expiresMs = skippedMs + GRACE_PERIOD_MS;
    graceExpiresAt = new Date(expiresMs).toISOString();
    canRequeue = Number(token.requeue_count) === 0 && Date.now() <= expiresMs;
  }

  return {
    id: token.id,
    tokenCode: token.token_code,
    sequenceNumber: Number(token.sequence_number),
    queueDate: token.queue_date,
    studentIdentifier: token.student_identifier,
    studentName: token.student_name,
    serviceId: token.service_id,
    serviceName: service.name,
    serviceCodePrefix: service.codePrefix,
    nextServiceId: service.nextServiceId ?? null,
    nextServiceName: service.nextServiceName ?? null,
    nextServiceCodePrefix: service.nextServiceCodePrefix ?? null,
    counterId: token.counter_id,
    counterName,
    status: token.status,
    priority: Number(token.priority),
    isReserved: Number(token.is_reserved ?? 0) === 1,
    deskState: service.deskState,
    deskOpeningHours: service.openingHours,
    deskNextOpenLabel: service.nextOpenLabel,
    requeueCount: Number(token.requeue_count),
    delayCount: Number(token.delay_count ?? 0),
    precheckReady: Number(token.precheck_ready ?? 0) === 1,
    positionAhead,
    etaSec,
    createdAt: token.created_at,
    calledAt: token.called_at,
    servingStartedAt: token.serving_started_at,
    completedAt: token.completed_at,
    skippedAt: token.skipped_at,
    graceExpiresAt,
    canRequeue,
  };
}

export async function getCounterQueueDetails(
  db: D1LikeDatabase,
  counterId: string
): Promise<{ waiting: TokenStatusDetail[]; skipped: TokenStatusDetail[] } | null> {
  const counter = await db
    .prepare(`SELECT * FROM counters WHERE id = ? LIMIT 1`)
    .bind(counterId)
    .first<CounterRow>();
  if (!counter) return null;

  const queueDate = getIstQueueDate();
  const [service, waitingRows, skippedRows, agg] = await Promise.all([
    getServiceById(db, counter.service_id),
    getWaitingTokensForService(db, counter.service_id, queueDate),
    getSkippedTokensForService(db, counter.service_id, queueDate),
    fetchAggregatedServiceStats(db, queueDate),
  ]);

  const nextService = service?.next_service_id
    ? await getServiceById(db, service.next_service_id)
    : null;
  const maxQueueCapacity = Math.max(1, Math.min(999, Number(service?.max_queue_capacity ?? 999)));
  const deskStats = deriveServiceDeskState(counter.service_id, maxQueueCapacity, agg);
  const serviceCtx = {
    name: service?.name ?? 'Unknown Service',
    codePrefix: service?.code_prefix ?? 'TKN',
    nextServiceId: nextService && Number(nextService.is_active) === 1 ? nextService.id : null,
    nextServiceName: nextService && Number(nextService.is_active) === 1 ? nextService.name : null,
    nextServiceCodePrefix:
      nextService && Number(nextService.is_active) === 1 ? nextService.code_prefix : null,
    rollingAvgSec: Number(service?.rolling_avg_sec ?? 180),
    openingHours: service?.opening_hours ?? '09:30 AM – 04:30 PM',
    nextOpenLabel: service?.next_open_label ?? 'Tomorrow 09:30 AM IST',
    deskState: deskStats.deskState,
    openCounters: deskStats.openCounters,
  };

  // Waiting rows are already sorted by priority DESC, sort_timestamp ASC, created_at ASC
  const waiting = waitingRows.map((row, idx) =>
    buildTokenDetailFromContext(row, serviceCtx, null, idx)
  );
  const skipped = skippedRows.map((row) =>
    buildTokenDetailFromContext(row, serviceCtx, counter.name, 0)
  );

  return { waiting, skipped };
}

export async function listCountersWithDetails(
  db: D1LikeDatabase,
  precomputedAgg?: AggregatedCounts
): Promise<CounterWithDetails[]> {
  const queueDate = getIstQueueDate();
  const [{ results: rows }, { results: activeTokens }, { results: allServices }, agg] =
    await Promise.all([
      db
        .prepare(
          `SELECT
             c.id, c.name, c.service_id, c.current_staff_id, c.status,
             s.name as service_name, s.code_prefix as service_code_prefix,
             s.next_service_id as next_service_id,
             s.rolling_avg_sec as rolling_avg_sec,
             s.opening_hours as opening_hours, s.next_open_label as next_open_label,
             s.max_queue_capacity as max_queue_capacity,
             u.name as staff_name
           FROM counters c
           JOIN services s ON s.id = c.service_id
           LEFT JOIN users u ON u.id = c.current_staff_id
           ORDER BY c.created_at ASC`
        )
        .all<{
          id: string;
          name: string;
          service_id: string;
          current_staff_id: string | null;
          status: CounterStatus;
          service_name: string;
          service_code_prefix: string;
          next_service_id: string | null;
          rolling_avg_sec: number;
          opening_hours: string | null;
          next_open_label: string | null;
          max_queue_capacity: number | null;
          staff_name: string | null;
        }>(),
      db
        .prepare(
          `SELECT * FROM tokens
           WHERE queue_date = ? AND status IN ('CALLED', 'SERVING') AND counter_id IS NOT NULL
           ORDER BY called_at DESC`
        )
        .bind(queueDate)
        .all<TokenRow>(),
      db.prepare(`SELECT * FROM services`).all<ServiceRow>(),
      precomputedAgg ? Promise.resolve(precomputedAgg) : fetchAggregatedServiceStats(db, queueDate),
    ]);

  const serviceLookup = new Map(allServices.map((s) => [s.id, s]));
  const activeByCounter = new Map<string, TokenRow>();
  for (const tok of activeTokens) {
    if (tok.counter_id && !activeByCounter.has(tok.counter_id)) {
      activeByCounter.set(tok.counter_id, tok);
    }
  }

  return rows.map((row) => {
    const maxQueueCapacity = Math.max(1, Math.min(999, Number(row.max_queue_capacity ?? 999)));
    const deskStats = deriveServiceDeskState(row.service_id, maxQueueCapacity, agg);
    const activeToken = activeByCounter.get(row.id) ?? null;
    const nextSvcRaw = row.next_service_id ? serviceLookup.get(row.next_service_id) ?? null : null;
    const nextSvc = nextSvcRaw && Number(nextSvcRaw.is_active) === 1 ? nextSvcRaw : null;

    return {
      id: row.id,
      name: row.name,
      serviceId: row.service_id,
      serviceName: row.service_name,
      serviceCodePrefix: row.service_code_prefix,
      nextServiceId: nextSvc?.id ?? null,
      nextServiceName: nextSvc?.name ?? null,
      nextServiceCodePrefix: nextSvc?.code_prefix ?? null,
      openingHours: row.opening_hours ?? '09:30 AM – 04:30 PM',
      nextOpenLabel: row.next_open_label ?? 'Tomorrow 09:30 AM IST',
      maxQueueCapacity,
      isQueueFull: deskStats.isQueueFull,
      currentStaffId: row.current_staff_id,
      currentStaffName: row.staff_name,
      status: row.status,
      currentToken: activeToken
        ? buildTokenDetailFromContext(
            activeToken,
            {
              name: row.service_name,
              codePrefix: row.service_code_prefix,
              nextServiceId: nextSvc?.id ?? null,
              nextServiceName: nextSvc?.name ?? null,
              nextServiceCodePrefix: nextSvc?.code_prefix ?? null,
              rollingAvgSec: Number(row.rolling_avg_sec ?? 180),
              openingHours: row.opening_hours ?? '09:30 AM – 04:30 PM',
              nextOpenLabel: row.next_open_label ?? 'Tomorrow 09:30 AM IST',
              deskState: deskStats.deskState,
              openCounters: deskStats.openCounters,
            },
            row.name,
            0
          )
        : null,
      waitingCount: deskStats.waitingCount,
      inServiceCount: deskStats.inServiceCount,
      activeCount: deskStats.activeCount,
    };
  });
}

/**
 * Atomic Call-Next logic (executed inside QueueHub serialized lock).
 */
export async function executeCallNext(
  db: D1LikeDatabase,
  counterId: string,
  actorId: string
): Promise<
  | { ok: true; token: TokenStatusDetail; counterName: string; serviceName: string }
  | { ok: false; status: number; error: string }
> {
  const counter = await db
    .prepare(`SELECT * FROM counters WHERE id = ? LIMIT 1`)
    .bind(counterId)
    .first<CounterRow>();

  if (!counter) {
    return { ok: false, status: 404, error: 'Counter not found.' };
  }
  if (counter.status !== 'OPEN') {
    return {
      ok: false,
      status: 409,
      error: `Counter "${counter.name}" is currently ${counter.status}. Switch it to OPEN before calling next.`,
    };
  }

  const queueDate = getIstQueueDate();

  // Check if counter already has an unfinished CALLED/SERVING token
  const active = await db
    .prepare(
      `SELECT * FROM tokens
       WHERE counter_id = ? AND queue_date = ? AND status IN ('CALLED', 'SERVING')
       LIMIT 1`
    )
    .bind(counterId, queueDate)
    .first<TokenRow>();

  if (active) {
    return {
      ok: false,
      status: 409,
      error: `Complete or skip current token ${active.token_code} before calling the next student.`,
    };
  }

  const nextToken = await db
    .prepare(
      `SELECT * FROM tokens
       WHERE service_id = ? AND queue_date = ? AND status = 'WAITING'
       ORDER BY priority DESC, sort_timestamp ASC, created_at ASC
       LIMIT 1`
    )
    .bind(counter.service_id, queueDate)
    .first<TokenRow>();

  if (!nextToken) {
    return { ok: false, status: 404, error: 'No waiting tokens in this service queue.' };
  }

  const calledAt = nowIso();
  await db
    .prepare(
      `UPDATE tokens
       SET status = 'CALLED', counter_id = ?, called_at = ?
       WHERE id = ? AND status = 'WAITING'`
    )
    .bind(counterId, calledAt, nextToken.id)
    .run();

  await logTokenEvent(db, nextToken.id, 'CALLED', actorId, {
    counterId,
    counterName: counter.name,
    tokenCode: nextToken.token_code,
  });

  const updated = await db
    .prepare(`SELECT * FROM tokens WHERE id = ?`)
    .bind(nextToken.id)
    .first<TokenRow>();
  if (!updated) {
    return { ok: false, status: 500, error: 'Failed to reload called token.' };
  }

  const detail = await buildTokenStatusDetail(db, updated);
  return {
    ok: true,
    token: detail,
    counterName: counter.name,
    serviceName: detail.serviceName,
  };
}

/**
 * Transitions a token to SERVING, SERVED, SKIPPED, or CANCELLED with strict state validation
 * and EMA rolling_avg_sec updates on SERVED.
 */
export async function transitionTokenState(
  db: D1LikeDatabase,
  tokenId: string,
  targetStatus: 'SERVING' | 'SERVED' | 'SKIPPED' | 'CANCELLED',
  actorId: string | null
): Promise<
  | {
      ok: true;
      token: TokenStatusDetail;
      serviceRollingAvgSec: number;
      slotFreed: boolean;
      availableSlots: number;
      maxQueueCapacity: number;
      serviceName: string;
    }
  | { ok: false; status: number; error: string }
> {
  const token = await db
    .prepare(`SELECT * FROM tokens WHERE id = ? LIMIT 1`)
    .bind(tokenId)
    .first<TokenRow>();

  if (!token) {
    return { ok: false, status: 404, error: 'Token not found.' };
  }

  if (!isValidStatusTransition(token.status, targetStatus)) {
    return {
      ok: false,
      status: 409,
      error: `Invalid transition from ${token.status} to ${targetStatus}.`,
    };
  }

  const now = nowIso();
  const service = await getServiceById(db, token.service_id);
  const maxQueueCapacity = Math.max(1, Math.min(999, Number(service?.max_queue_capacity ?? 999)));
  const prevActiveCount = await countActiveForService(db, token.service_id, token.queue_date);
  const wasFull = prevActiveCount >= maxQueueCapacity;
  let updatedRollingAvg = Number(service?.rolling_avg_sec ?? 180);

  if (targetStatus === 'SERVING') {
    await db
      .prepare(`UPDATE tokens SET status = 'SERVING', serving_started_at = ? WHERE id = ?`)
      .bind(now, tokenId)
      .run();
    await logTokenEvent(db, tokenId, 'SERVING', actorId, { counterId: token.counter_id });
  } else if (targetStatus === 'SERVED') {
    const startTs = parseTimestampMs(token.serving_started_at || token.called_at || token.created_at);
    const durationSec = Math.round((Date.now() - startTs) / 1000);
    updatedRollingAvg = computeRollingAvgSec(updatedRollingAvg, durationSec);

    await db
      .prepare(`UPDATE tokens SET status = 'SERVED', completed_at = ? WHERE id = ?`)
      .bind(now, tokenId)
      .run();

    await db
      .prepare(`UPDATE services SET rolling_avg_sec = ? WHERE id = ?`)
      .bind(updatedRollingAvg, token.service_id)
      .run();

    await logTokenEvent(db, tokenId, 'SERVED', actorId, {
      counterId: token.counter_id,
      durationSec,
      rollingAvgSec: updatedRollingAvg,
    });
  } else if (targetStatus === 'SKIPPED') {
    await db
      .prepare(`UPDATE tokens SET status = 'SKIPPED', skipped_at = ? WHERE id = ?`)
      .bind(now, tokenId)
      .run();
    await logTokenEvent(db, tokenId, 'SKIPPED', actorId, { counterId: token.counter_id });
  } else if (targetStatus === 'CANCELLED') {
    await db
      .prepare(`UPDATE tokens SET status = 'CANCELLED', completed_at = ? WHERE id = ?`)
      .bind(now, tokenId)
      .run();
    await logTokenEvent(db, tokenId, 'CANCELLED', actorId, { previousStatus: token.status });
  }

  const newActiveCount = await countActiveForService(db, token.service_id, token.queue_date);
  const slotFreed = wasFull && newActiveCount < maxQueueCapacity;
  const availableSlots = Math.max(0, maxQueueCapacity - newActiveCount);

  const refreshed = await db
    .prepare(`SELECT * FROM tokens WHERE id = ?`)
    .bind(tokenId)
    .first<TokenRow>();
  if (!refreshed) {
    return { ok: false, status: 500, error: 'Failed to reload updated token.' };
  }

  return {
    ok: true,
    token: await buildTokenStatusDetail(db, refreshed),
    serviceRollingAvgSec: updatedRollingAvg,
    slotFreed,
    availableSlots,
    maxQueueCapacity,
    serviceName: service?.name ?? 'Campus Desk',
  };
}

/**
 * Atomic Multi-Counter Transfer (executed inside QueueHub serialized lock).
 * Preserves original token_code, allocates fresh sequence_number in target service, sets priority = 1.
 */
export async function executeTransferToken(
  db: D1LikeDatabase,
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
      sourceSlotFreed: boolean;
      sourceAvailableSlots: number;
      sourceMaxCapacity: number;
    }
  | { ok: false; status: number; error: string }
> {
  const token = await db
    .prepare(`SELECT * FROM tokens WHERE id = ? LIMIT 1`)
    .bind(tokenId)
    .first<TokenRow>();

  if (!token) {
    return { ok: false, status: 404, error: 'Token not found.' };
  }
  if (token.status !== 'SERVING' && token.status !== 'CALLED') {
    return {
      ok: false,
      status: 409,
      error: `Only CALLED or SERVING tokens can be transferred (current: ${token.status}).`,
    };
  }
  if (token.service_id === targetServiceId) {
    return { ok: false, status: 409, error: 'Token is already in the selected service.' };
  }

  const fromService = await getServiceById(db, token.service_id);
  const toService = await getServiceById(db, targetServiceId);
  if (!toService || Number(toService.is_active) !== 1) {
    return { ok: false, status: 404, error: 'Target service not found or inactive.' };
  }

  const targetCap = Math.max(1, Math.min(999, Number(toService.max_queue_capacity ?? 999)));
  const targetActive = await countActiveForService(db, targetServiceId, token.queue_date);
  if (targetActive >= targetCap) {
    return {
      ok: false,
      status: 409,
      error: `${toService.name} is temporarily closed (${targetCap}/${targetCap} slots full).`,
    };
  }

  const sourceCap = Math.max(1, Math.min(999, Number(fromService?.max_queue_capacity ?? 999)));
  const prevSourceActive = await countActiveForService(db, token.service_id, token.queue_date);
  const sourceWasFull = prevSourceActive >= sourceCap;

  const newSeq = await getNextSequenceNumber(db, targetServiceId, token.queue_date);
  const newSortTs = Date.now();

  await db
    .prepare(
      `UPDATE tokens
       SET service_id = ?,
           sequence_number = ?,
           counter_id = NULL,
           status = 'WAITING',
           priority = 1,
           is_reserved = 0,
           sort_timestamp = ?,
           called_at = NULL,
           serving_started_at = NULL
       WHERE id = ?`
    )
    .bind(targetServiceId, newSeq, newSortTs, tokenId)
    .run();

  await logTokenEvent(db, tokenId, 'TRANSFERRED', actorId, {
    fromServiceId: token.service_id,
    fromServiceName: fromService?.name ?? 'Unknown',
    toServiceId: targetServiceId,
    toServiceName: toService.name,
    preservedTokenCode: token.token_code,
  });

  const newSourceActive = await countActiveForService(db, token.service_id, token.queue_date);
  const sourceSlotFreed = sourceWasFull && newSourceActive < sourceCap;
  const sourceAvailableSlots = Math.max(0, sourceCap - newSourceActive);

  const refreshed = await db
    .prepare(`SELECT * FROM tokens WHERE id = ?`)
    .bind(tokenId)
    .first<TokenRow>();
  if (!refreshed) {
    return { ok: false, status: 500, error: 'Failed to load transferred token.' };
  }

  return {
    ok: true,
    token: await buildTokenStatusDetail(db, refreshed),
    fromServiceId: token.service_id,
    fromServiceName: fromService?.name ?? 'Previous Desk',
    toServiceName: toService.name,
    sourceSlotFreed,
    sourceAvailableSlots,
    sourceMaxCapacity: sourceCap,
  };
}

/**
 * Atomic Grace-Period +3 Re-Queue (executed inside QueueHub serialized lock).
 */
export async function executeRequeueToken(
  db: D1LikeDatabase,
  tokenId: string
): Promise<{ ok: true; token: TokenStatusDetail } | { ok: false; status: number; error: string }> {
  const token = await db
    .prepare(`SELECT * FROM tokens WHERE id = ? LIMIT 1`)
    .bind(tokenId)
    .first<TokenRow>();

  if (!token) {
    return { ok: false, status: 404, error: 'Token not found.' };
  }
  if (token.status !== 'SKIPPED') {
    return {
      ok: false,
      status: 409,
      error: `Only SKIPPED tokens can be re-queued (current status: ${token.status}).`,
    };
  }
  if (Number(token.requeue_count) >= 1) {
    return {
      ok: false,
      status: 409,
      error: 'This token has already used its one-time grace-period re-queue.',
    };
  }

  const skippedMs = parseTimestampMs(token.skipped_at);
  if (Date.now() - skippedMs > GRACE_PERIOD_MS) {
    return {
      ok: false,
      status: 409,
      error: 'The 10-minute grace period has expired. Please generate a fresh token.',
    };
  }

  // Find waiting tokens in the same service ordered by priority DESC, sort_timestamp ASC
  const waiting = await getWaitingTokensForService(db, token.service_id, token.queue_date);
  let newSortTs = Date.now();

  if (waiting.length >= 3) {
    // Insert right after the 3rd waiting token (+3 offset)
    const third = waiting[2];
    const fourth = waiting[3];
    if (fourth && fourth.sort_timestamp > third.sort_timestamp + 1) {
      newSortTs = Math.floor((third.sort_timestamp + fourth.sort_timestamp) / 2);
    } else {
      newSortTs = third.sort_timestamp + 1;
    }
  }

  await db
    .prepare(
      `UPDATE tokens
       SET status = 'WAITING',
           counter_id = NULL,
           requeue_count = requeue_count + 1,
           sort_timestamp = ?,
           priority = 0,
           skipped_at = NULL
       WHERE id = ? AND status = 'SKIPPED'`
    )
    .bind(newSortTs, tokenId)
    .run();

  await logTokenEvent(db, tokenId, 'REQUEUED', null, {
    insertedAfterPosition: Math.min(3, waiting.length),
    newSortTimestamp: newSortTs,
  });

  const refreshed = await db
    .prepare(`SELECT * FROM tokens WHERE id = ?`)
    .bind(tokenId)
    .first<TokenRow>();
  if (!refreshed) {
    return { ok: false, status: 500, error: 'Failed to reload re-queued token.' };
  }

  return { ok: true, token: await buildTokenStatusDetail(db, refreshed) };
}

/**
 * Atomic Proactive +3 Slot Delay for WAITING students (executed inside QueueHub serialized lock).
 */
export async function executeDelayToken(
  db: D1LikeDatabase,
  tokenId: string
): Promise<
  | { ok: true; token: TokenStatusDetail; shiftedSlots: number }
  | { ok: false; status: number; error: string }
> {
  const token = await db
    .prepare(`SELECT * FROM tokens WHERE id = ? LIMIT 1`)
    .bind(tokenId)
    .first<TokenRow>();

  if (!token) {
    return { ok: false, status: 404, error: 'Token not found.' };
  }
  if (token.status !== 'WAITING') {
    return {
      ok: false,
      status: 409,
      error: `Only WAITING tokens can be delayed (current status: ${token.status}).`,
    };
  }
  if (Number(token.delay_count ?? 0) >= 1) {
    return {
      ok: false,
      status: 409,
      error: 'You have already used your one-time +3 slot class delay for this token.',
    };
  }

  const waiting = await getWaitingTokensForService(db, token.service_id, token.queue_date);
  const currentIdx = waiting.findIndex((w) => w.id === tokenId);
  if (currentIdx === -1 || waiting.length <= 1 || currentIdx >= waiting.length - 1) {
    return {
      ok: false,
      status: 409,
      error: 'You are already at the back of the waiting queue.',
    };
  }

  const targetAfterIdx = Math.min(waiting.length - 1, currentIdx + 3);
  const shiftedSlots = targetAfterIdx - currentIdx;
  const afterToken = waiting[targetAfterIdx];
  const nextToken = waiting[targetAfterIdx + 1];

  // Ensure any items behind the insertion point have strictly higher sort_timestamp if needed
  if (nextToken && Number(nextToken.sort_timestamp) <= Number(afterToken.sort_timestamp) + 1) {
    await db
      .prepare(
        `UPDATE tokens
         SET sort_timestamp = sort_timestamp + 2
         WHERE service_id = ?
           AND queue_date = ?
           AND status = 'WAITING'
           AND sort_timestamp >= ?
           AND id != ?`
      )
      .bind(token.service_id, token.queue_date, nextToken.sort_timestamp, tokenId)
      .run();
  }

  const newSortTs = nextToken
    ? Number(afterToken.sort_timestamp) + 1
    : Math.max(Date.now(), Number(afterToken.sort_timestamp) + 10);

  await db
    .prepare(
      `UPDATE tokens
       SET delay_count = delay_count + 1,
           priority = 0,
           sort_timestamp = ?
       WHERE id = ? AND status = 'WAITING'`
    )
    .bind(newSortTs, tokenId)
    .run();

  await logTokenEvent(db, tokenId, 'REQUEUED', null, {
    proactiveDelay: true,
    shiftedSlots,
    newSortTimestamp: newSortTs,
  });

  const refreshed = await db
    .prepare(`SELECT * FROM tokens WHERE id = ?`)
    .bind(tokenId)
    .first<TokenRow>();
  if (!refreshed) {
    return { ok: false, status: 500, error: 'Failed to reload delayed token.' };
  }

  return { ok: true, token: await buildTokenStatusDetail(db, refreshed), shiftedSlots };
}

export async function markTokenPrecheckReady(
  db: D1LikeDatabase,
  tokenId: string
): Promise<{ ok: true; token: TokenStatusDetail } | { ok: false; status: number; error: string }> {
  const token = await db
    .prepare(`SELECT * FROM tokens WHERE id = ? LIMIT 1`)
    .bind(tokenId)
    .first<TokenRow>();

  if (!token) {
    return { ok: false, status: 404, error: 'Token not found.' };
  }
  if (token.status !== 'WAITING' && token.status !== 'CALLED') {
    return {
      ok: false,
      status: 409,
      error: `Document pre-check can only be confirmed while waiting (status: ${token.status}).`,
    };
  }

  await db.prepare(`UPDATE tokens SET precheck_ready = 1 WHERE id = ?`).bind(tokenId).run();

  const refreshed = await db
    .prepare(`SELECT * FROM tokens WHERE id = ?`)
    .bind(tokenId)
    .first<TokenRow>();
  if (!refreshed) {
    return { ok: false, status: 500, error: 'Failed to reload updated token.' };
  }
  return { ok: true, token: await buildTokenStatusDetail(db, refreshed) };
}

export async function getDisplaySnapshot(db: D1LikeDatabase): Promise<DisplaySnapshot> {
  const queueDate = getIstQueueDate();
  const agg = await fetchAggregatedServiceStats(db, queueDate);
  const [counters, services] = await Promise.all([
    listCountersWithDetails(db, agg),
    listServicesWithStats(db, false, agg),
  ]);
  const serviceMap = new Map(services.map((s) => [s.id, s]));

  // Zero PII: never expose student names or identifiers on public display boards
  const nowServing = counters
    .filter((c) => serviceMap.has(c.serviceId))
    .map((c) => ({
      counterId: c.id,
      counterName: c.name,
      counterStatus: c.status,
      serviceId: c.serviceId,
      serviceName: c.serviceName,
      serviceCodePrefix: c.serviceCodePrefix,
      openingHours: c.openingHours,
      nextOpenLabel: c.nextOpenLabel,
      waitingCount: c.waitingCount,
      inServiceCount: c.inServiceCount,
      activeCount: c.activeCount,
      maxQueueCapacity: c.maxQueueCapacity,
      isQueueFull: c.isQueueFull,
      token: c.currentToken
        ? {
            id: c.currentToken.id,
            tokenCode: c.currentToken.tokenCode,
            status: c.currentToken.status,
            studentName: null,
            calledAt: c.currentToken.calledAt,
            servingStartedAt: c.currentToken.servingStartedAt,
          }
        : null,
    }));

  const { results: waitingRows } = await db
    .prepare(
      `SELECT t.*, s.name as service_name, s.code_prefix as service_code_prefix
       FROM tokens t
       JOIN services s ON s.id = t.service_id
       WHERE t.queue_date = ? AND t.status = 'WAITING' AND s.is_active = 1
       ORDER BY t.priority DESC, t.sort_timestamp ASC, t.created_at ASC
       LIMIT 30`
    )
    .bind(queueDate)
    .all<TokenRow & { service_name: string; service_code_prefix: string }>();

  const servicePosCounter = new Map<string, number>();
  const upNext = waitingRows.map((row) => {
    const pos = (servicePosCounter.get(row.service_id) ?? 0) + 1;
    servicePosCounter.set(row.service_id, pos);
    const svc = serviceMap.get(row.service_id);
    const etaSec = computeEtaSec(pos, svc?.rollingAvgSec ?? 180, svc?.openCounters ?? 1);
    return {
      id: row.id,
      tokenCode: row.token_code,
      serviceId: row.service_id,
      serviceName: row.service_name,
      serviceCodePrefix: row.service_code_prefix,
      priority: Number(row.priority),
      isReserved: Number(row.is_reserved ?? 0) === 1,
      etaSec,
      positionInService: pos,
    };
  });

  return {
    queueDate,
    serverTimeIso: nowIso(),
    nowServing,
    upNext,
    services,
  };
}

export async function getAdminAnalytics(db: D1LikeDatabase) {
  const queueDate = getIstQueueDate();

  const { results: todayTokens } = await db
    .prepare(`SELECT * FROM tokens WHERE queue_date = ? ORDER BY created_at ASC`)
    .bind(queueDate)
    .all<TokenRow>();

  const services = await listServicesWithStats(db, true);
  const serviceMap = new Map(services.map((s) => [s.id, s]));

  let servedToday = 0;
  let waitingNow = 0;
  let activeNow = 0;
  let skippedOrNoShow = 0;
  let totalServiceSec = 0;
  let durationSamples = 0;

  const hourlyMap = new Map<number, { hour: number; label: string; issued: number; served: number }>();
  for (let h = 9; h <= 18; h++) {
    const label = `${String(h).padStart(2, '0')}:00`;
    hourlyMap.set(h, { hour: h, label, issued: 0, served: 0 });
  }

  const perServiceAcc = new Map<
    string,
    {
      serviceId: string;
      serviceName: string;
      codePrefix: string;
      served: number;
      waiting: number;
      skipped: number;
      avgWaitSec: number;
    }
  >();

  for (const svc of services) {
    perServiceAcc.set(svc.id, {
      serviceId: svc.id,
      serviceName: svc.name,
      codePrefix: svc.codePrefix,
      served: 0,
      waiting: 0,
      skipped: 0,
      avgWaitSec: svc.rollingAvgSec,
    });
  }

  for (const t of todayTokens) {
    const bucket = perServiceAcc.get(t.service_id);
    const createdHour = getIstHour(t.created_at);
    if (!hourlyMap.has(createdHour)) {
      hourlyMap.set(createdHour, {
        hour: createdHour,
        label: `${String(createdHour).padStart(2, '0')}:00`,
        issued: 0,
        served: 0,
      });
    }
    hourlyMap.get(createdHour)!.issued += 1;

    if (t.status === 'SERVED') {
      servedToday += 1;
      if (bucket) bucket.served += 1;
      const doneHour = getIstHour(t.completed_at || t.created_at);
      if (hourlyMap.has(doneHour)) {
        hourlyMap.get(doneHour)!.served += 1;
      }
      if (t.completed_at && (t.serving_started_at || t.called_at)) {
        const startMs = parseTimestampMs(t.serving_started_at || t.called_at);
        const endMs = parseTimestampMs(t.completed_at);
        const sec = Math.max(30, Math.min(1800, Math.round((endMs - startMs) / 1000)));
        totalServiceSec += sec;
        durationSamples += 1;
      }
    } else if (t.status === 'WAITING') {
      waitingNow += 1;
      activeNow += 1;
      if (bucket) bucket.waiting += 1;
    } else if (t.status === 'CALLED' || t.status === 'SERVING') {
      activeNow += 1;
    } else if (t.status === 'SKIPPED') {
      skippedOrNoShow += 1;
      if (bucket) bucket.skipped += 1;
    }
  }

  const avgServiceSec =
    durationSamples > 0
      ? Math.round(totalServiceSec / durationSamples)
      : Math.round(
          services.reduce((acc, s) => acc + s.rollingAvgSec, 0) / Math.max(1, services.length)
        );

  const concluded = servedToday + skippedOrNoShow;
  const noShowRatePct = concluded > 0 ? Math.round((skippedOrNoShow / concluded) * 1000) / 10 : 0;

  const hourlyTraffic = Array.from(hourlyMap.values()).sort((a, b) => a.hour - b.hour);
  const serviceBreakdown = Array.from(perServiceAcc.values()).map((item) => ({
    ...item,
    avgWaitMin: Math.round((item.avgWaitSec / 60) * 10) / 10,
    openCounters: serviceMap.get(item.serviceId)?.openCounters ?? 0,
  }));

  const { results: recentEvents } = await db
    .prepare(
      `SELECT
         e.id, e.token_id, e.action, e.actor_id, e.metadata, e.created_at,
         t.token_code, t.student_identifier,
         s.name as service_name,
         u.name as actor_name
       FROM token_events e
       JOIN tokens t ON t.id = e.token_id
       JOIN services s ON s.id = t.service_id
       LEFT JOIN users u ON u.id = e.actor_id
       ORDER BY e.created_at DESC
       LIMIT 25`
    )
    .all<{
      id: string;
      token_id: string;
      action: TokenEventAction;
      actor_id: string | null;
      metadata: string | null;
      created_at: string;
      token_code: string;
      student_identifier: string;
      service_name: string;
      actor_name: string | null;
    }>();

  const signedDocsRow = await db
    .prepare(`SELECT COUNT(*) as cnt FROM documents WHERE status = 'SIGNED'`)
    .first<{ cnt: number }>()
    .catch(() => ({ cnt: 0 }));
  const signedCertificates = Number(signedDocsRow?.cnt ?? 0);
  const minutesSaved = signedCertificates * 15;
  const hoursSaved = Math.round((minutesSaved / 60) * 10) / 10;

  return {
    queueDate,
    kpis: {
      servedToday,
      waitingNow,
      activeNow,
      avgServiceSec,
      noShowRatePct,
      totalIssuedToday: todayTokens.length,
    },
    zeroQueueImpact: {
      signedCertificates,
      minutesSaved,
      hoursSaved,
    },
    hourlyTraffic,
    serviceBreakdown,
    recentEvents: recentEvents.map((e) => ({
      id: e.id,
      tokenId: e.token_id,
      tokenCode: e.token_code,
      studentIdentifier: e.student_identifier,
      serviceName: e.service_name,
      action: e.action,
      actorName: e.actor_name ?? 'System / Student',
      createdAt: e.created_at,
      metadata: e.metadata ? safeJsonParse(e.metadata) : null,
    })),
  };
}

function safeJsonParse(raw: string): Record<string, unknown> | null {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

interface DocumentRow {
  id: string;
  cert_id: string;
  template_type: DocumentTemplateType;
  student_name: string;
  guardian_name: string;
  roll_number: string;
  course: string;
  semester: string;
  session: string;
  purpose: string;
  status: DocumentStatus;
  signer_name: string | null;
  signer_designation: string | null;
  signature_hash: string | null;
  issued_at: string | null;
  revoked_at: string | null;
  revoke_reason: string | null;
  created_at: string;
}

function mapDocumentRow(row: DocumentRow): DocumentRecord {
  return {
    id: row.id,
    certId: row.cert_id,
    templateType: row.template_type,
    studentName: row.student_name,
    guardianName: row.guardian_name,
    rollNumber: row.roll_number,
    course: row.course,
    semester: row.semester,
    session: row.session,
    purpose: row.purpose,
    status: row.status,
    signerName: row.signer_name,
    signerDesignation: row.signer_designation,
    signatureHash: row.signature_hash,
    signatureShortHash: formatShortSignatureHash(row.signature_hash),
    issuedAt: row.issued_at,
    revokedAt: row.revoked_at,
    revokeReason: row.revoke_reason,
    createdAt: row.created_at,
  };
}

function templateCodePrefix(templateType: DocumentTemplateType): string {
  switch (templateType) {
    case 'BONAFIDE':
      return 'BON';
    case 'NOC':
      return 'NOC';
    case 'CHARACTER':
      return 'CHR';
  }
}

async function generateNextCertId(
  db: D1LikeDatabase,
  templateType: DocumentTemplateType
): Promise<string> {
  const prefix = templateCodePrefix(templateType);
  const year = new Date().getUTCFullYear();
  const basePattern = `CF-${prefix}-${year}-%`;
  const { results } = await db
    .prepare(`SELECT cert_id FROM documents WHERE cert_id LIKE ?`)
    .bind(basePattern)
    .all<{ cert_id: string }>();

  let maxNum = 0;
  for (const r of results) {
    const parts = r.cert_id.split('-');
    const tail = Number.parseInt(parts[parts.length - 1] ?? '0', 10);
    if (Number.isFinite(tail) && tail > maxNum) {
      maxNum = tail;
    }
  }
  return `CF-${prefix}-${year}-${String(maxNum + 1).padStart(4, '0')}`;
}

export async function createDocumentRecord(
  db: D1LikeDatabase,
  input: {
    templateType: DocumentTemplateType;
    studentName: string;
    guardianName: string;
    rollNumber: string;
    course: string;
    semester: string;
    session: string;
    purpose: string;
    instantDemoSign?: boolean;
  },
  signingSecret: string
): Promise<DocumentRecord> {
  const id = generateId('doc');
  const certId = await generateNextCertId(db, input.templateType);
  const studentName = sanitizeText(input.studentName, 80);
  const guardianName = sanitizeText(input.guardianName, 80);
  const rollNumber = sanitizeText(input.rollNumber, 32).toUpperCase();
  const course = sanitizeText(input.course, 80);
  const semester = sanitizeText(input.semester, 32);
  const session = sanitizeText(input.session, 32);
  const purpose = sanitizeText(input.purpose, 200);
  const now = nowIso();

  const shouldSign = Boolean(input.instantDemoSign);
  const status: DocumentStatus = shouldSign ? 'SIGNED' : 'PENDING';
  const signerName = shouldSign ? 'Dr. Meera Deshmukh' : null;
  const signerDesignation = shouldSign ? 'Registrar' : null;
  const issuedAt = shouldSign ? now : null;
  const signatureHash = shouldSign
    ? await signDocumentPayload(
        {
          certId,
          rollNumber,
          studentName,
          templateType: input.templateType,
          issuedAt: now,
        },
        signingSecret
      )
    : null;

  await db
    .prepare(
      `INSERT INTO documents (
         id, cert_id, template_type, student_name, guardian_name, roll_number,
         course, semester, session, purpose, status,
         signer_name, signer_designation, signature_hash, issued_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      certId,
      input.templateType,
      studentName,
      guardianName,
      rollNumber,
      course,
      semester,
      session,
      purpose,
      status,
      signerName,
      signerDesignation,
      signatureHash,
      issuedAt,
      now
    )
    .run();

  const created = await db
    .prepare(`SELECT * FROM documents WHERE id = ? LIMIT 1`)
    .bind(id)
    .first<DocumentRow>();
  return mapDocumentRow(created!);
}

export async function getDocumentByCertId(
  db: D1LikeDatabase,
  certId: string
): Promise<DocumentRecord | null> {
  const normalized = certId.trim().toUpperCase();
  if (!normalized) return null;
  const row = await db
    .prepare(`SELECT * FROM documents WHERE UPPER(cert_id) = ? LIMIT 1`)
    .bind(normalized)
    .first<DocumentRow>();
  return row ? mapDocumentRow(row) : null;
}

export async function verifyDocumentByCertId(
  db: D1LikeDatabase,
  certId: string,
  signingSecret: string
): Promise<DocumentVerificationResult> {
  const verifiedAt = nowIso();
  const doc = await getDocumentByCertId(db, certId);
  if (!doc) {
    return {
      status: 'INVALID',
      certificate: null,
      signatureShortHash: null,
      verifiedAt,
      reason: 'No digital certificate matches this reference ID.',
    };
  }

  if (doc.status === 'REVOKED') {
    return {
      status: 'REVOKED',
      certificate: doc,
      signatureShortHash: doc.signatureShortHash,
      verifiedAt,
      reason: doc.revokeReason || 'This certificate was revoked by campus administration.',
    };
  }

  if (doc.status !== 'SIGNED' || !doc.signatureHash || !doc.issuedAt) {
    return {
      status: 'INVALID',
      certificate: doc,
      signatureShortHash: null,
      verifiedAt,
      reason: 'Certificate is awaiting official registrar signature.',
    };
  }

  const validSig = await verifyDocumentPayload(
    {
      certId: doc.certId,
      rollNumber: doc.rollNumber,
      studentName: doc.studentName,
      templateType: doc.templateType,
      issuedAt: doc.issuedAt,
    },
    doc.signatureHash,
    signingSecret
  );

  if (!validSig) {
    return {
      status: 'INVALID',
      certificate: null,
      signatureShortHash: null,
      verifiedAt,
      reason: 'Cryptographic HMAC-SHA256 signature verification failed (tampered record).',
    };
  }

  return {
    status: 'VALID',
    certificate: doc,
    signatureShortHash: doc.signatureShortHash,
    verifiedAt,
  };
}

export async function listPendingDocuments(db: D1LikeDatabase): Promise<DocumentRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM documents
       WHERE status = 'PENDING'
       ORDER BY created_at DESC`
    )
    .all<DocumentRow>();
  return results.map(mapDocumentRow);
}

export async function signDocumentByCertId(
  db: D1LikeDatabase,
  certId: string,
  signerName: string,
  signerDesignation: string,
  signingSecret: string
): Promise<
  | { ok: true; certificate: DocumentRecord }
  | { ok: false; status: number; error: string }
> {
  const doc = await getDocumentByCertId(db, certId);
  if (!doc) {
    return { ok: false, status: 404, error: 'Certificate not found.' };
  }
  if (doc.status === 'REVOKED') {
    return { ok: false, status: 409, error: 'Cannot sign a revoked certificate.' };
  }
  if (doc.status === 'SIGNED') {
    return { ok: true, certificate: doc };
  }

  const issuedAt = nowIso();
  const cleanSigner = sanitizeText(signerName, 80) || 'Dr. Meera Deshmukh';
  const cleanDesignation = sanitizeText(signerDesignation, 60) || 'Authorized Signatory';
  const signatureHash = await signDocumentPayload(
    {
      certId: doc.certId,
      rollNumber: doc.rollNumber,
      studentName: doc.studentName,
      templateType: doc.templateType,
      issuedAt,
    },
    signingSecret
  );

  await db
    .prepare(
      `UPDATE documents
       SET status = 'SIGNED',
           signer_name = ?,
           signer_designation = ?,
           signature_hash = ?,
           issued_at = ?
       WHERE id = ?`
    )
    .bind(cleanSigner, cleanDesignation, signatureHash, issuedAt, doc.id)
    .run();

  const updated = await getDocumentByCertId(db, doc.certId);
  return { ok: true, certificate: updated! };
}

export async function revokeDocumentByCertId(
  db: D1LikeDatabase,
  certId: string,
  reason: string
): Promise<
  | { ok: true; certificate: DocumentRecord }
  | { ok: false; status: number; error: string }
> {
  const doc = await getDocumentByCertId(db, certId);
  if (!doc) {
    return { ok: false, status: 404, error: 'Certificate not found.' };
  }

  const cleanReason =
    sanitizeText(reason, 200) || 'Revoked by campus administration.';
  const revokedAt = nowIso();

  await db
    .prepare(
      `UPDATE documents
       SET status = 'REVOKED',
           revoked_at = ?,
           revoke_reason = ?
       WHERE id = ?`
    )
    .bind(revokedAt, cleanReason, doc.id)
    .run();

  const updated = await getDocumentByCertId(db, doc.certId);
  return { ok: true, certificate: updated! };
}

async function ensureDemoDocumentsAndChains(
  db: D1LikeDatabase,
  signingSecret: string
): Promise<void> {
  try {
    // Configure chained multi-counter stages: Document Verification -> Fee Payment -> Bonafide Certificate
    await db
      .prepare(
        `UPDATE services SET next_service_id = 'svc_fee' WHERE id = 'svc_doc' AND next_service_id IS NULL`
      )
      .run();
    await db
      .prepare(
        `UPDATE services SET next_service_id = 'svc_bon' WHERE id = 'svc_fee' AND next_service_id IS NULL`
      )
      .run();

    const docCount = await db
      .prepare(`SELECT COUNT(*) as cnt FROM documents`)
      .first<{ cnt: number }>();
    if (Number(docCount?.cnt ?? 0) > 0) {
      return;
    }

    const signedIssuedAt = nowIso();
    const bonSig = await signDocumentPayload(
      {
        certId: 'CF-BON-2026-0001',
        rollNumber: 'CS23B014',
        studentName: 'Aarav Sharma',
        templateType: 'BONAFIDE',
        issuedAt: signedIssuedAt,
      },
      signingSecret
    );

    await db
      .prepare(
        `INSERT OR IGNORE INTO documents (
           id, cert_id, template_type, student_name, guardian_name, roll_number,
           course, semester, session, purpose, status,
           signer_name, signer_designation, signature_hash, issued_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        'doc_seed_bon_1',
        'CF-BON-2026-0001',
        'BONAFIDE',
        'Aarav Sharma',
        'Rajesh Sharma',
        'CS23B014',
        'B.Tech Computer Science & Engineering',
        '6th Semester',
        '2025–2026',
        'Education Loan Renewal & Passport Verification',
        'SIGNED',
        'Dr. Meera Deshmukh',
        'Registrar',
        bonSig,
        signedIssuedAt,
        signedIssuedAt
      )
      .run();

    await db
      .prepare(
        `INSERT OR IGNORE INTO documents (
           id, cert_id, template_type, student_name, guardian_name, roll_number,
           course, semester, session, purpose, status, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)`
      )
      .bind(
        'doc_seed_noc_2',
        'CF-NOC-2026-0002',
        'NOC',
        'Priya Menon',
        'Suresh Menon',
        'EC23B042',
        'B.Tech Electronics & Communication',
        '6th Semester',
        '2025–2026',
        'Summer Industrial Internship at Bengaluru Research Lab',
        signedIssuedAt
      )
      .run();
  } catch {
    // ignore if documents table is not yet migrated during partial bootstrap
  }
}

/**
 * Seeds demo accounts and synthetic IST queue activity locally, or creates
 * production accounts from private bootstrap credentials without fake queue data.
 */
export async function seedCampusDatabase(
  db: D1LikeDatabase,
  force: boolean = false,
  options: {
    demoData?: boolean;
    adminEmail?: string;
    adminPassword?: string;
    staff1Password?: string;
    staff2Password?: string;
    docsSigningSecret?: string;
  } = {}
): Promise<{ seeded: boolean; queueDate: string }> {
  const queueDate = getIstQueueDate();
  const demoData = options.demoData ?? true;
  const signingSecret = getDocsSigningSecret(options.docsSigningSecret);

  if (!demoData && (!options.adminEmail || !options.adminPassword || !options.staff1Password || !options.staff2Password)) {
    return { seeded: false, queueDate };
  }

  if (!force) {
    const existing = await db.prepare(`SELECT COUNT(*) as cnt FROM users`).first<{ cnt: number }>();
    if (Number(existing?.cnt ?? 0) > 0) {
      if (demoData) {
        await ensureDemoDocumentsAndChains(db, signingSecret);
      }
      return { seeded: false, queueDate };
    }
  } else {
    try {
      await db.prepare(`DELETE FROM documents`).run();
    } catch {
      // ignore if table missing
    }
    await db.prepare(`DELETE FROM token_events`).run();
    await db.prepare(`DELETE FROM tokens`).run();
    await db.prepare(`DELETE FROM counters`).run();
    await db.prepare(`DELETE FROM services`).run();
    await db.prepare(`DELETE FROM users`).run();
  }

  const adminHash = demoData
    ? await hashPassword('Admin@123', 'a1b2c3d4e5f60718293a4b5c6d7e8f90')
    : await hashPassword(options.adminPassword!);
  const staff1Hash = demoData
    ? await hashPassword('Staff@123', '11223344556677889900aabbccddeeff')
    : await hashPassword(options.staff1Password!);
  const staff2Hash = demoData
    ? await hashPassword('Staff@123', 'ffeeddccbbaa00998877665544332211')
    : await hashPassword(options.staff2Password!);

  const users = [
    ['usr_admin_1', demoData ? 'Dr. Meera Deshmukh' : 'Campus Administrator', demoData ? 'admin@campus.edu' : options.adminEmail!, adminHash, 'ADMIN'],
    ['usr_staff_1', 'Rohan Kulkarni', 'staff1@campus.edu', staff1Hash, 'STAFF'],
    ['usr_staff_2', 'Ananya Nair', 'staff2@campus.edu', staff2Hash, 'STAFF'],
  ];

  for (const [id, name, email, hash, role] of users) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO users (id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)`
      )
      .bind(id, name, email, hash, role)
      .run();
  }

  const services = [
    [
      'svc_doc',
      'Document Verification',
      'DOC',
      'Admission transcripts, migration certificates, and semester marksheet attestation.',
      210,
      195,
      '09:30 AM – 04:30 PM',
      'Opens 09:30 AM IST',
    ],
    [
      'svc_fee',
      'Fee Payment',
      'FEE',
      'Tuition installment receipts, hostel fee challans, and exam form clearance.',
      165,
      150,
      '09:30 AM – 03:30 PM',
      'Opens 09:30 AM IST',
    ],
    [
      'svc_bon',
      'Bonafide Certificate',
      'BON',
      'Official bonafide letters for bank loans, passport applications, and internships.',
      150,
      140,
      '10:00 AM – 04:00 PM',
      'Resumes 02:00 PM IST',
    ],
    [
      'svc_sch',
      'Scholarship Desk',
      'SCH',
      'State merit scholarships, NSP renewal verification, and fee-waiver approvals.',
      240,
      225,
      '10:30 AM – 02:30 PM',
      'Tomorrow 10:30 AM IST',
    ],
  ];

  for (const [id, name, prefix, desc, defSec, rollSec, hours, nextOpen] of services) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO services
         (id, name, code_prefix, description, default_service_sec, rolling_avg_sec, opening_hours, next_open_label, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .bind(id, name, prefix, desc, defSec, rollSec, hours, nextOpen)
      .run();
  }

  const counters = [
    ['cnt_1', 'Counter 1', 'svc_doc', 'usr_staff_1', 'OPEN'],
    ['cnt_2', 'Counter 2', 'svc_fee', 'usr_staff_2', 'OPEN'],
    ['cnt_3', 'Counter 3', 'svc_bon', null, 'PAUSED'],
    ['cnt_4', 'Counter 4', 'svc_sch', null, 'CLOSED'],
  ];

  for (const [id, name, svcId, staffId, status] of counters) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO counters (id, name, service_id, current_staff_id, status)
         VALUES (?, ?, ?, ?, ?)`
      )
      .bind(id, name, svcId, staffId, status)
      .run();
  }

  // Production starts with an empty live queue; synthetic student records remain local-demo only.
  if (!demoData) return { seeded: true, queueDate };

  // Seed realistic today's completed tokens across morning/midday IST hours for analytics & EMA
  const historicalServed: Array<{
    svcId: string;
    prefix: string;
    counterId: string;
    staffId: string;
    seq: number;
    roll: string;
    name: string;
    hour: number;
    minute: number;
    durationSec: number;
    status?: 'SERVED' | 'SKIPPED';
  }> = [
    { svcId: 'svc_doc', prefix: 'DOC', counterId: 'cnt_1', staffId: 'usr_staff_1', seq: 1, roll: 'CS23B014', name: 'Aarav Sharma', hour: 9, minute: 15, durationSec: 185 },
    { svcId: 'svc_doc', prefix: 'DOC', counterId: 'cnt_1', staffId: 'usr_staff_1', seq: 2, roll: 'EC23B042', name: 'Priya Menon', hour: 9, minute: 40, durationSec: 210 },
    { svcId: 'svc_doc', prefix: 'DOC', counterId: 'cnt_1', staffId: 'usr_staff_1', seq: 3, roll: 'ME22B009', name: 'Kabir Verma', hour: 10, minute: 20, durationSec: 175 },
    { svcId: 'svc_doc', prefix: 'DOC', counterId: 'cnt_1', staffId: 'usr_staff_1', seq: 4, roll: 'CS24B118', name: 'Sneha Iyer', hour: 11, minute: 10, durationSec: 200 },
    { svcId: 'svc_doc', prefix: 'DOC', counterId: 'cnt_1', staffId: 'usr_staff_1', seq: 5, roll: 'EE23B027', name: 'Devansh Joshi', hour: 12, minute: 5, durationSec: 190 },

    { svcId: 'svc_fee', prefix: 'FEE', counterId: 'cnt_2', staffId: 'usr_staff_2', seq: 1, roll: 'CS22B088', name: 'Ishita Patel', hour: 9, minute: 25, durationSec: 140 },
    { svcId: 'svc_fee', prefix: 'FEE', counterId: 'cnt_2', staffId: 'usr_staff_2', seq: 2, roll: 'IT23B055', name: 'Siddharth Rao', hour: 10, minute: 10, durationSec: 155 },
    { svcId: 'svc_fee', prefix: 'FEE', counterId: 'cnt_2', staffId: 'usr_staff_2', seq: 3, roll: 'CE24B019', name: 'Neha Choudhary', hour: 10, minute: 48, durationSec: 135 },
    { svcId: 'svc_fee', prefix: 'FEE', counterId: 'cnt_2', staffId: 'usr_staff_2', seq: 4, roll: 'EC22B064', name: 'Raghav Bansal', hour: 11, minute: 25, durationSec: 160 },
    { svcId: 'svc_fee', prefix: 'FEE', counterId: 'cnt_2', staffId: 'usr_staff_2', seq: 5, roll: 'CS23B091', name: 'Tanvi Deshpande', hour: 11, minute: 52, durationSec: 148 },
    { svcId: 'svc_fee', prefix: 'FEE', counterId: 'cnt_2', staffId: 'usr_staff_2', seq: 6, roll: 'ME23B073', name: 'Arjun Malhotra', hour: 12, minute: 30, durationSec: 152 },

    { svcId: 'svc_bon', prefix: 'BON', counterId: 'cnt_3', staffId: 'usr_staff_1', seq: 1, roll: 'CS24B031', name: 'Diya Sen', hour: 10, minute: 15, durationSec: 130 },
    { svcId: 'svc_bon', prefix: 'BON', counterId: 'cnt_3', staffId: 'usr_staff_1', seq: 2, roll: 'IT22B012', name: 'Pranav Gupta', hour: 11, minute: 35, durationSec: 145 },
    { svcId: 'svc_bon', prefix: 'BON', counterId: 'cnt_3', staffId: 'usr_staff_1', seq: 3, roll: 'EE24B049', name: 'Meghna Reddy', hour: 13, minute: 15, durationSec: 128 },

    { svcId: 'svc_sch', prefix: 'SCH', counterId: 'cnt_4', staffId: 'usr_staff_2', seq: 1, roll: 'CS23B077', name: 'Vivek Tiwari', hour: 11, minute: 18, durationSec: 230 },
    { svcId: 'svc_sch', prefix: 'SCH', counterId: 'cnt_4', staffId: 'usr_staff_2', seq: 2, roll: 'CE23B005', name: 'Anjali Mishra', hour: 12, minute: 40, durationSec: 215 },
  ];

  let baseSort = Date.now() - 4 * 60 * 60 * 1000;
  for (const item of historicalServed) {
    const tId = `tkn_seed_${item.prefix.toLowerCase()}_${item.seq}`;
    const code = formatTokenCode(item.prefix, item.seq);
    const createdIso = istTimeToUtcIso(queueDate, item.hour, item.minute);
    const createdMs = Date.parse(createdIso);
    const calledIso = new Date(createdMs + 3 * 60 * 1000).toISOString();
    const servingIso = new Date(createdMs + 3.5 * 60 * 1000).toISOString();
    const doneIso = new Date(createdMs + (3.5 * 60 + item.durationSec) * 1000).toISOString();
    baseSort += 10_000;

    await db
      .prepare(
        `INSERT OR IGNORE INTO tokens (
           id, token_code, sequence_number, queue_date, student_identifier, student_name,
           service_id, counter_id, status, priority, requeue_count, sort_timestamp,
           created_at, called_at, serving_started_at, completed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SERVED', 0, 0, ?, ?, ?, ?, ?)`
      )
      .bind(
        tId,
        code,
        item.seq,
        queueDate,
        item.roll,
        item.name,
        item.svcId,
        item.counterId,
        baseSort,
        createdIso,
        calledIso,
        servingIso,
        doneIso
      )
      .run();

    await db
      .prepare(
        `INSERT OR IGNORE INTO token_events (id, token_id, action, actor_id, metadata, created_at)
         VALUES (?, ?, 'SERVED', ?, ?, ?)`
      )
      .bind(
        `evt_seed_${item.prefix.toLowerCase()}_${item.seq}`,
        tId,
        item.staffId,
        JSON.stringify({ durationSec: item.durationSec, seeded: true }),
        doneIso
      )
      .run();
  }

  // Seed 2 currently active tokens at Counter 1 (SERVING) & Counter 2 (CALLED) + waiting queue + 1 skipped
  const now = Date.now();
  const liveTokens: Array<{
    id: string;
    svcId: string;
    prefix: string;
    seq: number;
    slot: number;
    roll: string;
    name: string;
    counterId: string | null;
    status: TokenStatus;
    priority: number;
    isReserved?: boolean;
    offsetMin: number;
  }> = [
    { id: 'tkn_live_doc_6', svcId: 'svc_doc', prefix: 'DOC', seq: 6, slot: 1, roll: 'CS24B008', name: 'Riya Kapoor', counterId: 'cnt_1', status: 'SERVING', priority: 0, offsetMin: -12 },
    { id: 'tkn_live_doc_7', svcId: 'svc_doc', prefix: 'DOC', seq: 7, slot: 2, roll: 'EC24B051', name: 'Harshvardhan Jain', counterId: null, status: 'WAITING', priority: 0, offsetMin: -8 },
    { id: 'tkn_live_doc_8', svcId: 'svc_doc', prefix: 'DOC', seq: 8, slot: 3, roll: 'ME24B022', name: 'Nandini Rao', counterId: null, status: 'WAITING', priority: 0, offsetMin: -5 },
    { id: 'tkn_live_doc_9', svcId: 'svc_doc', prefix: 'DOC', seq: 9, slot: 4, roll: 'CS23B105', name: 'Karan Mehta', counterId: null, status: 'WAITING', priority: 0, offsetMin: -2 },

    { id: 'tkn_live_fee_7', svcId: 'svc_fee', prefix: 'FEE', seq: 7, slot: 1, roll: 'IT24B033', name: 'Aditi Kulkarni', counterId: 'cnt_2', status: 'CALLED', priority: 0, offsetMin: -9 },
    { id: 'tkn_live_fee_8', svcId: 'svc_fee', prefix: 'FEE', seq: 8, slot: 2, roll: 'CS24B062', name: 'Yashwant Singh', counterId: null, status: 'WAITING', priority: 1, offsetMin: -6 },
    { id: 'tkn_live_fee_9', svcId: 'svc_fee', prefix: 'FEE', seq: 9, slot: 3, roll: 'EE23B018', name: 'Pooja Krishnan', counterId: null, status: 'WAITING', priority: 0, offsetMin: -4 },
    { id: 'tkn_live_fee_10', svcId: 'svc_fee', prefix: 'FEE', seq: 10, slot: 4, roll: 'CE24B044', name: 'Manish Verma', counterId: 'cnt_2', status: 'SKIPPED', priority: 0, offsetMin: -3 },

    { id: 'tkn_live_bon_4', svcId: 'svc_bon', prefix: 'BON', seq: 4, slot: 1, roll: 'CS23B039', name: 'Shruti Agarwal', counterId: null, status: 'WAITING', priority: 0, offsetMin: -7 },
    { id: 'tkn_live_bon_5', svcId: 'svc_bon', prefix: 'BON', seq: 5, slot: 2, roll: 'EC23B084', name: 'Nikhil Bhat', counterId: null, status: 'WAITING', priority: 0, offsetMin: -3 },

    { id: 'tkn_live_sch_3', svcId: 'svc_sch', prefix: 'SCH', seq: 3, slot: 1, roll: 'IT23B099', name: 'Farhan Siddiqui', counterId: null, status: 'WAITING', priority: 0, isReserved: true, offsetMin: -6 },
  ];

  for (const t of liveTokens) {
    const code = formatTokenCode(t.prefix, t.slot);
    const createdMs = now + t.offsetMin * 60 * 1000;
    const createdIso = new Date(createdMs).toISOString();
    const calledIso =
      t.status === 'CALLED' || t.status === 'SERVING' || t.status === 'SKIPPED'
        ? new Date(now - 90 * 1000).toISOString()
        : null;
    const servingIso = t.status === 'SERVING' ? new Date(now - 60 * 1000).toISOString() : null;
    const skippedIso = t.status === 'SKIPPED' ? new Date(now - 75 * 1000).toISOString() : null;

    await db
      .prepare(
        `INSERT OR IGNORE INTO tokens (
           id, token_code, sequence_number, queue_date, student_identifier, student_name,
           service_id, counter_id, status, priority, is_reserved, requeue_count, sort_timestamp,
           created_at, called_at, serving_started_at, skipped_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`
      )
      .bind(
        t.id,
        code,
        t.seq,
        queueDate,
        t.roll,
        t.name,
        t.svcId,
        t.counterId,
        t.status,
        t.priority,
        t.isReserved ? 1 : 0,
        createdMs,
        createdIso,
        calledIso,
        servingIso,
        skippedIso
      )
      .run();

    const action: TokenEventAction =
      t.status === 'SERVING'
        ? 'SERVING'
        : t.status === 'CALLED'
        ? 'CALLED'
        : t.status === 'SKIPPED'
        ? 'SKIPPED'
        : 'CREATED';

    await db
      .prepare(
        `INSERT OR IGNORE INTO token_events (id, token_id, action, actor_id, metadata, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .bind(
        `evt_live_${t.id}`,
        t.id,
        action,
        t.counterId ? 'usr_staff_1' : null,
        JSON.stringify({ tokenCode: code, priority: t.priority }),
        createdIso
      )
      .run();
  }

  await ensureDemoDocumentsAndChains(db, signingSecret);

  return { seeded: true, queueDate };
}
