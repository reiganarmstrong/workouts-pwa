import {
  routineFolderUpsertPayloadSchema,
  routineUpsertPayloadSchema,
  type Routine,
  type RoutineFolder,
  type SyncMutation,
  type SyncMutationResult,
} from '@workouts/shared';
import { and, asc, eq, gt, isNull } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import {
  routineFolders,
  routines,
  type RoutineFolderRow,
  type RoutineRow,
} from '../db/schema.js';
import type { DbOrTx } from './exercises-handler.js';

export function serializeRoutineFolder(row: RoutineFolderRow): RoutineFolder {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    sortOrder: row.sortOrder,
    isCollapsed: row.isCollapsed,
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
  };
}

export function serializeRoutine(row: RoutineRow): Routine {
  return {
    id: row.id,
    userId: row.userId,
    folderId: row.folderId ?? null,
    name: row.name,
    notes: row.notes ?? null,
    sortOrder: row.sortOrder,
    exercises: row.exercises ?? [],
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
  };
}

export async function applyRoutineFolderMutation(
  tx: DbOrTx,
  userId: string,
  mutation: SyncMutation,
  serverNow: Date,
): Promise<SyncMutationResult> {
  const clientUpdatedAt = new Date(mutation.clientUpdatedAt);
  const [existing] = await tx
    .select()
    .from(routineFolders)
    .where(eq(routineFolders.id, mutation.entityId))
    .for('update')
    .limit(1);

  if (existing) {
    if (existing.userId !== userId) {
      return {
        mutationId: mutation.id,
        entityType: 'routine_folder',
        entityId: mutation.entityId,
        status: 'rejected',
        reason: 'FORBIDDEN',
      };
    }

    if (existing.deletedAt !== null) {
      if (mutation.operation === 'upsert') {
        return {
          mutationId: mutation.id,
          entityType: 'routine_folder',
          entityId: mutation.entityId,
          status: 'stale_ignored',
          reason: 'TOMBSTONE_DELETED',
        };
      }
      return {
        mutationId: mutation.id,
        entityType: 'routine_folder',
        entityId: mutation.entityId,
        status: 'applied',
      };
    }

    const existingMs = existing.updatedAt.getTime();
    const incomingMs = clientUpdatedAt.getTime();
    if (incomingMs < existingMs || (incomingMs === existingMs && mutation.operation === 'upsert')) {
      return {
        mutationId: mutation.id,
        entityType: 'routine_folder',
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
        entityType: 'routine_folder',
        entityId: mutation.entityId,
        status: 'applied',
      };
    }

    await tx
      .update(routineFolders)
      .set({
        updatedAt: clientUpdatedAt,
        syncedAt: serverNow,
        deletedAt: clientUpdatedAt,
      })
      .where(eq(routineFolders.id, mutation.entityId));

    return {
      mutationId: mutation.id,
      entityType: 'routine_folder',
      entityId: mutation.entityId,
      status: 'applied',
    };
  }

  const parsedPayload = routineFolderUpsertPayloadSchema.safeParse(mutation.payload);
  if (!parsedPayload.success) {
    return {
      mutationId: mutation.id,
      entityType: 'routine_folder',
      entityId: mutation.entityId,
      status: 'rejected',
      reason: 'INVALID_PAYLOAD',
    };
  }

  const data = parsedPayload.data;

  if (!existing) {
    await tx.insert(routineFolders).values({
      id: mutation.entityId,
      userId,
      name: data.name,
      sortOrder: data.sortOrder,
      isCollapsed: data.isCollapsed,
      updatedAt: clientUpdatedAt,
      syncedAt: serverNow,
      deletedAt: null,
    });
  } else {
    await tx
      .update(routineFolders)
      .set({
        name: data.name,
        sortOrder: data.sortOrder,
        isCollapsed: data.isCollapsed,
        updatedAt: clientUpdatedAt,
        syncedAt: serverNow,
      })
      .where(eq(routineFolders.id, mutation.entityId));
  }

  return {
    mutationId: mutation.id,
    entityType: 'routine_folder',
    entityId: mutation.entityId,
    status: 'applied',
  };
}

