import crypto from 'node:crypto';
import type { Routine, RoutineFolder } from '@workouts/shared';
import { describe, expect, it } from 'vitest';
import {
  bootstrapAdmin,
  createTestApp,
  loginUser,
  registerInvitedMember,
  setupTestDatabase,
} from './helpers.js';

describe('Unlimited Routines & Folders Sync HTTP + PostgreSQL integration', () => {
  const ctx = setupTestDatabase({ seedExercises: true });

  it('pushes routine folders and routines with exercises, supersets, rest timers, and target sets, and propagates via delta pull', async () => {
    let currentTime = new Date('2026-01-15T10:00:00.000Z');
    const app = createTestApp(ctx.db, { now: () => currentTime });

    const deviceA = await bootstrapAdmin(app, 'alice');
    const deviceB = await loginUser(app, 'alice');
    const deviceBInit = await deviceB.client.sync();

    expect(deviceBInit.changes.routineFolders).toEqual([]);
    expect(deviceBInit.changes.routines).toEqual([]);

    const bench = deviceBInit.changes.exercises.find((e) => e.name.includes('Bench Press'))!;
    const row = deviceBInit.changes.exercises.find((e) => e.name.includes('Row'))!;

    currentTime = new Date('2026-01-15T10:05:00.000Z');
    const folderId = crypto.randomUUID();
    const routineId = crypto.randomUUID();
    const supersetId = crypto.randomUUID();
    const exItem1Id = crypto.randomUUID();

    const pushBody = await deviceA.client.sync(
      [
        {
          entityType: 'routine_folder',
          entityId: folderId,
          operation: 'upsert',
          clientUpdatedAt: '2026-01-15T10:04:00.000Z',
          payload: { name: 'Push / Pull / Legs', sortOrder: 0, isCollapsed: false },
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
                exerciseId: bench.id,
                sortOrder: 0,
                restTimerSeconds: 120,
                unitOverride: 'kg',
                supersetGroupId: supersetId,
                notes: 'Pause on chest',
                targetSets: [
                  {
                    id: crypto.randomUUID(),
                    setType: 'warmup',
                    targetWeight: 60,
                    targetReps: 10,
                    targetDurationSeconds: null,
                    targetDistance: null,
                    targetRpe: null,
                  },
                  {
                    id: crypto.randomUUID(),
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
                id: crypto.randomUUID(),
                exerciseId: row.id,
                sortOrder: 1,
                restTimerSeconds: 90,
                unitOverride: null,
                supersetGroupId: supersetId,
                notes: null,
                targetSets: [
                  {
                    id: crypto.randomUUID(),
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
      deviceBInit.serverTime,
    );
    expect(pushBody.results.every((r) => r.status === 'applied')).toBe(true);

    // Device B pulls incrementally and receives both folder and routine
    currentTime = new Date('2026-01-15T10:06:00.000Z');
    const delta = await deviceB.client.sync([], deviceBInit.serverTime);

    expect(delta.changes.routineFolders[0]).toMatchObject({
      id: folderId,
      userId: deviceA.user.id,
      name: 'Push / Pull / Legs',
      deletedAt: null,
    });
    expect(delta.changes.routines[0]).toMatchObject({
      id: routineId,
      userId: deviceA.user.id,
      folderId,
      name: 'Push A',
      notes: 'Focus on controlled eccentric',
      deletedAt: null,
    });
    expect(delta.changes.routines[0]?.exercises).toHaveLength(2);
    expect(delta.changes.routines[0]?.exercises[0]).toMatchObject({
      id: exItem1Id,
      exerciseId: bench.id,
      restTimerSeconds: 120,
      unitOverride: 'kg',
      supersetGroupId: supersetId,
      notes: 'Pause on chest',
    });
    expect(delta.changes.routines[0]?.exercises[0]?.targetSets).toHaveLength(2);

    const listBody = (await (await deviceB.client.get('/api/routines')).json()) as {
      folders: RoutineFolder[];
      routines: Routine[];
    };
    expect(listBody.folders).toHaveLength(1);
    expect(listBody.routines).toHaveLength(1);
  });

  it('resolves LWW conflicts and preserves sticky soft-delete tombstones for folders and routines', async () => {
    let currentTime = new Date('2026-01-15T10:00:00.000Z');
    const app = createTestApp(ctx.db, { now: () => currentTime });
    const alice = await bootstrapAdmin(app, 'alice');
    const folderId = crypto.randomUUID();
    const routineId = crypto.randomUUID();

    // Initial writes at T=10:00
    const initRes = await alice.client.sync([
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
        payload: { folderId, name: 'Upper A', notes: 'V1', sortOrder: 0, exercises: [] },
      },
    ]);
    expect(initRes.results.every((r) => r.status === 'applied')).toBe(true);

    // Stale writes at T=09:50 -> ignored
    currentTime = new Date('2026-01-15T10:01:00.000Z');
    const staleRes = await alice.client.sync(
      [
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
          payload: { folderId: null, name: 'Stale Routine', notes: null, sortOrder: 3, exercises: [] },
        },
      ],
      initRes.serverTime,
    );
    expect(staleRes.results.map((r) => r.status)).toEqual(['stale_ignored', 'stale_ignored']);

    // Newer writes at T=10:05 -> applied
    currentTime = new Date('2026-01-15T10:02:00.000Z');
    const newerRes = await alice.client.sync(
      [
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
          payload: { folderId, name: 'Upper A (Updated)', notes: 'V2', sortOrder: 1, exercises: [] },
        },
      ],
      staleRes.serverTime,
    );
    expect(newerRes.results.every((r) => r.status === 'applied')).toBe(true);

    const listBefore = (await (await alice.client.get('/api/routines')).json()) as {
      folders: RoutineFolder[];
      routines: Routine[];
    };
    expect(listBefore.folders[0]).toMatchObject({ name: 'Hypertrophy', sortOrder: 2, isCollapsed: true });
    expect(listBefore.routines[0]).toMatchObject({ name: 'Upper A (Updated)', notes: 'V2' });

    // Soft-delete both -> tombstones propagate and cannot resurrect
    currentTime = new Date('2026-01-15T10:05:00.000Z');
    const deleteRes = await alice.client.sync(
      [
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
      newerRes.serverTime,
    );
    expect(deleteRes.changes.routineFolders[0]?.deletedAt).toBe('2026-01-15T10:05:00.000Z');
    expect(deleteRes.changes.routines[0]?.deletedAt).toBe('2026-01-15T10:05:00.000Z');

    const listAfter = (await (await alice.client.get('/api/routines')).json()) as {
      folders: RoutineFolder[];
      routines: Routine[];
    };
    expect(listAfter.folders).toEqual([]);
    expect(listAfter.routines).toEqual([]);

    currentTime = new Date('2026-01-15T10:10:00.000Z');
    const resurrectRes = await alice.client.sync(
      [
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
          payload: { folderId: null, name: 'Resurrected Routine', notes: null, sortOrder: 0, exercises: [] },
        },
      ],
      deleteRes.serverTime,
    );
    expect(resurrectRes.results.map((r) => r.status)).toEqual(['stale_ignored', 'stale_ignored']);
  });

  it('enforces strict multi-user isolation for folders and routines', async () => {
    const app = createTestApp(ctx.db, { now: () => new Date('2026-01-15T10:00:00.000Z') });
    const alice = await bootstrapAdmin(app, 'alice');
    const bob = await registerInvitedMember(app, alice.client, 'bob');

    const aliceFolderId = crypto.randomUUID();
    const aliceRoutineId = crypto.randomUUID();
    await alice.client.sync([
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
    ]);

    const bobPull = await bob.client.sync();
    expect(bobPull.changes.routineFolders).toEqual([]);
    expect(bobPull.changes.routines).toEqual([]);

    // Bob cannot overwrite Alice's folder, delete Alice's routine, or attach his routine to Alice's folder
    const bobAttack = await bob.client.sync(
      [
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
          entityId: crypto.randomUUID(),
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
      bobPull.serverTime,
    );
    expect(bobAttack.results.map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected']);

    const aliceList = (await (await alice.client.get('/api/routines')).json()) as {
      folders: RoutineFolder[];
      routines: Routine[];
    };
    expect(aliceList.folders[0]?.name).toBe('Alice Private Folder');
    expect(aliceList.routines[0]).toMatchObject({ name: 'Alice Secret Split', deletedAt: null });
  });
});
