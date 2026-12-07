import type {
  ActiveWorkoutDraft,
  Routine,
  RoutineExercise,
  Workout,
  WorkoutExercise,
  WorkoutSet,
} from '@workouts/shared';
import { workoutsDb } from '@/db/workouts-db';
import { syncEngine } from './sync-engine';

const ACTIVE_WORKOUT_KEY = 'active' as const;

function nextTimestamp(previousIso?: string): string {
  const nowMs = Date.now();
  const prevMs = previousIso ? Date.parse(previousIso) : 0;
  return new Date(Math.max(nowMs, Number.isFinite(prevMs) ? prevMs + 1 : 0)).toISOString();
}

function defaultEmptyWorkoutName(now = new Date()): string {
  const hour = now.getHours();
  if (hour < 12) return 'Morning Workout';
  if (hour < 17) return 'Afternoon Workout';
  return 'Evening Workout';
}

export function createEmptyWorkoutSet(overrides?: Partial<WorkoutSet>): WorkoutSet {
  return {
    id: crypto.randomUUID(),
    setType: 'normal',
    weight: null,
    reps: null,
    durationSeconds: null,
    distance: null,
    rpe: null,
    isCompleted: false,
    completedAt: null,
    ...overrides,
  };
}

export function cleanupOrphanWorkoutSupersets(items: WorkoutExercise[]): WorkoutExercise[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (item.supersetGroupId) {
      counts.set(item.supersetGroupId, (counts.get(item.supersetGroupId) ?? 0) + 1);
    }
  }
  return items.map((item, idx) => ({
    ...item,
    sortOrder: idx,
    supersetGroupId:
      item.supersetGroupId && (counts.get(item.supersetGroupId) ?? 0) >= 2
        ? item.supersetGroupId
        : null,
  }));
}

export async function getActiveWorkout(userId: string): Promise<ActiveWorkoutDraft | null> {
  const draft = await workoutsDb.activeWorkout.get(ACTIVE_WORKOUT_KEY);
  if (!draft || draft.userId !== userId) {
    return null;
  }
  return draft;
}

export async function startEmptyWorkout(userId: string): Promise<ActiveWorkoutDraft> {
  const now = new Date();
  const nowIso = now.toISOString();
  const draft: ActiveWorkoutDraft = {
    id: ACTIVE_WORKOUT_KEY,
    userId,
    routineId: null,
    name: defaultEmptyWorkoutName(now),
    notes: null,
    startedAt: nowIso,
    exercises: [],
    updatedAt: nowIso,
    restTimer: null,
  };

  await workoutsDb.activeWorkout.put(draft);
  return draft;
}

export async function startWorkoutFromRoutine(
  userId: string,
  routine: Routine,
): Promise<ActiveWorkoutDraft> {
  const nowIso = new Date().toISOString();
  const supersetMap = new Map<string, string>();

  const exercises: WorkoutExercise[] = routine.exercises.map((ex, idx) => {
    let supersetGroupId: string | null = null;
    if (ex.supersetGroupId) {
      let mapped = supersetMap.get(ex.supersetGroupId);
      if (!mapped) {
        mapped = crypto.randomUUID();
        supersetMap.set(ex.supersetGroupId, mapped);
      }
      supersetGroupId = mapped;
    }

    const sets: WorkoutSet[] =
      ex.targetSets.length > 0
        ? ex.targetSets.map((target) =>
            createEmptyWorkoutSet({
              setType: target.setType,
              weight: target.targetWeight,
              reps: target.targetReps,
              durationSeconds: target.targetDurationSeconds,
              distance: target.targetDistance,
              rpe: target.targetRpe,
            }),
          )
        : [createEmptyWorkoutSet()];

    return {
      id: crypto.randomUUID(),
      exerciseId: ex.exerciseId,
      sortOrder: idx,
      restTimerSeconds: ex.restTimerSeconds,
      unitOverride: ex.unitOverride,
      supersetGroupId,
      notes: ex.notes,
      sets,
    };
  });

  const draft: ActiveWorkoutDraft = {
    id: ACTIVE_WORKOUT_KEY,
    userId,
    routineId: routine.id,
    name: routine.name,
    notes: routine.notes,
    startedAt: nowIso,
    exercises,
    updatedAt: nowIso,
    restTimer: null,
  };

  await workoutsDb.activeWorkout.put(draft);
  return draft;
}

/**
 * Applies a synchronous state transformation to the active workout draft and
 * persists it immediately to IndexedDB on every tap/keystroke.
 */
export async function updateActiveWorkout(
  userId: string,
  mutator: (draft: ActiveWorkoutDraft) => ActiveWorkoutDraft,
): Promise<ActiveWorkoutDraft | null> {
  let result: ActiveWorkoutDraft | null = null;
  await workoutsDb.transaction('rw', workoutsDb.activeWorkout, async () => {
    const existing = await workoutsDb.activeWorkout.get(ACTIVE_WORKOUT_KEY);
    if (!existing || existing.userId !== userId) {
      result = null;
      return;
    }
    const mutated = mutator(existing);
    const next: ActiveWorkoutDraft = {
      ...mutated,
      id: ACTIVE_WORKOUT_KEY,
      userId,
      updatedAt: nextTimestamp(existing.updatedAt),
    };
    await workoutsDb.activeWorkout.put(next);
    result = next;
  });
  return result;
}

