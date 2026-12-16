import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../lib/types.ts';
import type { AppVariables } from '../middleware/auth.ts';
import {
  getTokenStatusById,
  lookupTokensByQuery,
  markTokenPrecheckReady,
  transitionTokenState,
} from '../lib/db.ts';
import { createTokenOwnershipSecret, getJwtSecret } from '../lib/crypto.ts';
import { sanitizeText } from '../lib/sanitize.ts';
import { broadcastServiceQueueChange } from '../lib/broadcast.ts';
import {
  requireAuth,
  setTokenSecretCookie,
  verifyTokenOwnership,
} from '../middleware/auth.ts';
import { rateLimit } from '../middleware/rateLimit.ts';

const joinSchema = z.object({
  serviceId: z.string().min(1, 'Service is required.'),
  studentIdentifier: z
    .string()
    .trim()
    .min(3, 'Enter a valid Roll Number or Phone Number.')
    .max(40, 'Identifier is too long.'),
  studentName: z.string().trim().max(80).optional(),
  reserveForClosed: z.boolean().optional().default(false),
});

const stateSchema = z.object({
  status: z.enum(['SERVING', 'SERVED', 'SKIPPED']),
});

const transferSchema = z.object({
  targetServiceId: z.string().min(1, 'Target service is required.'),
});

export const tokenRoutes = new Hono<{ Bindings: AppBindings; Variables: AppVariables }>();

// Public: Student joins queue (or reserves token for a closed desk)
tokenRoutes.post(
  '/join',
  rateLimit({
    bucketName: 'tokens-join',
    limit: 30,
    windowMs: 60_000,
    message: 'Too many queue join attempts. Please wait a minute before trying again.',
  }),
  async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = joinSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input.' }, 400);
    }

    const cleanIdentifier = sanitizeText(parsed.data.studentIdentifier, 40);
    const cleanName = parsed.data.studentName
      ? sanitizeText(parsed.data.studentName, 80)
      : undefined;

    if (cleanIdentifier.length < 3) {
      return c.json({ error: 'Enter a valid Roll Number or Phone Number.' }, 400);
    }

    const result = await c.env.QUEUE_HUB_CLIENT.joinQueueToken(
      parsed.data.serviceId,
      cleanIdentifier,
      cleanName,
      parsed.data.reserveForClosed
    );

    if (!result.ok) {
      return c.json({ error: result.error }, result.status as 400 | 404 | 409 | 500);
    }

    let tokenSecret: string | undefined;
    if (!result.alreadyActive) {
      tokenSecret = await createTokenOwnershipSecret(
        result.token.id,
        getJwtSecret(c.env.JWT_SECRET)
      );
      setTokenSecretCookie(c, result.token.id, tokenSecret);
      await broadcastServiceQueueChange(c.env.DB, c.env.QUEUE_HUB_CLIENT, result.token.serviceId);
    }

    return c.json(
      {
        token: result.token,
        alreadyActive: result.alreadyActive,
        ...(tokenSecret ? { tokenSecret } : {}),
      },
      result.alreadyActive ? 200 : 201
    );
  }
);

// Public: Look up today's tokens by Roll Number, Phone, or Token Code (rate-limited + PII masked)
tokenRoutes.get(
  '/lookup',
  rateLimit({
    bucketName: 'tokens-lookup',
    limit: 30,
    windowMs: 60_000,
    message: 'Too many pass lookup queries. Please wait a moment.',
  }),
  async (c) => {
    const rawQuery = sanitizeText(c.req.query('q') ?? '', 40);
    if (rawQuery.length < 2) {
      return c.json({ error: 'Enter at least 2 characters to search.' }, 400);
    }

    const tokens = await lookupTokensByQuery(c.env.DB, rawQuery);
    return c.json({ tokens });
  }
);

// Public: Live token status (polling fallback + initial hydrate)
tokenRoutes.get('/:id/status', async (c) => {
  const tokenId = c.req.param('id');
  const token = await getTokenStatusById(c.env.DB, tokenId);
  if (!token) {
    return c.json({ error: 'Token not found.' }, 404);
  }
  return c.json({ token });
});

async function extractOptionalBodySecret(c: Parameters<typeof verifyTokenOwnership>[0]): Promise<string | null> {
  const body = await c.req.json().catch(() => null);
  if (body && typeof body === 'object' && typeof (body as { tokenSecret?: unknown }).tokenSecret === 'string') {
    return (body as { tokenSecret: string }).tokenSecret;
  }
  return null;
}

