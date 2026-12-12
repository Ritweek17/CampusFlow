import { Hono } from 'hono';
import type { AppBindings } from '../lib/types';
import type { AppVariables } from '../middleware/auth';
import { listServicesWithStats } from '../lib/db';

export const serviceRoutes = new Hono<{ Bindings: AppBindings; Variables: AppVariables }>();

serviceRoutes.get('/', async (c) => {
  const services = await listServicesWithStats(c.env.DB, false);
  return c.json({ services });
});