export async function applyRoutineMutation(
  tx: DbOrTx,
  userId: string,
  mutation: SyncMutation,
  serverNow: Date,
): Promise<SyncMutationResult> {
  const clientUpdatedAt = new Date(mutation.clientUpdatedAt);
  const [existing] = await tx
    .select()
    .from(routines)
    .where(eq(routines.id, mutation.entityId))
    .for('update')
    .limit(1);

  if (existing) {
    if (existing.userId !== userId) {
      return {
        mutationId: mutation.id,
        entityType: 'routine',
        entityId: mutation.entityId,
        status: 'rejected',
        reason: 'FORBIDDEN',
      };
    }

    if (existing.deletedAt !== null) {
      if (mutation.operation === 'upsert') {
        return {
          mutationId: mutation.id,
          entityType: 'routine',
          entityId: mutation.entityId,
          status: 'stale_ignored',
          reason: 'TOMBSTONE_DELETED',
        };
      }
      return {
        mutationId: mutation.id,
        entityType: 'routine',
        entityId: mutation.entityId,
        status: 'applied',
      };
    }

    const existingMs = existing.updatedAt.getTime();
    const incomingMs = clientUpdatedAt.getTime();
    if (incomingMs < existingMs || (incomingMs === existingMs && mutation.operation === 'upsert')) {
      return {
        mutationId: mutation.id,
        entityType: 'routine',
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
        entityType: 'routine',
        entityId: mutation.entityId,
        status: 'applied',
      };
    }

    await tx
      .update(routines)
      .set({
        updatedAt: clientUpdatedAt,
        syncedAt: serverNow,
        deletedAt: clientUpdatedAt,
      })
      .where(eq(routines.id, mutation.entityId));

    return {
      mutationId: mutation.id,
      entityType: 'routine',
      entityId: mutation.entityId,
      status: 'applied',
    };
  }

  const parsedPayload = routineUpsertPayloadSchema.safeParse(mutation.payload);
  if (!parsedPayload.success) {
    return {
      mutationId: mutation.id,
      entityType: 'routine',
      entityId: mutation.entityId,
      status: 'rejected',
      reason: 'INVALID_PAYLOAD',
    };
  }

  const data = parsedPayload.data;

  if (data.folderId !== null) {
    const [folder] = await tx
      .select({ id: routineFolders.id, userId: routineFolders.userId })
      .from(routineFolders)
      .where(eq(routineFolders.id, data.folderId))
      .limit(1);

    if (!folder) {
      return {
        mutationId: mutation.id,
        entityType: 'routine',
        entityId: mutation.entityId,
        status: 'rejected',
        reason: 'INVALID_FOLDER',
      };
    }

    if (folder.userId !== userId) {
      return {
        mutationId: mutation.id,
        entityType: 'routine',
        entityId: mutation.entityId,
        status: 'rejected',
        reason: 'FORBIDDEN',
      };
    }
  }

  if (!existing) {
    await tx.insert(routines).values({
      id: mutation.entityId,
      userId,
      folderId: data.folderId,
      name: data.name,
      notes: data.notes,
      sortOrder: data.sortOrder,
      exercises: data.exercises,
      updatedAt: clientUpdatedAt,
      syncedAt: serverNow,
      deletedAt: null,
    });
  } else {
    await tx
      .update(routines)
      .set({
        folderId: data.folderId,
        name: data.name,
        notes: data.notes,
        sortOrder: data.sortOrder,
        exercises: data.exercises,
        updatedAt: clientUpdatedAt,
        syncedAt: serverNow,
      })
      .where(eq(routines.id, mutation.entityId));
  }

  return {
    mutationId: mutation.id,
    entityType: 'routine',
    entityId: mutation.entityId,
    status: 'applied',
  };
}

export async function pullRoutineFolderChanges(
  tx: DbOrTx,
  userId: string,
  since: Date | null,
): Promise<RoutineFolder[]> {
  const whereClause = since
    ? and(eq(routineFolders.userId, userId), gt(routineFolders.syncedAt, since))
    : eq(routineFolders.userId, userId);

  const rows = await tx
    .select()
    .from(routineFolders)
    .where(whereClause)
    .orderBy(asc(routineFolders.sortOrder), asc(routineFolders.name));

  return rows.map(serializeRoutineFolder);
}

export async function pullRoutineChanges(
  tx: DbOrTx,
  userId: string,
  since: Date | null,
): Promise<Routine[]> {
  const whereClause = since
    ? and(eq(routines.userId, userId), gt(routines.syncedAt, since))
    : eq(routines.userId, userId);

  const rows = await tx
    .select()
    .from(routines)
    .where(whereClause)
    .orderBy(asc(routines.sortOrder), asc(routines.name));

  return rows.map(serializeRoutine);
}

export async function listActiveRoutinesAndFolders(
  db: Database,
  userId: string,
): Promise<{ folders: RoutineFolder[]; routines: Routine[] }> {
  const [folderRows, routineRows] = await Promise.all([
    db
      .select()
      .from(routineFolders)
      .where(and(eq(routineFolders.userId, userId), isNull(routineFolders.deletedAt)))
      .orderBy(asc(routineFolders.sortOrder), asc(routineFolders.name)),
    db
      .select()
      .from(routines)
      .where(and(eq(routines.userId, userId), isNull(routines.deletedAt)))
      .orderBy(asc(routines.sortOrder), asc(routines.name)),
  ]);

  return {
    folders: folderRows.map(serializeRoutineFolder),
    routines: routineRows.map(serializeRoutine),
  };
}
