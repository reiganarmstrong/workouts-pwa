import type { Exercise, ExerciseUpsertPayload } from '@workouts/shared';
import { workoutsDb } from '@/db/workouts-db';
import { commitLocalWrite, stageDelete, stageUpsert } from './outbox';

export async function createCustomExercise(
  userId: string,
  input: ExerciseUpsertPayload,
): Promise<Exercise> {
  return commitLocalWrite([workoutsDb.exercises], () =>
    stageUpsert('exercise', {
      id: crypto.randomUUID(),
      userId,
      name: input.name.trim(),
      muscleGroup: input.muscleGroup,
      equipment: input.equipment,
      trackingType: input.trackingType,
      unitOverride: input.unitOverride ?? null,
      notes: input.notes?.trim() ? input.notes.trim() : null,
      isBuiltIn: false,
      deletedAt: null,
    }),
  );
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

  return commitLocalWrite([workoutsDb.exercises], () =>
    stageUpsert('exercise', {
      ...existing,
      name: input.name.trim(),
      muscleGroup: input.muscleGroup,
      equipment: input.equipment,
      trackingType: input.trackingType,
      unitOverride: input.unitOverride ?? null,
      notes: input.notes?.trim() ? input.notes.trim() : null,
    }),
  );
}

export async function deleteCustomExercise(userId: string, exerciseId: string): Promise<void> {
  const existing = await workoutsDb.exercises.get(exerciseId);
  if (!existing || existing.isBuiltIn || existing.userId !== userId) {
    throw new Error('Only your own custom exercises can be deleted');
  }

  await commitLocalWrite([workoutsDb.exercises], () => stageDelete('exercise', existing));
}
