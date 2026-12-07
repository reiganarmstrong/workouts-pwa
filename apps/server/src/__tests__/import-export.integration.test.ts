import crypto from 'node:crypto';
import {
  accountExportBundleSchema,
  parseStrongCsv,
  strongImportConfirmResponseSchema,
  strongImportPreviewResponseSchema,
  type SyncPullResponse,
} from '@workouts/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createDatabase, type DatabaseConnection } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { seedBuiltInExercises } from '../db/seed-exercises.js';

const TEST_DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://workouts:workouts@127.0.0.1:5432/workouts_test_t10';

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

const SAMPLE_STRONG_CSV = [
  'Date,Workout Name,Duration,Exercise Name,Set Order,Weight (lb),Reps,Distance,Seconds,Notes,Workout Notes,RPE',
  '2025-03-10 08:15:00,Push Day,1h 5m,Bench Press (Barbell),W,135,10,0,0,Warmup,"Felt great",',
  '2025-03-10 08:15:00,Push Day,1h 5m,Bench Press (Barbell),1,185,8,0,0,,"Felt great",8.5',
  '2025-03-10 08:15:00,Push Day,1h 5m,Zercher Squat Custom,1,155,6,0,0,Deep reps,"Felt great",9',
  '2025-03-12 07:00:00,Core & Conditioning,30m,Plank,1,0,0,0,90,Brace core,,',
  '2025-03-12 07:00:00,Core & Conditioning,30m,Sled Push Custom,1,0,0,0.2,120,Heavy sled,,',
].join('\n');

