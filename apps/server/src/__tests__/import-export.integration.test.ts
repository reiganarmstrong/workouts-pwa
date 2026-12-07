import crypto from 'node:crypto';
import {
  accountExportBundleSchema,
  parseStrongCsv,
  strongImportConfirmResponseSchema,
  strongImportPreviewResponseSchema,
} from '@workouts/shared';
import { describe, expect, it } from 'vitest';
import {
  bootstrapAdmin,
  createTestApp,
  createTestClient,
  registerInvitedMember,
  setupTestDatabase,
} from './helpers.js';

const SAMPLE_STRONG_CSV = [
  'Date,Workout Name,Duration,Exercise Name,Set Order,Weight (lb),Reps,Distance,Seconds,Notes,Workout Notes,RPE',
  '2025-03-10 08:15:00,Push Day,1h 5m,Bench Press (Barbell),W,135,10,0,0,Warmup,"Felt great",',
  '2025-03-10 08:15:00,Push Day,1h 5m,Bench Press (Barbell),1,185,8,0,0,,"Felt great",8.5',
  '2025-03-10 08:15:00,Push Day,1h 5m,Zercher Squat Custom,1,155,6,0,0,Deep reps,"Felt great",9',
  '2025-03-12 07:00:00,Core & Conditioning,30m,Plank,1,0,0,0,90,Brace core,,',
  '2025-03-12 07:00:00,Core & Conditioning,30m,Sled Push Custom,1,0,0,0.2,120,Heavy sled,,',
].join('\n');

