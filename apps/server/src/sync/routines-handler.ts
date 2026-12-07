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
import { applyLwwMutation } from './lww.js';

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

export function applyRoutineFolderMutation(
  tx: DbOrTx,
  userId: string,
  mutation: SyncMutation,
  serverNow: Date,
): Promise<SyncMutationResult> {
  return applyLwwMutation(tx, {
    table: routineFolders,
    userId,
    mutation,
    serverNow,
    upsert: async (payload) => {
      const parsed = routineFolderUpsertPayloadSchema.safeParse(payload);
      if (!parsed.success) return { reject: 'INVALID_PAYLOAD' };
      const data = parsed.data;
      return {
        values: { name: data.name, sortOrder: data.sortOrder, isCollapsed: data.isCollapsed },
      };
    },
  });
}

export function applyRoutineMutation(
  tx: DbOrTx,
  userId: string,
  mutation: SyncMutation,
  serverNow: Date,
): Promise<SyncMutationResult> {
  return applyLwwMutation(tx, {
    table: routines,
    userId,
    mutation,
    serverNow,
    upsert: async (payload) => {
      const parsed = routineUpsertPayloadSchema.safeParse(payload);
      if (!parsed.success) return { reject: 'INVALID_PAYLOAD' };
      const data = parsed.data;

      if (data.folderId !== null) {
        const [folder] = await tx
          .select({ id: routineFolders.id, userId: routineFolders.userId })
          .from(routineFolders)
          .where(eq(routineFolders.id, data.folderId))
          .limit(1);
        if (!folder) return { reject: 'INVALID_FOLDER' };
        if (folder.userId !== userId) return { reject: 'FORBIDDEN' };
      }

      return {
        values: {
          folderId: data.folderId,
          name: data.name,
          notes: data.notes,
          sortOrder: data.sortOrder,
          exercises: data.exercises,
        },
      };
    },
  });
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
