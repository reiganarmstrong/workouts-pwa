import {
  pushSubscriptionDeleteSchema,
  pushSubscriptionInputSchema,
  scheduleTimerPushRequestSchema,
} from '@workouts/shared';
import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { pushSubscriptions, scheduledTimerPushes } from '../db/schema.js';
import { jsonError } from '../http/errors.js';
import { parseJson, validate } from '../http/validation.js';
import type { RouteDeps } from './deps.js';

/** Web Push subscriptions and server-scheduled rest timer pushes. */
export function pushRoutes({ config, requireAuth }: RouteDeps): Hono {
  const app = new Hono();

  app.get('/api/push/vapid-public-key', requireAuth, async (c) => {
    const publicKey = config.vapid?.publicKey ?? null;
    return c.json({
      configured: Boolean(publicKey),
      publicKey,
    });
  });

  app.get('/api/push/subscriptions', requireAuth, async (c) => {
    const user = c.get('user');

    const rows = await config.db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, user.id))
      .orderBy(desc(pushSubscriptions.createdAt));

    return c.json({
      subscriptions: rows.map((row) => ({
        id: row.id,
        endpoint: row.endpoint,
        userAgent: row.userAgent,
        createdAt: row.createdAt.toISOString(),
      })),
    });
  });

  app.post('/api/push/subscriptions', requireAuth, async (c) => {
    const now = c.get('now');
    const user = c.get('user');

    const parsed = await parseJson(
      c,
      pushSubscriptionInputSchema,
      'Invalid push subscription payload',
    );
    if (!parsed.success) return parsed.response;

    const userAgent = parsed.data.userAgent ?? c.req.header('user-agent')?.slice(0, 512) ?? null;

    const [saved] = await config.db
      .insert(pushSubscriptions)
      .values({
        userId: user.id,
        endpoint: parsed.data.endpoint,
        p256dh: parsed.data.keys.p256dh,
        auth: parsed.data.keys.auth,
        userAgent,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: [pushSubscriptions.userId, pushSubscriptions.endpoint],
        set: {
          p256dh: parsed.data.keys.p256dh,
          auth: parsed.data.keys.auth,
          userAgent,
        },
      })
      .returning();

    if (!saved) {
      return jsonError(c, 500, 'INTERNAL_ERROR', 'Failed to save push subscription');
    }

    return c.json(
      {
        subscription: {
          id: saved.id,
          endpoint: saved.endpoint,
          userAgent: saved.userAgent,
          createdAt: saved.createdAt.toISOString(),
        },
      },
      201,
    );
  });

  app.delete('/api/push/subscriptions', requireAuth, async (c) => {
    const user = c.get('user');

    const queryEndpoint = c.req.query('endpoint');
    const rawBody = queryEndpoint
      ? { endpoint: queryEndpoint }
      : await c.req.json().catch(() => null);
    const parsed = validate(
      c,
      pushSubscriptionDeleteSchema,
      rawBody,
      'Invalid push subscription delete payload',
    );
    if (!parsed.success) return parsed.response;

    await config.db
      .delete(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.userId, user.id),
          eq(pushSubscriptions.endpoint, parsed.data.endpoint),
        ),
      );

    return c.json({ ok: true }, 200);
  });

  app.post('/api/timers/schedule', requireAuth, async (c) => {
    const now = c.get('now');
    const user = c.get('user');

    const parsed = await parseJson(
      c,
      scheduleTimerPushRequestSchema,
      'Invalid timer schedule payload',
    );
    if (!parsed.success) return parsed.response;

    const endsAt = new Date(parsed.data.endsAt);
    const label = parsed.data.label ?? null;

    const [saved] = await config.db
      .insert(scheduledTimerPushes)
      .values({
        userId: user.id,
        timerId: parsed.data.timerId,
        endsAt,
        label,
        status: 'pending',
        createdAt: now,
        sentAt: null,
      })
      .onConflictDoUpdate({
        target: [scheduledTimerPushes.userId, scheduledTimerPushes.timerId],
        set: {
          endsAt,
          label,
          status: 'pending',
          sentAt: null,
        },
      })
      .returning();

    if (!saved) {
      return jsonError(c, 500, 'INTERNAL_ERROR', 'Failed to schedule timer push');
    }

    return c.json(
      {
        timer: {
          id: saved.id,
          timerId: saved.timerId,
          endsAt: saved.endsAt.toISOString(),
          label: saved.label,
          status: saved.status,
          createdAt: saved.createdAt.toISOString(),
          sentAt: saved.sentAt ? saved.sentAt.toISOString() : null,
        },
      },
      200,
    );
  });

  app.delete('/api/timers/:timerId', requireAuth, async (c) => {
    const user = c.get('user');

    const timerId = c.req.param('timerId').trim();
    if (!timerId || timerId.length > 128) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid timerId');
    }

    const updated = await config.db
      .update(scheduledTimerPushes)
      .set({ status: 'cancelled' })
      .where(
        and(
          eq(scheduledTimerPushes.userId, user.id),
          eq(scheduledTimerPushes.timerId, timerId),
          eq(scheduledTimerPushes.status, 'pending'),
        ),
      )
      .returning({ id: scheduledTimerPushes.id });

    return c.json({ ok: true, cancelled: updated.length > 0 }, 200);
  });

  return app;
}
