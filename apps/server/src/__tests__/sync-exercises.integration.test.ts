import crypto from 'node:crypto';
import type { Exercise } from '@workouts/shared';
import { inArray } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { exercises } from '../db/schema.js';
import { seedBuiltInExercises } from '../db/seed-exercises.js';
import {
  bootstrapAdmin,
  createTestApp,
  createTestClient,
  loginUser,
  registerInvitedMember,
  setupTestDatabase,
} from './helpers.js';

describe('Offline-First Sync Engine & Exercise Library HTTP + PostgreSQL integration', () => {
  const ctx = setupTestDatabase({ seedExercises: true });

  it('seeds ~150-200 Strong-compatible built-in exercises idempotently and pulls them on initial sync', async () => {
    await seedBuiltInExercises(ctx.db);

    const now = new Date('2026-01-10T12:00:00.000Z');
    const app = createTestApp(ctx.db, { now: () => now });

    expect(
      (await createTestClient(app).post('/api/sync', { lastSyncedAt: null, mutations: [] })).status,
    ).toBe(401);

    const alice = await bootstrapAdmin(app);
    const pull = await alice.client.sync();

    expect(pull.serverTime).toBe(now.toISOString());
    expect(pull.results).toEqual([]);
    expect(pull.changes.exercises.length).toBeGreaterThanOrEqual(150);
    expect(pull.changes.exercises.length).toBeLessThanOrEqual(200);
    expect(new Set(pull.changes.exercises.map((e) => e.trackingType))).toEqual(
      new Set([
        'weight_reps',
        'bodyweight',
        'assisted_bodyweight',
        'duration',
        'distance_duration',
      ]),
    );
    expect(pull.changes.exercises.every((e) => e.isBuiltIn && e.userId === null)).toBe(true);

    // Subsequent incremental pull returns no redundant changes
    const secondPull = await alice.client.sync([], pull.serverTime);
    expect(secondPull.changes.exercises).toEqual([]);

    // Convenience GET /api/exercises matches
    const listBody = (await (await alice.client.get('/api/exercises')).json()) as {
      exercises: Exercise[];
    };
    expect(listBody.exercises.length).toBe(pull.changes.exercises.length);
  });

  it('pushes custom exercises and propagates them via incremental delta pull to another device', async () => {
    let currentTime = new Date('2026-01-10T12:00:00.000Z');
    const app = createTestApp(ctx.db, { now: () => currentTime });

    const deviceA = await bootstrapAdmin(app, 'alice');
    const deviceB = await loginUser(app, 'alice');
    const deviceBInit = await deviceB.client.sync();

    currentTime = new Date('2026-01-10T12:05:00.000Z');
    const customId = crypto.randomUUID();
    const mutationId = crypto.randomUUID();
    const clientUpdatedAt = '2026-01-10T12:04:00.000Z';

    const pushBody = await deviceA.client.sync(
      [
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
      deviceBInit.serverTime,
    );
    expect(pushBody.results).toEqual([
      { mutationId, entityType: 'exercise', entityId: customId, status: 'applied' },
    ]);

    currentTime = new Date('2026-01-10T12:06:00.000Z');
    const deviceBDelta = await deviceB.client.sync([], deviceBInit.serverTime);
    expect(deviceBDelta.changes.exercises).toHaveLength(1);
    expect(deviceBDelta.changes.exercises[0]).toMatchObject({
      id: customId,
      userId: deviceA.user.id,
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

  it('resolves conflicts with Last-Write-Wins and preserves sticky soft-delete tombstones', async () => {
    let currentTime = new Date('2026-01-10T12:00:00.000Z');
    const app = createTestApp(ctx.db, { now: () => currentTime });
    const alice = await bootstrapAdmin(app, 'alice');
    const customId = crypto.randomUUID();

    // Create at T=10:00
    const firstRes = await alice.client.sync([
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
    ]);
    expect(firstRes.results[0]?.status).toBe('applied');

    // Stale write (T=09:55) ignored
    currentTime = new Date('2026-01-10T12:01:00.000Z');
    const staleRes = await alice.client.sync(
      [
        {
          entityType: 'exercise',
          entityId: customId,
          operation: 'upsert',
          clientUpdatedAt: '2026-01-10T09:55:00.000Z',
          payload: {
            name: 'Stale Name',
            muscleGroup: 'back',
            equipment: 'bodyweight',
            trackingType: 'bodyweight',
            unitOverride: 'kg',
            notes: 'Stale',
          },
        },
      ],
      firstRes.serverTime,
    );
    expect(staleRes.results[0]?.status).toBe('stale_ignored');

    // Newer write (T=10:05) wins
    currentTime = new Date('2026-01-10T12:02:00.000Z');
    const newerRes = await alice.client.sync(
      [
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
      staleRes.serverTime,
    );
    expect(newerRes.results[0]?.status).toBe('applied');

    const activeBefore = (await (await alice.client.get('/api/exercises')).json()) as {
      exercises: Exercise[];
    };
    expect(activeBefore.exercises.find((e) => e.id === customId)).toMatchObject({
      name: 'Weighted Pull Up (Belt)',
      unitOverride: 'kg',
      notes: 'Updated',
    });

    // Soft-delete creates sticky tombstone, propagates via delta, and excludes from active list
    currentTime = new Date('2026-01-10T12:05:00.000Z');
    const deleteRes = await alice.client.sync(
      [
        {
          entityType: 'exercise',
          entityId: customId,
          operation: 'delete',
          clientUpdatedAt: '2026-01-10T12:05:00.000Z',
        },
      ],
      newerRes.serverTime,
    );
    expect(deleteRes.results[0]?.status).toBe('applied');
    expect(deleteRes.changes.exercises[0]?.deletedAt).toBe('2026-01-10T12:05:00.000Z');

    // Later upsert cannot resurrect tombstoned entity
    currentTime = new Date('2026-01-10T12:10:00.000Z');
    const resurrectRes = await alice.client.sync(
      [
        {
          entityType: 'exercise',
          entityId: customId,
          operation: 'upsert',
          clientUpdatedAt: '2026-01-10T12:09:00.000Z',
          payload: {
            name: 'Resurrected',
            muscleGroup: 'back',
            equipment: 'bodyweight',
            trackingType: 'bodyweight',
            unitOverride: null,
            notes: null,
          },
        },
      ],
      deleteRes.serverTime,
    );
    expect(resurrectRes.results[0]?.status).toBe('stale_ignored');

    const activeAfter = (await (await alice.client.get('/api/exercises')).json()) as {
      exercises: Exercise[];
    };
    expect(activeAfter.exercises.find((e) => e.id === customId)).toBeUndefined();
  });

  it('enforces strict multi-user isolation and protects built-in exercises from mutation', async () => {
    const app = createTestApp(ctx.db, { now: () => new Date('2026-01-10T12:00:00.000Z') });
    const alice = await bootstrapAdmin(app, 'alice');
    const bob = await registerInvitedMember(app, alice.client, 'bob');

    const aliceCustomId = crypto.randomUUID();
    const aliceSync = await alice.client.sync([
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
    ]);
    const builtInExercise = aliceSync.changes.exercises.find((e) => e.isBuiltIn)!;
    expect(builtInExercise).toBeDefined();

    // Bob does not see Alice's custom exercise and cannot mutate Alice's or built-in exercises
    const bobPull = await bob.client.sync();
    expect(bobPull.changes.exercises.find((e) => e.id === aliceCustomId)).toBeUndefined();

    const bobAttack = await bob.client.sync(
      [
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
          entityId: builtInExercise.id,
          operation: 'delete',
          clientUpdatedAt: '2026-01-10T13:00:00.000Z',
        },
      ],
      bobPull.serverTime,
    );
    expect(bobAttack.results.map((r) => r.status)).toEqual(['rejected', 'rejected']);

    const aliceList = (await (await alice.client.get('/api/exercises')).json()) as {
      exercises: Exercise[];
    };
    expect(aliceList.exercises.find((e) => e.id === aliceCustomId)?.name).toBe(
      'Alice Secret Movement',
    );
    expect(aliceList.exercises.find((e) => e.id === builtInExercise.id)?.deletedAt).toBeNull();
  });

  it('delivers newly added built-in exercises to already-synced clients on incremental pull', async () => {
    const newSlugs = [
      'rear-delt-fly-cable',
      'rear-delt-fly-cable-left',
      'rear-delt-fly-cable-right',
      'bulgarian-split-squat-dumbbell-left',
      'bulgarian-split-squat-dumbbell-right',
    ];

    // Simulate a database seeded before these built-in exercises were added
    await ctx.db.delete(exercises).where(inArray(exercises.slug, newSlugs));

    let currentTime = new Date('2026-01-10T12:00:00.000Z');
    const app = createTestApp(ctx.db, { now: () => currentTime });
    const alice = await bootstrapAdmin(app, 'alice');

    const initialPull = await alice.client.sync();
    expect(
      initialPull.changes.exercises.some((e) => e.name === 'Bulgarian Split Squat (Dumbbell)'),
    ).toBe(true);
    expect(initialPull.changes.exercises.some((e) => e.name === 'Reverse Fly (Cable)')).toBe(false);

    // Server restarts with new built-in exercises seeded at startup time
    currentTime = new Date('2026-01-10T12:05:00.000Z');
    await seedBuiltInExercises(ctx.db, currentTime);

    currentTime = new Date('2026-01-10T12:06:00.000Z');
    const deltaPull = await alice.client.sync([], initialPull.serverTime);
    expect(deltaPull.changes.exercises.map((e) => e.name).sort()).toEqual([
      'Bulgarian Split Squat - Left (Dumbbell)',
      'Bulgarian Split Squat - Right (Dumbbell)',
      'Reverse Fly (Cable)',
      'Reverse Fly - Left (Cable)',
      'Reverse Fly - Right (Cable)',
    ]);
  });
});
