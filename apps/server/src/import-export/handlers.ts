import crypto from 'node:crypto';
import {
  computeWorkoutFingerprint,
  inferExerciseTrackingType,
  parseStrongCsv,
  serializeWorkoutsToStrongCsv,
  type AccountExportBundle,
  type ParsedStrongSet,
  type StrongCsvTimeOptions,
  type StrongImportConfirmResponse,
  type StrongImportRequest,
  type StrongImportExerciseMatch,
  type StrongImportNewExercise,
  type StrongImportPreviewResponse,
  type WorkoutExercise,
} from '@workouts/shared';
import { and, asc, desc, eq, isNull, or } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { exercises, workouts, type ExerciseRow } from '../db/schema.js';
import { serializeExercise, type DbOrTx } from '../sync/exercises-handler.js';
import { listActiveRoutinesAndFolders } from '../sync/routines-handler.js';
import { listActiveWorkouts } from '../sync/workouts-handler.js';
import { lockUserSync } from '../sync/engine.js';

function normalizeExerciseName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

async function loadActiveExerciseMap(
  tx: DbOrTx,
  userId: string,
): Promise<Map<string, ExerciseRow>> {
  const rows = await tx
    .select()
    .from(exercises)
    .where(
      and(
        or(eq(exercises.isBuiltIn, true), eq(exercises.userId, userId)),
        isNull(exercises.deletedAt),
      ),
    )
    .orderBy(asc(exercises.name));

  const byName = new Map<string, ExerciseRow>();
  // Insert built-ins first so user's custom exercises take precedence on name collisions
  for (const row of rows) {
    if (row.isBuiltIn) {
      byName.set(normalizeExerciseName(row.name), row);
    }
  }
  for (const row of rows) {
    if (!row.isBuiltIn) {
      byName.set(normalizeExerciseName(row.name), row);
    }
  }
  return byName;
}

async function loadExistingWorkoutFingerprints(
  tx: DbOrTx,
  userId: string,
): Promise<Set<string>> {
  const rows = await tx
    .select({
      startedAt: workouts.startedAt,
      name: workouts.name,
    })
    .from(workouts)
    .where(and(eq(workouts.userId, userId), isNull(workouts.deletedAt)));

  const fingerprints = new Set<string>();
  for (const row of rows) {
    fingerprints.add(computeWorkoutFingerprint(row.startedAt, row.name));
  }
  return fingerprints;
}

export async function previewStrongCsvImport(
  db: Database,
  userId: string,
  request: StrongImportRequest,
): Promise<StrongImportPreviewResponse> {
  const { csvText, ...options } = request;
  const parsed = parseStrongCsv(csvText, options);
  const [exerciseByName, existingFingerprints] = await Promise.all([
    loadActiveExerciseMap(db, userId),
    loadExistingWorkoutFingerprints(db, userId),
  ]);

  const newWorkouts = parsed.workouts.filter((w) => !existingFingerprints.has(w.fingerprint));
  const duplicateWorkoutsCount = parsed.workouts.length - newWorkouts.length;

  let setsCount = 0;
  for (const w of newWorkouts) {
    for (const ex of w.exercises) {
      setsCount += ex.sets.length;
    }
  }

  let earliest: string | null = null;
  let latest: string | null = null;
  for (const w of parsed.workouts) {
    if (earliest === null || w.startedAt < earliest) earliest = w.startedAt;
    if (latest === null || w.startedAt > latest) latest = w.startedAt;
  }

  // Group sets by normalized exercise name from workouts that will be imported
  // (or from all parsed workouts for matchedExercises display when all are duplicates).
  const workoutsForExerciseScan = newWorkouts.length > 0 ? newWorkouts : parsed.workouts;
  const exerciseBuckets = new Map<string, { displayName: string; sets: ParsedStrongSet[] }>();

  for (const w of workoutsForExerciseScan) {
    for (const ex of w.exercises) {
      const key = normalizeExerciseName(ex.exerciseName);
      const bucket = exerciseBuckets.get(key);
      if (bucket) {
        bucket.sets.push(...ex.sets);
      } else {
        exerciseBuckets.set(key, {
          displayName: ex.exerciseName,
          sets: [...ex.sets],
        });
      }
    }
  }

  const matchedExercises: StrongImportExerciseMatch[] = [];
  const newExercisesToCreate: StrongImportNewExercise[] = [];

  for (const [key, bucket] of exerciseBuckets.entries()) {
    const existing = exerciseByName.get(key);
    if (existing) {
      matchedExercises.push({
        csvName: bucket.displayName,
        exerciseId: existing.id,
        exerciseName: existing.name,
        trackingType: existing.trackingType,
      });
    } else if (newWorkouts.length > 0) {
      newExercisesToCreate.push({
        name: bucket.displayName,
        trackingType: inferExerciseTrackingType(bucket.sets),
        unitOverride: parsed.detectedWeightUnit,
      });
    }
  }

  matchedExercises.sort((a, b) => a.csvName.localeCompare(b.csvName));
  newExercisesToCreate.sort((a, b) => a.name.localeCompare(b.name));

  return {
    workoutsCount: newWorkouts.length,
    totalParsedWorkouts: parsed.workouts.length,
    duplicateWorkoutsCount,
    setsCount,
    dateRange: {
      earliest,
      latest,
    },
    detectedWeightUnit: parsed.detectedWeightUnit,
    matchedExercises,
    newExercisesToCreate,
    warnings: parsed.warnings,
  };
}

