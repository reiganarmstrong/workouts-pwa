import type {
  Routine,
  RoutineExercise,
  RoutineFolder,
  RoutineUpsertPayload,
} from '@workouts/shared';
import { workoutsDb } from '@/db/workouts-db';
import { syncEngine } from './sync-engine';

function nextTimestamp(previousIso?: string): string {
  const nowMs = Date.now();
  const prevMs = previousIso ? Date.parse(previousIso) : 0;
  return new Date(Math.max(nowMs, Number.isFinite(prevMs) ? prevMs + 1 : 0)).toISOString();
}

function normalizeExercises(exercises: RoutineExercise[]): RoutineExercise[] {
  return exercises.map((ex, idx) => ({
    ...ex,
    sortOrder: idx,
    notes: ex.notes?.trim() ? ex.notes.trim() : null,
  }));
}

export async function createRoutineFolder(userId: string, name: string): Promise<RoutineFolder> {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error('Folder name is required');
  }

  const activeFolders = await workoutsDb.routineFolders
    .filter((f) => f.userId === userId && f.deletedAt === null)
    .toArray();
  const nextSortOrder =
    activeFolders.length > 0
      ? Math.max(...activeFolders.map((f) => f.sortOrder)) + 1
      : 0;

  const now = nextTimestamp();
  const id = crypto.randomUUID();
  const mutationId = crypto.randomUUID();

  const folder: RoutineFolder = {
    id,
    userId,
    name: trimmed,
    sortOrder: nextSortOrder,
    isCollapsed: false,
    updatedAt: now,
    deletedAt: null,
  };

  await workoutsDb.transaction('rw', workoutsDb.routineFolders, workoutsDb.outbox, async () => {
    await workoutsDb.routineFolders.put(folder);
    await workoutsDb.outbox.put({
      id: mutationId,
      entityType: 'routine_folder',
      entityId: id,
      operation: 'upsert',
      payload: {
        name: folder.name,
        sortOrder: folder.sortOrder,
        isCollapsed: folder.isCollapsed,
      },
      clientUpdatedAt: now,
      createdAt: now,
    });
  });

  syncEngine.scheduleSync();
  return folder;
}

export async function renameRoutineFolder(
  userId: string,
  folderId: string,
  name: string,
): Promise<RoutineFolder> {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error('Folder name is required');
  }

  const existing = await workoutsDb.routineFolders.get(folderId);
  if (!existing || existing.userId !== userId || existing.deletedAt !== null) {
    throw new Error('Folder not found');
  }

  const now = nextTimestamp(existing.updatedAt);
  const mutationId = crypto.randomUUID();
  const updated: RoutineFolder = {
    ...existing,
    name: trimmed,
    updatedAt: now,
  };

  await workoutsDb.transaction('rw', workoutsDb.routineFolders, workoutsDb.outbox, async () => {
    await workoutsDb.routineFolders.put(updated);
    await workoutsDb.outbox.put({
      id: mutationId,
      entityType: 'routine_folder',
      entityId: folderId,
      operation: 'upsert',
      payload: {
        name: updated.name,
        sortOrder: updated.sortOrder,
        isCollapsed: updated.isCollapsed,
      },
      clientUpdatedAt: now,
      createdAt: now,
    });
  });

  syncEngine.scheduleSync();
  return updated;
}

export async function toggleRoutineFolderCollapsed(
  userId: string,
  folderId: string,
): Promise<RoutineFolder> {
  const existing = await workoutsDb.routineFolders.get(folderId);
  if (!existing || existing.userId !== userId || existing.deletedAt !== null) {
    throw new Error('Folder not found');
  }

  const now = nextTimestamp(existing.updatedAt);
  const mutationId = crypto.randomUUID();
  const updated: RoutineFolder = {
    ...existing,
    isCollapsed: !existing.isCollapsed,
    updatedAt: now,
  };

  await workoutsDb.transaction('rw', workoutsDb.routineFolders, workoutsDb.outbox, async () => {
    await workoutsDb.routineFolders.put(updated);
    await workoutsDb.outbox.put({
      id: mutationId,
      entityType: 'routine_folder',
      entityId: folderId,
      operation: 'upsert',
      payload: {
        name: updated.name,
        sortOrder: updated.sortOrder,
        isCollapsed: updated.isCollapsed,
      },
      clientUpdatedAt: now,
      createdAt: now,
    });
  });

  syncEngine.scheduleSync();
  return updated;
}

