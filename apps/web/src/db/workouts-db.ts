import type {
  ActiveWorkoutDraft,
  Exercise,
  Routine,
  RoutineFolder,
  SyncEntityType,
  SyncOperation,
  UserPreferences,
  Workout,
} from '@workouts/shared';
import Dexie, { type Table } from 'dexie';

export interface OutboxMutation {
  id: string;
  entityType: SyncEntityType;
  entityId: string;
  operation: SyncOperation;
  payload?: unknown;
  clientUpdatedAt: string;
  createdAt: string;
}

export interface SyncMetaRecord {
  key: 'userId' | 'lastSyncedAt';
  value: string | null;
}

export class WorkoutsDatabase extends Dexie {
  exercises!: Table<Exercise, string>;
  routineFolders!: Table<RoutineFolder, string>;
  routines!: Table<Routine, string>;
  workouts!: Table<Workout, string>;
  userPreferences!: Table<UserPreferences, string>;
  activeWorkout!: Table<ActiveWorkoutDraft, string>;
  outbox!: Table<OutboxMutation, string>;
  syncMeta!: Table<SyncMetaRecord, string>;

  constructor() {
    super('workoutsDb');

    this.version(1).stores({
      exercises: 'id, userId, name, muscleGroup, equipment, trackingType, isBuiltIn, updatedAt, deletedAt',
      outbox: 'id, entityType, entityId, clientUpdatedAt, createdAt',
      syncMeta: 'key',
    });

    this.version(2).stores({
      exercises: 'id, userId, name, muscleGroup, equipment, trackingType, isBuiltIn, updatedAt, deletedAt',
      routineFolders: 'id, userId, sortOrder, updatedAt, deletedAt',
      routines: 'id, userId, folderId, sortOrder, updatedAt, deletedAt',
      outbox: 'id, entityType, entityId, clientUpdatedAt, createdAt',
      syncMeta: 'key',
    });

    this.version(3).stores({
      exercises: 'id, userId, name, muscleGroup, equipment, trackingType, isBuiltIn, updatedAt, deletedAt',
      routineFolders: 'id, userId, sortOrder, updatedAt, deletedAt',
      routines: 'id, userId, folderId, sortOrder, updatedAt, deletedAt',
      workouts: 'id, userId, routineId, startedAt, completedAt, updatedAt, deletedAt',
      activeWorkout: 'id',
      outbox: 'id, entityType, entityId, clientUpdatedAt, createdAt',
      syncMeta: 'key',
    });

    this.version(4).stores({
      exercises: 'id, userId, name, muscleGroup, equipment, trackingType, isBuiltIn, updatedAt, deletedAt',
      routineFolders: 'id, userId, sortOrder, updatedAt, deletedAt',
      routines: 'id, userId, folderId, sortOrder, updatedAt, deletedAt',
      workouts: 'id, userId, routineId, startedAt, completedAt, updatedAt, deletedAt',
      userPreferences: 'id, userId, updatedAt',
      activeWorkout: 'id',
      outbox: 'id, entityType, entityId, clientUpdatedAt, createdAt',
      syncMeta: 'key',
    });
  }
}

export const workoutsDb = new WorkoutsDatabase();

export async function getSyncMeta(key: SyncMetaRecord['key']): Promise<string | null> {
  const row = await workoutsDb.syncMeta.get(key);
  return row?.value ?? null;
}

export async function setSyncMeta(key: SyncMetaRecord['key'], value: string | null): Promise<void> {
  await workoutsDb.syncMeta.put({ key, value });
}

export async function clearLocalDatabase(): Promise<void> {
  await workoutsDb.transaction(
    'rw',
    [
      workoutsDb.exercises,
      workoutsDb.routineFolders,
      workoutsDb.routines,
      workoutsDb.workouts,
      workoutsDb.userPreferences,
      workoutsDb.activeWorkout,
      workoutsDb.outbox,
      workoutsDb.syncMeta,
    ],
    async () => {
      await workoutsDb.exercises.clear();
      await workoutsDb.routineFolders.clear();
      await workoutsDb.routines.clear();
      await workoutsDb.workouts.clear();
      await workoutsDb.userPreferences.clear();
      await workoutsDb.activeWorkout.clear();
      await workoutsDb.outbox.clear();
      await workoutsDb.syncMeta.clear();
    },
  );
}

/**
 * Ensures the local IndexedDB belongs to `userId`.
 * If a different user was previously stored on this browser, wipes local tables
 * to enforce strict per-user isolation.
 */
export async function ensureDbUser(userId: string): Promise<boolean> {
  const storedUserId = await getSyncMeta('userId');
  if (storedUserId && storedUserId !== userId) {
    await clearLocalDatabase();
    await setSyncMeta('userId', userId);
    return true;
  }
  if (!storedUserId) {
    await setSyncMeta('userId', userId);
  }
  return false;
}
