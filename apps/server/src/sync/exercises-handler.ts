import {
  exerciseUpsertPayloadSchema,
  type Exercise,
  type SyncMutation,
  type SyncMutationResult,
} from '@workouts/shared';
import { and, asc, eq, gt, isNull, or } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { exercises, type ExerciseRow } from '../db/schema.js';
import { applyLwwMutation } from './lww.js';

export type DbOrTx = Parameters<Parameters<Database['transaction']>[0]>[0] | Database;

export function serializeExercise(row: ExerciseRow): Exercise {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    muscleGroup: row.muscleGroup,
    equipment: row.equipment,
    trackingType: row.trackingType,
    unitOverride: row.unitOverride ?? null,
    notes: row.notes ?? null,
    isBuiltIn: row.isBuiltIn,
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
  };
}

export function applyExerciseMutation(
  tx: DbOrTx,
  userId: string,
  mutation: SyncMutation,
  serverNow: Date,
): Promise<SyncMutationResult> {
  return applyLwwMutation(tx, {
    table: exercises,
    userId,
    mutation,
    serverNow,
    // Built-in exercises are shared by every user and never change through sync.
    guard: (existing) => (existing.isBuiltIn ? 'BUILT_IN_IMMUTABLE' : null),
    upsert: async (payload) => {
      const parsed = exerciseUpsertPayloadSchema.safeParse(payload);
      if (!parsed.success) return { reject: 'INVALID_PAYLOAD' };
      const data = parsed.data;
      return {
        values: {
          name: data.name,
          muscleGroup: data.muscleGroup,
          equipment: data.equipment,
          trackingType: data.trackingType,
          unitOverride: data.unitOverride,
          notes: data.notes,
        },
        insertOnly: { slug: null, isBuiltIn: false },
      };
    },
  });
}

export async function pullExerciseChanges(
  tx: DbOrTx,
  userId: string,
  since: Date | null,
): Promise<Exercise[]> {
  const visibilityFilter = or(eq(exercises.isBuiltIn, true), eq(exercises.userId, userId));
  const whereClause = since
    ? and(visibilityFilter, gt(exercises.syncedAt, since))
    : visibilityFilter;

  const rows = await tx
    .select()
    .from(exercises)
    .where(whereClause)
    .orderBy(asc(exercises.name));

  return rows.map(serializeExercise);
}

export async function listActiveExercises(db: Database, userId: string): Promise<Exercise[]> {
  const rows = await db
    .select()
    .from(exercises)
    .where(
      and(
        or(eq(exercises.isBuiltIn, true), eq(exercises.userId, userId)),
        isNull(exercises.deletedAt),
      ),
    )
    .orderBy(asc(exercises.name));

  return rows.map(serializeExercise);
}
