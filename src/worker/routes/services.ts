import { Hono } from 'hono';
import type { AppBindings } from '../lib/types.ts';
import type { AppVariables } from '../middleware/auth.ts';
import { listServicesWithStats } from '../lib/db.ts';

export const serviceRoutes = new Hono<{ Bindings: AppBindings; Variables: AppVariables }>();

serviceRoutes.get('/', async (c) => {
  const services = await listServicesWithStats(c.env.DB, false);
  return c.json({ services });
});
