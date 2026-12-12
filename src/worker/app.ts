import { Hono } from 'hono';
import type { AppBindings } from './lib/types';
import type { AppVariables } from './middleware/auth';
import { getAuthenticatedUser } from './middleware/auth';
import { seedCampusDatabase } from './lib/db';
import { getIstQueueDate, nowIso } from './lib/time';
import { authRoutes } from './routes/auth';
import { serviceRoutes } from './routes/services';
import { tokenRoutes } from './routes/tokens';
import { counterRoutes } from './routes/counters';
import { displayRoutes } from './routes/display';
import { adminRoutes } from './routes/admin';

export function createApiApp() {
  const app = new Hono<{ Bindings: AppBindings; Variables: AppVariables }>();

  app.onError((err, c) => {
    console.error('[CampusFlow API Error]', err);
    return c.json({ error: 'Internal server error.' }, 500);
  });

  app.get('/api/health', async (c) => {
    try {
      const row = await c.env.DB.prepare(`SELECT COUNT(*) as services FROM services`).first<{
        services: number;
      }>();
      return c.json({
        ok: true,
        database: 'connected',
        servicesCount: Number(row?.services ?? 0),
        queueDateIst: getIstQueueDate(),
        serverTimeIso: nowIso(),
      });
    } catch {
      return c.json({ ok: false, database: 'error' }, 500);
    }
  });

  // Gated seed endpoint: works automatically if DB is empty, or when authenticated as ADMIN
  app.post('/api/dev/seed', async (c) => {
    const existing = await c.env.DB.prepare(`SELECT COUNT(*) as cnt FROM users`).first<{
      cnt: number;
    }>();
    const isEmpty = Number(existing?.cnt ?? 0) === 0;
    const force = c.req.query('force') === 'true';

    if (!isEmpty || force) {
      const user = await getAuthenticatedUser(c);
      if (!user || user.role !== 'ADMIN') {
        return c.json({ error: 'Admin authentication required to reseed an initialized database.' }, 403);
      }
    }

    const result = await seedCampusDatabase(c.env.DB, force);
    await c.env.QUEUE_HUB_CLIENT.broadcast(['display:campus'], { type: 'display:refresh' });
    return c.json({ ok: true, ...result });
  });

  app.route('/api/auth', authRoutes);
  app.route('/api/services', serviceRoutes);
  app.route('/api/tokens', tokenRoutes);
  app.route('/api/counters', counterRoutes);
  app.route('/api/display', displayRoutes);
  app.route('/api/admin', adminRoutes);

  app.notFound((c) => c.json({ error: 'API endpoint not found.' }, 404));

  return app;
}