// Public (Ownership Verified): Student voluntary cancel
tokenRoutes.post('/:id/cancel', async (c) => {
  const tokenId = c.req.param('id');
  const bodySecret = await extractOptionalBodySecret(c);
  if (!(await verifyTokenOwnership(c, tokenId, bodySecret))) {
    return c.json(
      { error: 'Token ownership could not be verified. Open this pass on the device used to book it.' },
      403
    );
  }

  const result = await transitionTokenState(c.env.DB, tokenId, 'CANCELLED', null);
  if (!result.ok) {
    return c.json({ error: result.error }, result.status as 404 | 409 | 500);
  }

  await c.env.QUEUE_HUB_CLIENT.broadcast([`token:${tokenId}`], {
    type: 'token:updated',
    tokenId,
    status: 'CANCELLED',
    position: 0,
    etaSec: 0,
    counterName: null,
    message: 'Your token has been cancelled.',
  });
  await broadcastServiceQueueChange(c.env.DB, c.env.QUEUE_HUB_CLIENT, result.token.serviceId);
  if (result.slotFreed) {
    await c.env.QUEUE_HUB_CLIENT.broadcast(
      ['display:campus', `service:${result.token.serviceId}`],
      {
        type: 'queue:slot_freed',
        serviceId: result.token.serviceId,
        serviceName: result.serviceName,
        availableSlots: result.availableSlots,
        maxQueueCapacity: result.maxQueueCapacity,
        message: `Slot free at ${result.serviceName}! Queue has automatically reopened.`,
      }
    );
  }

  return c.json({ token: result.token, slotFreed: result.slotFreed });
});

// Public (Ownership Verified): Student grace-period +3 re-queue (serialized via QueueHub)
tokenRoutes.post('/:id/requeue', async (c) => {
  const tokenId = c.req.param('id');
  const bodySecret = await extractOptionalBodySecret(c);
  if (!(await verifyTokenOwnership(c, tokenId, bodySecret))) {
    return c.json(
      { error: 'Token ownership could not be verified. Open this pass on the device used to book it.' },
      403
    );
  }

  const result = await c.env.QUEUE_HUB_CLIENT.requeueToken(tokenId);
  if (!result.ok) {
    return c.json({ error: result.error }, result.status as 404 | 409 | 500);
  }

  await c.env.QUEUE_HUB_CLIENT.broadcast([`token:${tokenId}`], {
    type: 'token:updated',
    tokenId,
    status: 'WAITING',
    position: result.token.positionAhead,
    etaSec: result.token.etaSec,
    counterName: null,
    message: 'You have been re-queued with +3 grace placement.',
  });
  await broadcastServiceQueueChange(c.env.DB, c.env.QUEUE_HUB_CLIENT, result.token.serviceId);

  return c.json({ token: result.token });
});

// Public (Ownership Verified): Proactive student +3 slot delay while WAITING
tokenRoutes.post('/:id/delay', async (c) => {
  const tokenId = c.req.param('id');
  const bodySecret = await extractOptionalBodySecret(c);
  if (!(await verifyTokenOwnership(c, tokenId, bodySecret))) {
    return c.json(
      { error: 'Token ownership could not be verified. Open this pass on the device used to book it.' },
      403
    );
  }

  const result = await c.env.QUEUE_HUB_CLIENT.delayToken(tokenId);
  if (!result.ok) {
    return c.json({ error: result.error }, result.status as 404 | 409 | 500);
  }

  await c.env.QUEUE_HUB_CLIENT.broadcast([`token:${tokenId}`], {
    type: 'token:updated',
    tokenId,
    status: 'WAITING',
    position: result.token.positionAhead,
    etaSec: result.token.etaSec,
    counterName: null,
    message: `Moved +${result.shiftedSlots} slot${result.shiftedSlots === 1 ? '' : 's'} back while you finish class.`,
  });
  await broadcastServiceQueueChange(c.env.DB, c.env.QUEUE_HUB_CLIENT, result.token.serviceId);

  return c.json({ token: result.token, shiftedSlots: result.shiftedSlots });
});

// Public (Ownership Verified): Student confirms Wait-Time Document Pre-Check Checklist
tokenRoutes.post('/:id/ready', async (c) => {
  const tokenId = c.req.param('id');
  const bodySecret = await extractOptionalBodySecret(c);
  if (!(await verifyTokenOwnership(c, tokenId, bodySecret))) {
    return c.json(
      { error: 'Token ownership could not be verified. Open this pass on the device used to book it.' },
      403
    );
  }

  const result = await markTokenPrecheckReady(c.env.DB, tokenId);
  if (!result.ok) {
    return c.json({ error: result.error }, result.status as 404 | 409 | 500);
  }

  await c.env.QUEUE_HUB_CLIENT.broadcast([`token:${tokenId}`], {
    type: 'token:updated',
    tokenId,
    status: result.token.status,
    position: result.token.positionAhead,
    etaSec: result.token.etaSec,
    counterName: result.token.counterName,
    message: 'Documents marked Counter Ready for staff verification.',
  });
  await broadcastServiceQueueChange(c.env.DB, c.env.QUEUE_HUB_CLIENT, result.token.serviceId);

  return c.json({ token: result.token });
});

