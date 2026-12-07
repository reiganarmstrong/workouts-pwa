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

export async function applyWorkoutMutation(
  tx: DbOrTx,
  userId: string,
  mutation: SyncMutation,
  serverNow: Date,
): Promise<SyncMutationResult> {
  const clientUpdatedAt = new Date(mutation.clientUpdatedAt);
  const [existing] = await tx
    .select()
    .from(workouts)
    .where(eq(workouts.id, mutation.entityId))
    .for('update')
    .limit(1);

  if (existing) {
    if (existing.userId !== userId) {
      return {
        mutationId: mutation.id,
        entityType: 'workout',
        entityId: mutation.entityId,
        status: 'rejected',
        reason: 'FORBIDDEN',
      };
    }

    if (existing.deletedAt !== null) {
      if (mutation.operation === 'upsert') {
        return {
          mutationId: mutation.id,
          entityType: 'workout',
          entityId: mutation.entityId,
          status: 'stale_ignored',
          reason: 'TOMBSTONE_DELETED',
        };
      }
      return {
        mutationId: mutation.id,
        entityType: 'workout',
        entityId: mutation.entityId,
        status: 'applied',
      };
    }

    const existingMs = existing.updatedAt.getTime();
    const incomingMs = clientUpdatedAt.getTime();
    if (incomingMs < existingMs || (incomingMs === existingMs && mutation.operation === 'upsert')) {
      return {
        mutationId: mutation.id,
        entityType: 'workout',
        entityId: mutation.entityId,
        status: 'stale_ignored',
        reason: 'STALE_TIMESTAMP',
      };
    }
  }

  if (mutation.operation === 'delete') {
    if (!existing) {
      return {
        mutationId: mutation.id,
        entityType: 'workout',
        entityId: mutation.entityId,
        status: 'applied',
      };
    }

    await tx
      .update(workouts)
      .set({
        updatedAt: clientUpdatedAt,
        syncedAt: serverNow,
        deletedAt: clientUpdatedAt,
      })
      .where(eq(workouts.id, mutation.entityId));

    return {
      mutationId: mutation.id,
      entityType: 'workout',
      entityId: mutation.entityId,
      status: 'applied',
    };
  }

  const parsedPayload = workoutUpsertPayloadSchema.safeParse(mutation.payload);
  if (!parsedPayload.success) {
    return {
      mutationId: mutation.id,
      entityType: 'workout',
      entityId: mutation.entityId,
      status: 'rejected',
      reason: 'INVALID_PAYLOAD',
    };
  }

  const data = parsedPayload.data;
  let resolvedRoutineId: string | null = data.routineId;

  if (resolvedRoutineId !== null) {
    const [routine] = await tx
      .select({ id: routines.id, userId: routines.userId })
      .from(routines)
      .where(eq(routines.id, resolvedRoutineId))
      .limit(1);

    if (!routine) {
      resolvedRoutineId = null;
    } else if (routine.userId !== userId) {
      return {
        mutationId: mutation.id,
        entityType: 'workout',
        entityId: mutation.entityId,
        status: 'rejected',
        reason: 'FORBIDDEN',
      };
    }
  }

  const startedAt = new Date(data.startedAt);
  const completedAt = new Date(data.completedAt);

  if (!existing) {
    await tx.insert(workouts).values({
      id: mutation.entityId,
      userId,
      routineId: resolvedRoutineId,
      name: data.name,
      notes: data.notes,
      startedAt,
      completedAt,
      durationSeconds: data.durationSeconds,
      exercises: data.exercises,
      updatedAt: clientUpdatedAt,
      syncedAt: serverNow,
      deletedAt: null,
    });
  } else {
    await tx
      .update(workouts)
      .set({
        routineId: resolvedRoutineId,
        name: data.name,
        notes: data.notes,
        startedAt,
        completedAt,
        durationSeconds: data.durationSeconds,
        exercises: data.exercises,
        updatedAt: clientUpdatedAt,
        syncedAt: serverNow,
      })
      .where(eq(workouts.id, mutation.entityId));
  }

  return {
    mutationId: mutation.id,
    entityType: 'workout',
    entityId: mutation.entityId,
    status: 'applied',
  };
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