export async function confirmStrongCsvImport(
  db: Database,
  userId: string,
  request: StrongImportRequest,
  getNow: () => Date,
): Promise<StrongImportConfirmResponse> {
  const { csvText, ...options } = request;
  const parsed = parseStrongCsv(csvText, options);

  return db.transaction(async (tx) => {
    // Serializes with sync and other imports: a concurrent confirm sees this one's
    // fingerprints (no duplicate workouts), and `syncedAt` never lands behind a pull cursor.
    await lockUserSync(tx, userId);
    const now = getNow();
    const [exerciseByName, existingFingerprints] = await Promise.all([
      loadActiveExerciseMap(tx, userId),
      loadExistingWorkoutFingerprints(tx, userId),
    ]);

    const newWorkouts = parsed.workouts.filter((w) => !existingFingerprints.has(w.fingerprint));
    const skippedDuplicates = parsed.workouts.length - newWorkouts.length;

    if (newWorkouts.length === 0) {
      return {
        importedWorkouts: 0,
        skippedDuplicates,
        createdExercises: 0,
      };
    }

    // Collect unmatched exercise names and all their sets to infer tracking type
    const unmatchedBuckets = new Map<string, { displayName: string; sets: ParsedStrongSet[] }>();
    for (const w of newWorkouts) {
      for (const ex of w.exercises) {
        const key = normalizeExerciseName(ex.exerciseName);
        if (exerciseByName.has(key)) continue;
        const bucket = unmatchedBuckets.get(key);
        if (bucket) {
          bucket.sets.push(...ex.sets);
        } else {
          unmatchedBuckets.set(key, {
            displayName: ex.exerciseName,
            sets: [...ex.sets],
          });
        }
      }
    }

    const createdExerciseRows: Array<typeof exercises.$inferInsert> = [];
    const resolvedExerciseIds = new Map<string, string>();

    for (const [key, row] of exerciseByName.entries()) {
      resolvedExerciseIds.set(key, row.id);
    }

    for (const [key, bucket] of unmatchedBuckets.entries()) {
      const id = crypto.randomUUID();
      resolvedExerciseIds.set(key, id);
      createdExerciseRows.push({
        id,
        slug: null,
        userId,
        name: bucket.displayName,
        muscleGroup: 'other',
        equipment: 'other',
        trackingType: inferExerciseTrackingType(bucket.sets),
        unitOverride: parsed.detectedWeightUnit,
        notes: null,
        isBuiltIn: false,
        updatedAt: now,
        syncedAt: now,
        deletedAt: null,
      });
    }

    if (createdExerciseRows.length > 0) {
      await tx.insert(exercises).values(createdExerciseRows);
    }

    const workoutRowsToInsert: Array<typeof workouts.$inferInsert> = newWorkouts.map((w) => {
      const mappedExercises: WorkoutExercise[] = w.exercises.map((ex, sortOrder) => {
        const key = normalizeExerciseName(ex.exerciseName);
        const exerciseId = resolvedExerciseIds.get(key);
        if (!exerciseId) {
          throw new Error(`Missing resolved exercise ID for "${ex.exerciseName}"`);
        }

        return {
          id: crypto.randomUUID(),
          exerciseId,
          sortOrder,
          restTimerSeconds: null,
          unitOverride: parsed.detectedWeightUnit,
          supersetGroupId: null,
          notes: ex.notes,
          sets: ex.sets.map((s) => ({
            id: crypto.randomUUID(),
            setType: s.setType,
            weight: s.weight,
            reps: s.reps,
            durationSeconds: s.durationSeconds,
            distance: s.distance,
            rpe: s.rpe,
            isCompleted: true,
            completedAt: w.completedAt,
          })),
        };
      });

      return {
        id: crypto.randomUUID(),
        userId,
        routineId: null,
        name: w.name,
        notes: w.notes,
        startedAt: new Date(w.startedAt),
        completedAt: new Date(w.completedAt),
        durationSeconds: w.durationSeconds,
        exercises: mappedExercises,
        updatedAt: now,
        syncedAt: now,
        deletedAt: null,
      };
    });

    if (workoutRowsToInsert.length > 0) {
      await tx.insert(workouts).values(workoutRowsToInsert);
    }

    return {
      importedWorkouts: workoutRowsToInsert.length,
      skippedDuplicates,
      createdExercises: createdExerciseRows.length,
    };
  });
}