describe('Strong CSV Import & Data Export HTTP + PostgreSQL integration', () => {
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

  it('requires authentication for all import and export endpoints', async () => {
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      now: () => new Date('2025-04-01T10:00:00.000Z'),
    });

    const previewRes = await app.request('/api/import/strong-csv/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ csvText: SAMPLE_STRONG_CSV }),
    });
    expect(previewRes.status).toBe(401);

    const confirmRes = await app.request('/api/import/strong-csv/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ csvText: SAMPLE_STRONG_CSV }),
    });
    expect(confirmRes.status).toBe(401);

    expect((await app.request('/api/export/csv')).status).toBe(401);
    expect((await app.request('/api/export/json')).status).toBe(401);
  });

  it('previews accurately, creates unmatched custom exercises on confirm, skips duplicates on re-import, and propagates via delta sync', async () => {
    let currentTime = new Date('2025-04-01T10:00:00.000Z');
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      now: () => currentTime,
    });

    const { cookie } = await bootstrapAdmin(app, 'alice');

    // Initial sync cursor before import
    const initialSync = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ lastSyncedAt: null, mutations: [] }),
      })
    ).json()) as SyncPullResponse;

    // 1. Preview
    currentTime = new Date('2025-04-01T10:01:00.000Z');
    const previewRes = await app.request('/api/import/strong-csv/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ csvText: SAMPLE_STRONG_CSV }),
    });
    expect(previewRes.status).toBe(200);
    const preview = strongImportPreviewResponseSchema.parse(await previewRes.json());

    expect(preview.workoutsCount).toBe(2);
    expect(preview.totalParsedWorkouts).toBe(2);
    expect(preview.duplicateWorkoutsCount).toBe(0);
    expect(preview.setsCount).toBe(5);
    expect(preview.detectedWeightUnit).toBe('lb');
    expect(preview.dateRange).toEqual({
      earliest: '2025-03-10T08:15:00.000Z',
      latest: '2025-03-12T07:00:00.000Z',
    });

    const matchedNames = preview.matchedExercises.map((m) => m.csvName).sort();
    expect(matchedNames).toEqual(['Bench Press (Barbell)', 'Plank']);

    expect(preview.newExercisesToCreate).toEqual(
      expect.arrayContaining([
        { name: 'Zercher Squat Custom', trackingType: 'weight_reps', unitOverride: 'lb' },
        { name: 'Sled Push Custom', trackingType: 'distance_duration', unitOverride: 'lb' },
      ]),
    );

    // 2. Confirm import
    currentTime = new Date('2025-04-01T10:02:00.000Z');
    const confirmRes = await app.request('/api/import/strong-csv/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ csvText: SAMPLE_STRONG_CSV }),
    });
    expect(confirmRes.status).toBe(200);
    const confirm = strongImportConfirmResponseSchema.parse(await confirmRes.json());
    expect(confirm).toEqual({
      importedWorkouts: 2,
      skippedDuplicates: 0,
      createdExercises: 2,
    });

    // 3. Delta sync immediately pulls the newly created exercises and imported workouts
    currentTime = new Date('2025-04-01T10:03:00.000Z');
    const deltaSync = (await (
      await app.request('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ lastSyncedAt: initialSync.serverTime, mutations: [] }),
      })
    ).json()) as SyncPullResponse;

    expect(deltaSync.changes.workouts).toHaveLength(2);
    expect(deltaSync.changes.exercises.map((e) => e.name).sort()).toEqual([
      'Sled Push Custom',
      'Zercher Squat Custom',
    ]);

    // 4. Re-previewing the same CSV detects all duplicates and zero new exercises
    currentTime = new Date('2025-04-01T10:04:00.000Z');
    const rePreviewRes = await app.request('/api/import/strong-csv/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ csvText: SAMPLE_STRONG_CSV }),
    });
    expect(rePreviewRes.status).toBe(200);
    const rePreview = strongImportPreviewResponseSchema.parse(await rePreviewRes.json());
    expect(rePreview.workoutsCount).toBe(0);
    expect(rePreview.duplicateWorkoutsCount).toBe(2);
    expect(rePreview.newExercisesToCreate).toEqual([]);

    // 5. Re-confirming is idempotent: skips all duplicates, creates nothing
    const reConfirmRes = await app.request('/api/import/strong-csv/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ csvText: SAMPLE_STRONG_CSV }),
    });
    expect(reConfirmRes.status).toBe(200);
    const reConfirm = strongImportConfirmResponseSchema.parse(await reConfirmRes.json());
    expect(reConfirm).toEqual({
      importedWorkouts: 0,
      skippedDuplicates: 2,
      createdExercises: 0,
    });
  });

  it('exports CSV that round-trips cleanly and exports complete JSON bundle with per-user isolation', async () => {
    let currentTime = new Date('2025-04-02T10:00:00.000Z');
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      now: () => currentTime,
    });

    const { cookie: aliceCookie } = await bootstrapAdmin(app, 'alice');
    const { cookie: bobCookie } = await registerInvitedMember(app, aliceCookie, 'bob');

    // Alice imports Strong CSV workouts
    const confirmRes = await app.request('/api/import/strong-csv/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
      body: JSON.stringify({ csvText: SAMPLE_STRONG_CSV }),
    });
    expect(confirmRes.status).toBe(200);

    // Alice also creates a routine folder and a routine via sync
    const folderId = crypto.randomUUID();
    const routineId = crypto.randomUUID();
    currentTime = new Date('2025-04-02T10:05:00.000Z');
    const syncRes = await app.request('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
      body: JSON.stringify({
        lastSyncedAt: null,
        mutations: [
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
        ],
      }),
    });
    expect(syncRes.status).toBe(200);

    // Alice exports CSV
    const csvRes = await app.request('/api/export/csv', {
      headers: { Cookie: aliceCookie },
    });
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('content-type')).toContain('text/csv');
    expect(csvRes.headers.get('content-disposition')).toContain('attachment');

    const exportedCsv = await csvRes.text();
    const reparsed = parseStrongCsv(exportedCsv);
    expect(reparsed.workouts).toHaveLength(2);
    expect(reparsed.workouts.map((w) => w.name).sort()).toEqual([
      'Core & Conditioning',
      'Push Day',
    ]);

    // Importing Alice's exported CSV back into Alice's account skips all as duplicates
    const roundTripPreviewRes = await app.request('/api/import/strong-csv/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
      body: JSON.stringify({ csvText: exportedCsv }),
    });
    const roundTripPreview = strongImportPreviewResponseSchema.parse(
      await roundTripPreviewRes.json(),
    );
    expect(roundTripPreview.workoutsCount).toBe(0);
    expect(roundTripPreview.duplicateWorkoutsCount).toBe(2);

    // Alice exports JSON bundle
    const jsonRes = await app.request('/api/export/json', {
      headers: { Cookie: aliceCookie },
    });
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get('content-type')).toContain('application/json');
    expect(jsonRes.headers.get('content-disposition')).toContain('attachment');

    const bundle = accountExportBundleSchema.parse(await jsonRes.json());
    expect(bundle.version).toBe(1);
    expect(bundle.exercises.map((e) => e.name).sort()).toEqual([
      'Sled Push Custom',
      'Zercher Squat Custom',
    ]);
    expect(bundle.routineFolders).toHaveLength(1);
    expect(bundle.routineFolders[0]?.name).toBe('Strength Block');
    expect(bundle.routines).toHaveLength(1);
    expect(bundle.routines[0]?.name).toBe('Push A');
    expect(bundle.workouts).toHaveLength(2);

    // Bob's exports are completely isolated and empty
    const bobJsonRes = await app.request('/api/export/json', {
      headers: { Cookie: bobCookie },
    });
    expect(bobJsonRes.status).toBe(200);
    const bobBundle = accountExportBundleSchema.parse(await bobJsonRes.json());
    expect(bobBundle.exercises).toEqual([]);
    expect(bobBundle.routineFolders).toEqual([]);
    expect(bobBundle.routines).toEqual([]);
    expect(bobBundle.workouts).toEqual([]);

    const bobCsvRes = await app.request('/api/export/csv', {
      headers: { Cookie: bobCookie },
    });
    expect(bobCsvRes.status).toBe(200);
    const bobParsed = parseStrongCsv(await bobCsvRes.text());
    expect(bobParsed.workouts).toEqual([]);
  });

  it('matches custom exercises case-insensitively and rejects empty CSV payloads with 400', async () => {
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      now: () => new Date('2025-04-03T10:00:00.000Z'),
    });

    const { cookie } = await bootstrapAdmin(app, 'alice');

    // Empty payload returns 400
    const badRes = await app.request('/api/import/strong-csv/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ csvText: '' }),
    });
    expect(badRes.status).toBe(400);

    // Create a custom exercise via sync
    const customId = crypto.randomUUID();
    const createRes = await app.request('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        lastSyncedAt: null,
        mutations: [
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
        ],
      }),
    });
    expect(createRes.status).toBe(200);

    const csv = [
      'Date,Workout Name,Duration,Exercise Name,Set Order,Weight (lb),Reps,Distance,Seconds,Notes,Workout Notes,RPE',
      '2025-04-03 08:00:00,Legs,40m,bulgarian split squat,1,50,10,0,0,,,8',
    ].join('\n');

    const previewRes = await app.request('/api/import/strong-csv/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ csvText: csv }),
    });
    expect(previewRes.status).toBe(200);
    const preview = strongImportPreviewResponseSchema.parse(await previewRes.json());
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
});
