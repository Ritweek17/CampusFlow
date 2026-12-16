import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  D1LikeDatabase,
  JoinQueueResult,
  QueueHubCoordinator,
  QueueWsMessage,
} from '../worker/lib/types.ts';
import {
  executeCallNext,
  executeDelayToken,
  executeRequeueToken,
  executeTransferToken,
  joinQueueToken,
} from '../worker/lib/db.ts';

/**
 * Local Node.js equivalent of the Cloudflare `QueueHub` Durable Object.
 * Serializes all mutating queue operations through a strict async FIFO lock
 * and manages room-tagged WebSocket clients via `ws`.
 */
export class LocalQueueHub implements QueueHubCoordinator {
  private db: D1LikeDatabase;
  private wss: WebSocketServer;
  private roomsMap = new Map<string, Set<WebSocket>>();
  private socketRooms = new Map<WebSocket, Set<string>>();
  private tail: Promise<unknown> = Promise.resolve();

  constructor(db: D1LikeDatabase) {
    this.db = db;
    this.wss = new WebSocketServer({ noServer: true });

    this.wss.on('connection', (ws: WebSocket, rooms: string[]) => {
      const assignedRooms = rooms.length > 0 ? rooms : ['display:campus'];
      const roomSet = new Set<string>(assignedRooms);
      this.socketRooms.set(ws, roomSet);

      for (const room of roomSet) {
        if (!this.roomsMap.has(room)) {
          this.roomsMap.set(room, new Set());
        }
        this.roomsMap.get(room)!.add(ws);
      }

      ws.on('message', (data) => {
        const text = data.toString();
        if (text === 'ping') {
          try {
            ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
          } catch {
            // ignore
          }
        }
      });

      const cleanup = () => {
        const subscribed = this.socketRooms.get(ws);
        if (subscribed) {
          for (const room of subscribed) {
            const set = this.roomsMap.get(room);
            if (set) {
              set.delete(ws);
              if (set.size === 0) this.roomsMap.delete(room);
            }
          }
        }
        this.socketRooms.delete(ws);
      };

      ws.on('close', cleanup);
      ws.on('error', cleanup);
    });
  }

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const url = new URL(req.url || '/ws', 'http://localhost');
    const rooms = url.searchParams
      .getAll('room')
      .flatMap((r) => r.split(','))
      .map((r) => r.trim())
      .filter((r) => r.length > 0 && r.length <= 80);

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.wss.emit('connection', ws, rooms);
    });
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.tail.then(task, task);
    this.tail = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  joinQueueToken(
    serviceId: string,
    studentIdentifier: string,
    studentName?: string,
    reserveForClosed?: boolean
  ): Promise<JoinQueueResult> {
    return this.enqueue(() =>
      joinQueueToken(this.db, serviceId, studentIdentifier, studentName, reserveForClosed)
    );
  }

  callNext(counterId: string, actorId: string) {
    return this.enqueue(() => executeCallNext(this.db, counterId, actorId));
  }

  transferToken(tokenId: string, targetServiceId: string, actorId: string) {
    return this.enqueue(() => executeTransferToken(this.db, tokenId, targetServiceId, actorId));
  }

  requeueToken(tokenId: string) {
    return this.enqueue(() => executeRequeueToken(this.db, tokenId));
  }

  delayToken(tokenId: string) {
    return this.enqueue(() => executeDelayToken(this.db, tokenId));
  }

  async broadcast(rooms: string[], message: QueueWsMessage): Promise<void> {
    const payload = JSON.stringify(message);
    const seen = new Set<WebSocket>();

    for (const room of rooms) {
      const sockets = this.roomsMap.get(room);
      if (!sockets) continue;
      for (const ws of sockets) {
        if (seen.has(ws) || ws.readyState !== WebSocket.OPEN) continue;
        seen.add(ws);
        try {
          ws.send(payload);
        } catch {
          // ignore broken socket
        }
      }
    }
  }
}