/**
 * Computes set-by-set previous performance from the user's most recent
 * non-deleted completed workout containing `exerciseId`.
 */
export async function getPreviousPerformance(
  userId: string,
  exerciseId: string,
): Promise<WorkoutSet[]> {
  const completedWorkouts = await workoutsDb.workouts
    .filter((w) => w.userId === userId && w.deletedAt === null)
    .toArray();

  completedWorkouts.sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt));

  for (const workout of completedWorkouts) {
    const match = workout.exercises.find((ex) => ex.exerciseId === exerciseId);
    if (match && match.sets.length > 0) {
      const completedSets = match.sets.filter((s) => s.isCompleted);
      return completedSets.length > 0 ? completedSets : match.sets;
    }
  }

  return [];
}

/**
 * Checks whether the active workout's exercises/sets/supersets/timers differ
 * from its source routine so the Finish prompt can offer updating the template.
 */
export function hasRoutineStructureChanged(
  draft: ActiveWorkoutDraft,
  routine: Routine | null,
): boolean {
  if (!routine) return false;
  if (draft.exercises.length !== routine.exercises.length) return true;

  for (let i = 0; i < draft.exercises.length; i += 1) {
    const dEx = draft.exercises[i]!;
    const rEx = routine.exercises[i]!;
    if (dEx.exerciseId !== rEx.exerciseId) return true;
    if (dEx.restTimerSeconds !== rEx.restTimerSeconds) return true;
    if ((dEx.supersetGroupId !== null) !== (rEx.supersetGroupId !== null)) return true;
    if (dEx.sets.length !== rEx.targetSets.length) return true;

    for (let j = 0; j < dEx.sets.length; j += 1) {
      const dSet = dEx.sets[j]!;
      const rSet = rEx.targetSets[j]!;
      if (dSet.setType !== rSet.setType) return true;
      if (dSet.weight !== rSet.targetWeight) return true;
      if (dSet.reps !== rSet.targetReps) return true;
      if (dSet.durationSeconds !== rSet.targetDurationSeconds) return true;
      if (dSet.distance !== rSet.targetDistance) return true;
      if (dSet.rpe !== rSet.targetRpe) return true;
    }
  }

  return false;
}

export async function finishActiveWorkout(
  userId: string,
  options: { updateSourceRoutine?: boolean } = {},
): Promise<Workout> {
  const draft = await workoutsDb.activeWorkout.get(ACTIVE_WORKOUT_KEY);
  if (!draft || draft.userId !== userId) {
    throw new Error('No active workout to finish');
  }

  const completedAtIso = nextTimestamp(draft.updatedAt);
  const startedMs = Date.parse(draft.startedAt);
  const completedMs = Date.parse(completedAtIso);
  const durationSeconds = Math.max(
    0,
    Math.round(((Number.isFinite(completedMs) ? completedMs : Date.now()) - (Number.isFinite(startedMs) ? startedMs : Date.now())) / 1000),
  );

  const normalizedExercises: WorkoutExercise[] = cleanupOrphanWorkoutSupersets(draft.exercises).map(
    (ex, idx) => ({
      ...ex,
      sortOrder: idx,
      notes: ex.notes?.trim() ? ex.notes.trim() : null,
      sets: ex.sets.map((set) => ({ ...set })),
    }),
  );

  const workoutId = crypto.randomUUID();
  const workoutName = draft.name.trim() || defaultEmptyWorkoutName();
  const workoutNotes = draft.notes?.trim() ? draft.notes.trim() : null;

  const workout: Workout = {
    id: workoutId,
    userId,
    routineId: draft.routineId,
    name: workoutName,
    notes: workoutNotes,
    startedAt: draft.startedAt,
    completedAt: completedAtIso,
    durationSeconds,
    exercises: normalizedExercises,
    updatedAt: completedAtIso,
    deletedAt: null,
  };

  await workoutsDb.transaction(
    'rw',
    [workoutsDb.workouts, workoutsDb.routines, workoutsDb.activeWorkout, workoutsDb.outbox],
    async () => {
      await workoutsDb.workouts.put(workout);
      await workoutsDb.outbox.put({
        id: crypto.randomUUID(),
        entityType: 'workout',
        entityId: workout.id,
        operation: 'upsert',
        payload: {
          routineId: workout.routineId,
          name: workout.name,
          notes: workout.notes,
          startedAt: workout.startedAt,
          completedAt: workout.completedAt,
          durationSeconds: workout.durationSeconds,
          exercises: workout.exercises,
        },
        clientUpdatedAt: completedAtIso,
        createdAt: completedAtIso,
      });

      if (options.updateSourceRoutine && draft.routineId) {
        const sourceRoutine = await workoutsDb.routines.get(draft.routineId);
        if (sourceRoutine && sourceRoutine.userId === userId && sourceRoutine.deletedAt === null) {
          const routineNow = nextTimestamp(sourceRoutine.updatedAt);
          const updatedRoutineExercises: RoutineExercise[] = normalizedExercises.map((ex, idx) => ({
            id: crypto.randomUUID(),
            exerciseId: ex.exerciseId,
            sortOrder: idx,
            restTimerSeconds: ex.restTimerSeconds,
            unitOverride: ex.unitOverride,
            supersetGroupId: ex.supersetGroupId,
            notes: ex.notes,
            targetSets: ex.sets.map((set) => ({
              id: crypto.randomUUID(),
              setType: set.setType,
              targetWeight: set.weight,
              targetReps: set.reps,
              targetDurationSeconds: set.durationSeconds,
              targetDistance: set.distance,
              targetRpe: set.rpe,
            })),
          }));

          const updatedRoutine: Routine = {
            ...sourceRoutine,
            exercises: updatedRoutineExercises,
            updatedAt: routineNow,
          };

          await workoutsDb.routines.put(updatedRoutine);
          await workoutsDb.outbox.put({
            id: crypto.randomUUID(),
            entityType: 'routine',
            entityId: updatedRoutine.id,
            operation: 'upsert',
            payload: {
              folderId: updatedRoutine.folderId,
              name: updatedRoutine.name,
              notes: updatedRoutine.notes,
              sortOrder: updatedRoutine.sortOrder,
              exercises: updatedRoutine.exercises,
            },
            clientUpdatedAt: routineNow,
            createdAt: routineNow,
          });
        }
      }

      await workoutsDb.activeWorkout.delete(ACTIVE_WORKOUT_KEY);
    },
  );

  syncEngine.scheduleSync();
  return workout;
}

