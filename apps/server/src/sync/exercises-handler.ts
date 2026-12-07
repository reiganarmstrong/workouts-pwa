import {
  exerciseUpsertPayloadSchema,
  type Exercise,
  type SyncMutation,
  type SyncMutationResult,
} from '@workouts/shared';
import { and, asc, eq, gt, isNull, or } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { exercises, type ExerciseRow } from '../db/schema.js';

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

export async function applyExerciseMutation(
  tx: DbOrTx,
  userId: string,
  mutation: SyncMutation,
  serverNow: Date,
): Promise<SyncMutationResult> {
  const clientUpdatedAt = new Date(mutation.clientUpdatedAt);
  const [existing] = await tx
    .select()
    .from(exercises)
    .where(eq(exercises.id, mutation.entityId))
    .for('update')
    .limit(1);

  if (existing) {
    if (existing.isBuiltIn) {
      return {
        mutationId: mutation.id,
        entityType: 'exercise',
        entityId: mutation.entityId,
        status: 'rejected',
        reason: 'BUILT_IN_IMMUTABLE',
      };
    }

    if (existing.userId !== userId) {
      return {
        mutationId: mutation.id,
        entityType: 'exercise',
        entityId: mutation.entityId,
        status: 'rejected',
        reason: 'FORBIDDEN',
      };
    }

    // Soft-delete tombstone is sticky: deleted items never resurrect.
    if (existing.deletedAt !== null) {
      if (mutation.operation === 'upsert') {
        return {
          mutationId: mutation.id,
          entityType: 'exercise',
          entityId: mutation.entityId,
          status: 'stale_ignored',
          reason: 'TOMBSTONE_DELETED',
        };
      }
      // Already deleted; idempotent delete
      return {
        mutationId: mutation.id,
        entityType: 'exercise',
        entityId: mutation.entityId,
        status: 'applied',
      };
    }

    // Last-Write-Wins timestamp comparison
    const existingMs = existing.updatedAt.getTime();
    const incomingMs = clientUpdatedAt.getTime();
    if (incomingMs < existingMs) {
      return {
        mutationId: mutation.id,
        entityType: 'exercise',
        entityId: mutation.entityId,
        status: 'stale_ignored',
        reason: 'STALE_TIMESTAMP',
      };
    }
    if (incomingMs === existingMs && mutation.operation === 'upsert') {
      return {
        mutationId: mutation.id,
        entityType: 'exercise',
        entityId: mutation.entityId,
        status: 'stale_ignored',
        reason: 'STALE_TIMESTAMP',
      };
    }
  }

  if (mutation.operation === 'delete') {
    if (!existing) {
      // Never existed on server (e.g. created and deleted offline before syncing)
      return {
        mutationId: mutation.id,
        entityType: 'exercise',
        entityId: mutation.entityId,
        status: 'applied',
      };
    }

    await tx
      .update(exercises)
      .set({
        updatedAt: clientUpdatedAt,
        syncedAt: serverNow,
        deletedAt: clientUpdatedAt,
      })
      .where(eq(exercises.id, mutation.entityId));

    return {
      mutationId: mutation.id,
      entityType: 'exercise',
      entityId: mutation.entityId,
      status: 'applied',
    };
  }

  // Upsert operation
  const parsedPayload = exerciseUpsertPayloadSchema.safeParse(mutation.payload);
  if (!parsedPayload.success) {
    return {
      mutationId: mutation.id,
      entityType: 'exercise',
      entityId: mutation.entityId,
      status: 'rejected',
      reason: 'INVALID_PAYLOAD',
    };
  }

  const data = parsedPayload.data;

  if (!existing) {
    await tx.insert(exercises).values({
      id: mutation.entityId,
      slug: null,
      userId,
      name: data.name,
      muscleGroup: data.muscleGroup,
      equipment: data.equipment,
      trackingType: data.trackingType,
      unitOverride: data.unitOverride,
      notes: data.notes,
      isBuiltIn: false,
      updatedAt: clientUpdatedAt,
      syncedAt: serverNow,
      deletedAt: null,
    });
  } else {
    await tx
      .update(exercises)
      .set({
        name: data.name,
        muscleGroup: data.muscleGroup,
        equipment: data.equipment,
        trackingType: data.trackingType,
        unitOverride: data.unitOverride,
        notes: data.notes,
        updatedAt: clientUpdatedAt,
        syncedAt: serverNow,
      })
      .where(eq(exercises.id, mutation.entityId));
  }

  return {
    mutationId: mutation.id,
    entityType: 'exercise',
    entityId: mutation.entityId,
    status: 'applied',
  };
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