describe('Strong CSV Import & Data Export HTTP + PostgreSQL integration', () => {
  const ctx = setupTestDatabase({ seedExercises: true });

  it('requires authentication for all import and export endpoints', async () => {
    const app = createTestApp(ctx.db, { now: () => new Date('2025-04-01T10:00:00.000Z') });
    const anon = createTestClient(app);

    expect(
      (await anon.post('/api/import/strong-csv/preview', { csvText: SAMPLE_STRONG_CSV })).status,
    ).toBe(401);
    expect(
      (await anon.post('/api/import/strong-csv/confirm', { csvText: SAMPLE_STRONG_CSV })).status,
    ).toBe(401);
    expect((await anon.get('/api/export/csv')).status).toBe(401);
    expect((await anon.get('/api/export/json')).status).toBe(401);
  });

  it('previews accurately, creates unmatched custom exercises on confirm, skips duplicates on re-import, and propagates via delta sync', async () => {
    let currentTime = new Date('2025-04-01T10:00:00.000Z');
    const app = createTestApp(ctx.db, { now: () => currentTime });
    const alice = await bootstrapAdmin(app, 'alice');

    const initialSync = await alice.client.sync();

    // 1. Preview
    currentTime = new Date('2025-04-01T10:01:00.000Z');
    const previewRes = await alice.client.post('/api/import/strong-csv/preview', {
      csvText: SAMPLE_STRONG_CSV,
    });
    expect(previewRes.status).toBe(200);
    const preview = strongImportPreviewResponseSchema.parse(await previewRes.json());
    expect(preview).toMatchObject({
      workoutsCount: 2,
      totalParsedWorkouts: 2,
      duplicateWorkoutsCount: 0,
      setsCount: 5,
      detectedWeightUnit: 'lb',
      dateRange: {
        earliest: '2025-03-10T08:15:00.000Z',
        latest: '2025-03-12T07:00:00.000Z',
      },
    });
    expect(preview.matchedExercises.map((m) => m.csvName).sort()).toEqual([
      'Bench Press (Barbell)',
      'Plank',
    ]);
    expect(preview.newExercisesToCreate).toEqual(
      expect.arrayContaining([
        { name: 'Zercher Squat Custom', trackingType: 'weight_reps', unitOverride: 'lb' },
        { name: 'Sled Push Custom', trackingType: 'distance_duration', unitOverride: 'lb' },
      ]),
    );

    // 2. Confirm import
    currentTime = new Date('2025-04-01T10:02:00.000Z');
    const confirmRes = await alice.client.post('/api/import/strong-csv/confirm', {
      csvText: SAMPLE_STRONG_CSV,
    });
    expect(confirmRes.status).toBe(200);
    expect(strongImportConfirmResponseSchema.parse(await confirmRes.json())).toEqual({
      importedWorkouts: 2,
      skippedDuplicates: 0,
      createdExercises: 2,
    });

    // 3. Delta sync immediately pulls newly created exercises and imported workouts
    currentTime = new Date('2025-04-01T10:03:00.000Z');
    const deltaSync = await alice.client.sync([], initialSync.serverTime);
    expect(deltaSync.changes.workouts).toHaveLength(2);
    expect(deltaSync.changes.exercises.map((e) => e.name).sort()).toEqual([
      'Sled Push Custom',
      'Zercher Squat Custom',
    ]);

    // 4. Re-preview & re-confirm are idempotent: all skipped as duplicates
    currentTime = new Date('2025-04-01T10:04:00.000Z');
    const rePreview = strongImportPreviewResponseSchema.parse(
      await (
        await alice.client.post('/api/import/strong-csv/preview', { csvText: SAMPLE_STRONG_CSV })
      ).json(),
    );
    expect(rePreview.workoutsCount).toBe(0);
    expect(rePreview.duplicateWorkoutsCount).toBe(2);
    expect(rePreview.newExercisesToCreate).toEqual([]);

    const reConfirm = strongImportConfirmResponseSchema.parse(
      await (
        await alice.client.post('/api/import/strong-csv/confirm', { csvText: SAMPLE_STRONG_CSV })
      ).json(),
    );
    expect(reConfirm).toEqual({
      importedWorkouts: 0,
      skippedDuplicates: 2,
      createdExercises: 0,
    });
  });

  it('exports CSV that round-trips cleanly and exports complete JSON bundle with per-user isolation', async () => {
    let currentTime = new Date('2025-04-02T10:00:00.000Z');
    const app = createTestApp(ctx.db, { now: () => currentTime });

    const alice = await bootstrapAdmin(app, 'alice');
    const bob = await registerInvitedMember(app, alice.client, 'bob');

    expect(
      (await alice.client.post('/api/import/strong-csv/confirm', { csvText: SAMPLE_STRONG_CSV }))
        .status,
    ).toBe(200);

    const folderId = crypto.randomUUID();
    const routineId = crypto.randomUUID();
    currentTime = new Date('2025-04-02T10:05:00.000Z');
    await alice.client.sync([
      {
        entityType: 'routine_folder',
        entityId: folderId,
        operation: 'upsert',
        clientUpdatedAt: '2025-04-02T10:05:00.000Z',
        payload: { name: 'Strength Block', sortOrder: 0, isCollapsed: false },
      },
      {
        entityType: 'routine',
        entityId: routineId,
        operation: 'upsert',
        clientUpdatedAt: '2025-04-02T10:05:00.000Z',
        payload: {
          folderId,
          name: 'Push A',
          notes: 'Focus on bar speed',
          sortOrder: 0,
          exercises: [],
        },
      },
    ]);

    // Alice exports CSV and round-trips it cleanly
    const csvRes = await alice.client.get('/api/export/csv');
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('content-type')).toContain('text/csv');
    expect(csvRes.headers.get('content-disposition')).toContain('attachment');

    const exportedCsv = await csvRes.text();
    const reparsed = parseStrongCsv(exportedCsv);
    expect(reparsed.workouts.map((w) => w.name).sort()).toEqual([
      'Core & Conditioning',
      'Push Day',
    ]);

    const roundTripPreview = strongImportPreviewResponseSchema.parse(
      await (
        await alice.client.post('/api/import/strong-csv/preview', { csvText: exportedCsv })
      ).json(),
    );
    expect(roundTripPreview.workoutsCount).toBe(0);
    expect(roundTripPreview.duplicateWorkoutsCount).toBe(2);

    // Alice exports JSON bundle
    const jsonRes = await alice.client.get('/api/export/json');
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get('content-type')).toContain('application/json');
    expect(jsonRes.headers.get('content-disposition')).toContain('attachment');

    const bundle = accountExportBundleSchema.parse(await jsonRes.json());
    expect(bundle.version).toBe(1);
    expect(bundle.exercises.map((e) => e.name).sort()).toEqual([
      'Sled Push Custom',
      'Zercher Squat Custom',
    ]);
    expect(bundle.routineFolders.map((f) => f.name)).toEqual(['Strength Block']);
    expect(bundle.routines.map((r) => r.name)).toEqual(['Push A']);
    expect(bundle.workouts).toHaveLength(2);

    // Bob's exports are completely isolated and empty
    const bobBundle = accountExportBundleSchema.parse(
      await (await bob.client.get('/api/export/json')).json(),
    );
    expect(bobBundle.exercises).toEqual([]);
    expect(bobBundle.routineFolders).toEqual([]);
    expect(bobBundle.routines).toEqual([]);
    expect(bobBundle.workouts).toEqual([]);

    const bobCsvRes = await bob.client.get('/api/export/csv');
    expect(bobCsvRes.status).toBe(200);
    expect(parseStrongCsv(await bobCsvRes.text()).workouts).toEqual([]);
  });

  it('matches custom exercises case-insensitively and rejects empty CSV payloads with 400', async () => {
    const app = createTestApp(ctx.db, { now: () => new Date('2025-04-03T10:00:00.000Z') });
    const alice = await bootstrapAdmin(app, 'alice');

    expect((await alice.client.post('/api/import/strong-csv/preview', { csvText: '' })).status).toBe(
      400,
    );

    const customId = crypto.randomUUID();
    await alice.client.sync([
      {
        entityType: 'exercise',
        entityId: customId,
        operation: 'upsert',
        clientUpdatedAt: '2025-04-03T10:00:00.000Z',
        payload: {
          name: 'Bulgarian Split Squat',
          muscleGroup: 'quadriceps',
          equipment: 'dumbbell',
          trackingType: 'weight_reps',
          unitOverride: 'lb',
          notes: null,
        },
      },
    ]);

    const csv = [
      'Date,Workout Name,Duration,Exercise Name,Set Order,Weight (lb),Reps,Distance,Seconds,Notes,Workout Notes,RPE',
      '2025-04-03 08:00:00,Legs,40m,bulgarian split squat,1,50,10,0,0,,,8',
    ].join('\n');

    const preview = strongImportPreviewResponseSchema.parse(
      await (await alice.client.post('/api/import/strong-csv/preview', { csvText: csv })).json(),
    );
    expect(preview.newExercisesToCreate).toEqual([]);
    expect(preview.matchedExercises).toEqual([
      {
        csvName: 'bulgarian split squat',
        exerciseId: customId,
        exerciseName: 'Bulgarian Split Squat',
        trackingType: 'weight_reps',
      },
    ]);
  });

  it('imports each workout once when two confirms for the same CSV race', async () => {
    const app = createTestApp(ctx.db, { now: () => new Date('2025-04-01T10:00:00.000Z') });
    const alice = await bootstrapAdmin(app, 'alice');

    const [a, b] = await Promise.all([
      alice.client.post('/api/import/strong-csv/confirm', { csvText: SAMPLE_STRONG_CSV }),
      alice.client.post('/api/import/strong-csv/confirm', { csvText: SAMPLE_STRONG_CSV }),
    ]);
    const results = [await a.json(), await b.json()].map((body) =>
      strongImportConfirmResponseSchema.parse(body),
    );
    expect(results.map((r) => r.importedWorkouts).sort()).toEqual([0, 2]);

    const pull = await alice.client.sync();
    expect(pull.changes.workouts).toHaveLength(2);
    expect(pull.changes.exercises.filter((e) => e.name === 'Zercher Squat Custom')).toHaveLength(1);
  });

  it('applies the client time zone and column mapping on preview, confirm, and CSV export', async () => {
    const app = createTestApp(ctx.db, { now: () => new Date('2025-04-01T10:00:00.000Z') });
    const alice = await bootstrapAdmin(app, 'alice');
    const csvText = [
      'When,Lift,Kilos,Count',
      '2025-03-10 08:15:00,Bench Press (Barbell),100,5',
    ].join('\n');
    const request = {
      csvText,
      timeZone: 'Europe/Berlin',
      columnMapping: { date: 'When', exerciseName: 'Lift', weight: 'Kilos', reps: 'Count' },
      weightUnit: 'kg',
    };

    const preview = strongImportPreviewResponseSchema.parse(
      await (await alice.client.post('/api/import/strong-csv/preview', request)).json(),
    );
    expect(preview).toMatchObject({
      workoutsCount: 1,
      detectedWeightUnit: 'kg',
      dateRange: { earliest: '2025-03-10T07:15:00.000Z' },
    });

    expect(
      (await alice.client.post('/api/import/strong-csv/confirm', { ...request, timeZone: 'Nope/Zone' }))
        .status,
    ).toBe(400);
    expect(
      strongImportConfirmResponseSchema.parse(
        await (await alice.client.post('/api/import/strong-csv/confirm', request)).json(),
      ).importedWorkouts,
    ).toBe(1);

    const pull = await alice.client.sync();
    expect(pull.changes.workouts[0]?.startedAt).toBe('2025-03-10T07:15:00.000Z');

    const exported = await (
      await alice.client.get('/api/export/csv?tz=Europe%2FBerlin')
    ).text();
    expect(exported).toContain('2025-03-10 08:15:00');
  });
});
