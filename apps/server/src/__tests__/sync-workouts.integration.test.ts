import crypto from 'node:crypto';
import type { SyncPullResponse, Workout } from '@workouts/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createDatabase, type DatabaseConnection } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { seedBuiltInExercises } from '../db/seed-exercises.js';

const TEST_DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://workouts:workouts@127.0.0.1:5432/workouts_test_t06';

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

describe('Workouts Sync & API HTTP + PostgreSQL integration', () => {
  let conn: DatabaseConnection;

  beforeAll(async () => {
    conn = createDatabase(TEST_DATABASE_URL);
    await runMigrations(conn.db);
  });

  beforeEach(async () => {
    await conn.db.execute(
      sql`TRUNCATE TABLE workouts, routines, routine_folders, exercises, invites, sessions, users RESTART IDENTITY CASCADE`,
    );
    await seedBuiltInExercises(conn.db);
  });

  afterAll(async () => {
    await conn.close();
  });

  it('pushes completed workouts with supersets, set types, RPE, and tracking fields, propagates via delta pull, and exposes GET /api/workouts', async () => {
    let currentTime = new Date('2026-02-01T10:00:00.000Z');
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

    // Initial pull on Device B
    const initB = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: deviceBCookie },
        body: JSON.stringify({ lastSyncedAt: null, mutations: [] }),
      })
    ).json()) as SyncPullResponse;

    expect(initB.changes.workouts).toEqual([]);
    const bench = initB.changes.exercises.find((e) => e.name.includes('Bench Press'));
    const plank = initB.changes.exercises.find((e) => e.trackingType === 'duration');
    expect(bench).toBeDefined();
    expect(plank).toBeDefined();

    // Device A pushes a completed workout
    currentTime = new Date('2026-02-01T11:00:00.000Z');
    const workoutId = crypto.randomUUID();
    const supersetId = crypto.randomUUID();
    const ex1Id = crypto.randomUUID();
    const ex2Id = crypto.randomUUID();
    const set1Id = crypto.randomUUID();
    const set2Id = crypto.randomUUID();
    const set3Id = crypto.randomUUID();

    const pushRes = await app.request('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: deviceACookie },
      body: JSON.stringify({
        lastSyncedAt: initB.serverTime,
        mutations: [
          {
            entityType: 'workout',
            entityId: workoutId,
            operation: 'upsert',
            clientUpdatedAt: '2026-02-01T10:55:00.000Z',
            payload: {
              routineId: null,
              name: 'Upper Power',
              notes: 'Felt strong',
              startedAt: '2026-02-01T10:05:00.000Z',
              completedAt: '2026-02-01T10:55:00.000Z',
              durationSeconds: 3000,
              exercises: [
                {
                  id: ex1Id,
                  exerciseId: bench!.id,
                  sortOrder: 0,
                  restTimerSeconds: 120,
                  unitOverride: 'lb',
                  supersetGroupId: supersetId,
                  notes: 'Pause reps',
                  sets: [
                    {
                      id: set1Id,
                      setType: 'warmup',
                      weight: 135,
                      reps: 10,
                      durationSeconds: null,
                      distance: null,
                      rpe: null,
                      isCompleted: true,
                      completedAt: '2026-02-01T10:10:00.000Z',
                    },
                    {
                      id: set2Id,
                      setType: 'normal',
                      weight: 185,
                      reps: 8,
                      durationSeconds: null,
                      distance: null,
                      rpe: 8.5,
                      isCompleted: true,
                      completedAt: '2026-02-01T10:15:00.000Z',
                    },
                  ],
                },
                {
                  id: ex2Id,
                  exerciseId: plank!.id,
                  sortOrder: 1,
                  restTimerSeconds: 60,
                  unitOverride: null,
                  supersetGroupId: supersetId,
                  notes: null,
                  sets: [
                    {
                      id: set3Id,
                      setType: 'failure',
                      weight: null,
                      reps: null,
                      durationSeconds: 75,
                      distance: null,
                      rpe: 9,
                      isCompleted: true,
                      completedAt: '2026-02-01T10:20:00.000Z',
                    },
                  ],
                },
              ],
            },
          },
        ],
      }),
    });

    expect(pushRes.status).toBe(200);
    const pushBody = (await pushRes.json()) as SyncPullResponse;
    expect(pushBody.results).toEqual([
      {
        entityType: 'workout',
        entityId: workoutId,
        status: 'applied',
      },
    ]);

    // Device B delta pull receives the workout
    currentTime = new Date('2026-02-01T11:01:00.000Z');
    const pullB = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: deviceBCookie },
        body: JSON.stringify({ lastSyncedAt: initB.serverTime, mutations: [] }),
      })
    ).json()) as SyncPullResponse;

    expect(pullB.changes.workouts).toHaveLength(1);
    const synced = pullB.changes.workouts[0]!;
    expect(synced.id).toBe(workoutId);
    expect(synced.userId).toBe(user.id);
    expect(synced.name).toBe('Upper Power');
    expect(synced.durationSeconds).toBe(3000);
    expect(synced.exercises).toHaveLength(2);
    expect(synced.exercises[0]?.supersetGroupId).toBe(supersetId);
    expect(synced.exercises[0]?.sets[1]?.rpe).toBe(8.5);
    expect(synced.exercises[1]?.sets[0]?.durationSeconds).toBe(75);
    expect(synced.deletedAt).toBeNull();

    // GET /api/workouts returns the active workout
    const listRes = await app.request('/api/workouts', {
      headers: { Cookie: deviceBCookie },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { workouts: Workout[] };
    expect(listBody.workouts).toHaveLength(1);
    expect(listBody.workouts[0]?.id).toBe(workoutId);

    // Unauthenticated GET /api/workouts returns 401
    const unauthRes = await app.request('/api/workouts');
    expect(unauthRes.status).toBe(401);
  });

  it('enforces LWW conflict resolution and sticky soft-delete tombstones', async () => {
    let currentTime = new Date('2026-02-02T10:00:00.000Z');
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      now: () => currentTime,
    });

    const { cookie } = await bootstrapAdmin(app, 'alice');
    const workoutId = crypto.randomUUID();

    // Create workout at T=10:05
    const createRes = await app.request('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        lastSyncedAt: null,
        mutations: [
          {
            entityType: 'workout',
            entityId: workoutId,
            operation: 'upsert',
            clientUpdatedAt: '2026-02-02T10:05:00.000Z',
            payload: {
              routineId: null,
              name: 'Initial Workout',
              notes: null,
              startedAt: '2026-02-02T09:30:00.000Z',
              completedAt: '2026-02-02T10:05:00.000Z',
              durationSeconds: 2100,
              exercises: [],
            },
          },
        ],
      }),
    });
    expect(createRes.status).toBe(200);

    // Stale update (older timestamp) is ignored
    currentTime = new Date('2026-02-02T10:06:00.000Z');
    const staleRes = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          lastSyncedAt: null,
          mutations: [
            {
              entityType: 'workout',
              entityId: workoutId,
              operation: 'upsert',
              clientUpdatedAt: '2026-02-02T10:04:00.000Z',
              payload: {
                routineId: null,
                name: 'Stale Name',
                notes: null,
                startedAt: '2026-02-02T09:30:00.000Z',
                completedAt: '2026-02-02T10:04:00.000Z',
                durationSeconds: 2040,
                exercises: [],
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;

    expect(staleRes.results[0]?.status).toBe('stale_ignored');
    expect(staleRes.changes.workouts[0]?.name).toBe('Initial Workout');

    // Newer update wins
    currentTime = new Date('2026-02-02T10:07:00.000Z');
    const newerRes = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          lastSyncedAt: null,
          mutations: [
            {
              entityType: 'workout',
              entityId: workoutId,
              operation: 'upsert',
              clientUpdatedAt: '2026-02-02T10:07:00.000Z',
              payload: {
                routineId: null,
                name: 'Updated Workout',
                notes: 'Added note',
                startedAt: '2026-02-02T09:30:00.000Z',
                completedAt: '2026-02-02T10:05:00.000Z',
                durationSeconds: 2100,
                exercises: [],
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;

    expect(newerRes.results[0]?.status).toBe('applied');
    expect(newerRes.changes.workouts[0]?.name).toBe('Updated Workout');

    // Soft delete creates sticky tombstone
    currentTime = new Date('2026-02-02T10:08:00.000Z');
    const deleteRes = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          lastSyncedAt: null,
          mutations: [
            {
              entityType: 'workout',
              entityId: workoutId,
              operation: 'delete',
              clientUpdatedAt: '2026-02-02T10:08:00.000Z',
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;

    expect(deleteRes.results[0]?.status).toBe('applied');
    expect(deleteRes.changes.workouts[0]?.deletedAt).not.toBeNull();

    // Tombstone blocks resurrection even with a newer timestamp
    currentTime = new Date('2026-02-02T10:09:00.000Z');
    const resurrectRes = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          lastSyncedAt: null,
          mutations: [
            {
              entityType: 'workout',
              entityId: workoutId,
              operation: 'upsert',
              clientUpdatedAt: '2026-02-02T10:09:00.000Z',
              payload: {
                routineId: null,
                name: 'Resurrected',
                notes: null,
                startedAt: '2026-02-02T09:30:00.000Z',
                completedAt: '2026-02-02T10:05:00.000Z',
                durationSeconds: 2100,
                exercises: [],
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;

    expect(resurrectRes.results[0]?.status).toBe('stale_ignored');
    expect(resurrectRes.results[0]?.reason).toBe('TOMBSTONE_DELETED');

    // GET /api/workouts excludes soft-deleted workouts
    const listBody = (await (
      await app.request('/api/workouts', { headers: { Cookie: cookie } })
    ).json()) as { workouts: Workout[] };
    expect(listBody.workouts).toEqual([]);
  });

  it('enforces strict multi-user isolation for workouts and routine references', async () => {
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      now: () => new Date('2026-02-03T10:00:00.000Z'),
    });

    const { cookie: aliceCookie } = await bootstrapAdmin(app, 'alice');
    const { cookie: bobCookie } = await registerInvitedMember(app, aliceCookie, 'bob');

    const aliceRoutineId = crypto.randomUUID();
    const aliceWorkoutId = crypto.randomUUID();

    // Alice creates a routine and a workout referencing it
    const alicePush = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
        body: JSON.stringify({
          lastSyncedAt: null,
          mutations: [
            {
              entityType: 'routine',
              entityId: aliceRoutineId,
              operation: 'upsert',
              clientUpdatedAt: '2026-02-03T10:00:00.000Z',
              payload: {
                folderId: null,
                name: 'Alice Routine',
                notes: null,
                sortOrder: 0,
                exercises: [],
              },
            },
            {
              entityType: 'workout',
              entityId: aliceWorkoutId,
              operation: 'upsert',
              clientUpdatedAt: '2026-02-03T10:01:00.000Z',
              payload: {
                routineId: aliceRoutineId,
                name: 'Alice Session',
                notes: null,
                startedAt: '2026-02-03T09:00:00.000Z',
                completedAt: '2026-02-03T10:01:00.000Z',
                durationSeconds: 3660,
                exercises: [],
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;

    expect(alicePush.results.every((r) => r.status === 'applied')).toBe(true);

    // Bob cannot see Alice's workouts in sync pull or GET /api/workouts
    const bobPull = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: bobCookie },
        body: JSON.stringify({ lastSyncedAt: null, mutations: [] }),
      })
    ).json()) as SyncPullResponse;
    expect(bobPull.changes.workouts).toEqual([]);

    const bobList = (await (
      await app.request('/api/workouts', { headers: { Cookie: bobCookie } })
    ).json()) as { workouts: Workout[] };
    expect(bobList.workouts).toEqual([]);

    // Bob cannot overwrite or delete Alice's workout, nor reference Alice's routine
    const bobTamper = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: bobCookie },
        body: JSON.stringify({
          lastSyncedAt: null,
          mutations: [
            {
              entityType: 'workout',
              entityId: aliceWorkoutId,
              operation: 'upsert',
              clientUpdatedAt: '2026-02-03T11:00:00.000Z',
              payload: {
                routineId: null,
                name: 'Hijacked',
                notes: null,
                startedAt: '2026-02-03T10:00:00.000Z',
                completedAt: '2026-02-03T11:00:00.000Z',
                durationSeconds: 3600,
                exercises: [],
              },
            },
            {
              entityType: 'workout',
              entityId: aliceWorkoutId,
              operation: 'delete',
              clientUpdatedAt: '2026-02-03T11:01:00.000Z',
            },
            {
              entityType: 'workout',
              entityId: crypto.randomUUID(),
              operation: 'upsert',
              clientUpdatedAt: '2026-02-03T11:02:00.000Z',
              payload: {
                routineId: aliceRoutineId,
                name: 'Cross-user routine ref',
                notes: null,
                startedAt: '2026-02-03T10:00:00.000Z',
                completedAt: '2026-02-03T11:02:00.000Z',
                durationSeconds: 3720,
                exercises: [],
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;

    expect(bobTamper.results.map((r) => [r.status, r.reason])).toEqual([
      ['rejected', 'FORBIDDEN'],
      ['rejected', 'FORBIDDEN'],
      ['rejected', 'FORBIDDEN'],
    ]);

    // Alice's workout remains intact
    const aliceList = (await (
      await app.request('/api/workouts', { headers: { Cookie: aliceCookie } })
    ).json()) as { workouts: Workout[] };
    expect(aliceList.workouts).toHaveLength(1);
    expect(aliceList.workouts[0]?.name).toBe('Alice Session');
  });
});
