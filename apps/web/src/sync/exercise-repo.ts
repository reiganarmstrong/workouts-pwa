import type { Exercise, ExerciseUpsertPayload } from '@workouts/shared';
import { workoutsDb } from '@/db/workouts-db';
import { syncEngine } from './sync-engine';

export async function createCustomExercise(
  userId: string,
  input: ExerciseUpsertPayload,
): Promise<Exercise> {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const mutationId = crypto.randomUUID();

  const exercise: Exercise = {
    id,
    userId,
    name: input.name.trim(),
    muscleGroup: input.muscleGroup,
    equipment: input.equipment,
    trackingType: input.trackingType,
    unitOverride: input.unitOverride ?? null,
    notes: input.notes?.trim() ? input.notes.trim() : null,
    isBuiltIn: false,
    updatedAt: now,
    deletedAt: null,
  };

  await workoutsDb.transaction('rw', workoutsDb.exercises, workoutsDb.outbox, async () => {
    await workoutsDb.exercises.put(exercise);
    await workoutsDb.outbox.put({
      id: mutationId,
      entityType: 'exercise',
      entityId: id,
      operation: 'upsert',
      payload: {
        name: exercise.name,
        muscleGroup: exercise.muscleGroup,
        equipment: exercise.equipment,
        trackingType: exercise.trackingType,
        unitOverride: exercise.unitOverride,
        notes: exercise.notes,
      },
      clientUpdatedAt: now,
      createdAt: now,
    });
  });

  syncEngine.scheduleSync();
  return exercise;
}

export async function updateCustomExercise(
  userId: string,
  exerciseId: string,
  input: ExerciseUpsertPayload,
): Promise<Exercise> {
  const existing = await workoutsDb.exercises.get(exerciseId);
  if (!existing || existing.isBuiltIn || existing.userId !== userId) {
    throw new Error('Only your own custom exercises can be edited');
  }

  const now = new Date().toISOString();
  const mutationId = crypto.randomUUID();

  const updated: Exercise = {
    ...existing,
    name: input.name.trim(),
    muscleGroup: input.muscleGroup,
    equipment: input.equipment,
    trackingType: input.trackingType,
    unitOverride: input.unitOverride ?? null,
    notes: input.notes?.trim() ? input.notes.trim() : null,
    updatedAt: now,
  };

  await workoutsDb.transaction('rw', workoutsDb.exercises, workoutsDb.outbox, async () => {
    await workoutsDb.exercises.put(updated);
    await workoutsDb.outbox.put({
      id: mutationId,
      entityType: 'exercise',
      entityId: exerciseId,
      operation: 'upsert',
      payload: {
        name: updated.name,
        muscleGroup: updated.muscleGroup,
        equipment: updated.equipment,
        trackingType: updated.trackingType,
        unitOverride: updated.unitOverride,
        notes: updated.notes,
      },
      clientUpdatedAt: now,
      createdAt: now,
    });
  });

  syncEngine.scheduleSync();
  return updated;
}

export async function deleteCustomExercise(userId: string, exerciseId: string): Promise<void> {
  const existing = await workoutsDb.exercises.get(exerciseId);
  if (!existing || existing.isBuiltIn || existing.userId !== userId) {
    throw new Error('Only your own custom exercises can be deleted');
  }

  const now = new Date().toISOString();
  const mutationId = crypto.randomUUID();

  const tombstoned: Exercise = {
    ...existing,
    updatedAt: now,
    deletedAt: now,
  };

  await workoutsDb.transaction('rw', workoutsDb.exercises, workoutsDb.outbox, async () => {
    await workoutsDb.exercises.put(tombstoned);
    await workoutsDb.outbox.put({
      id: mutationId,
      entityType: 'exercise',
      entityId: exerciseId,
      operation: 'delete',
      clientUpdatedAt: now,
      createdAt: now,
    });
  });

  syncEngine.scheduleSync();
}
