import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  bootstrapAdmin,
  createTestApp,
  loginUser,
  registerInvitedMember,
  setupTestDatabase,
} from './helpers.js';

describe('User Preferences Sync HTTP + PostgreSQL integration', () => {
  const ctx = setupTestDatabase();

  it('pushes preferences on Device A and propagates via delta pull to Device B', async () => {
    let currentTime = new Date('2026-03-01T10:00:00.000Z');
    const app = createTestApp(ctx.db, { now: () => currentTime });

    const deviceA = await bootstrapAdmin(app, 'alice');
    const deviceB = await loginUser(app, 'alice');

    const initB = await deviceB.client.sync();
    expect(initB.changes.userPreferences).toEqual([]);

    // Device A pushes custom kg preferences (including unsorted/duplicate plates)
    currentTime = new Date('2026-03-01T10:05:00.000Z');
    const pushBody = await deviceA.client.sync([
      {
        id: crypto.randomUUID(),
        entityType: 'user_preferences',
        entityId: deviceA.user.id,
        operation: 'upsert',
        clientUpdatedAt: '2026-03-01T10:04:55.000Z',
        payload: {
          defaultUnit: 'kg',
          defaultRestTimerSeconds: 150,
          barWeightLb: 35,
          barWeightKg: 15,
          platesLb: [45, 25, 10, 5],
          platesKg: [2.5, 20, 10, 5, 1.25, 20],
        },
      },
    ]);
    expect(pushBody.results[0]?.status).toBe('applied');

    // Device B pulls delta since initB.serverTime
    currentTime = new Date('2026-03-01T10:06:00.000Z');
    const deltaB = await deviceB.client.sync([], initB.serverTime);
    expect(deltaB.changes.userPreferences).toEqual([
      {
        id: deviceA.user.id,
        userId: deviceA.user.id,
        defaultUnit: 'kg',
        defaultRestTimerSeconds: 150,
        barWeightLb: 35,
        barWeightKg: 15,
        platesLb: [45, 25, 10, 5],
        platesKg: [20, 10, 5, 2.5, 1.25],
        updatedAt: '2026-03-01T10:04:55.000Z',
        deletedAt: null,
      },
    ]);

    // Subsequent delta pull with no changes returns empty
    currentTime = new Date('2026-03-01T10:07:00.000Z');
    const deltaB2 = await deviceB.client.sync([], deltaB.serverTime);
    expect(deltaB2.changes.userPreferences).toEqual([]);
  });

  it('resolves concurrent updates with LWW timestamps and ignores stale writes', async () => {
    let currentTime = new Date('2026-03-01T12:00:00.000Z');
    const app = createTestApp(ctx.db, { now: () => currentTime });
    const alice = await bootstrapAdmin(app, 'alice');

    // Newer write arrives first (12:05)
    currentTime = new Date('2026-03-01T12:05:00.000Z');
    const newerRes = await alice.client.sync([
      {
        entityType: 'user_preferences',
        entityId: alice.user.id,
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
    ]);
    expect(newerRes.results[0]?.status).toBe('applied');

    // Stale offline write arrives later with older timestamp (12:02)
    currentTime = new Date('2026-03-01T12:06:00.000Z');
    const staleRes = await alice.client.sync([
      {
        entityType: 'user_preferences',
        entityId: alice.user.id,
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
    ]);
    expect(staleRes.results[0]).toMatchObject({ status: 'stale_ignored' });
    expect(staleRes.changes.userPreferences[0]).toMatchObject({
      defaultUnit: 'kg',
      defaultRestTimerSeconds: 180,
    });

    // A genuinely newer write (12:07) overwrites it
    currentTime = new Date('2026-03-01T12:07:00.000Z');
    const latestRes = await alice.client.sync([
      {
        entityType: 'user_preferences',
        entityId: alice.user.id,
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
    ]);
    expect(latestRes.results[0]?.status).toBe('applied');
    expect(latestRes.changes.userPreferences[0]).toMatchObject({
      defaultUnit: 'lb',
      defaultRestTimerSeconds: 120,
      platesLb: [55, 45, 35, 25, 10, 5, 2.5],
    });
  });

  it('enforces strict per-user isolation and rejects unauthorized or invalid mutations', async () => {
    const app = createTestApp(ctx.db);
    const alice = await bootstrapAdmin(app, 'alice');
    const bob = await registerInvitedMember(app, alice.client, 'bob');

    const aliceSave = await alice.client.sync([
      {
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
    ]);
    expect(aliceSave.results[0]?.status).toBe('applied');

    // Bob cannot see Alice's preferences, overwrite Alice's entityId, delete prefs, or push invalid unit
    const bobAttempt = await bob.client.sync([
      {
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
        entityType: 'user_preferences',
        entityId: bob.user.id,
        operation: 'delete',
        clientUpdatedAt: '2026-03-01T14:05:00.000Z',
      },
      {
        entityType: 'user_preferences',
        entityId: bob.user.id,
        operation: 'upsert',
        clientUpdatedAt: '2026-03-01T14:05:00.000Z',
        payload: { defaultUnit: 'stone' },
      },
    ]);

    expect(bobAttempt.results.map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected']);
    expect(bobAttempt.changes.userPreferences).toEqual([]);
  });
});
