import type {
  D1Database,
  DurableObjectNamespace,
  ExecutionContext,
  Fetcher,
} from '@cloudflare/workers-types';
import { createApiApp } from './app.ts';
import { seedCampusDatabase } from './lib/db.ts';
import { getAuthenticatedUserFromRequest } from './middleware/auth.ts';
import type {
  AppBindings,
  D1LikeDatabase,
  JoinQueueResult,
  QueueHubCoordinator,
  QueueWsMessage,
  TokenStatusDetail,
} from './lib/types.ts';

export { QueueHub } from './durable/QueueHub.ts';

export interface WorkerEnv {
  DB: D1Database;
  DEMO_DB?: D1Database;
  QUEUE_HUB: DurableObjectNamespace;
  ASSETS: Fetcher;
  JWT_SECRET?: string;
  DOCS_SIGNING_SECRET?: string;
  CAMPUS_TIMEZONE?: string;
  BOOTSTRAP_ADMIN_EMAIL?: string;
  BOOTSTRAP_ADMIN_PASSWORD?: string;
  BOOTSTRAP_STAFF1_PASSWORD?: string;
  BOOTSTRAP_STAFF2_PASSWORD?: string;
  DEMO_SEED_ENABLED?: string;
  DEMO_ACCESS_ENABLED?: string;
}

const apiApp = createApiApp();
let ensuredInitialSeed = false;
let ensuredDemoSeed = false;

function createDurableObjectCoordinator(
  namespace: DurableObjectNamespace,
  demoSession = false
): QueueHubCoordinator {
  const getStub = () => {
    const id = namespace.idFromName('campus-global-hub');
    return namespace.get(id);
  };
  const internalPath = (path: string) =>
    demoSession ? `/internal/demo${path.slice('/internal'.length)}` : path;

  return {
    async joinQueueToken(serviceId, studentIdentifier, studentName, reserveForClosed) {
      const res = await getStub().fetch(`https://queue-hub${internalPath('/internal/join')}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serviceId, studentIdentifier, studentName, reserveForClosed }),
      });
      return (await res.json()) as JoinQueueResult;
    },

    async callNext(counterId: string, actorId: string) {
      const res = await getStub().fetch(`https://queue-hub${internalPath('/internal/call-next')}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ counterId, actorId }),
      });
      return (await res.json()) as
        | { ok: true; token: TokenStatusDetail; counterName: string; serviceName: string }
        | { ok: false; status: number; error: string };
    },

    async transferToken(tokenId: string, targetServiceId: string, actorId: string) {
      const res = await getStub().fetch(`https://queue-hub${internalPath('/internal/transfer')}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tokenId, targetServiceId, actorId }),
      });
      return (await res.json()) as
        | {
            ok: true;
            token: TokenStatusDetail;
            fromServiceId: string;
            fromServiceName: string;
            toServiceName: string;
            sourceSlotFreed?: boolean;
            sourceAvailableSlots?: number;
            sourceMaxCapacity?: number;
          }
        | { ok: false; status: number; error: string };
    },

    async requeueToken(tokenId: string) {
      const res = await getStub().fetch(`https://queue-hub${internalPath('/internal/requeue')}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tokenId }),
      });
      return (await res.json()) as
        | { ok: true; token: TokenStatusDetail }
        | { ok: false; status: number; error: string };
    },

    async delayToken(tokenId: string) {
      const res = await getStub().fetch(`https://queue-hub${internalPath('/internal/delay')}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tokenId }),
      });
      return (await res.json()) as
        | { ok: true; token: TokenStatusDetail; shiftedSlots: number }
        | { ok: false; status: number; error: string };
    },

    async broadcast(rooms: string[], message: QueueWsMessage) {
      if (demoSession) return;
      await getStub().fetch('https://queue-hub/internal/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rooms, message }),
      });
    },
  };
}

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // WebSocket room connections go straight to the QueueHub Durable Object
    if (url.pathname === '/ws') {
      const id = env.QUEUE_HUB.idFromName('campus-global-hub');
      const stub = env.QUEUE_HUB.get(id);
      return stub.fetch(request as unknown as Parameters<typeof stub.fetch>[0]) as unknown as Promise<Response>;
    }

    // REST API handled by shared Hono app
    if (url.pathname.startsWith('/api/')) {
      const requestUser = await getAuthenticatedUserFromRequest(request, env.JWT_SECRET);
      const isDemoUser = requestUser?.demo === true;
      const demoDb = env.DEMO_DB as unknown as D1LikeDatabase | undefined;
      if (isDemoUser && (!demoDb || env.DEMO_ACCESS_ENABLED !== 'true')) {
        return Response.json({ error: 'Demo access is unavailable.' }, { status: 403 });
      }

      if (
        url.pathname === '/api/auth/demo-login' &&
        request.method === 'POST' &&
        demoDb &&
        env.DEMO_ACCESS_ENABLED === 'true' &&
        !ensuredDemoSeed
      ) {
        await seedCampusDatabase(demoDb, false, {
          demoData: true,
          docsSigningSecret: env.DOCS_SIGNING_SECRET,
        });
        ensuredDemoSeed = true;
      }

      const db = (isDemoUser ? demoDb : env.DB) as unknown as D1LikeDatabase;
      if (!isDemoUser && !ensuredInitialSeed) {
        try {
          await seedCampusDatabase(db, false, {
            demoData: false,
            adminEmail: env.BOOTSTRAP_ADMIN_EMAIL,
            adminPassword: env.BOOTSTRAP_ADMIN_PASSWORD,
            staff1Password: env.BOOTSTRAP_STAFF1_PASSWORD,
            staff2Password: env.BOOTSTRAP_STAFF2_PASSWORD,
            docsSigningSecret: env.DOCS_SIGNING_SECRET,
          });
          ensuredInitialSeed = true;
        } catch {
          // Allow request to proceed so /api/health reports any migration issue clearly
        }
      }

      const bindings: AppBindings = {
        DB: db,
        DEMO_DB: demoDb,
        QUEUE_HUB_CLIENT: createDurableObjectCoordinator(env.QUEUE_HUB, isDemoUser),
        JWT_SECRET: env.JWT_SECRET,
        DOCS_SIGNING_SECRET: env.DOCS_SIGNING_SECRET,
        CAMPUS_TIMEZONE: env.CAMPUS_TIMEZONE,
        DEMO_SEED_ENABLED: env.DEMO_SEED_ENABLED,
        DEMO_ACCESS_ENABLED: env.DEMO_ACCESS_ENABLED,
      };
      return apiApp.fetch(request, bindings, ctx as unknown as never);
    }

    // Serve Vite SPA Static Assets
    return env.ASSETS.fetch(request as unknown as Parameters<typeof env.ASSETS.fetch>[0]) as unknown as Promise<Response>;
  },
};
