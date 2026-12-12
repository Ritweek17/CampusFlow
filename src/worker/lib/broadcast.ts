import type { D1LikeDatabase, QueueHubCoordinator } from './types.ts';
import {
  countOpenCountersForService,
  getServiceById,
  getWaitingTokensForService,
} from './db.ts';
import { computeEtaSec } from './eta.ts';

/**
 * Broadcasts queue updates for a service, refreshes the public display,
 * and alerts waiting students whose queue position is now <= 2.
 */
export async function broadcastServiceQueueChange(
  db: D1LikeDatabase,
  hub: QueueHubCoordinator,
  serviceId: string
): Promise<void> {
  const service = await getServiceById(db, serviceId);
  const waiting = await getWaitingTokensForService(db, serviceId);
  const openCounters = await countOpenCountersForService(db, serviceId);
  const rollingAvgSec = Number(service?.rolling_avg_sec ?? 180);

  await hub.broadcast([`service:${serviceId}`, 'display:campus'], {
    type: 'queue:updated',
    serviceId,
    waitingCount: waiting.length,
    rollingAvgSec,
  });

  await hub.broadcast(['display:campus'], {
    type: 'display:refresh',
  });

  // Push fresh position/ETA to waiting token rooms & position alerts when <= 2
  const limit = Math.min(waiting.length, 10);
  for (let idx = 0; idx < limit; idx++) {
    const t = waiting[idx];
    const positionAhead = idx;
    const queuePosition = idx + 1; // 1 = next in line, 2 = second in line
    const etaSec = computeEtaSec(queuePosition, rollingAvgSec, openCounters);

    await hub.broadcast([`token:${t.id}`], {
      type: 'token:updated',
      tokenId: t.id,
      status: 'WAITING',
      position: positionAhead,
      etaSec,
      counterName: null,
    });

    if (queuePosition <= 2) {
      const msg =
        queuePosition === 1
          ? `You are next in line for ${service?.name ?? 'your counter'}. Please head toward the desk.`
          : `Only 1 person ahead of you for ${service?.name ?? 'your counter'}. Get ready!`;

      await hub.broadcast([`token:${t.id}`], {
        type: 'token:position_alert',
        tokenId: t.id,
        position: queuePosition,
        message: msg,
      });
    }
  }
}