export async function discardActiveWorkout(): Promise<void> {
  await workoutsDb.activeWorkout.delete(ACTIVE_WORKOUT_KEY);
}

/**
 * Updates an existing completed workout offline-first: writes immediately to
 * IndexedDB and enqueues a sync outbox upsert mutation.
 */
export async function updateCompletedWorkout(workout: Workout): Promise<Workout> {
  const existing = await workoutsDb.workouts.get(workout.id);
  if (!existing || existing.userId !== workout.userId || existing.deletedAt !== null) {
    throw new Error('Workout not found');
  }

  const trimmedName = workout.name.trim();
  if (!trimmedName) {
    throw new Error('Workout name is required');
  }

  const now = nextTimestamp(existing.updatedAt);
  const normalizedExercises: WorkoutExercise[] = cleanupOrphanWorkoutSupersets(
    workout.exercises,
  ).map((ex, idx) => ({
    ...ex,
    sortOrder: idx,
    notes: ex.notes?.trim() ? ex.notes.trim() : null,
    sets: ex.sets.map((set) => ({ ...set })),
  }));

  const updated: Workout = {
    ...existing,
    name: trimmedName,
    notes: workout.notes?.trim() ? workout.notes.trim() : null,
    startedAt: workout.startedAt,
    completedAt: workout.completedAt,
    durationSeconds: Math.max(0, Math.round(workout.durationSeconds)),
    exercises: normalizedExercises,
    updatedAt: now,
    deletedAt: null,
  };

  await workoutsDb.transaction('rw', [workoutsDb.workouts, workoutsDb.outbox], async () => {
    await workoutsDb.workouts.put(updated);
    await workoutsDb.outbox.put({
      id: crypto.randomUUID(),
      entityType: 'workout',
      entityId: updated.id,
      operation: 'upsert',
      payload: {
        routineId: updated.routineId,
        name: updated.name,
        notes: updated.notes,
        startedAt: updated.startedAt,
        completedAt: updated.completedAt,
        durationSeconds: updated.durationSeconds,
        exercises: updated.exercises,
      },
      clientUpdatedAt: now,
      createdAt: now,
    });
  });

  syncEngine.scheduleSync();
  return updated;
}

/**
 * Soft-deletes a completed workout offline-first: stamps deletedAt locally in
 * IndexedDB and enqueues a sync outbox delete tombstone mutation.
 */
export async function deleteCompletedWorkout(workoutId: string): Promise<void> {
  const existing = await workoutsDb.workouts.get(workoutId);
  if (!existing || existing.deletedAt !== null) {
    return;
  }

  const now = nextTimestamp(existing.updatedAt);
  const deleted: Workout = {
    ...existing,
    deletedAt: now,
    updatedAt: now,
  };

  await workoutsDb.transaction('rw', [workoutsDb.workouts, workoutsDb.outbox], async () => {
    await workoutsDb.workouts.put(deleted);
    await workoutsDb.outbox.put({
      id: crypto.randomUUID(),
      entityType: 'workout',
      entityId: workoutId,
      operation: 'delete',
      clientUpdatedAt: now,
      createdAt: now,
    });
  });

  syncEngine.scheduleSync();
}
