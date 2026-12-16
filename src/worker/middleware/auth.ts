import type { Context, Next } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { AppBindings, AuthUser, UserRole } from '../lib/types.ts';
import {
  getDocsSigningSecret,
  getJwtSecret,
  verifyJwt,
  verifyTokenOwnershipSecret,
} from '../lib/crypto.ts';

export const AUTH_COOKIE_NAME = 'cf_session';
export const TOKEN_SECRETS_COOKIE_NAME = 'cf_tkn_secrets';

export interface AppVariables {
  user?: AuthUser;
}

export type AppContext = Context<{ Bindings: AppBindings; Variables: AppVariables }>;

function isHttpsRequest(c: AppContext): boolean {
  const proto = c.req.header('x-forwarded-proto') || '';
  if (proto.toLowerCase().includes('https')) return true;
  return c.req.url.startsWith('https://');
}

export function setAuthCookie(c: AppContext, jwt: string): void {
  const secure = isHttpsRequest(c);
  setCookie(c, AUTH_COOKIE_NAME, jwt, {
    path: '/',
    httpOnly: true,
    secure,
    sameSite: 'Lax',
    maxAge: 60 * 60 * 12,
  });
}

export function clearAuthCookie(c: AppContext): void {
  const secure = isHttpsRequest(c);
  deleteCookie(c, AUTH_COOKIE_NAME, {
    path: '/',
    secure,
    sameSite: 'Lax',
  });
}

function parseTokenSecretsMap(raw: string | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const decoded = decodeURIComponent(raw);
    const parsed = JSON.parse(decoded) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof k === 'string' && typeof v === 'string' && k.length <= 64 && v.length <= 128) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function setTokenSecretCookie(c: AppContext, tokenId: string, tokenSecret: string): void {
  const secure = isHttpsRequest(c);
  const existing = parseTokenSecretsMap(getCookie(c, TOKEN_SECRETS_COOKIE_NAME));
  const entries = Object.entries({ ...existing, [tokenId]: tokenSecret }).slice(-12);
  const nextMap = Object.fromEntries(entries);
  setCookie(c, TOKEN_SECRETS_COOKIE_NAME, encodeURIComponent(JSON.stringify(nextMap)), {
    path: '/',
    httpOnly: true,
    secure,
    sameSite: 'Lax',
    maxAge: 60 * 60 * 18,
  });
}

export function getDocsSecret(c: AppContext): string {
  return getDocsSigningSecret(c.env?.DOCS_SIGNING_SECRET, c.env?.JWT_SECRET);
}

export async function verifyTokenOwnership(
  c: AppContext,
  tokenId: string,
  bodySecret?: string | null
): Promise<boolean> {
  const secret = getJwtSecret(c.env?.JWT_SECRET);
  const headerSecret = c.req.header('x-token-secret')?.trim();
  const cookieSecrets = parseTokenSecretsMap(getCookie(c, TOKEN_SECRETS_COOKIE_NAME));
  const cookieSecret = cookieSecrets[tokenId];

  const candidates = [headerSecret, bodySecret?.trim(), cookieSecret].filter(
    (v): v is string => typeof v === 'string' && v.length > 0
  );

  for (const candidate of candidates) {
    if (await verifyTokenOwnershipSecret(tokenId, candidate, secret)) {
      return true;
    }
  }
  return false;
}

export async function getAuthenticatedUser(c: AppContext): Promise<AuthUser | null> {
  return getAuthenticatedUserFromRequest(c.req.raw, c.env?.JWT_SECRET);
}

export async function getAuthenticatedUserFromRequest(
  request: Request,
  jwtSecret?: string
): Promise<AuthUser | null> {
  const cookieToken = request.headers
    .get('cookie')
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${AUTH_COOKIE_NAME}=`))
    ?.slice(AUTH_COOKIE_NAME.length + 1);
  const authHeader = request.headers.get('authorization');
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const token = bearerToken || cookieToken;
  if (!token) return null;

  const secret = getJwtSecret(jwtSecret);
  return verifyJwt(token, secret);
}

/**
 * Verifies same-origin or custom X-Requested-With header on cookie-authenticated mutations.
 */
function checkCsrfGuard(c: AppContext): boolean {
  const method = c.req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;

  const xRequestedWith = c.req.header('x-requested-with');
  if (xRequestedWith === 'CampusFlow') return true;

  const origin = c.req.header('origin');
  const host = c.req.header('x-forwarded-host') || c.req.header('host');
  if (!origin || !host) return true; // non-browser or same-origin fetch without Origin header
  try {
    const originHost = new URL(origin).host;
    return originHost === host;
  } catch {
    return false;
  }
}

export function requireAuth(roles?: UserRole[]) {
  return async (c: AppContext, next: Next) => {
    if (!checkCsrfGuard(c)) {
      return c.json({ error: 'Cross-origin request rejected.' }, 403);
    }

    const user = await getAuthenticatedUser(c);
    if (!user) {
      return c.json({ error: 'Authentication required.' }, 401);
    }

    if (roles && roles.length > 0 && !roles.includes(user.role)) {
      return c.json({ error: 'Insufficient permissions for this action.' }, 403);
    }

    c.set('user', user);
    await next();
  };
}
