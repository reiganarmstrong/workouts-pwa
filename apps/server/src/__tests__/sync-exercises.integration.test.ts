import crypto from 'node:crypto';
import type { Exercise, SyncPullResponse } from '@workouts/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createDatabase, type DatabaseConnection } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { seedBuiltInExercises } from '../db/seed-exercises.js';

const TEST_DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://workouts:workouts@127.0.0.1:5432/workouts_test_t04';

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

describe('Offline-First Sync Engine & Exercise Library HTTP + PostgreSQL integration', () => {
  let conn: DatabaseConnection;

  beforeAll(async () => {
    conn = createDatabase(TEST_DATABASE_URL);
    await runMigrations(conn.db);
  });

  beforeEach(async () => {
    await conn.db.execute(
      sql`TRUNCATE TABLE exercises, invites, sessions, users RESTART IDENTITY CASCADE`,
    );
    await seedBuiltInExercises(conn.db);
  });

  afterAll(async () => {
    await conn.close();
  });

  it('seeds ~150-200 Strong-compatible built-in exercises idempotently and pulls them on initial sync', async () => {
    // Re-seeding must be idempotent
    await seedBuiltInExercises(conn.db);

    const now = new Date('2026-01-10T12:00:00.000Z');
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      now: () => now,
    });

    // Unauthenticated requests are rejected
    const unauthSync = await app.request('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lastSyncedAt: null, mutations: [] }),
    });
    expect(unauthSync.status).toBe(401);

    const { cookie } = await bootstrapAdmin(app);

    // Initial full pull with lastSyncedAt: null
    const syncRes = await app.request('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ lastSyncedAt: null, mutations: [] }),
    });
    expect(syncRes.status).toBe(200);
    const pull = (await syncRes.json()) as SyncPullResponse;

    expect(pull.serverTime).toBe(now.toISOString());
    expect(pull.results).toEqual([]);
    expect(pull.changes.exercises.length).toBeGreaterThanOrEqual(150);
    expect(pull.changes.exercises.length).toBeLessThanOrEqual(200);

    // Covers all 5 tracking types
    const trackingTypes = new Set(pull.changes.exercises.map((e) => e.trackingType));
    expect(trackingTypes).toEqual(
      new Set([
        'weight_reps',
        'bodyweight',
        'assisted_bodyweight',
        'duration',
        'distance_duration',
      ]),
    );

    // All seeded exercises are built-in and have null userId
    expect(pull.changes.exercises.every((e) => e.isBuiltIn && e.userId === null)).toBe(true);

    // Subsequent incremental pull using serverTime returns no redundant changes
    const secondSyncRes = await app.request('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ lastSyncedAt: pull.serverTime, mutations: [] }),
    });
    expect(secondSyncRes.status).toBe(200);
    const secondPull = (await secondSyncRes.json()) as SyncPullResponse;
    expect(secondPull.changes.exercises).toEqual([]);

    // Convenience GET /api/exercises endpoint
    const listRes = await app.request('/api/exercises', {
      headers: { Cookie: cookie },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { exercises: Exercise[] };
    expect(listBody.exercises.length).toBe(pull.changes.exercises.length);
  });

  it('pushes custom exercises and propagates them via incremental delta pull to another device', async () => {
    let currentTime = new Date('2026-01-10T12:00:00.000Z');
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      now: () => currentTime,
    });

    const { user, cookie: deviceACookie } = await bootstrapAdmin(app, 'alice');

    // Device B signs in as the same user
    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'password-123456' }),
    });
    expect(loginRes.status).toBe(200);
    const deviceBCookie = extractCookieHeader(loginRes);

    // Device B performs initial sync at T0
    const deviceBInit = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: deviceBCookie },
        body: JSON.stringify({ lastSyncedAt: null, mutations: [] }),
      })
    ).json()) as SyncPullResponse;

    // Advance clock to T1; Device A creates a custom exercise offline and pushes it
    currentTime = new Date('2026-01-10T12:05:00.000Z');
    const customId = crypto.randomUUID();
    const mutationId = crypto.randomUUID();
    const clientUpdatedAt = '2026-01-10T12:04:00.000Z';

    const pushRes = await app.request('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: deviceACookie },
      body: JSON.stringify({
        lastSyncedAt: deviceBInit.serverTime,
        mutations: [
          {
            id: mutationId,
            entityType: 'exercise',
            entityId: customId,
            operation: 'upsert',
            clientUpdatedAt,
            payload: {
              name: 'Zercher Squat (Barbell)',
              muscleGroup: 'quadriceps',
              equipment: 'barbell',
              trackingType: 'weight_reps',
              unitOverride: 'kg',
              notes: 'Use fat bar pad',
            },
          },
        ],
      }),
    });
    expect(pushRes.status).toBe(200);
    const pushBody = (await pushRes.json()) as SyncPullResponse;
    expect(pushBody.results).toEqual([
      {
        mutationId,
        entityType: 'exercise',
        entityId: customId,
        status: 'applied',
      },
    ]);

    // Device B pulls incrementally using its T0 cursor and receives ONLY the new custom exercise
    currentTime = new Date('2026-01-10T12:06:00.000Z');
    const deviceBDeltaRes = await app.request('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: deviceBCookie },
      body: JSON.stringify({
        lastSyncedAt: deviceBInit.serverTime,
        mutations: [],
      }),
    });
    expect(deviceBDeltaRes.status).toBe(200);
    const deviceBDelta = (await deviceBDeltaRes.json()) as SyncPullResponse;
    expect(deviceBDelta.changes.exercises).toHaveLength(1);
    expect(deviceBDelta.changes.exercises[0]).toMatchObject({
      id: customId,
      userId: user.id,
      name: 'Zercher Squat (Barbell)',
      muscleGroup: 'quadriceps',
      equipment: 'barbell',
      trackingType: 'weight_reps',
      unitOverride: 'kg',
      notes: 'Use fat bar pad',
      isBuiltIn: false,
      updatedAt: clientUpdatedAt,
      deletedAt: null,
    });
  });

  it('resolves conflicts with Last-Write-Wins (older timestamp ignored, newer wins)', async () => {
    let currentTime = new Date('2026-01-10T12:00:00.000Z');
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      now: () => currentTime,
    });

    const { cookie } = await bootstrapAdmin(app, 'alice');
    const customId = crypto.randomUUID();

    // First write at T=10:00
    const firstRes = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          lastSyncedAt: null,
          mutations: [
            {
              entityType: 'exercise',
              entityId: customId,
              operation: 'upsert',
              clientUpdatedAt: '2026-01-10T10:00:00.000Z',
              payload: {
                name: 'Weighted Pull Up',
                muscleGroup: 'back',
                equipment: 'bodyweight',
                trackingType: 'bodyweight',
                unitOverride: 'lb',
                notes: 'Original',
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;
    expect(firstRes.results[0]?.status).toBe('applied');

    // Stale write from an offline device with older timestamp T=09:55 -> must be ignored
    currentTime = new Date('2026-01-10T12:01:00.000Z');
    const staleRes = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          lastSyncedAt: firstRes.serverTime,
          mutations: [
            {
              entityType: 'exercise',
              entityId: customId,
              operation: 'upsert',
              clientUpdatedAt: '2026-01-10T09:55:00.000Z',
              payload: {
                name: 'Stale Name Should Not Win',
                muscleGroup: 'back',
                equipment: 'bodyweight',
                trackingType: 'bodyweight',
                unitOverride: 'kg',
                notes: 'Stale',
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;
    expect(staleRes.results[0]).toMatchObject({
      entityId: customId,
      status: 'stale_ignored',
      reason: 'STALE_TIMESTAMP',
    });

    // Newer write at T=10:05 -> must win
    currentTime = new Date('2026-01-10T12:02:00.000Z');
    const newerRes = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          lastSyncedAt: staleRes.serverTime,
          mutations: [
            {
              entityType: 'exercise',
              entityId: customId,
              operation: 'upsert',
              clientUpdatedAt: '2026-01-10T10:05:00.000Z',
              payload: {
                name: 'Weighted Pull Up (Belt)',
                muscleGroup: 'back',
                equipment: 'bodyweight',
                trackingType: 'bodyweight',
                unitOverride: 'kg',
                notes: 'Updated',
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;
    expect(newerRes.results[0]?.status).toBe('applied');

    const listBody = (await (
      await app.request('/api/exercises', { headers: { Cookie: cookie } })
    ).json()) as { exercises: Exercise[] };
    const saved = listBody.exercises.find((e) => e.id === customId);
    expect(saved).toMatchObject({
      name: 'Weighted Pull Up (Belt)',
      unitOverride: 'kg',
      notes: 'Updated',
      updatedAt: '2026-01-10T10:05:00.000Z',
    });
  });

  it('preserves soft-delete tombstones so deleted exercises propagate and never resurrect', async () => {
    let currentTime = new Date('2026-01-10T12:00:00.000Z');
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      now: () => currentTime,
    });

    const { cookie } = await bootstrapAdmin(app, 'alice');
    const customId = crypto.randomUUID();

    // Create custom exercise
    const createRes = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          lastSyncedAt: null,
          mutations: [
            {
              entityType: 'exercise',
              entityId: customId,
              operation: 'upsert',
              clientUpdatedAt: '2026-01-10T12:00:00.000Z',
              payload: {
                name: 'Temporary Exercise',
                muscleGroup: 'core',
                equipment: 'bodyweight',
                trackingType: 'duration',
                unitOverride: null,
                notes: null,
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;
    const cursorBeforeDelete = createRes.serverTime;

    // Soft-delete it
    currentTime = new Date('2026-01-10T12:05:00.000Z');
    const deleteRes = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          lastSyncedAt: cursorBeforeDelete,
          mutations: [
            {
              entityType: 'exercise',
              entityId: customId,
              operation: 'delete',
              clientUpdatedAt: '2026-01-10T12:05:00.000Z',
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;
    expect(deleteRes.results[0]?.status).toBe('applied');
    expect(deleteRes.changes.exercises).toHaveLength(1);
    expect(deleteRes.changes.exercises[0]?.deletedAt).toBe('2026-01-10T12:05:00.000Z');

    // Excluded from active GET /api/exercises
    const activeList = (await (
      await app.request('/api/exercises', { headers: { Cookie: cookie } })
    ).json()) as { exercises: Exercise[] };
    expect(activeList.exercises.find((e) => e.id === customId)).toBeUndefined();

    // Attempt to resurrect with a later upsert -> must be ignored because tombstone is sticky
    currentTime = new Date('2026-01-10T12:10:00.000Z');
    const resurrectRes = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          lastSyncedAt: deleteRes.serverTime,
          mutations: [
            {
              entityType: 'exercise',
              entityId: customId,
              operation: 'upsert',
              clientUpdatedAt: '2026-01-10T12:09:00.000Z',
              payload: {
                name: 'Resurrected Exercise',
                muscleGroup: 'core',
                equipment: 'bodyweight',
                trackingType: 'duration',
                unitOverride: null,
                notes: null,
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;
    expect(resurrectRes.results[0]).toMatchObject({
      entityId: customId,
      status: 'stale_ignored',
      reason: 'TOMBSTONE_DELETED',
    });

    // Still absent from active list
    const activeListAfter = (await (
      await app.request('/api/exercises', { headers: { Cookie: cookie } })
    ).json()) as { exercises: Exercise[] };
    expect(activeListAfter.exercises.find((e) => e.id === customId)).toBeUndefined();
  });

  it('enforces strict multi-user isolation and protects built-in exercises from mutation', async () => {
    const now = new Date('2026-01-10T12:00:00.000Z');
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      now: () => now,
    });

    const { cookie: aliceCookie } = await bootstrapAdmin(app, 'alice');

    // Alice invites Bob
    const inviteRes = await app.request('/api/invites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
      body: JSON.stringify({ expiresInHours: 24 }),
    });
    const { invite } = (await inviteRes.json()) as { invite: { token: string } };

    const bobRegRes = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inviteToken: invite.token,
        username: 'bob',
        displayName: 'Bob',
        password: 'bob-password-1234',
      }),
    });
    expect(bobRegRes.status).toBe(201);
    const bobCookie = extractCookieHeader(bobRegRes);

    // Alice creates a private custom exercise
    const aliceCustomId = crypto.randomUUID();
    const aliceSync = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
        body: JSON.stringify({
          lastSyncedAt: null,
          mutations: [
            {
              entityType: 'exercise',
              entityId: aliceCustomId,
              operation: 'upsert',
              clientUpdatedAt: '2026-01-10T12:00:00.000Z',
              payload: {
                name: 'Alice Secret Movement',
                muscleGroup: 'glutes',
                equipment: 'band',
                trackingType: 'bodyweight',
                unitOverride: null,
                notes: 'Private',
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;

    const builtInExercise = aliceSync.changes.exercises.find((e) => e.isBuiltIn);
    expect(builtInExercise).toBeDefined();

    // Bob pulls everything: must NOT see Alice's custom exercise
    const bobPull = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: bobCookie },
        body: JSON.stringify({ lastSyncedAt: null, mutations: [] }),
      })
    ).json()) as SyncPullResponse;
    expect(bobPull.changes.exercises.find((e) => e.id === aliceCustomId)).toBeUndefined();

    // Bob attempts to overwrite Alice's custom exercise AND delete a built-in exercise
    const bobAttack = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: bobCookie },
        body: JSON.stringify({
          lastSyncedAt: bobPull.serverTime,
          mutations: [
            {
              entityType: 'exercise',
              entityId: aliceCustomId,
              operation: 'upsert',
              clientUpdatedAt: '2026-01-10T13:00:00.000Z',
              payload: {
                name: 'Hijacked By Bob',
                muscleGroup: 'chest',
                equipment: 'barbell',
                trackingType: 'weight_reps',
                unitOverride: null,
                notes: null,
              },
            },
            {
              entityType: 'exercise',
              entityId: builtInExercise!.id,
              operation: 'delete',
              clientUpdatedAt: '2026-01-10T13:00:00.000Z',
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;

    expect(bobAttack.results).toEqual([
      {
        entityType: 'exercise',
        entityId: aliceCustomId,
        status: 'rejected',
        reason: 'FORBIDDEN',
      },
      {
        entityType: 'exercise',
        entityId: builtInExercise!.id,
        status: 'rejected',
        reason: 'BUILT_IN_IMMUTABLE',
      },
    ]);

    // Verify Alice's exercise and built-in exercise are completely intact
    const aliceList = (await (
      await app.request('/api/exercises', { headers: { Cookie: aliceCookie } })
    ).json()) as { exercises: Exercise[] };
    expect(aliceList.exercises.find((e) => e.id === aliceCustomId)?.name).toBe(
      'Alice Secret Movement',
    );
    expect(aliceList.exercises.find((e) => e.id === builtInExercise!.id)?.deletedAt).toBeNull();
  });
});
