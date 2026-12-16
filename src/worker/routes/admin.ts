import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../lib/types.ts';
import type { AppVariables } from '../middleware/auth.ts';
import {
  getAdminAnalytics,
  listCountersWithDetails,
  listServicesWithStats,
  seedCampusDatabase,
} from '../lib/db.ts';
import { generateId } from '../lib/crypto.ts';
import { sanitizeText } from '../lib/sanitize.ts';
import { requireAuth } from '../middleware/auth.ts';

const createServiceSchema = z.object({
  name: z.string().trim().min(2, 'Service name is required.').max(60),
  codePrefix: z
    .string()
    .trim()
    .min(2, 'Code prefix must be 2–5 letters.')
    .max(5)
    .regex(/^[A-Za-z0-9]+$/, 'Prefix must be alphanumeric.'),
  description: z.string().trim().max(240).optional().default(''),
  defaultServiceSec: z.number().int().min(30).max(1800).optional().default(180),
  openingHours: z.string().trim().max(80).optional().default('09:30 AM – 04:30 PM'),
  nextOpenLabel: z.string().trim().max(80).optional().default('Opens 09:30 AM IST'),
  maxQueueCapacity: z.number().int().min(1).max(999).optional().default(999),
  nextServiceId: z.string().trim().max(64).nullable().optional(),
});

const updateServiceSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  description: z.string().trim().max(240).optional(),
  defaultServiceSec: z.number().int().min(30).max(1800).optional(),
  openingHours: z.string().trim().max(80).optional(),
  nextOpenLabel: z.string().trim().max(80).optional(),
  maxQueueCapacity: z.number().int().min(1).max(999).optional(),
  nextServiceId: z.string().trim().max(64).nullable().optional(),
  isActive: z.boolean().optional(),
  deskState: z.enum(['OPEN', 'PAUSED', 'CLOSED']).optional(),
});

const createCounterSchema = z.object({
  name: z.string().trim().min(2, 'Counter name is required.').max(40),
  serviceId: z.string().min(1, 'Service assignment is required.'),
  status: z.enum(['OPEN', 'PAUSED', 'CLOSED']).optional().default('CLOSED'),
});

export const adminRoutes = new Hono<{ Bindings: AppBindings; Variables: AppVariables }>();

adminRoutes.use('*', requireAuth(['ADMIN']));

adminRoutes.get('/services', async (c) => {
  const services = await listServicesWithStats(c.env.DB, true);
  return c.json({ services });
});

