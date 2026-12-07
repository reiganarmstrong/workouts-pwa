import type {
  PushSubscriptionsListResponse,
  ScheduleTimerPushResponse,
  VapidPublicKeyResponse,
} from '@workouts/shared';
import { describe, expect, it } from 'vitest';
import { TimerPushScheduler } from '../push/scheduler.js';
import type {
  PushNotificationPayload,
  PushSendResult,
  PushSubscriptionRecord,
  PushTransport,
} from '../push/transport.js';
import {
  bootstrapAdmin,
  createTestApp,
  createTestClient,
  registerInvitedMember,
  setupTestDatabase,
} from './helpers.js';

class StubPushTransport implements PushTransport {
  readonly sent: Array<{
    subscription: PushSubscriptionRecord;
    payload: PushNotificationPayload;
  }> = [];

  private readonly responsesByEndpoint = new Map<string, PushSendResult>();

  setResponseForEndpoint(endpoint: string, result: PushSendResult) {
    this.responsesByEndpoint.set(endpoint, result);
  }

  async send(
    subscription: PushSubscriptionRecord,
    payload: PushNotificationPayload,
  ): Promise<PushSendResult> {
    this.sent.push({ subscription, payload });
    return this.responsesByEndpoint.get(subscription.endpoint) ?? { ok: true };
  }
}

