import type {
  Routine,
  RoutineExercise,
  RoutineFolder,
  RoutineUpsertPayload,
} from '@workouts/shared';
import { workoutsDb } from '@/db/workouts-db';
import { commitLocalWrite, stageDelete, stageUpsert } from './outbox';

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

  return commitLocalWrite([workoutsDb.routineFolders], () =>
    stageUpsert('routine_folder', {
      id: crypto.randomUUID(),
      userId,
      name: trimmed,
      sortOrder: nextSortOrder,
      isCollapsed: false,
      deletedAt: null,
    }),
  );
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

  return commitLocalWrite([workoutsDb.routineFolders], () =>
    stageUpsert('routine_folder', { ...existing, name: trimmed }),
  );
}

export async function toggleRoutineFolderCollapsed(
  userId: string,
  folderId: string,
): Promise<RoutineFolder> {
  const existing = await workoutsDb.routineFolders.get(folderId);
  if (!existing || existing.userId !== userId || existing.deletedAt !== null) {
    throw new Error('Folder not found');
  }

  return commitLocalWrite([workoutsDb.routineFolders], () =>
    stageUpsert('routine_folder', { ...existing, isCollapsed: !existing.isCollapsed }),
  );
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

  await commitLocalWrite([workoutsDb.routineFolders], async () => {
    for (let i = 0; i < reordered.length; i += 1) {
      const folder = reordered[i]!;
      if (folder.sortOrder === i) continue;
      await stageUpsert('routine_folder', { ...folder, sortOrder: i });
    }
  });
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

  await commitLocalWrite([workoutsDb.routineFolders, workoutsDb.routines], async () => {
    for (const routine of affectedRoutines) {
      await stageUpsert('routine', { ...routine, folderId: null, sortOrder: nextTopLevelSort });
      nextTopLevelSort += 1;
    }
    await stageDelete('routine_folder', existing);
  });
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

  const exercises = normalizeExercises(input.exercises ?? []);

  return commitLocalWrite([workoutsDb.routines], () =>
    stageUpsert('routine', {
      id: crypto.randomUUID(),
      userId,
      folderId,
      name: trimmed,
      notes: input.notes?.trim() ? input.notes.trim() : null,
      sortOrder,
      exercises,
      deletedAt: null,
    }),
  );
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

  const exercises = normalizeExercises(input.exercises ?? []);

  return commitLocalWrite([workoutsDb.routines], () =>
    stageUpsert('routine', {
      ...existing,
      folderId,
      name: trimmed,
      notes: input.notes?.trim() ? input.notes.trim() : null,
      sortOrder,
      exercises,
    }),
  );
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

  await commitLocalWrite([workoutsDb.routines], async () => {
    for (let i = 0; i < reordered.length; i += 1) {
      const routine = reordered[i]!;
      if (routine.sortOrder === i) continue;
      await stageUpsert('routine', { ...routine, sortOrder: i });
    }
  });
}

export async function deleteRoutine(userId: string, routineId: string): Promise<void> {
  const existing = await workoutsDb.routines.get(routineId);
  if (!existing || existing.userId !== userId || existing.deletedAt !== null) {
    return;
  }

  await commitLocalWrite([workoutsDb.routines], () => stageDelete('routine', existing));
}