export async function reorderRoutineFolder(
  userId: string,
  folderId: string,
  direction: 'up' | 'down',
): Promise<void> {
  const activeFolders = (
    await workoutsDb.routineFolders
      .filter((f) => f.userId === userId && f.deletedAt === null)
      .toArray()
  ).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

  const index = activeFolders.findIndex((f) => f.id === folderId);
  if (index === -1) return;

  const swapIndex = direction === 'up' ? index - 1 : index + 1;
  if (swapIndex < 0 || swapIndex >= activeFolders.length) return;

  const reordered = [...activeFolders];
  const [moved] = reordered.splice(index, 1);
  if (!moved) return;
  reordered.splice(swapIndex, 0, moved);

  await workoutsDb.transaction('rw', workoutsDb.routineFolders, workoutsDb.outbox, async () => {
    for (let i = 0; i < reordered.length; i += 1) {
      const folder = reordered[i]!;
      if (folder.sortOrder === i) continue;

      const now = nextTimestamp(folder.updatedAt);
      const updated: RoutineFolder = {
        ...folder,
        sortOrder: i,
        updatedAt: now,
      };
      await workoutsDb.routineFolders.put(updated);
      await workoutsDb.outbox.put({
        id: crypto.randomUUID(),
        entityType: 'routine_folder',
        entityId: updated.id,
        operation: 'upsert',
        payload: {
          name: updated.name,
          sortOrder: updated.sortOrder,
          isCollapsed: updated.isCollapsed,
        },
        clientUpdatedAt: now,
        createdAt: now,
      });
    }
  });

  syncEngine.scheduleSync();
}

/**
 * Soft-deletes a folder and moves all of its routines to top-level (folderId: null)
 * so no routines are ever lost.
 */
export async function deleteRoutineFolder(userId: string, folderId: string): Promise<void> {
  const existing = await workoutsDb.routineFolders.get(folderId);
  if (!existing || existing.userId !== userId || existing.deletedAt !== null) {
    return;
  }

  const affectedRoutines = await workoutsDb.routines
    .filter((r) => r.userId === userId && r.folderId === folderId && r.deletedAt === null)
    .toArray();

  const topLevelRoutines = await workoutsDb.routines
    .filter((r) => r.userId === userId && r.folderId === null && r.deletedAt === null)
    .toArray();
  let nextTopLevelSort =
    topLevelRoutines.length > 0
      ? Math.max(...topLevelRoutines.map((r) => r.sortOrder)) + 1
      : 0;

  await workoutsDb.transaction(
    'rw',
    [workoutsDb.routineFolders, workoutsDb.routines, workoutsDb.outbox],
    async () => {
      for (const routine of affectedRoutines) {
        const moveNow = nextTimestamp(routine.updatedAt);
        const moved: Routine = {
          ...routine,
          folderId: null,
          sortOrder: nextTopLevelSort,
          updatedAt: moveNow,
        };
        nextTopLevelSort += 1;

        await workoutsDb.routines.put(moved);
        await workoutsDb.outbox.put({
          id: crypto.randomUUID(),
          entityType: 'routine',
          entityId: moved.id,
          operation: 'upsert',
          payload: {
            folderId: moved.folderId,
            name: moved.name,
            notes: moved.notes,
            sortOrder: moved.sortOrder,
            exercises: moved.exercises,
          },
          clientUpdatedAt: moveNow,
          createdAt: moveNow,
        });
      }

      const deleteNow = nextTimestamp(existing.updatedAt);
      const tombstoned: RoutineFolder = {
        ...existing,
        updatedAt: deleteNow,
        deletedAt: deleteNow,
      };
      await workoutsDb.routineFolders.put(tombstoned);
      await workoutsDb.outbox.put({
        id: crypto.randomUUID(),
        entityType: 'routine_folder',
        entityId: folderId,
        operation: 'delete',
        clientUpdatedAt: deleteNow,
        createdAt: deleteNow,
      });
    },
  );

  syncEngine.scheduleSync();
}