export async function exportUserWorkoutsCsv(
  db: Database,
  userId: string,
  time: StrongCsvTimeOptions = {},
): Promise<string> {
  const [activeWorkouts, exerciseRows] = await Promise.all([
    listActiveWorkouts(db, userId),
    db
      .select({ id: exercises.id, name: exercises.name })
      .from(exercises)
      .where(or(eq(exercises.isBuiltIn, true), eq(exercises.userId, userId))),
  ]);

  const exerciseMap = new Map<string, { name: string }>();
  for (const row of exerciseRows) {
    exerciseMap.set(row.id, { name: row.name });
  }

  return serializeWorkoutsToStrongCsv(activeWorkouts, exerciseMap, time);
}

export async function exportUserAccountJson(
  db: Database,
  userId: string,
  now: Date,
): Promise<AccountExportBundle> {
  const [customExerciseRows, routinesData, activeWorkouts] = await Promise.all([
    db
      .select()
      .from(exercises)
      .where(
        and(
          eq(exercises.userId, userId),
          eq(exercises.isBuiltIn, false),
          isNull(exercises.deletedAt),
        ),
      )
      .orderBy(asc(exercises.name)),
    listActiveRoutinesAndFolders(db, userId),
    db
      .select()
      .from(workouts)
      .where(and(eq(workouts.userId, userId), isNull(workouts.deletedAt)))
      .orderBy(desc(workouts.completedAt)),
  ]);

  return {
    version: 1,
    exportedAt: now.toISOString(),
    exercises: customExerciseRows.map(serializeExercise),
    routineFolders: routinesData.folders,
    routines: routinesData.routines,
    workouts: activeWorkouts.map((row) => ({
      id: row.id,
      userId: row.userId,
      routineId: row.routineId ?? null,
      name: row.name,
      notes: row.notes ?? null,
      startedAt: row.startedAt.toISOString(),
      completedAt: row.completedAt.toISOString(),
      durationSeconds: row.durationSeconds,
      exercises: row.exercises ?? [],
      updatedAt: row.updatedAt.toISOString(),
      deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
    })),
  };
}
