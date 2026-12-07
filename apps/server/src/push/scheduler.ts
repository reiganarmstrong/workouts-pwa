import { and, eq, inArray, lte } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { pushSubscriptions, scheduledTimerPushes } from '../db/schema.js';
import type { PushNotificationPayload, PushTransport } from './transport.js';

export interface ProcessDueJobsResult {
  processed: number;
  sent: number;
  failed: number;
  prunedSubscriptions: number;
}

/**
 * Background due-job dispatcher for server-scheduled rest timer Web Push notifications.
 * Exposes `processDueJobs(now)` for deterministic integration testing.
 */
export class TimerPushScheduler {
  private readonly db: Database;
  private readonly transport: PushTransport;
  private intervalHandle: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(db: Database, transport: PushTransport) {
    this.db = db;
    this.transport = transport;
  }

  start(intervalMs = 1000): void {
    if (this.intervalHandle) return;
    this.intervalHandle = setInterval(() => {
      void this.processDueJobs().catch((err) => {
        console.error('TimerPushScheduler tick failed:', err);
      });
    }, intervalMs);
    this.intervalHandle.unref?.();
  }

  stop(): void {
    if (!this.intervalHandle) return;
    clearInterval(this.intervalHandle);
    this.intervalHandle = null;
  }

  async processDueJobs(now: Date = new Date()): Promise<ProcessDueJobsResult> {
    if (this.running) {
      return { processed: 0, sent: 0, failed: 0, prunedSubscriptions: 0 };
    }
    this.running = true;

    let processed = 0;
    let sent = 0;
    let failed = 0;
    let prunedSubscriptions = 0;

    try {
      const dueJobs = await this.db
        .select()
        .from(scheduledTimerPushes)
        .where(
          and(
            eq(scheduledTimerPushes.status, 'pending'),
            lte(scheduledTimerPushes.endsAt, now),
          ),
        );

      for (const job of dueJobs) {
        processed += 1;

        const subs = await this.db
          .select()
          .from(pushSubscriptions)
          .where(eq(pushSubscriptions.userId, job.userId));

        const payload: PushNotificationPayload = {
          title: 'Rest complete',
          body: job.label ? `${job.label} — time for your next set.` : 'Time for your next set.',
          timerId: job.timerId,
          url: '/',
        };

        let deliveredCount = 0;
        const staleSubIds: string[] = [];

        for (const sub of subs) {
          const result = await this.transport.send(
            {
              id: sub.id,
              endpoint: sub.endpoint,
              p256dh: sub.p256dh,
              auth: sub.auth,
            },
            payload,
          );
          if (result.ok) {
            deliveredCount += 1;
          } else if (result.gone) {
            staleSubIds.push(sub.id);
          }
        }

        if (staleSubIds.length > 0) {
          await this.db
            .delete(pushSubscriptions)
            .where(inArray(pushSubscriptions.id, staleSubIds));
          prunedSubscriptions += staleSubIds.length;
        }

        const nextStatus = subs.length === 0 || deliveredCount > 0 ? 'sent' : 'failed';
        if (nextStatus === 'sent') {
          sent += 1;
        } else {
          failed += 1;
        }

        await this.db
          .update(scheduledTimerPushes)
          .set({
            status: nextStatus,
            sentAt: nextStatus === 'sent' ? now : null,
          })
          .where(
            and(
              eq(scheduledTimerPushes.id, job.id),
              eq(scheduledTimerPushes.status, 'pending'),
              // A reschedule (+15s) that lands mid-send moves endsAt; leave that job pending.
              eq(scheduledTimerPushes.endsAt, job.endsAt),
            ),
          );
      }

      return { processed, sent, failed, prunedSubscriptions };
    } finally {
      this.running = false;
    }
  }
}