describe('Rest Timers & Web Push HTTP + PostgreSQL integration', () => {
  const ctx = setupTestDatabase();

  it('exposes VAPID public key status for authenticated users (configured vs disabled)', async () => {
    const disabledApp = createTestApp(ctx.db);
    expect((await createTestClient(disabledApp).get('/api/push/vapid-public-key')).status).toBe(
      401,
    );

    const alice = await bootstrapAdmin(disabledApp, 'alice');
    const disabledBody = (await (
      await alice.client.get('/api/push/vapid-public-key')
    ).json()) as VapidPublicKeyResponse;
    expect(disabledBody).toEqual({ configured: false, publicKey: null });

    const configuredApp = createTestApp(ctx.db, {
      vapid: {
        publicKey: 'BTestVapidPublicKey1234567890',
        privateKey: 'TestVapidPrivateKey1234567890',
        subject: 'mailto:test@example.com',
      },
    });
    const configuredBody = (await (
      await createTestClient(configuredApp, alice.cookie).get('/api/push/vapid-public-key')
    ).json()) as VapidPublicKeyResponse;
    expect(configuredBody).toEqual({
      configured: true,
      publicKey: 'BTestVapidPublicKey1234567890',
    });
  });

  it('supports push subscription CRUD with upsert and strict per-user isolation', async () => {
    const app = createTestApp(ctx.db);
    const alice = await bootstrapAdmin(app, 'alice');
    const bob = await registerInvitedMember(app, alice.client, 'bob');

    const sub1Endpoint = 'https://web.push.apple.com/alice-device-1';
    expect(
      (
        await alice.client.post('/api/push/subscriptions', {
          endpoint: sub1Endpoint,
          keys: { p256dh: 'alice-p256dh-v1', auth: 'alice-auth-v1' },
          userAgent: 'iPhone Safari PWA',
        })
      ).status,
    ).toBe(201);

    // Upserting the same endpoint updates keys rather than duplicating
    expect(
      (
        await alice.client.post('/api/push/subscriptions', {
          endpoint: sub1Endpoint,
          keys: { p256dh: 'alice-p256dh-v2', auth: 'alice-auth-v2' },
          userAgent: 'iPhone Safari PWA 18',
        })
      ).status,
    ).toBe(201);

    const aliceList = (await (
      await alice.client.get('/api/push/subscriptions')
    ).json()) as PushSubscriptionsListResponse;
    expect(aliceList.subscriptions).toHaveLength(1);
    expect(aliceList.subscriptions[0]).toMatchObject({
      endpoint: sub1Endpoint,
      userAgent: 'iPhone Safari PWA 18',
    });

    // Bob cannot see or delete Alice's subscription
    const bobList = (await (
      await bob.client.get('/api/push/subscriptions')
    ).json()) as PushSubscriptionsListResponse;
    expect(bobList.subscriptions).toHaveLength(0);

    await bob.client.delete('/api/push/subscriptions', { endpoint: sub1Endpoint });
    const aliceStillHas = (await (
      await alice.client.get('/api/push/subscriptions')
    ).json()) as PushSubscriptionsListResponse;
    expect(aliceStillHas.subscriptions).toHaveLength(1);

    // Alice deletes her own subscription
    expect(
      (await alice.client.delete('/api/push/subscriptions', { endpoint: sub1Endpoint })).status,
    ).toBe(200);
    const aliceEmpty = (await (
      await alice.client.get('/api/push/subscriptions')
    ).json()) as PushSubscriptionsListResponse;
    expect(aliceEmpty.subscriptions).toHaveLength(0);
  });

  it('rejects push endpoints that are not https URLs on a known push service host', async () => {
    const app = createTestApp(ctx.db);
    const alice = await bootstrapAdmin(app, 'alice');
    const keys = { p256dh: 'k', auth: 'a' };

    for (const endpoint of [
      'http://web.push.apple.com/device',
      'https://169.254.169.254/latest/meta-data',
      'https://localhost:5432/',
      'https://evil.example.com/push',
      'https://fcm.googleapis.com.evil.example.com/fcm/send/x',
      'https://push.apple.com.evil.example.com/x',
    ]) {
      const res = await alice.client.post('/api/push/subscriptions', { endpoint, keys });
      expect(res.status, endpoint).toBe(400);
    }

    for (const endpoint of [
      'https://web.push.apple.com/device',
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://wns2-par02p.notify.windows.com/w/?token=abc',
    ]) {
      const res = await alice.client.post('/api/push/subscriptions', { endpoint, keys });
      expect(res.status, endpoint).toBe(201);
    }
  });

  it('schedules, reschedules without duplicate sends, cancels, delivers due jobs, and isolates users', async () => {
    let currentTime = new Date('2026-06-01T12:00:00.000Z');
    const transport = new StubPushTransport();
    const app = createTestApp(ctx.db, { now: () => currentTime });
    const scheduler = new TimerPushScheduler(ctx.db, transport);

    const alice = await bootstrapAdmin(app, 'alice');
    const bob = await registerInvitedMember(app, alice.client, 'bob');

    await alice.client.post('/api/push/subscriptions', {
      endpoint: 'https://web.push.apple.com/alice-1',
      keys: { p256dh: 'a-key', auth: 'a-auth' },
    });
    await bob.client.post('/api/push/subscriptions', {
      endpoint: 'https://web.push.apple.com/bob-1',
      keys: { p256dh: 'b-key', auth: 'b-auth' },
    });

    // Alice schedules a 90s timer, then reschedules (+15s) on the same timerId
    const sched1 = (await (
      await alice.client.post('/api/timers/schedule', {
        timerId: 'timer-bench-1',
        endsAt: '2026-06-01T12:01:30.000Z',
        label: 'Bench Press',
      })
    ).json()) as ScheduleTimerPushResponse;
    expect(sched1.timer).toMatchObject({ status: 'pending', endsAt: '2026-06-01T12:01:30.000Z' });

    const sched2 = (await (
      await alice.client.post('/api/timers/schedule', {
        timerId: 'timer-bench-1',
        endsAt: '2026-06-01T12:01:45.000Z',
        label: 'Bench Press',
      })
    ).json()) as ScheduleTimerPushResponse;
    expect(sched2.timer.id).toBe(sched1.timer.id);
    expect(sched2.timer.endsAt).toBe('2026-06-01T12:01:45.000Z');

    // Bob schedules his own timer, cannot cancel Alice's, cancels his own
    await bob.client.post('/api/timers/schedule', {
      timerId: 'timer-squat-1',
      endsAt: '2026-06-01T12:01:00.000Z',
      label: 'Squat',
    });
    expect(await (await bob.client.delete('/api/timers/timer-bench-1')).json()).toEqual({
      ok: true,
      cancelled: false,
    });
    expect(await (await bob.client.delete('/api/timers/timer-squat-1')).json()).toEqual({
      ok: true,
      cancelled: true,
    });

    // At 12:01:30 (old endsAt for Alice, past Bob's cancelled timer) -> nothing fires
    currentTime = new Date('2026-06-01T12:01:30.000Z');
    expect((await scheduler.processDueJobs(currentTime)).processed).toBe(0);
    expect(transport.sent).toHaveLength(0);

    // At 12:01:45 (new endsAt for Alice) -> fires exactly once to Alice's device
    currentTime = new Date('2026-06-01T12:01:45.000Z');
    const dueRun = await scheduler.processDueJobs(currentTime);
    expect(dueRun).toMatchObject({ processed: 1, sent: 1 });
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]?.subscription.endpoint).toBe('https://web.push.apple.com/alice-1');
    expect(transport.sent[0]?.payload.body).toContain('Bench Press');
    expect(transport.sent[0]?.payload.timerId).toBe('timer-bench-1');

    // Re-running scheduler does not duplicate send
    expect((await scheduler.processDueJobs(new Date('2026-06-01T12:02:00.000Z'))).processed).toBe(
      0,
    );
    expect(transport.sent).toHaveLength(1);
  });

  it('prunes 410 Gone push subscriptions automatically during due-job delivery', async () => {
    const transport = new StubPushTransport();
    const expiredEndpoint = 'https://web.push.apple.com/expired-device';
    const activeEndpoint = 'https://web.push.apple.com/active-device';
    transport.setResponseForEndpoint(expiredEndpoint, {
      ok: false,
      statusCode: 410,
      gone: true,
      error: 'Subscription has unsubscribed or expired',
    });

    const app = createTestApp(ctx.db);
    const scheduler = new TimerPushScheduler(ctx.db, transport);
    const alice = await bootstrapAdmin(app, 'alice');

    await alice.client.post('/api/push/subscriptions', {
      endpoint: expiredEndpoint,
      keys: { p256dh: 'exp-key', auth: 'exp-auth' },
    });
    await alice.client.post('/api/push/subscriptions', {
      endpoint: activeEndpoint,
      keys: { p256dh: 'act-key', auth: 'act-auth' },
    });
    await alice.client.post('/api/timers/schedule', {
      timerId: 'timer-prune-1',
      endsAt: '2026-06-01T12:05:00.000Z',
      label: 'Deadlift',
    });

    const result = await scheduler.processDueJobs(new Date('2026-06-01T12:05:00.000Z'));
    expect(result).toMatchObject({ processed: 1, sent: 1, prunedSubscriptions: 1 });

    const list = (await (
      await alice.client.get('/api/push/subscriptions')
    ).json()) as PushSubscriptionsListResponse;
    expect(list.subscriptions.map((s) => s.endpoint)).toEqual([activeEndpoint]);
  });

  it('keeps a timer pending when it is rescheduled while its push is being sent', async () => {
    const app = createTestApp(ctx.db);
    const alice = await bootstrapAdmin(app, 'alice');
    await alice.client.post('/api/push/subscriptions', {
      endpoint: 'https://web.push.apple.com/alice-race',
      keys: { p256dh: 'k', auth: 'a' },
    });
    await alice.client.post('/api/timers/schedule', {
      timerId: 'timer-race-1',
      endsAt: '2026-06-01T12:01:00.000Z',
    });

    class ReschedulingTransport extends StubPushTransport {
      override async send(
        subscription: PushSubscriptionRecord,
        payload: PushNotificationPayload,
      ): Promise<PushSendResult> {
        // The user taps +15s while the first notification is in flight
        await alice.client.post('/api/timers/schedule', {
          timerId: 'timer-race-1',
          endsAt: '2026-06-01T12:01:15.000Z',
        });
        return super.send(subscription, payload);
      }
    }
    const transport = new ReschedulingTransport();
    const scheduler = new TimerPushScheduler(ctx.db, transport);

    expect(await scheduler.processDueJobs(new Date('2026-06-01T12:01:00.000Z'))).toMatchObject({
      processed: 1,
    });

    const plain = new StubPushTransport();
    const rerun = await new TimerPushScheduler(ctx.db, plain).processDueJobs(
      new Date('2026-06-01T12:01:15.000Z'),
    );
    expect(rerun).toMatchObject({ processed: 1, sent: 1 });
    expect(plain.sent).toHaveLength(1);
  });
});
