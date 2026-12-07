import crypto from 'node:crypto';
import type { Workout } from '@workouts/shared';
import { describe, expect, it } from 'vitest';
import {
  bootstrapAdmin,
  createTestApp,
  createTestClient,
  loginUser,
  registerInvitedMember,
  setupTestDatabase,
} from './helpers.js';

describe('Workouts Sync & API HTTP + PostgreSQL integration', () => {
  const ctx = setupTestDatabase({ seedExercises: true });

  it('pushes completed workouts with supersets, set types, RPE, and tracking fields, propagates via delta pull, and exposes GET /api/workouts', async () => {
    let currentTime = new Date('2026-02-01T10:00:00.000Z');
    const app = createTestApp(ctx.db, { now: () => currentTime });

    const deviceA = await bootstrapAdmin(app, 'alice');
    const deviceB = await loginUser(app, 'alice');
    const initB = await deviceB.client.sync();
    expect(initB.changes.workouts).toEqual([]);

    const bench = initB.changes.exercises.find((e) => e.name.includes('Bench Press'))!;
    const plank = initB.changes.exercises.find((e) => e.trackingType === 'duration')!;

    currentTime = new Date('2026-02-01T11:00:00.000Z');
    const workoutId = crypto.randomUUID();
    const supersetId = crypto.randomUUID();

    const pushBody = await deviceA.client.sync(
      [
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
                id: crypto.randomUUID(),
                exerciseId: bench.id,
                sortOrder: 0,
                restTimerSeconds: 120,
                unitOverride: 'lb',
                supersetGroupId: supersetId,
                notes: 'Pause reps',
                sets: [
                  {
                    id: crypto.randomUUID(),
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
                    id: crypto.randomUUID(),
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
                id: crypto.randomUUID(),
                exerciseId: plank.id,
                sortOrder: 1,
                restTimerSeconds: 60,
                unitOverride: null,
                supersetGroupId: supersetId,
                notes: null,
                sets: [
                  {
                    id: crypto.randomUUID(),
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
      initB.serverTime,
    );
    expect(pushBody.results[0]?.status).toBe('applied');

    // Device B delta pull receives the workout
    currentTime = new Date('2026-02-01T11:01:00.000Z');
    const pullB = await deviceB.client.sync([], initB.serverTime);
    expect(pullB.changes.workouts).toHaveLength(1);
    const synced = pullB.changes.workouts[0]!;
    expect(synced).toMatchObject({
      id: workoutId,
      userId: deviceA.user.id,
      name: 'Upper Power',
      durationSeconds: 3000,
      deletedAt: null,
    });
    expect(synced.exercises[0]?.supersetGroupId).toBe(supersetId);
    expect(synced.exercises[0]?.sets[1]?.rpe).toBe(8.5);
    expect(synced.exercises[1]?.sets[0]?.durationSeconds).toBe(75);

    const listBody = (await (await deviceB.client.get('/api/workouts')).json()) as {
      workouts: Workout[];
    };
    expect(listBody.workouts.map((w) => w.id)).toEqual([workoutId]);
    expect((await createTestClient(app).get('/api/workouts')).status).toBe(401);
  });

  it('enforces LWW conflict resolution and sticky soft-delete tombstones', async () => {
    let currentTime = new Date('2026-02-02T10:05:00.000Z');
    const app = createTestApp(ctx.db, { now: () => currentTime });
    const alice = await bootstrapAdmin(app, 'alice');
    const workoutId = crypto.randomUUID();
    const baseWorkout = {
      routineId: null,
      notes: null,
      startedAt: '2026-02-02T09:30:00.000Z',
      completedAt: '2026-02-02T10:05:00.000Z',
      durationSeconds: 2100,
      exercises: [],
    };

    await alice.client.sync([
      {
        entityType: 'workout',
        entityId: workoutId,
        operation: 'upsert',
        clientUpdatedAt: '2026-02-02T10:05:00.000Z',
        payload: { ...baseWorkout, name: 'Initial Workout' },
      },
    ]);

    // Stale update ignored
    currentTime = new Date('2026-02-02T10:06:00.000Z');
    const staleRes = await alice.client.sync([
      {
        entityType: 'workout',
        entityId: workoutId,
        operation: 'upsert',
        clientUpdatedAt: '2026-02-02T10:04:00.000Z',
        payload: { ...baseWorkout, name: 'Stale Name' },
      },
    ]);
    expect(staleRes.results[0]?.status).toBe('stale_ignored');
    expect(staleRes.changes.workouts[0]?.name).toBe('Initial Workout');

    // Newer update wins
    currentTime = new Date('2026-02-02T10:07:00.000Z');
    const newerRes = await alice.client.sync([
      {
        entityType: 'workout',
        entityId: workoutId,
        operation: 'upsert',
        clientUpdatedAt: '2026-02-02T10:07:00.000Z',
        payload: { ...baseWorkout, name: 'Updated Workout', notes: 'Added note' },
      },
    ]);
    expect(newerRes.results[0]?.status).toBe('applied');
    expect(newerRes.changes.workouts[0]?.name).toBe('Updated Workout');

    // Soft-delete creates sticky tombstone that blocks resurrection
    currentTime = new Date('2026-02-02T10:08:00.000Z');
    const deleteRes = await alice.client.sync([
      {
        entityType: 'workout',
        entityId: workoutId,
        operation: 'delete',
        clientUpdatedAt: '2026-02-02T10:08:00.000Z',
      },
    ]);
    expect(deleteRes.results[0]?.status).toBe('applied');
    expect(deleteRes.changes.workouts[0]?.deletedAt).not.toBeNull();

    currentTime = new Date('2026-02-02T10:09:00.000Z');
    const resurrectRes = await alice.client.sync([
      {
        entityType: 'workout',
        entityId: workoutId,
        operation: 'upsert',
        clientUpdatedAt: '2026-02-02T10:09:00.000Z',
        payload: { ...baseWorkout, name: 'Resurrected' },
      },
    ]);
    expect(resurrectRes.results[0]?.status).toBe('stale_ignored');

    const listBody = (await (await alice.client.get('/api/workouts')).json()) as {
      workouts: Workout[];
    };
    expect(listBody.workouts).toEqual([]);
  });

  it('enforces strict multi-user isolation for workouts and routine references', async () => {
    const app = createTestApp(ctx.db, { now: () => new Date('2026-02-03T10:00:00.000Z') });
    const alice = await bootstrapAdmin(app, 'alice');
    const bob = await registerInvitedMember(app, alice.client, 'bob');

    const aliceRoutineId = crypto.randomUUID();
    const aliceWorkoutId = crypto.randomUUID();
    const alicePush = await alice.client.sync([
      {
        entityType: 'routine',
        entityId: aliceRoutineId,
        operation: 'upsert',
        clientUpdatedAt: '2026-02-03T10:00:00.000Z',
        payload: { folderId: null, name: 'Alice Routine', notes: null, sortOrder: 0, exercises: [] },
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
    ]);
    expect(alicePush.results.every((r) => r.status === 'applied')).toBe(true);

    // Bob cannot see Alice's workouts
    expect((await bob.client.sync()).changes.workouts).toEqual([]);
    expect(
      ((await (await bob.client.get('/api/workouts')).json()) as { workouts: Workout[] }).workouts,
    ).toEqual([]);

    // Bob cannot overwrite/delete Alice's workout or reference Alice's routine
    const bobTamper = await bob.client.sync([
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
    ]);
    expect(bobTamper.results.map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected']);

    const aliceList = (await (await alice.client.get('/api/workouts')).json()) as {
      workouts: Workout[];
    };
    expect(aliceList.workouts.map((w) => w.name)).toEqual(['Alice Session']);
  });
});
