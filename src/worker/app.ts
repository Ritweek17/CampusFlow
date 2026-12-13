import { Hono } from 'hono';
import type { AppBindings } from './lib/types.ts';
import type { AppVariables } from './middleware/auth.ts';
import { getAuthenticatedUser } from './middleware/auth.ts';
import { seedCampusDatabase } from './lib/db.ts';
import { getIstQueueDate, nowIso } from './lib/time.ts';
import { authRoutes } from './routes/auth.ts';
import { serviceRoutes } from './routes/services.ts';
import { tokenRoutes } from './routes/tokens.ts';
import { counterRoutes } from './routes/counters.ts';
import { displayRoutes } from './routes/display.ts';
import { adminRoutes } from './routes/admin.ts';

export function createApiApp() {
  const app = new Hono<{ Bindings: AppBindings; Variables: AppVariables }>();

  // Ensure mobile browsers and proxies never serve cached queue snapshots
  app.use('/api/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store, no-cache, must-revalidate');
    c.header('Pragma', 'no-cache');
  });

  app.onError((err, c) => {
    console.error('[CampusFlow API Error]', err);
    return c.json({ error: 'Internal server error.' }, 500);
  });

  app.use('/api/*', async (c, next) => {
    const user = await getAuthenticatedUser(c);
    if (user?.demo && c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      if (c.req.path === '/api/auth/logout') {
        await next();
        return;
      }
      return c.json({ error: 'Demo accounts are read-only.' }, 403);
    }
    await next();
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

  // Demo seeding is restricted to local development. Production uses one-time secure bootstrap secrets.
  app.post('/api/dev/seed', async (c) => {
    if (c.env.DEMO_SEED_ENABLED !== 'true') {
      return c.json({ error: 'Demo seeding is disabled in this deployment.' }, 403);
    }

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
