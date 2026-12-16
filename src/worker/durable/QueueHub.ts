import type {
  D1Database,
  DurableObjectState,
  WebSocket as CFWebSocket,
} from '@cloudflare/workers-types';
import type { D1LikeDatabase, QueueWsMessage } from '../lib/types.ts';
import {
  executeCallNext,
  executeDelayToken,
  executeRequeueToken,
  executeTransferToken,
  joinQueueToken,
} from '../lib/db.ts';

export interface QueueHubEnv {
  DB: D1Database;
  DEMO_DB?: D1Database;
}

/**
 * Cloudflare Durable Object (`QueueHub`)
 * - Uses WebSocket Hibernation API (`ctx.acceptWebSocket(server, tags)`)
 * - Serializes mutating queue operations (`call-next`, `transfer`, `requeue`)
 *   via `ctx.blockConcurrencyWhile` so two counters can NEVER claim the same token.
 */
export class QueueHub {
  private ctx: DurableObjectState;
  private env: QueueHubEnv;

  constructor(ctx: DurableObjectState, env: QueueHubEnv) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // 1. WebSocket Upgrade with room tags via Hibernation API
    if (url.pathname === '/ws' && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const rooms = url.searchParams
        .getAll('room')
        .flatMap((r) => r.split(','))
        .map((r) => r.trim())
        .filter((r) => r.length > 0 && r.length <= 80);

      const tags = rooms.length > 0 ? Array.from(new Set(rooms)) : ['display:campus'];

      // WebSocketPair is provided globally in Cloudflare Workers runtime
      const pair = new (globalThis as unknown as {
        WebSocketPair: new () => { 0: CFWebSocket; 1: CFWebSocket };
      }).WebSocketPair();
      const client = pair[0];
      const server = pair[1];

      this.ctx.acceptWebSocket(server, tags);

      return new Response(null, {
        status: 101,
        webSocket: client,
      } as ResponseInit & { webSocket: CFWebSocket });
    }

    const demoOperation = url.pathname.startsWith('/internal/demo/');
    const dbBinding = demoOperation ? this.env.DEMO_DB : this.env.DB;
    if (!dbBinding) return new Response('Demo database is not configured', { status: 503 });
    const db = dbBinding as unknown as D1LikeDatabase;
    const operationPath = demoOperation
      ? url.pathname.replace('/internal/demo', '/internal')
      : url.pathname;

    // 2. Serialized atomic queue operations
    if (request.method === 'POST' && operationPath === '/internal/join') {
      const {
        serviceId,
        studentIdentifier,
        studentName,
        reserveForClosed,
      } = (await request.json()) as {
        serviceId: string;
        studentIdentifier: string;
        studentName?: string;
        reserveForClosed?: boolean;
      };
      const result = await this.ctx.blockConcurrencyWhile(() =>
        joinQueueToken(db, serviceId, studentIdentifier, studentName, reserveForClosed)
      );
      return Response.json(result);
    }

    if (request.method === 'POST' && operationPath === '/internal/call-next') {
      const { counterId, actorId } = (await request.json()) as {
        counterId: string;
        actorId: string;
      };
      const result = await this.ctx.blockConcurrencyWhile(() =>
        executeCallNext(db, counterId, actorId)
      );
      return Response.json(result);
    }

    if (request.method === 'POST' && operationPath === '/internal/transfer') {
      const { tokenId, targetServiceId, actorId } = (await request.json()) as {
        tokenId: string;
        targetServiceId: string;
        actorId: string;
      };
      const result = await this.ctx.blockConcurrencyWhile(() =>
        executeTransferToken(db, tokenId, targetServiceId, actorId)
      );
      return Response.json(result);
    }

    if (request.method === 'POST' && operationPath === '/internal/requeue') {
      const { tokenId } = (await request.json()) as { tokenId: string };
      const result = await this.ctx.blockConcurrencyWhile(() =>
        executeRequeueToken(db, tokenId)
      );
      return Response.json(result);
    }

    if (request.method === 'POST' && operationPath === '/internal/delay') {
      const { tokenId } = (await request.json()) as { tokenId: string };
      const result = await this.ctx.blockConcurrencyWhile(() =>
        executeDelayToken(db, tokenId)
      );
      return Response.json(result);
    }

    // 3. Targeted room broadcast across hibernated WebSockets
    if (request.method === 'POST' && url.pathname === '/internal/broadcast') {
      const { rooms, message } = (await request.json()) as {
        rooms: string[];
        message: QueueWsMessage;
      };
      this.broadcastToRooms(rooms, message);
      return Response.json({ ok: true });
    }

    return new Response('Not found', { status: 404 });
  }

  private broadcastToRooms(rooms: string[], message: QueueWsMessage): void {
    const payload = JSON.stringify(message);
    const seen = new Set<CFWebSocket>();

    for (const room of rooms) {
      const sockets = this.ctx.getWebSockets(room);
      for (const ws of sockets) {
        if (seen.has(ws)) continue;
        seen.add(ws);
        try {
          ws.send(payload);
        } catch {
          try {
            ws.close(1011, 'Send failed');
          } catch {
            // ignore already-closed socket
          }
        }
      }
    }
  }

  async webSocketMessage(ws: CFWebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message === 'string' && message === 'ping') {
      try {
        ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
      } catch {
        // ignore
      }
    }
  }

  async webSocketClose(ws: CFWebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      // ignore
    }
  }

  async webSocketError(ws: CFWebSocket): Promise<void> {
    try {
      ws.close(1011, 'WebSocket error');
    } catch {
      // ignore
    }
  }
}