// Staff/Admin: Transition token to SERVING / SERVED / SKIPPED
tokenRoutes.patch('/:id/state', requireAuth(['STAFF', 'ADMIN']), async (c) => {
  const tokenId = c.req.param('id');
  if (!tokenId) return c.json({ error: 'Token ID is required.' }, 400);
  const body = await c.req.json().catch(() => null);
  const parsed = stateSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Status must be SERVING, SERVED, or SKIPPED.' }, 400);
  }

  const user = c.get('user')!;
  const result = await transitionTokenState(c.env.DB, tokenId, parsed.data.status, user.id);
  if (!result.ok) {
    return c.json({ error: result.error }, result.status as 404 | 409 | 500);
  }

  const statusMsg =
    parsed.data.status === 'SERVING'
      ? `Now being served at ${result.token.counterName ?? 'your counter'}.`
      : parsed.data.status === 'SERVED'
      ? 'Service completed. Thank you!'
      : 'Your turn was skipped. You have 10 minutes to re-queue.';

  await c.env.QUEUE_HUB_CLIENT.broadcast([`token:${tokenId}`], {
    type: 'token:updated',
    tokenId,
    status: result.token.status,
    position: 0,
    etaSec: 0,
    counterName: result.token.counterName,
    message: statusMsg,
  });
  await broadcastServiceQueueChange(c.env.DB, c.env.QUEUE_HUB_CLIENT, result.token.serviceId);
  if (result.slotFreed) {
    await c.env.QUEUE_HUB_CLIENT.broadcast(
      ['display:campus', `service:${result.token.serviceId}`],
      {
        type: 'queue:slot_freed',
        serviceId: result.token.serviceId,
        serviceName: result.serviceName,
        availableSlots: result.availableSlots,
        maxQueueCapacity: result.maxQueueCapacity,
        message: `Slot free at ${result.serviceName}! Queue has automatically reopened.`,
      }
    );
  }

  return c.json({
    token: result.token,
    rollingAvgSec: result.serviceRollingAvgSec,
    slotFreed: result.slotFreed,
  });
});

// Staff/Admin: Multi-counter transfer (serialized via QueueHub)
tokenRoutes.post('/:id/transfer', requireAuth(['STAFF', 'ADMIN']), async (c) => {
  const tokenId = c.req.param('id');
  if (!tokenId) return c.json({ error: 'Token ID is required.' }, 400);
  const body = await c.req.json().catch(() => null);
  const parsed = transferSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Target service is required.' }, 400);
  }

  const user = c.get('user')!;
  const result = await c.env.QUEUE_HUB_CLIENT.transferToken(
    tokenId,
    parsed.data.targetServiceId,
    user.id
  );
  if (!result.ok) {
    return c.json({ error: result.error }, result.status as 404 | 409 | 500);
  }

  await c.env.QUEUE_HUB_CLIENT.broadcast([`token:${tokenId}`], {
    type: 'token:transferred',
    tokenId,
    tokenCode: result.token.tokenCode,
    fromServiceName: result.fromServiceName,
    toServiceId: result.token.serviceId,
    toServiceName: result.toServiceName,
    message: `Transferred from ${result.fromServiceName} to ${result.toServiceName} with priority placement.`,
  });

  await broadcastServiceQueueChange(c.env.DB, c.env.QUEUE_HUB_CLIENT, result.fromServiceId);
  await broadcastServiceQueueChange(c.env.DB, c.env.QUEUE_HUB_CLIENT, result.token.serviceId);

  if (result.sourceSlotFreed) {
    await c.env.QUEUE_HUB_CLIENT.broadcast(
      ['display:campus', `service:${result.fromServiceId}`],
      {
        type: 'queue:slot_freed',
        serviceId: result.fromServiceId,
        serviceName: result.fromServiceName,
        availableSlots: result.sourceAvailableSlots ?? 1,
        maxQueueCapacity: result.sourceMaxCapacity ?? 999,
        message: `Slot free at ${result.fromServiceName}! Queue has automatically reopened.`,
      }
    );
  }

  return c.json({
    token: result.token,
    fromServiceName: result.fromServiceName,
    toServiceName: result.toServiceName,
  });
});
