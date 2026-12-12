import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../lib/types.ts';
import type { AppVariables } from '../middleware/auth.ts';
import { findUserByEmail } from '../lib/db.ts';
import { getJwtSecret, signJwt, verifyPassword } from '../lib/crypto.ts';
import {
  clearAuthCookie,
  getAuthenticatedUser,
  setAuthCookie,
} from '../middleware/auth.ts';

const loginSchema = z.object({
  email: z.string().email('Enter a valid campus email address.'),
  password: z.string().min(4, 'Password is required.'),
});

export const authRoutes = new Hono<{ Bindings: AppBindings; Variables: AppVariables }>();

authRoutes.post('/login', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid login input.' }, 400);
  }

  const userRow = await findUserByEmail(c.env.DB, parsed.data.email);
  if (!userRow) {
    return c.json({ error: 'Invalid email or password.' }, 401);
  }

  const valid = await verifyPassword(parsed.data.password, userRow.password_hash);
  if (!valid) {
    return c.json({ error: 'Invalid email or password.' }, 401);
  }

  const authUser = {
    id: userRow.id,
    name: userRow.name,
    email: userRow.email,
    role: userRow.role,
  };

  const secret = getJwtSecret(c.env.JWT_SECRET);
  const jwt = await signJwt(authUser, secret);
  setAuthCookie(c, jwt);

  return c.json({ user: authUser });
});

authRoutes.post('/logout', async (c) => {
  clearAuthCookie(c);
  return c.json({ ok: true });
});

authRoutes.get('/me', async (c) => {
  const user = await getAuthenticatedUser(c);
  if (!user) {
    return c.json({ user: null }, 200);
  }
  return c.json({ user });
});
