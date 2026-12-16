import type { Next } from 'hono';
import type { AppContext } from './auth.ts';

interface RateBucket {
  timestamps: number[];
}

const buckets = new Map<string, RateBucket>();
const MAX_BUCKETS = 2000;

function getClientKey(c: AppContext): string {
  const cfIp = c.req.header('cf-connecting-ip');
  const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
  const realIp = c.req.header('x-real-ip');
  const ip = cfIp || forwarded || realIp || 'local-client';
  return ip.slice(0, 80);
}

function pruneBuckets(now: number, maxWindowMs: number): void {
  if (buckets.size <= MAX_BUCKETS) return;
  for (const [key, bucket] of buckets.entries()) {
    const latest = bucket.timestamps[bucket.timestamps.length - 1] ?? 0;
    if (now - latest > maxWindowMs) {
      buckets.delete(key);
    }
    if (buckets.size <= MAX_BUCKETS * 0.75) break;
  }
}

export function rateLimit(options: {
  bucketName: string;
  limit: number;
  windowMs: number;
  message?: string;
}) {
  return async (c: AppContext, next: Next) => {
    const now = Date.now();
    const key = `${options.bucketName}:${getClientKey(c)}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      pruneBuckets(now, options.windowMs);
      bucket = { timestamps: [] };
      buckets.set(key, bucket);
    }

    const cutoff = now - options.windowMs;
    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

    if (bucket.timestamps.length >= options.limit) {
      const oldest = bucket.timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      c.header('Retry-After', String(retryAfterSec));
      return c.json(
        {
          error:
            options.message ??
            `Too many requests. Please wait ${retryAfterSec}s before trying again.`,
        },
        429
      );
    }

    bucket.timestamps.push(now);
    await next();
  };
}
