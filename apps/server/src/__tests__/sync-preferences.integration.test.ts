import crypto from 'node:crypto';
import type { SyncPullResponse } from '@workouts/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createDatabase, type DatabaseConnection } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';

const TEST_DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://workouts:workouts@127.0.0.1:5432/workouts_test_t09';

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

describe('User Preferences Sync HTTP + PostgreSQL integration', () => {
  let conn: DatabaseConnection;

  beforeAll(async () => {
    conn = createDatabase(TEST_DATABASE_URL);
    await runMigrations(conn.db);
  });

  beforeEach(async () => {
    await conn.db.execute(
      sql`TRUNCATE TABLE user_preferences, workouts, routines, routine_folders, exercises, invites, sessions, users RESTART IDENTITY CASCADE`,
    );
  });

  afterAll(async () => {
    await conn.close();
  });

  it('pushes preferences on Device A and propagates via delta pull to Device B', async () => {
    let currentTime = new Date('2026-03-01T10:00:00.000Z');
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      now: () => currentTime,
    });

    const { user, cookie: deviceACookie } = await bootstrapAdmin(app, 'alice');

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'password-123456' }),
    });
    expect(loginRes.status).toBe(200);
    const deviceBCookie = extractCookieHeader(loginRes);

    // Initial pull on Device B has no preferences yet
    const initB = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: deviceBCookie },
        body: JSON.stringify({ lastSyncedAt: null, mutations: [] }),
      })
    ).json()) as SyncPullResponse;

    expect(initB.changes.userPreferences).toEqual([]);

    // Device A pushes custom kg preferences
    currentTime = new Date('2026-03-01T10:05:00.000Z');
    const pushRes = await app.request('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: deviceACookie },
      body: JSON.stringify({
        lastSyncedAt: null,
        mutations: [
          {
            id: crypto.randomUUID(),
            entityType: 'user_preferences',
            entityId: user.id,
            operation: 'upsert',
            clientUpdatedAt: '2026-03-01T10:04:55.000Z',
            payload: {
              defaultUnit: 'kg',
              defaultRestTimerSeconds: 150,
              barWeightLb: 35,
              barWeightKg: 15,
              platesLb: [45, 25, 10, 5],
              platesKg: [2.5, 20, 10, 5, 1.25, 20], // unsorted with duplicate
            },
          },
        ],
      }),
    });
    expect(pushRes.status).toBe(200);
    const pushBody = (await pushRes.json()) as SyncPullResponse;
    expect(pushBody.results[0]?.status).toBe('applied');

    // Device B pulls delta since initB.serverTime
    currentTime = new Date('2026-03-01T10:06:00.000Z');
    const deltaB = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: deviceBCookie },
        body: JSON.stringify({ lastSyncedAt: initB.serverTime, mutations: [] }),
      })
    ).json()) as SyncPullResponse;

    expect(deltaB.changes.userPreferences).toHaveLength(1);
    expect(deltaB.changes.userPreferences[0]).toEqual({
      id: user.id,
      userId: user.id,
      defaultUnit: 'kg',
      defaultRestTimerSeconds: 150,
      barWeightLb: 35,
      barWeightKg: 15,
      platesLb: [45, 25, 10, 5],
      platesKg: [20, 10, 5, 2.5, 1.25],
      updatedAt: '2026-03-01T10:04:55.000Z',
      deletedAt: null,
    });

    // Subsequent delta pull with no changes returns empty
    currentTime = new Date('2026-03-01T10:07:00.000Z');
    const deltaB2 = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: deviceBCookie },
        body: JSON.stringify({ lastSyncedAt: deltaB.serverTime, mutations: [] }),
      })
    ).json()) as SyncPullResponse;

    expect(deltaB2.changes.userPreferences).toEqual([]);
  });

  it('resolves concurrent updates with LWW timestamps and ignores stale writes', async () => {
    let currentTime = new Date('2026-03-01T12:00:00.000Z');
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      now: () => currentTime,
    });

    const { user, cookie } = await bootstrapAdmin(app, 'alice');

    // Newer write arrives first (12:05)
    currentTime = new Date('2026-03-01T12:05:00.000Z');
    const newerRes = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          lastSyncedAt: null,
          mutations: [
            {
              id: crypto.randomUUID(),
              entityType: 'user_preferences',
              entityId: user.id,
              operation: 'upsert',
              clientUpdatedAt: '2026-03-01T12:05:00.000Z',
              payload: {
                defaultUnit: 'kg',
                defaultRestTimerSeconds: 180,
                barWeightLb: 45,
                barWeightKg: 20,
                platesLb: [45, 35, 25, 10, 5, 2.5],
                platesKg: [25, 20, 15, 10, 5, 2.5, 1.25],
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;
    expect(newerRes.results[0]?.status).toBe('applied');

    // Stale offline write arrives later with older timestamp (12:02)
    currentTime = new Date('2026-03-01T12:06:00.000Z');
    const staleRes = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          lastSyncedAt: null,
          mutations: [
            {
              id: crypto.randomUUID(),
              entityType: 'user_preferences',
              entityId: user.id,
              operation: 'upsert',
              clientUpdatedAt: '2026-03-01T12:02:00.000Z',
              payload: {
                defaultUnit: 'lb',
                defaultRestTimerSeconds: 60,
                barWeightLb: 35,
                barWeightKg: 15,
                platesLb: [45, 25],
                platesKg: [20, 10],
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;

    expect(staleRes.results[0]).toMatchObject({
      entityType: 'user_preferences',
      entityId: user.id,
      status: 'stale_ignored',
      reason: 'STALE_TIMESTAMP',
    });

    // Server still has the newer (12:05) preferences
    expect(staleRes.changes.userPreferences).toHaveLength(1);
    expect(staleRes.changes.userPreferences[0]?.defaultUnit).toBe('kg');
    expect(staleRes.changes.userPreferences[0]?.defaultRestTimerSeconds).toBe(180);

    // A genuinely newer write (12:07) overwrites it
    currentTime = new Date('2026-03-01T12:07:00.000Z');
    const latestRes = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          lastSyncedAt: null,
          mutations: [
            {
              id: crypto.randomUUID(),
              entityType: 'user_preferences',
              entityId: user.id,
              operation: 'upsert',
              clientUpdatedAt: '2026-03-01T12:07:00.000Z',
              payload: {
                defaultUnit: 'lb',
                defaultRestTimerSeconds: 120,
                barWeightLb: 45,
                barWeightKg: 20,
                platesLb: [55, 45, 35, 25, 10, 5, 2.5],
                platesKg: [25, 20, 15, 10, 5, 2.5, 1.25],
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;

    expect(latestRes.results[0]?.status).toBe('applied');
    expect(latestRes.changes.userPreferences[0]?.defaultUnit).toBe('lb');
    expect(latestRes.changes.userPreferences[0]?.defaultRestTimerSeconds).toBe(120);
    expect(latestRes.changes.userPreferences[0]?.platesLb).toEqual([55, 45, 35, 25, 10, 5, 2.5]);
  });

  it('enforces strict per-user isolation and rejects unauthorized or invalid mutations', async () => {
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
    });

    const alice = await bootstrapAdmin(app, 'alice');
    const bob = await registerInvitedMember(app, alice.cookie, 'bob');

    // Alice saves her preferences
    const aliceSave = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: alice.cookie },
        body: JSON.stringify({
          lastSyncedAt: null,
          mutations: [
            {
              id: crypto.randomUUID(),
              entityType: 'user_preferences',
              entityId: alice.user.id,
              operation: 'upsert',
              clientUpdatedAt: '2026-03-01T14:00:00.000Z',
              payload: {
                defaultUnit: 'kg',
                defaultRestTimerSeconds: 120,
                barWeightLb: 45,
                barWeightKg: 20,
                platesLb: [45, 35, 25, 10, 5, 2.5],
                platesKg: [25, 20, 15, 10, 5, 2.5, 1.25],
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;
    expect(aliceSave.results[0]?.status).toBe('applied');

    // Bob cannot see Alice's preferences and cannot overwrite Alice's entityId
    const bobAttempt = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: bob.cookie },
        body: JSON.stringify({
          lastSyncedAt: null,
          mutations: [
            {
              id: crypto.randomUUID(),
              entityType: 'user_preferences',
              entityId: alice.user.id,
              operation: 'upsert',
              clientUpdatedAt: '2026-03-01T14:05:00.000Z',
              payload: {
                defaultUnit: 'lb',
                defaultRestTimerSeconds: 60,
                barWeightLb: 35,
                barWeightKg: 15,
                platesLb: [45],
                platesKg: [20],
              },
            },
            {
              id: crypto.randomUUID(),
              entityType: 'user_preferences',
              entityId: bob.user.id,
              operation: 'delete',
              clientUpdatedAt: '2026-03-01T14:05:00.000Z',
            },
            {
              id: crypto.randomUUID(),
              entityType: 'user_preferences',
              entityId: bob.user.id,
              operation: 'upsert',
              clientUpdatedAt: '2026-03-01T14:05:00.000Z',
              payload: { defaultUnit: 'stone' },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;

    expect(bobAttempt.results[0]).toMatchObject({ status: 'rejected', reason: 'FORBIDDEN' });
    expect(bobAttempt.results[1]).toMatchObject({
      status: 'rejected',
      reason: 'UNSUPPORTED_OPERATION',
    });
    expect(bobAttempt.results[2]).toMatchObject({ status: 'rejected', reason: 'INVALID_PAYLOAD' });
    expect(bobAttempt.changes.userPreferences).toEqual([]);
  });
});