export async function createRoutine(
  userId: string,
  input: Omit<RoutineUpsertPayload, 'sortOrder'> & { sortOrder?: number },
): Promise<Routine> {
  const trimmed = input.name.trim();
  if (!trimmed) {
    throw new Error('Routine name is required');
  }

  const folderId = input.folderId ?? null;
  let sortOrder = input.sortOrder;
  if (sortOrder === undefined) {
    const siblings = await workoutsDb.routines
      .filter((r) => r.userId === userId && r.folderId === folderId && r.deletedAt === null)
      .toArray();
    sortOrder = siblings.length > 0 ? Math.max(...siblings.map((r) => r.sortOrder)) + 1 : 0;
  }

  const now = nextTimestamp();
  const id = crypto.randomUUID();
  const mutationId = crypto.randomUUID();
  const exercises = normalizeExercises(input.exercises ?? []);

  const routine: Routine = {
    id,
    userId,
    folderId,
    name: trimmed,
    notes: input.notes?.trim() ? input.notes.trim() : null,
    sortOrder,
    exercises,
    updatedAt: now,
    deletedAt: null,
  };

  await workoutsDb.transaction('rw', workoutsDb.routines, workoutsDb.outbox, async () => {
    await workoutsDb.routines.put(routine);
    await workoutsDb.outbox.put({
      id: mutationId,
      entityType: 'routine',
      entityId: id,
      operation: 'upsert',
      payload: {
        folderId: routine.folderId,
        name: routine.name,
        notes: routine.notes,
        sortOrder: routine.sortOrder,
        exercises: routine.exercises,
      },
      clientUpdatedAt: now,
      createdAt: now,
    });
  });

  syncEngine.scheduleSync();
  return routine;
}

export async function updateRoutine(
  userId: string,
  routineId: string,
  input: Omit<RoutineUpsertPayload, 'sortOrder'> & { sortOrder?: number },
): Promise<Routine> {
  const existing = await workoutsDb.routines.get(routineId);
  if (!existing || existing.userId !== userId || existing.deletedAt !== null) {
    throw new Error('Routine not found');
  }

  const trimmed = input.name.trim();
  if (!trimmed) {
    throw new Error('Routine name is required');
  }

  const folderId = input.folderId ?? null;
  let sortOrder = input.sortOrder ?? existing.sortOrder;
  if (folderId !== existing.folderId && input.sortOrder === undefined) {
    const siblings = await workoutsDb.routines
      .filter((r) => r.userId === userId && r.folderId === folderId && r.deletedAt === null)
      .toArray();
    sortOrder = siblings.length > 0 ? Math.max(...siblings.map((r) => r.sortOrder)) + 1 : 0;
  }

  const now = nextTimestamp(existing.updatedAt);
  const mutationId = crypto.randomUUID();
  const exercises = normalizeExercises(input.exercises ?? []);

  const updated: Routine = {
    ...existing,
    folderId,
    name: trimmed,
    notes: input.notes?.trim() ? input.notes.trim() : null,
    sortOrder,
    exercises,
    updatedAt: now,
  };

  await workoutsDb.transaction('rw', workoutsDb.routines, workoutsDb.outbox, async () => {
    await workoutsDb.routines.put(updated);
    await workoutsDb.outbox.put({
      id: mutationId,
      entityType: 'routine',
      entityId: routineId,
      operation: 'upsert',
      payload: {
        folderId: updated.folderId,
        name: updated.name,
        notes: updated.notes,
        sortOrder: updated.sortOrder,
        exercises: updated.exercises,
      },
      clientUpdatedAt: now,
      createdAt: now,
    });
  });

  syncEngine.scheduleSync();
  return updated;
}