adminRoutes.post('/services', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = createServiceSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid service payload.' }, 400);
  }

  const prefix = parsed.data.codePrefix.toUpperCase();
  const duplicate = await c.env.DB.prepare(
    `SELECT id FROM services WHERE UPPER(code_prefix) = ? LIMIT 1`
  )
    .bind(prefix)
    .first<{ id: string }>();

  if (duplicate) {
    return c.json({ error: `Code prefix "${prefix}" is already in use.` }, 409);
  }

  const nextServiceIdClean = parsed.data.nextServiceId ? parsed.data.nextServiceId.trim() : null;
  if (nextServiceIdClean) {
    const targetSvc = await c.env.DB.prepare(`SELECT id FROM services WHERE id = ? LIMIT 1`)
      .bind(nextServiceIdClean)
      .first<{ id: string }>();
    if (!targetSvc) {
      return c.json({ error: 'Selected next workflow stage service does not exist.' }, 400);
    }
  }

  const id = generateId('svc');
  await c.env.DB.prepare(
    `INSERT INTO services
       (id, name, code_prefix, description, default_service_sec, rolling_avg_sec, opening_hours, next_open_label, max_queue_capacity, next_service_id, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  )
    .bind(
      id,
      sanitizeText(parsed.data.name, 60),
      prefix,
      sanitizeText(parsed.data.description, 240),
      parsed.data.defaultServiceSec,
      parsed.data.defaultServiceSec,
      sanitizeText(parsed.data.openingHours, 80),
      sanitizeText(parsed.data.nextOpenLabel, 80),
      parsed.data.maxQueueCapacity,
      nextServiceIdClean
    )
    .run();

  // Auto-provision a default OPEN counter so new services work immediately on Staff Desk, Display Board, and status toggles
  const countRow = await c.env.DB.prepare(`SELECT COUNT(*) as cnt FROM counters`).first<{
    cnt: number;
  }>();
  const nextCounterNum = Number(countRow?.cnt ?? 0) + 1;
  await c.env.DB.prepare(
    `INSERT INTO counters (id, name, service_id, current_staff_id, status)
     VALUES (?, ?, ?, NULL, 'OPEN')`
  )
    .bind(generateId('cnt'), `Counter ${nextCounterNum}`, id)
    .run();

  await c.env.QUEUE_HUB_CLIENT.broadcast(['display:campus', `service:${id}`], {
    type: 'display:refresh',
  });
  const [services, counters] = await Promise.all([
    listServicesWithStats(c.env.DB, true),
    listCountersWithDetails(c.env.DB),
  ]);
  return c.json({ service: services.find((s) => s.id === id), services, counters }, 201);
});

adminRoutes.patch('/services/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = updateServiceSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid update payload.' }, 400);
  }

  const existing = await c.env.DB.prepare(`SELECT * FROM services WHERE id = ? LIMIT 1`)
    .bind(id)
    .first<{
      id: string;
      name: string;
      description: string | null;
      default_service_sec: number;
      opening_hours: string | null;
      next_open_label: string | null;
      max_queue_capacity: number | null;
      next_service_id: string | null;
      is_active: number;
    }>();

  if (!existing) {
    return c.json({ error: 'Service not found.' }, 404);
  }

  let nextServiceIdValue: string | null = existing.next_service_id ?? null;
  if (parsed.data.nextServiceId !== undefined) {
    const cleanNext = parsed.data.nextServiceId ? parsed.data.nextServiceId.trim() : null;
    if (cleanNext === id) {
      return c.json({ error: 'A service cannot chain to itself.' }, 400);
    }
    if (cleanNext) {
      const targetSvc = await c.env.DB.prepare(`SELECT id FROM services WHERE id = ? LIMIT 1`)
        .bind(cleanNext)
        .first<{ id: string }>();
      if (!targetSvc) {
        return c.json({ error: 'Selected next workflow stage service does not exist.' }, 400);
      }
    }
    nextServiceIdValue = cleanNext;
  }

  const nextName = parsed.data.name ? sanitizeText(parsed.data.name, 60) : existing.name;
  const nextDesc =
    parsed.data.description !== undefined
      ? sanitizeText(parsed.data.description, 240)
      : existing.description ?? '';
  const nextDef = parsed.data.defaultServiceSec ?? Number(existing.default_service_sec);
  const nextHours = parsed.data.openingHours
    ? sanitizeText(parsed.data.openingHours, 80)
    : existing.opening_hours ?? '09:30 AM – 04:30 PM';
  const nextOpen = parsed.data.nextOpenLabel
    ? sanitizeText(parsed.data.nextOpenLabel, 80)
    : existing.next_open_label ?? 'Opens 09:30 AM IST';
  const nextCapacity = parsed.data.maxQueueCapacity ?? Number(existing.max_queue_capacity ?? 999);
  let nextActive =
    parsed.data.isActive !== undefined ? (parsed.data.isActive ? 1 : 0) : Number(existing.is_active);

  // Synchronize counter statuses when Admin toggles deskState directly from Services
  if (parsed.data.deskState) {
    const existingCounterCount = await c.env.DB.prepare(
      `SELECT COUNT(*) as cnt FROM counters WHERE service_id = ?`
    )
      .bind(id)
      .first<{ cnt: number }>();

    if (Number(existingCounterCount?.cnt ?? 0) === 0) {
      const totalCntRow = await c.env.DB.prepare(`SELECT COUNT(*) as cnt FROM counters`).first<{
        cnt: number;
      }>();
      const nextNum = Number(totalCntRow?.cnt ?? 0) + 1;
      await c.env.DB.prepare(
        `INSERT INTO counters (id, name, service_id, current_staff_id, status)
         VALUES (?, ?, ?, NULL, ?)`
      )
        .bind(generateId('cnt'), `Counter ${nextNum}`, id, parsed.data.deskState)
        .run();
    } else {
      await c.env.DB.prepare(`UPDATE counters SET status = ? WHERE service_id = ?`)
        .bind(parsed.data.deskState, id)
        .run();
    }
    if (parsed.data.deskState !== 'CLOSED' && parsed.data.isActive === undefined) {
      nextActive = 1;
    }
  } else if (parsed.data.isActive === false) {
    // Hiding a service also closes its counters so Admin and Student views never contradict
    await c.env.DB.prepare(`UPDATE counters SET status = 'CLOSED' WHERE service_id = ?`)
      .bind(id)
      .run();
  }

  await c.env.DB.prepare(
    `UPDATE services
     SET name = ?, description = ?, default_service_sec = ?, opening_hours = ?, next_open_label = ?, max_queue_capacity = ?, next_service_id = ?, is_active = ?
     WHERE id = ?`
  )
    .bind(
      nextName,
      nextDesc,
      nextDef,
      nextHours,
      nextOpen,
      nextCapacity,
      nextServiceIdValue,
      nextActive,
      id
    )
    .run();

  const [services, counters] = await Promise.all([
    listServicesWithStats(c.env.DB, true),
    listCountersWithDetails(c.env.DB),
  ]);
  const updatedService = services.find((s) => s.id === id);

  await c.env.QUEUE_HUB_CLIENT.broadcast(['display:campus', `service:${id}`], {
    type: 'display:refresh',
  });
  return c.json({ service: updatedService, services, counters });
});

adminRoutes.post('/counters', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = createCounterSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid counter payload.' }, 400);
  }

  const svc = await c.env.DB.prepare(`SELECT id FROM services WHERE id = ? LIMIT 1`)
    .bind(parsed.data.serviceId)
    .first<{ id: string }>();
  if (!svc) {
    return c.json({ error: 'Assigned service not found.' }, 404);
  }

  const id = generateId('cnt');
  await c.env.DB.prepare(
    `INSERT INTO counters (id, name, service_id, current_staff_id, status)
     VALUES (?, ?, ?, NULL, ?)`
  )
    .bind(id, parsed.data.name, parsed.data.serviceId, parsed.data.status)
    .run();

  await c.env.QUEUE_HUB_CLIENT.broadcast(['display:campus', `service:${parsed.data.serviceId}`], {
    type: 'display:refresh',
  });
  const [counters, services] = await Promise.all([
    listCountersWithDetails(c.env.DB),
    listServicesWithStats(c.env.DB, true),
  ]);
  return c.json({ counter: counters.find((item) => item.id === id), counters, services }, 201);
});

adminRoutes.delete('/counters/:id', async (c) => {
  const id = c.req.param('id');
  const existingCounter = await c.env.DB.prepare(`SELECT service_id FROM counters WHERE id = ? LIMIT 1`)
    .bind(id)
    .first<{ service_id: string }>();

  const active = await c.env.DB.prepare(
    `SELECT id, token_code FROM tokens WHERE counter_id = ? AND status IN ('CALLED', 'SERVING') LIMIT 1`
  )
    .bind(id)
    .first<{ id: string; token_code: string }>();

  if (active) {
    return c.json(
      {
        error: `Cannot delete counter while actively serving token ${active.token_code}.`,
      },
      409
    );
  }

  await c.env.DB.prepare(`UPDATE tokens SET counter_id = NULL WHERE counter_id = ?`).bind(id).run();
  await c.env.DB.prepare(`DELETE FROM counters WHERE id = ?`).bind(id).run();

  const rooms = ['display:campus'];
  if (existingCounter?.service_id) rooms.push(`service:${existingCounter.service_id}`);
  await c.env.QUEUE_HUB_CLIENT.broadcast(rooms, { type: 'display:refresh' });
  const [counters, services] = await Promise.all([
    listCountersWithDetails(c.env.DB),
    listServicesWithStats(c.env.DB, true),
  ]);
  return c.json({ ok: true, counters, services });
});

adminRoutes.get('/analytics', async (c) => {
  const analytics = await getAdminAnalytics(c.env.DB);
  return c.json(analytics);
});

adminRoutes.post('/reseed', async (c) => {
  const demoSession = c.get('user')?.demo === true;
  if (!demoSession && c.env.DEMO_SEED_ENABLED !== 'true') {
    return c.json({ error: 'Demo reseeding is disabled in this deployment.' }, 403);
  }
  const result = await seedCampusDatabase(c.env.DB, true, { demoData: demoSession });
  const { results: svcRows } = await c.env.DB.prepare(`SELECT id FROM services`).all<{ id: string }>();
  const rooms = ['display:campus', ...svcRows.map((s) => `service:${s.id}`)];
  await c.env.QUEUE_HUB_CLIENT.broadcast(rooms, { type: 'display:refresh' });
  return c.json({ ok: true, ...result });
});
