import type {
  PushSubscriptionsListResponse,
  ScheduleTimerPushResponse,
  VapidPublicKeyResponse,
} from '@workouts/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createDatabase, type DatabaseConnection } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { TimerPushScheduler } from '../push/scheduler.js';
import type { PushNotificationPayload, PushSendResult, PushSubscriptionRecord, PushTransport } from '../push/transport.js';

const TEST_DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://workouts:workouts@127.0.0.1:5432/workouts_test_t07';

function extractCookieHeader(res: Response): string {
  const setCookies = res.headers.getSetCookie();
  const sessionCookie = setCookies.find((c) => c.startsWith('workouts_session='));
  if (!sessionCookie) return '';
  return sessionCookie.split(';')[0] ?? '';
}

async function bootstrapAdmin(app: ReturnType<typeof createApp>, username = 'alice') {
  const res = await app.request('/api/auth/bootstrap', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username,
      displayName: username,
      password: 'password-123456',
    }),
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { user: { id: string; username: string } };
  return { user: body.user, cookie: extractCookieHeader(res) };
}

async function registerInvitedMember(
  app: ReturnType<typeof createApp>,
  adminCookie: string,
  username: string,
) {
  const inviteRes = await app.request('/api/invites', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ expiresInHours: 24 }),
  });
  expect(inviteRes.status).toBe(201);
  const { invite } = (await inviteRes.json()) as { invite: { token: string } };

  const regRes = await app.request('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      inviteToken: invite.token,
      username,
      displayName: username,
      password: 'password-123456',
    }),
  });
  expect(regRes.status).toBe(201);
  const body = (await regRes.json()) as { user: { id: string; username: string } };
  return { user: body.user, cookie: extractCookieHeader(regRes) };
}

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
  let conn: DatabaseConnection;

  beforeAll(async () => {
    conn = createDatabase(TEST_DATABASE_URL);
    await runMigrations(conn.db);
  });

  beforeEach(async () => {
    await conn.db.execute(
      sql`TRUNCATE TABLE scheduled_timer_pushes, push_subscriptions, workouts, routines, routine_folders, exercises, invites, sessions, users RESTART IDENTITY CASCADE`,
    );
  });

  afterAll(async () => {
    await conn.close();
  });

  it('exposes VAPID public key status for authenticated users (configured vs disabled)', async () => {
    const disabledApp = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
    });

    const unauthRes = await disabledApp.request('/api/push/vapid-public-key');
    expect(unauthRes.status).toBe(401);

    const { cookie } = await bootstrapAdmin(disabledApp, 'alice');

    const disabledRes = await disabledApp.request('/api/push/vapid-public-key', {
      headers: { Cookie: cookie },
    });
    expect(disabledRes.status).toBe(200);
    const disabledBody = (await disabledRes.json()) as VapidPublicKeyResponse;
    expect(disabledBody).toEqual({ configured: false, publicKey: null });

    const configuredApp = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      vapid: {
        publicKey: 'BTestVapidPublicKey1234567890',
        privateKey: 'TestVapidPrivateKey1234567890',
        subject: 'mailto:test@example.com',
      },
    });

    const configuredRes = await configuredApp.request('/api/push/vapid-public-key', {
      headers: { Cookie: cookie },
    });
    expect(configuredRes.status).toBe(200);
    const configuredBody = (await configuredRes.json()) as VapidPublicKeyResponse;
    expect(configuredBody).toEqual({
      configured: true,
      publicKey: 'BTestVapidPublicKey1234567890',
    });
  });

  it('supports push subscription CRUD with upsert and strict per-user isolation', async () => {
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
    });

    const alice = await bootstrapAdmin(app, 'alice');
    const bob = await registerInvitedMember(app, alice.cookie, 'bob');

    // Alice subscribes device 1
    const sub1Endpoint = 'https://web.push.apple.com/alice-device-1';
    const createRes = await app.request('/api/push/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.cookie },
      body: JSON.stringify({
        endpoint: sub1Endpoint,
        keys: { p256dh: 'alice-p256dh-v1', auth: 'alice-auth-v1' },
        userAgent: 'iPhone Safari PWA',
      }),
    });
    expect(createRes.status).toBe(201);

    // Upserting the same endpoint updates keys rather than creating a duplicate
    const upsertRes = await app.request('/api/push/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.cookie },
      body: JSON.stringify({
        endpoint: sub1Endpoint,
        keys: { p256dh: 'alice-p256dh-v2', auth: 'alice-auth-v2' },
        userAgent: 'iPhone Safari PWA 18',
      }),
    });
    expect(upsertRes.status).toBe(201);

    const aliceListRes = await app.request('/api/push/subscriptions', {
      headers: { Cookie: alice.cookie },
    });
    expect(aliceListRes.status).toBe(200);
    const aliceList = (await aliceListRes.json()) as PushSubscriptionsListResponse;
    expect(aliceList.subscriptions).toHaveLength(1);
    expect(aliceList.subscriptions[0]?.endpoint).toBe(sub1Endpoint);
    expect(aliceList.subscriptions[0]?.userAgent).toBe('iPhone Safari PWA 18');

    // Bob cannot see Alice's subscription
    const bobListRes = await app.request('/api/push/subscriptions', {
      headers: { Cookie: bob.cookie },
    });
    expect(bobListRes.status).toBe(200);
    const bobList = (await bobListRes.json()) as PushSubscriptionsListResponse;
    expect(bobList.subscriptions).toHaveLength(0);

    // Bob cannot delete Alice's subscription
    const bobDeleteRes = await app.request('/api/push/subscriptions', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: bob.cookie },
      body: JSON.stringify({ endpoint: sub1Endpoint }),
    });
    expect(bobDeleteRes.status).toBe(200);

    const aliceStillHasRes = await app.request('/api/push/subscriptions', {
      headers: { Cookie: alice.cookie },
    });
    const aliceStillHas = (await aliceStillHasRes.json()) as PushSubscriptionsListResponse;
    expect(aliceStillHas.subscriptions).toHaveLength(1);

    // Alice deletes her own subscription
    const aliceDeleteRes = await app.request('/api/push/subscriptions', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: alice.cookie },
      body: JSON.stringify({ endpoint: sub1Endpoint }),
    });
    expect(aliceDeleteRes.status).toBe(200);

    const aliceEmptyRes = await app.request('/api/push/subscriptions', {
      headers: { Cookie: alice.cookie },
    });
    const aliceEmpty = (await aliceEmptyRes.json()) as PushSubscriptionsListResponse;
    expect(aliceEmpty.subscriptions).toHaveLength(0);
  });

  it('schedules, reschedules without duplicate sends, cancels, delivers due jobs, and isolates users', async () => {
    let currentTime = new Date('2026-06-01T12:00:00.000Z');
    const transport = new StubPushTransport();

    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      now: () => currentTime,
    });
    const scheduler = new TimerPushScheduler(conn.db, transport);

    const alice = await bootstrapAdmin(app, 'alice');
    const bob = await registerInvitedMember(app, alice.cookie, 'bob');

    // Subscribe Alice and Bob
    await app.request('/api/push/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.cookie },
      body: JSON.stringify({
        endpoint: 'https://web.push.apple.com/alice-1',
        keys: { p256dh: 'a-key', auth: 'a-auth' },
      }),
    });
    await app.request('/api/push/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: bob.cookie },
      body: JSON.stringify({
        endpoint: 'https://web.push.apple.com/bob-1',
        keys: { p256dh: 'b-key', auth: 'b-auth' },
      }),
    });

    // Alice schedules a 90s timer
    const sched1 = await app.request('/api/timers/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.cookie },
      body: JSON.stringify({
        timerId: 'timer-bench-1',
        endsAt: '2026-06-01T12:01:30.000Z',
        label: 'Bench Press',
      }),
    });
    expect(sched1.status).toBe(200);
    const sched1Body = (await sched1.json()) as ScheduleTimerPushResponse;
    expect(sched1Body.timer.status).toBe('pending');
    expect(sched1Body.timer.endsAt).toBe('2026-06-01T12:01:30.000Z');

    // Alice adds +15s -> reschedules same timerId to 12:01:45
    const sched2 = await app.request('/api/timers/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.cookie },
      body: JSON.stringify({
        timerId: 'timer-bench-1',
        endsAt: '2026-06-01T12:01:45.000Z',
        label: 'Bench Press',
      }),
    });
    expect(sched2.status).toBe(200);
    const sched2Body = (await sched2.json()) as ScheduleTimerPushResponse;
    expect(sched2Body.timer.id).toBe(sched1Body.timer.id);
    expect(sched2Body.timer.endsAt).toBe('2026-06-01T12:01:45.000Z');

    // Bob schedules his own timer and tries to cancel Alice's timerId
    await app.request('/api/timers/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: bob.cookie },
      body: JSON.stringify({
        timerId: 'timer-squat-1',
        endsAt: '2026-06-01T12:01:00.000Z',
        label: 'Squat',
      }),
    });

    const bobCancelAlice = await app.request('/api/timers/timer-bench-1', {
      method: 'DELETE',
      headers: { Cookie: bob.cookie },
    });
    expect(bobCancelAlice.status).toBe(200);
    expect(await bobCancelAlice.json()).toEqual({ ok: true, cancelled: false });

    // Bob cancels his own timer before it is due
    const bobCancelOwn = await app.request('/api/timers/timer-squat-1', {
      method: 'DELETE',
      headers: { Cookie: bob.cookie },
    });
    expect(bobCancelOwn.status).toBe(200);
    expect(await bobCancelOwn.json()).toEqual({ ok: true, cancelled: true });

    // At 12:01:30 (old endsAt for Alice, past Bob's cancelled timer) -> nothing fires!
    currentTime = new Date('2026-06-01T12:01:30.000Z');
    const earlyRun = await scheduler.processDueJobs(currentTime);
    expect(earlyRun.processed).toBe(0);
    expect(transport.sent).toHaveLength(0);

    // At 12:01:45 (new endsAt for Alice) -> fires exactly once to Alice's device
    currentTime = new Date('2026-06-01T12:01:45.000Z');
    const dueRun = await scheduler.processDueJobs(currentTime);
    expect(dueRun.processed).toBe(1);
    expect(dueRun.sent).toBe(1);
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]?.subscription.endpoint).toBe('https://web.push.apple.com/alice-1');
    expect(transport.sent[0]?.payload.title).toBe('Rest complete');
    expect(transport.sent[0]?.payload.body).toContain('Bench Press');
    expect(transport.sent[0]?.payload.timerId).toBe('timer-bench-1');

    // Re-running scheduler does not duplicate send
    const secondRun = await scheduler.processDueJobs(new Date('2026-06-01T12:02:00.000Z'));
    expect(secondRun.processed).toBe(0);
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

    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
    });
    const scheduler = new TimerPushScheduler(conn.db, transport);

    const alice = await bootstrapAdmin(app, 'alice');

    await app.request('/api/push/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.cookie },
      body: JSON.stringify({
        endpoint: expiredEndpoint,
        keys: { p256dh: 'exp-key', auth: 'exp-auth' },
      }),
    });
    await app.request('/api/push/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.cookie },
      body: JSON.stringify({
        endpoint: activeEndpoint,
        keys: { p256dh: 'act-key', auth: 'act-auth' },
      }),
    });

    await app.request('/api/timers/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.cookie },
      body: JSON.stringify({
        timerId: 'timer-prune-1',
        endsAt: '2026-06-01T12:05:00.000Z',
        label: 'Deadlift',
      }),
    });

    const result = await scheduler.processDueJobs(new Date('2026-06-01T12:05:00.000Z'));
    expect(result.processed).toBe(1);
    expect(result.sent).toBe(1);
    expect(result.prunedSubscriptions).toBe(1);

    // Verify expired subscription was pruned while active subscription remains
    const listRes = await app.request('/api/push/subscriptions', {
      headers: { Cookie: alice.cookie },
    });
    const list = (await listRes.json()) as PushSubscriptionsListResponse;
    expect(list.subscriptions).toHaveLength(1);
    expect(list.subscriptions[0]?.endpoint).toBe(activeEndpoint);
  });
});