export async function duplicateRoutine(userId: string, routineId: string): Promise<Routine> {
  const existing = await workoutsDb.routines.get(routineId);
  if (!existing || existing.userId !== userId || existing.deletedAt !== null) {
    throw new Error('Routine not found');
  }

  const supersetMap = new Map<string, string>();
  const clonedExercises: RoutineExercise[] = existing.exercises.map((ex, idx) => {
    let supersetGroupId: string | null = null;
    if (ex.supersetGroupId) {
      let mapped = supersetMap.get(ex.supersetGroupId);
      if (!mapped) {
        mapped = crypto.randomUUID();
        supersetMap.set(ex.supersetGroupId, mapped);
      }
      supersetGroupId = mapped;
    }

    return {
      ...ex,
      id: crypto.randomUUID(),
      sortOrder: idx,
      supersetGroupId,
      targetSets: ex.targetSets.map((set) => ({
        ...set,
        id: crypto.randomUUID(),
      })),
    };
  });

  return createRoutine(userId, {
    folderId: existing.folderId,
    name: `${existing.name} (Copy)`,
    notes: existing.notes,
    exercises: clonedExercises,
  });
}

export async function moveRoutineToFolder(
  userId: string,
  routineId: string,
  targetFolderId: string | null,
): Promise<Routine> {
  const existing = await workoutsDb.routines.get(routineId);
  if (!existing || existing.userId !== userId || existing.deletedAt !== null) {
    throw new Error('Routine not found');
  }

  if (existing.folderId === targetFolderId) {
    return existing;
  }

  return updateRoutine(userId, routineId, {
    folderId: targetFolderId,
    name: existing.name,
    notes: existing.notes,
    exercises: existing.exercises,
  });
}

export async function reorderRoutine(
  userId: string,
  routineId: string,
  direction: 'up' | 'down',
): Promise<void> {
  const existing = await workoutsDb.routines.get(routineId);
  if (!existing || existing.userId !== userId || existing.deletedAt !== null) {
    return;
  }

  const siblings = (
    await workoutsDb.routines
      .filter(
        (r) =>
          r.userId === userId &&
          r.folderId === existing.folderId &&
          r.deletedAt === null,
      )
      .toArray()
  ).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

  const index = siblings.findIndex((r) => r.id === routineId);
  if (index === -1) return;

  const swapIndex = direction === 'up' ? index - 1 : index + 1;
  if (swapIndex < 0 || swapIndex >= siblings.length) return;

  const reordered = [...siblings];
  const [moved] = reordered.splice(index, 1);
  if (!moved) return;
  reordered.splice(swapIndex, 0, moved);

  await workoutsDb.transaction('rw', workoutsDb.routines, workoutsDb.outbox, async () => {
    for (let i = 0; i < reordered.length; i += 1) {
      const routine = reordered[i]!;
      if (routine.sortOrder === i) continue;

      const now = nextTimestamp(routine.updatedAt);
      const updated: Routine = {
        ...routine,
        sortOrder: i,
        updatedAt: now,
      };
      await workoutsDb.routines.put(updated);
      await workoutsDb.outbox.put({
        id: crypto.randomUUID(),
        entityType: 'routine',
        entityId: updated.id,
        operation: 'upsert',
        payload: {
          folderId: updated.folderId,
          name: updated.name,
          notes: updated.notes,
          sortOrder: updated.sortOrder,
          exercises: updated.exercises,
        },
        clientUpdatedAt: now,
        createdAt: now,
      });
    }
  });

  syncEngine.scheduleSync();
}

export async function deleteRoutine(userId: string, routineId: string): Promise<void> {
  const existing = await workoutsDb.routines.get(routineId);
  if (!existing || existing.userId !== userId || existing.deletedAt !== null) {
    return;
  }

  const now = nextTimestamp(existing.updatedAt);
  const tombstoned: Routine = {
    ...existing,
    updatedAt: now,
    deletedAt: now,
  };

  await workoutsDb.transaction('rw', workoutsDb.routines, workoutsDb.outbox, async () => {
    await workoutsDb.routines.put(tombstoned);
    await workoutsDb.outbox.put({
      id: crypto.randomUUID(),
      entityType: 'routine',
      entityId: routineId,
      operation: 'delete',
      clientUpdatedAt: now,
      createdAt: now,
    });
  });

  syncEngine.scheduleSync();
}
