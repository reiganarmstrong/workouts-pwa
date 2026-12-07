import {
  workoutUpsertPayloadSchema,
  type SyncMutation,
  type SyncMutationResult,
  type Workout,
} from '@workouts/shared';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { routines, workouts, type WorkoutRow } from '../db/schema.js';
import type { DbOrTx } from './exercises-handler.js';
import { applyLwwMutation } from './lww.js';

export function serializeWorkout(row: WorkoutRow): Workout {
  return {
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
  };
}

export function applyWorkoutMutation(
  tx: DbOrTx,
  userId: string,
  mutation: SyncMutation,
  serverNow: Date,
): Promise<SyncMutationResult> {
  return applyLwwMutation(tx, {
    table: workouts,
    userId,
    mutation,
    serverNow,
    upsert: async (payload) => {
      const parsed = workoutUpsertPayloadSchema.safeParse(payload);
      if (!parsed.success) return { reject: 'INVALID_PAYLOAD' };
      const data = parsed.data;

      // A routine reference to a missing routine is dropped; a foreign one is refused.
      let routineId: string | null = data.routineId;
      if (routineId !== null) {
        const [routine] = await tx
          .select({ id: routines.id, userId: routines.userId })
          .from(routines)
          .where(eq(routines.id, routineId))
          .limit(1);
        if (!routine) routineId = null;
        else if (routine.userId !== userId) return { reject: 'FORBIDDEN' };
      }

      return {
        values: {
          routineId,
          name: data.name,
          notes: data.notes,
          startedAt: new Date(data.startedAt),
          completedAt: new Date(data.completedAt),
          durationSeconds: data.durationSeconds,
          exercises: data.exercises,
        },
      };
    },
  });
}

export async function pullWorkoutChanges(
  tx: DbOrTx,
  userId: string,
  since: Date | null,
): Promise<Workout[]> {
  const whereClause = since
    ? and(eq(workouts.userId, userId), gt(workouts.syncedAt, since))
    : eq(workouts.userId, userId);

  const rows = await tx
    .select()
    .from(workouts)
    .where(whereClause)
    .orderBy(desc(workouts.completedAt));

  return rows.map(serializeWorkout);
}

export async function listActiveWorkouts(db: Database, userId: string): Promise<Workout[]> {
  const rows = await db
    .select()
    .from(workouts)
    .where(and(eq(workouts.userId, userId), isNull(workouts.deletedAt)))
    .orderBy(desc(workouts.completedAt));

  return rows.map(serializeWorkout);
}
