import crypto from 'node:crypto';
import type { Routine, RoutineFolder, SyncPullResponse } from '@workouts/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createDatabase, type DatabaseConnection } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { seedBuiltInExercises } from '../db/seed-exercises.js';

const TEST_DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://workouts:workouts@127.0.0.1:5432/workouts_test_t05';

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

describe('Unlimited Routines & Folders Sync HTTP + PostgreSQL integration', () => {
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

  it('pushes routine folders and routines with exercises, supersets, rest timers, and target sets, and propagates via delta pull', async () => {
    let currentTime = new Date('2026-01-15T10:00:00.000Z');
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      now: () => currentTime,
    });

    const { user, cookie: deviceACookie } = await bootstrapAdmin(app, 'alice');

    // Sign in Device B
    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'password-123456' }),
    });
    expect(loginRes.status).toBe(200);
    const deviceBCookie = extractCookieHeader(loginRes);

    // Device B initial sync at T0
    const deviceBInit = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: deviceBCookie },
        body: JSON.stringify({ lastSyncedAt: null, mutations: [] }),
      })
    ).json()) as SyncPullResponse;

    expect(deviceBInit.changes.routineFolders).toEqual([]);
    expect(deviceBInit.changes.routines).toEqual([]);

    const bench = deviceBInit.changes.exercises.find((e) => e.name.includes('Bench Press'));
    const row = deviceBInit.changes.exercises.find((e) => e.name.includes('Row'));
    expect(bench).toBeDefined();
    expect(row).toBeDefined();

    // Device A creates a folder + routine with a superset, rest timer, unit override, and target sets
    currentTime = new Date('2026-01-15T10:05:00.000Z');
    const folderId = crypto.randomUUID();
    const routineId = crypto.randomUUID();
    const supersetId = crypto.randomUUID();
    const exItem1Id = crypto.randomUUID();
    const exItem2Id = crypto.randomUUID();
    const set1Id = crypto.randomUUID();
    const set2Id = crypto.randomUUID();
    const set3Id = crypto.randomUUID();

    const pushRes = await app.request('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: deviceACookie },
      body: JSON.stringify({
        lastSyncedAt: deviceBInit.serverTime,
        mutations: [
          {
            entityType: 'routine_folder',
            entityId: folderId,
            operation: 'upsert',
            clientUpdatedAt: '2026-01-15T10:04:00.000Z',
            payload: {
              name: 'Push / Pull / Legs',
              sortOrder: 0,
              isCollapsed: false,
            },
          },
          {
            entityType: 'routine',
            entityId: routineId,
            operation: 'upsert',
            clientUpdatedAt: '2026-01-15T10:04:30.000Z',
            payload: {
              folderId,
              name: 'Push A',
              notes: 'Focus on controlled eccentric',
              sortOrder: 0,
              exercises: [
                {
                  id: exItem1Id,
                  exerciseId: bench!.id,
                  sortOrder: 0,
                  restTimerSeconds: 120,
                  unitOverride: 'kg',
                  supersetGroupId: supersetId,
                  notes: 'Pause on chest',
                  targetSets: [
                    {
                      id: set1Id,
                      setType: 'warmup',
                      targetWeight: 60,
                      targetReps: 10,
                      targetDurationSeconds: null,
                      targetDistance: null,
                      targetRpe: null,
                    },
                    {
                      id: set2Id,
                      setType: 'normal',
                      targetWeight: 100,
                      targetReps: 5,
                      targetDurationSeconds: null,
                      targetDistance: null,
                      targetRpe: 8.5,
                    },
                  ],
                },
                {
                  id: exItem2Id,
                  exerciseId: row!.id,
                  sortOrder: 1,
                  restTimerSeconds: 90,
                  unitOverride: null,
                  supersetGroupId: supersetId,
                  notes: null,
                  targetSets: [
                    {
                      id: set3Id,
                      setType: 'failure',
                      targetWeight: 80,
                      targetReps: 12,
                      targetDurationSeconds: null,
                      targetDistance: null,
                      targetRpe: 10,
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
      { entityType: 'routine_folder', entityId: folderId, status: 'applied' },
      { entityType: 'routine', entityId: routineId, status: 'applied' },
    ]);

    // Device B pulls incrementally and receives both folder and routine
    currentTime = new Date('2026-01-15T10:06:00.000Z');
    const deltaRes = await app.request('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: deviceBCookie },
      body: JSON.stringify({ lastSyncedAt: deviceBInit.serverTime, mutations: [] }),
    });
    expect(deltaRes.status).toBe(200);
    const delta = (await deltaRes.json()) as SyncPullResponse;

    expect(delta.changes.routineFolders).toHaveLength(1);
    expect(delta.changes.routineFolders[0]).toMatchObject({
      id: folderId,
      userId: user.id,
      name: 'Push / Pull / Legs',
      sortOrder: 0,
      isCollapsed: false,
      updatedAt: '2026-01-15T10:04:00.000Z',
      deletedAt: null,
    });

    expect(delta.changes.routines).toHaveLength(1);
    expect(delta.changes.routines[0]).toMatchObject({
      id: routineId,
      userId: user.id,
      folderId,
      name: 'Push A',
      notes: 'Focus on controlled eccentric',
      sortOrder: 0,
      updatedAt: '2026-01-15T10:04:30.000Z',
      deletedAt: null,
    });
    expect(delta.changes.routines[0]?.exercises).toHaveLength(2);
    expect(delta.changes.routines[0]?.exercises[0]).toMatchObject({
      id: exItem1Id,
      exerciseId: bench!.id,
      restTimerSeconds: 120,
      unitOverride: 'kg',
      supersetGroupId: supersetId,
      notes: 'Pause on chest',
    });
    expect(delta.changes.routines[0]?.exercises[0]?.targetSets).toHaveLength(2);

    // GET /api/routines returns active folders and routines
    const listRes = await app.request('/api/routines', {
      headers: { Cookie: deviceBCookie },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      folders: RoutineFolder[];
      routines: Routine[];
    };
    expect(listBody.folders).toHaveLength(1);
    expect(listBody.routines).toHaveLength(1);
  });

  it('resolves LWW conflicts for folders and routines (stale ignored, newer wins)', async () => {
    let currentTime = new Date('2026-01-15T10:00:00.000Z');
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      now: () => currentTime,
    });

    const { cookie } = await bootstrapAdmin(app, 'alice');
    const folderId = crypto.randomUUID();
    const routineId = crypto.randomUUID();

    // Initial writes at T=10:00
    const initRes = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          lastSyncedAt: null,
          mutations: [
            {
              entityType: 'routine_folder',
              entityId: folderId,
              operation: 'upsert',
              clientUpdatedAt: '2026-01-15T10:00:00.000Z',
              payload: { name: 'Strength', sortOrder: 0, isCollapsed: false },
            },
            {
              entityType: 'routine',
              entityId: routineId,
              operation: 'upsert',
              clientUpdatedAt: '2026-01-15T10:00:00.000Z',
              payload: {
                folderId,
                name: 'Upper A',
                notes: 'V1',
                sortOrder: 0,
                exercises: [],
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;
    expect(initRes.results.every((r) => r.status === 'applied')).toBe(true);

    // Stale writes at T=09:50 -> ignored
    currentTime = new Date('2026-01-15T10:01:00.000Z');
    const staleRes = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          lastSyncedAt: initRes.serverTime,
          mutations: [
            {
              entityType: 'routine_folder',
              entityId: folderId,
              operation: 'upsert',
              clientUpdatedAt: '2026-01-15T09:50:00.000Z',
              payload: { name: 'Stale Folder', sortOrder: 1, isCollapsed: true },
            },
            {
              entityType: 'routine',
              entityId: routineId,
              operation: 'upsert',
              clientUpdatedAt: '2026-01-15T09:50:00.000Z',
              payload: {
                folderId: null,
                name: 'Stale Routine',
                notes: 'Should not win',
                sortOrder: 3,
                exercises: [],
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;
    expect(staleRes.results).toEqual([
      {
        entityType: 'routine_folder',
        entityId: folderId,
        status: 'stale_ignored',
        reason: 'STALE_TIMESTAMP',
      },
      {
        entityType: 'routine',
        entityId: routineId,
        status: 'stale_ignored',
        reason: 'STALE_TIMESTAMP',
      },
    ]);

    // Newer writes at T=10:05 -> applied
    currentTime = new Date('2026-01-15T10:02:00.000Z');
    const newerRes = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          lastSyncedAt: staleRes.serverTime,
          mutations: [
            {
              entityType: 'routine_folder',
              entityId: folderId,
              operation: 'upsert',
              clientUpdatedAt: '2026-01-15T10:05:00.000Z',
              payload: { name: 'Hypertrophy', sortOrder: 2, isCollapsed: true },
            },
            {
              entityType: 'routine',
              entityId: routineId,
              operation: 'upsert',
              clientUpdatedAt: '2026-01-15T10:05:00.000Z',
              payload: {
                folderId,
                name: 'Upper A (Updated)',
                notes: 'V2',
                sortOrder: 1,
                exercises: [],
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;
    expect(newerRes.results.every((r) => r.status === 'applied')).toBe(true);

    const listBody = (await (
      await app.request('/api/routines', { headers: { Cookie: cookie } })
    ).json()) as { folders: RoutineFolder[]; routines: Routine[] };
    expect(listBody.folders[0]).toMatchObject({
      name: 'Hypertrophy',
      sortOrder: 2,
      isCollapsed: true,
    });
    expect(listBody.routines[0]).toMatchObject({
      name: 'Upper A (Updated)',
      notes: 'V2',
      sortOrder: 1,
    });
  });

  it('preserves soft-delete tombstones so deleted folders and routines propagate and never resurrect', async () => {
    let currentTime = new Date('2026-01-15T10:00:00.000Z');
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      now: () => currentTime,
    });

    const { cookie } = await bootstrapAdmin(app, 'alice');
    const folderId = crypto.randomUUID();
    const routineId = crypto.randomUUID();

    // Create folder and routine
    const createRes = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          lastSyncedAt: null,
          mutations: [
            {
              entityType: 'routine_folder',
              entityId: folderId,
              operation: 'upsert',
              clientUpdatedAt: '2026-01-15T10:00:00.000Z',
              payload: { name: 'Temp Folder', sortOrder: 0, isCollapsed: false },
            },
            {
              entityType: 'routine',
              entityId: routineId,
              operation: 'upsert',
              clientUpdatedAt: '2026-01-15T10:00:00.000Z',
              payload: {
                folderId,
                name: 'Temp Routine',
                notes: null,
                sortOrder: 0,
                exercises: [],
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;

    // Soft-delete both
    currentTime = new Date('2026-01-15T10:05:00.000Z');
    const deleteRes = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          lastSyncedAt: createRes.serverTime,
          mutations: [
            {
              entityType: 'routine',
              entityId: routineId,
              operation: 'delete',
              clientUpdatedAt: '2026-01-15T10:05:00.000Z',
            },
            {
              entityType: 'routine_folder',
              entityId: folderId,
              operation: 'delete',
              clientUpdatedAt: '2026-01-15T10:05:00.000Z',
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;

    expect(deleteRes.results.every((r) => r.status === 'applied')).toBe(true);
    expect(deleteRes.changes.routineFolders[0]?.deletedAt).toBe('2026-01-15T10:05:00.000Z');
    expect(deleteRes.changes.routines[0]?.deletedAt).toBe('2026-01-15T10:05:00.000Z');

    // Excluded from GET /api/routines
    const listBody = (await (
      await app.request('/api/routines', { headers: { Cookie: cookie } })
    ).json()) as { folders: RoutineFolder[]; routines: Routine[] };
    expect(listBody.folders).toEqual([]);
    expect(listBody.routines).toEqual([]);

    // Attempt to resurrect with later timestamps -> sticky tombstone ignores
    currentTime = new Date('2026-01-15T10:10:00.000Z');
    const resurrectRes = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          lastSyncedAt: deleteRes.serverTime,
          mutations: [
            {
              entityType: 'routine_folder',
              entityId: folderId,
              operation: 'upsert',
              clientUpdatedAt: '2026-01-15T10:09:00.000Z',
              payload: { name: 'Resurrected Folder', sortOrder: 0, isCollapsed: false },
            },
            {
              entityType: 'routine',
              entityId: routineId,
              operation: 'upsert',
              clientUpdatedAt: '2026-01-15T10:09:00.000Z',
              payload: {
                folderId: null,
                name: 'Resurrected Routine',
                notes: null,
                sortOrder: 0,
                exercises: [],
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;
    expect(resurrectRes.results).toEqual([
      {
        entityType: 'routine_folder',
        entityId: folderId,
        status: 'stale_ignored',
        reason: 'TOMBSTONE_DELETED',
      },
      {
        entityType: 'routine',
        entityId: routineId,
        status: 'stale_ignored',
        reason: 'TOMBSTONE_DELETED',
      },
    ]);
  });

  it('enforces strict multi-user isolation for folders and routines', async () => {
    const now = new Date('2026-01-15T10:00:00.000Z');
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      now: () => now,
    });

    const { cookie: aliceCookie } = await bootstrapAdmin(app, 'alice');

    // Invite Bob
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

    // Alice creates a folder and a routine
    const aliceFolderId = crypto.randomUUID();
    const aliceRoutineId = crypto.randomUUID();
    await app.request('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
      body: JSON.stringify({
        lastSyncedAt: null,
        mutations: [
          {
            entityType: 'routine_folder',
            entityId: aliceFolderId,
            operation: 'upsert',
            clientUpdatedAt: '2026-01-15T10:00:00.000Z',
            payload: { name: 'Alice Private Folder', sortOrder: 0, isCollapsed: false },
          },
          {
            entityType: 'routine',
            entityId: aliceRoutineId,
            operation: 'upsert',
            clientUpdatedAt: '2026-01-15T10:00:00.000Z',
            payload: {
              folderId: aliceFolderId,
              name: 'Alice Secret Split',
              notes: 'Private',
              sortOrder: 0,
              exercises: [],
            },
          },
        ],
      }),
    });

    // Bob pulls: must NOT see Alice's folder or routine
    const bobPull = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: bobCookie },
        body: JSON.stringify({ lastSyncedAt: null, mutations: [] }),
      })
    ).json()) as SyncPullResponse;
    expect(bobPull.changes.routineFolders).toEqual([]);
    expect(bobPull.changes.routines).toEqual([]);

    // Bob attempts to overwrite Alice's folder, delete Alice's routine, and attach his routine to Alice's folder
    const bobRoutineId = crypto.randomUUID();
    const bobAttack = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: bobCookie },
        body: JSON.stringify({
          lastSyncedAt: bobPull.serverTime,
          mutations: [
            {
              entityType: 'routine_folder',
              entityId: aliceFolderId,
              operation: 'upsert',
              clientUpdatedAt: '2026-01-15T11:00:00.000Z',
              payload: { name: 'Hijacked Folder', sortOrder: 0, isCollapsed: false },
            },
            {
              entityType: 'routine',
              entityId: aliceRoutineId,
              operation: 'delete',
              clientUpdatedAt: '2026-01-15T11:00:00.000Z',
            },
            {
              entityType: 'routine',
              entityId: bobRoutineId,
              operation: 'upsert',
              clientUpdatedAt: '2026-01-15T11:00:00.000Z',
              payload: {
                folderId: aliceFolderId,
                name: 'Cross-Tenant Routine',
                notes: null,
                sortOrder: 0,
                exercises: [],
              },
            },
          ],
        }),
      })
    ).json()) as SyncPullResponse;

    expect(bobAttack.results).toEqual([
      {
        entityType: 'routine_folder',
        entityId: aliceFolderId,
        status: 'rejected',
        reason: 'FORBIDDEN',
      },
      {
        entityType: 'routine',
        entityId: aliceRoutineId,
        status: 'rejected',
        reason: 'FORBIDDEN',
      },
      {
        entityType: 'routine',
        entityId: bobRoutineId,
        status: 'rejected',
        reason: 'FORBIDDEN',
      },
    ]);

    // Verify Alice's data is completely intact
    const aliceList = (await (
      await app.request('/api/routines', { headers: { Cookie: aliceCookie } })
    ).json()) as { folders: RoutineFolder[]; routines: Routine[] };
    expect(aliceList.folders).toHaveLength(1);
    expect(aliceList.folders[0]?.name).toBe('Alice Private Folder');
    expect(aliceList.routines).toHaveLength(1);
    expect(aliceList.routines[0]?.name).toBe('Alice Secret Split');
    expect(aliceList.routines[0]?.deletedAt).toBeNull();
  });
});
