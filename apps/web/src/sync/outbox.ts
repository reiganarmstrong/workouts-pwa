import type {
  Exercise,
  ExerciseUpsertPayload,
  Routine,
  RoutineFolder,
  RoutineFolderUpsertPayload,
  RoutineUpsertPayload,
  SyncEntityType,
  UserPreferences,
  UserPreferencesUpsertPayload,
  Workout,
  WorkoutUpsertPayload,
} from '@workouts/shared';
import type { Table } from 'dexie';
import { workoutsDb } from '@/db/workouts-db';
import { syncEngine } from './sync-engine';

interface SyncedEntities {
  exercise: Exercise;
  routine_folder: RoutineFolder;
  routine: Routine;
  workout: Workout;
  user_preferences: UserPreferences;
}

type EntityRecord<K extends SyncEntityType> = SyncedEntities[K];

interface EntityConfig<K extends SyncEntityType> {
  table: Table<EntityRecord<K>, string>;
  payload: (record: EntityRecord<K>) => unknown;
}

const ENTITIES: { [K in SyncEntityType]: EntityConfig<K> } = {
  exercise: {
    table: workoutsDb.exercises,
    payload: (e): ExerciseUpsertPayload => ({
      name: e.name,
      muscleGroup: e.muscleGroup,
      equipment: e.equipment,
      trackingType: e.trackingType,
      unitOverride: e.unitOverride,
      notes: e.notes,
    }),
  },
  routine_folder: {
    table: workoutsDb.routineFolders,
    payload: (f): RoutineFolderUpsertPayload => ({
      name: f.name,
      sortOrder: f.sortOrder,
      isCollapsed: f.isCollapsed,
    }),
  },
  routine: {
    table: workoutsDb.routines,
    payload: (r): RoutineUpsertPayload => ({
      folderId: r.folderId,
      name: r.name,
      notes: r.notes,
      sortOrder: r.sortOrder,
      exercises: r.exercises,
    }),
  },
  workout: {
    table: workoutsDb.workouts,
    payload: (w): WorkoutUpsertPayload => ({
      routineId: w.routineId,
      name: w.name,
      notes: w.notes,
      startedAt: w.startedAt,
      completedAt: w.completedAt,
      durationSeconds: w.durationSeconds,
      exercises: w.exercises,
    }),
  },
  user_preferences: {
    table: workoutsDb.userPreferences,
    payload: (p): UserPreferencesUpsertPayload => ({
      defaultUnit: p.defaultUnit,
      defaultRestTimerSeconds: p.defaultRestTimerSeconds,
      barWeightLb: p.barWeightLb,
      barWeightKg: p.barWeightKg,
      platesLb: p.platesLb,
      platesKg: p.platesKg,
    }),
  },
};

/**
 * Wall-clock ISO time, forced strictly after `previousIso` so that two writes in the same
 * millisecond never tie (the server treats a tied upsert as stale).
 */
export function nextTimestamp(previousIso?: string): string {
  const nowMs = Date.now();
  const prevMs = previousIso ? Date.parse(previousIso) : 0;
  return new Date(Math.max(nowMs, Number.isFinite(prevMs) ? prevMs + 1 : 0)).toISOString();
}

/**
 * The `updatedAt` a staged write gets: strictly after the stored row's. A proposed stamp
 * (a record's own `updatedAt`) is kept as-is when it is already after the stored row, so a
 * caller can align it with another field; otherwise a fresh `nextTimestamp` is used.
 */
async function stamp<K extends SyncEntityType>(
  entityType: K,
  id: string,
  proposedIso: string | undefined,
): Promise<string> {
  const stored = await ENTITIES[entityType].table.get(id);
  const storedMs = stored ? Date.parse(stored.updatedAt) : Number.NEGATIVE_INFINITY;
  const proposedMs = proposedIso ? Date.parse(proposedIso) : Number.NaN;
  if (Number.isFinite(proposedMs) && proposedMs > storedMs) {
    return new Date(proposedMs).toISOString();
  }
  return nextTimestamp(stored?.updatedAt);
}

/**
 * Writes `record` locally with a monotonic `updatedAt` (see `stamp`) and enqueues its upsert.
 * Must run inside `commitLocalWrite` covering the entity's table. Returns the stored record.
 */
export async function stageUpsert<K extends SyncEntityType>(
  entityType: K,
  record: Omit<EntityRecord<K>, 'updatedAt'> & { updatedAt?: string },
): Promise<EntityRecord<K>> {
  const config = ENTITIES[entityType] as EntityConfig<K>;
  const updatedAt = await stamp(entityType, record.id, record.updatedAt);
  const stored = { ...record, updatedAt } as EntityRecord<K>;

  await config.table.put(stored);
  await workoutsDb.outbox.put({
    id: crypto.randomUUID(),
    entityType,
    entityId: stored.id,
    operation: 'upsert',
    payload: config.payload(stored),
    clientUpdatedAt: updatedAt,
    createdAt: updatedAt,
  });
  return stored;
}

/**
 * Tombstones `record` locally (updatedAt = deletedAt = fresh monotonic stamp) and enqueues
 * its delete. Must run inside `commitLocalWrite` covering the entity's table.
 */
export async function stageDelete<K extends SyncEntityType>(
  entityType: K,
  record: EntityRecord<K>,
): Promise<EntityRecord<K>> {
  const config = ENTITIES[entityType] as EntityConfig<K>;
  const now = await stamp(entityType, record.id, record.updatedAt);
  const tombstone = { ...record, updatedAt: now, deletedAt: now } as EntityRecord<K>;

  await config.table.put(tombstone);
  await workoutsDb.outbox.put({
    id: crypto.randomUUID(),
    entityType,
    entityId: tombstone.id,
    operation: 'delete',
    clientUpdatedAt: now,
    createdAt: now,
  });
  return tombstone;
}

/**
 * Runs `stage` in one Dexie transaction over `tables` plus the outbox, then schedules a sync.
 * Nothing is enqueued or scheduled if `stage` throws.
 */
export async function commitLocalWrite<T>(
  tables: Table[],
  stage: () => Promise<T>,
): Promise<T> {
  const result = await workoutsDb.transaction('rw', [...tables, workoutsDb.outbox], stage);
  syncEngine.scheduleSync();
  return result;
}
