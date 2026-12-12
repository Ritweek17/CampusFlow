import { Hono } from 'hono';
import type { AppBindings } from '../lib/types.ts';
import type { AppVariables } from '../middleware/auth.ts';
import { getDisplaySnapshot } from '../lib/db.ts';

export const displayRoutes = new Hono<{ Bindings: AppBindings; Variables: AppVariables }>();

displayRoutes.get('/snapshot', async (c) => {
  const snapshot = await getDisplaySnapshot(c.env.DB);
  return c.json(snapshot);
});
