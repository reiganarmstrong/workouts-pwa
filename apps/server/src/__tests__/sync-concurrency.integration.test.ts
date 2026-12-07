import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { exercises } from '../db/schema.js';
import { lockUserSync } from '../sync/engine.js';
import { bootstrapAdmin, createTestApp, setupTestDatabase } from './helpers.js';

const exercisePayload = (name: string) => ({
  name,
  muscleGroup: 'quadriceps',
  equipment: 'barbell',
  trackingType: 'weight_reps',
  unitOverride: null,
  notes: null,
});

describe('Sync clock & concurrency HTTP + PostgreSQL integration', () => {
  const ctx = setupTestDatabase();

  it('clamps future client timestamps to server time so a fast clock cannot win forever', async () => {
    let currentTime = new Date('2026-03-01T12:00:00.000Z');
    const app = createTestApp(ctx.db, { now: () => currentTime });
    const alice = await bootstrapAdmin(app, 'alice');
    const id = crypto.randomUUID();

    const fast = await alice.client.sync([
      {
        id: crypto.randomUUID(),
        entityType: 'exercise',
        entityId: id,
        operation: 'upsert',
        clientUpdatedAt: '2027-03-01T12:00:00.000Z',
        payload: exercisePayload('Fast Clock Squat'),
      },
    ]);
    expect(fast.results[0]?.status).toBe('applied');
    expect(fast.changes.exercises.find((e) => e.id === id)?.updatedAt).toBe(
      '2026-03-01T12:00:00.000Z',
    );

    currentTime = new Date('2026-03-01T12:02:00.000Z');
    const honest = await alice.client.sync([
      {
        id: crypto.randomUUID(),
        entityType: 'exercise',
        entityId: id,
        operation: 'upsert',
        clientUpdatedAt: '2026-03-01T12:01:00.000Z',
        payload: exercisePayload('Honest Clock Squat'),
      },
    ]);
    expect(honest.results[0]?.status).toBe('applied');
    expect(honest.changes.exercises.find((e) => e.id === id)).toMatchObject({
      name: 'Honest Clock Squat',
      updatedAt: '2026-03-01T12:01:00.000Z',
    });
  });

  it('does not hand out a pull cursor that skips rows an overlapping sync commits later', async () => {
    let currentTime = new Date('2026-03-01T12:00:00.000Z');
    const app = createTestApp(ctx.db, { now: () => currentTime });
    const alice = await bootstrapAdmin(app, 'alice');
    const initial = await alice.client.sync();

    // Another device's sync is mid-transaction: it holds the user's sync slot and has
    // stamped a row with its own (earlier) server time, but has not committed yet.
    const otherDeviceRowId = crypto.randomUUID();
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let stamped!: () => void;
    const rowStamped = new Promise<void>((resolve) => (stamped = resolve));
    const otherDeviceSync = ctx.db.transaction(async (tx) => {
      await lockUserSync(tx, alice.user.id);
      const syncedAt = new Date('2026-03-01T12:00:05.000Z');
      await tx.insert(exercises).values({
        id: otherDeviceRowId,
        userId: alice.user.id,
        ...exercisePayload('Other Device Lunge'),
        muscleGroup: 'quadriceps',
        equipment: 'barbell',
        trackingType: 'weight_reps',
        isBuiltIn: false,
        updatedAt: syncedAt,
        syncedAt,
        deletedAt: null,
      });
      stamped();
      await released;
    });
    await rowStamped;

    currentTime = new Date('2026-03-01T12:00:10.000Z');
    const thisDeviceSync = alice.client.sync([], initial.serverTime);
    await new Promise((resolve) => setTimeout(resolve, 150));
    currentTime = new Date('2026-03-01T12:00:20.000Z');
    release();
    await otherDeviceSync;

    const first = await thisDeviceSync;
    const next = await alice.client.sync([], first.serverTime);
    const seen = [...first.changes.exercises, ...next.changes.exercises].map((e) => e.id);
    expect(seen).toContain(otherDeviceRowId);
  });
});
