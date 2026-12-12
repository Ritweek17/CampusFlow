import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings, CounterRow } from '../lib/types.ts';
import type { AppVariables } from '../middleware/auth.ts';
import {
  buildTokenStatusDetail,
  getSkippedTokensForService,
  getWaitingTokensForService,
  listCountersWithDetails,
} from '../lib/db.ts';
import { broadcastServiceQueueChange } from '../lib/broadcast.ts';
import { requireAuth } from '../middleware/auth.ts';

const statusSchema = z.object({
  status: z.enum(['OPEN', 'PAUSED', 'CLOSED']),
});

export const counterRoutes = new Hono<{ Bindings: AppBindings; Variables: AppVariables }>();

counterRoutes.use('*', requireAuth(['STAFF', 'ADMIN']));

counterRoutes.get('/', async (c) => {
  const counters = await listCountersWithDetails(c.env.DB);
  return c.json({ counters });
});

// Returns waiting & skipped queues for a counter's assigned service
counterRoutes.get('/:id/queue', async (c) => {
  const counterId = c.req.param('id');
  const counter = await c.env.DB.prepare(`SELECT * FROM counters WHERE id = ? LIMIT 1`)
    .bind(counterId)
    .first<CounterRow>();
  if (!counter) {
    return c.json({ error: 'Counter not found.' }, 404);
  }

  const waitingRows = await getWaitingTokensForService(c.env.DB, counter.service_id);
  const skippedRows = await getSkippedTokensForService(c.env.DB, counter.service_id);

  const waiting = [];
  for (const row of waitingRows) {
    waiting.push(await buildTokenStatusDetail(c.env.DB, row));
  }
  const skipped = [];
  for (const row of skippedRows) {
    skipped.push(await buildTokenStatusDetail(c.env.DB, row));
  }

  return c.json({ waiting, skipped });
});

counterRoutes.patch('/:id/status', async (c) => {
  const counterId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = statusSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Counter status must be OPEN, PAUSED, or CLOSED.' }, 400);
  }

  const counter = await c.env.DB.prepare(`SELECT * FROM counters WHERE id = ? LIMIT 1`)
    .bind(counterId)
    .first<CounterRow>();
  if (!counter) {
    return c.json({ error: 'Counter not found.' }, 404);
  }

  const user = c.get('user')!;
  const staffId = parsed.data.status === 'CLOSED' ? null : user.id;

  await c.env.DB.prepare(
    `UPDATE counters SET status = ?, current_staff_id = ? WHERE id = ?`
  )
    .bind(parsed.data.status, staffId, counterId)
    .run();

  await broadcastServiceQueueChange(c.env.DB, c.env.QUEUE_HUB_CLIENT, counter.service_id);

  const counters = await listCountersWithDetails(c.env.DB);
  const updated = counters.find((item) => item.id === counterId) ?? null;
  return c.json({ counter: updated });
});

// Atomic Call-Next serialized through QueueHub
counterRoutes.post('/:id/call-next', async (c) => {
  const counterId = c.req.param('id');
  const user = c.get('user')!;

  const result = await c.env.QUEUE_HUB_CLIENT.callNext(counterId, user.id);
  if (!result.ok) {
    return c.json({ error: result.error }, result.status as 404 | 409 | 500);
  }

  // Notify display board, service listeners, and the specific student token
  await c.env.QUEUE_HUB_CLIENT.broadcast(
    ['display:campus', `service:${result.token.serviceId}`, `token:${result.token.id}`],
    {
      type: 'token:called',
      tokenId: result.token.id,
      tokenCode: result.token.tokenCode,
      counterName: result.counterName,
      serviceName: result.serviceName,
      serviceId: result.token.serviceId,
    }
  );

  await c.env.QUEUE_HUB_CLIENT.broadcast([`token:${result.token.id}`], {
    type: 'token:updated',
    tokenId: result.token.id,
    status: 'CALLED',
    position: 0,
    etaSec: 0,
    counterName: result.counterName,
    message: `Please proceed to ${result.counterName} now.`,
  });

  await broadcastServiceQueueChange(c.env.DB, c.env.QUEUE_HUB_CLIENT, result.token.serviceId);

  return c.json({ token: result.token });
});
