import type { AuthUser, UserRole } from './types.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_HASH = 'SHA-256';
const KEY_LENGTH_BITS = 256;

let fallbackRuntimeSecret: string | null = null;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const len = clean.length / 2;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function base64UrlEncode(data: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < data.length; i++) {
    binary += String.fromCharCode(data[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function getJwtSecret(envSecret?: string): string {
  if (envSecret && envSecret.trim().length >= 16) {
    return envSecret.trim();
  }
  if (!fallbackRuntimeSecret) {
    const random = new Uint8Array(32);
    crypto.getRandomValues(random);
    fallbackRuntimeSecret = bytesToHex(random);
  }
  return fallbackRuntimeSecret;
}

export async function hashPassword(password: string, existingSaltHex?: string): Promise<string> {
  const salt = existingSaltHex
    ? hexToBytes(existingSaltHex)
    : crypto.getRandomValues(new Uint8Array(16));

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: PBKDF2_HASH,
    },
    keyMaterial,
    KEY_LENGTH_BITS
  );

  const hashHex = bytesToHex(new Uint8Array(derivedBits));
  return `${bytesToHex(salt)}:${hashHex}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [saltHex, expectedHashHex] = parts;
  if (!saltHex || !expectedHashHex) return false;
  const candidate = await hashPassword(password, saltHex);
  const [, candidateHashHex] = candidate.split(':');
  return timingSafeEqual(hexToBytes(candidateHashHex), hexToBytes(expectedHashHex));
}

export interface JwtClaims {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
  demo?: boolean;
  iat: number;
  exp: number;
}

export async function signJwt(
  user: AuthUser,
  secret: string,
  ttlSeconds: number = 60 * 60 * 12
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload: JwtClaims = {
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    demo: user.demo,
    iat: now,
    exp: now + ttlSeconds,
  };

  const encodedHeader = base64UrlEncode(encoder.encode(JSON.stringify(header)));
  const encodedPayload = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(signingInput));
  const encodedSignature = base64UrlEncode(new Uint8Array(signature));
  return `${signingInput}.${encodedSignature}`;
}

export async function verifyJwt(token: string, secret: string): Promise<AuthUser | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [encodedHeader, encodedPayload, encodedSignature] = parts;
    const signingInput = `${encodedHeader}.${encodedPayload}`;

    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );

    const expectedSig = new Uint8Array(
      await crypto.subtle.sign('HMAC', key, encoder.encode(signingInput))
    );
    const providedSig = base64UrlDecode(encodedSignature);

    if (!timingSafeEqual(expectedSig, providedSig)) {
      return null;
    }

    const payloadJson = decoder.decode(base64UrlDecode(encodedPayload));
    const claims = JSON.parse(payloadJson) as JwtClaims;
    const now = Math.floor(Date.now() / 1000);

    if (!claims.sub || !claims.exp || claims.exp < now) {
      return null;
    }

    return {
      id: claims.sub,
      email: claims.email,
      name: claims.name,
      role: claims.role,
      demo: claims.demo === true,
    };
  } catch {
    return null;
  }
}

export function generateId(prefix: string): string {
  const random = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}_${bytesToHex(random)}`;
}
