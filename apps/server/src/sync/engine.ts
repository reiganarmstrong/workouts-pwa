import type {
  SyncChanges,
  SyncEntityType,
  SyncMutation,
  SyncMutationResult,
  SyncPullResponse,
  SyncPushRequest,
} from '@workouts/shared';
import { sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import {
  applyExerciseMutation,
  pullExerciseChanges,
  type DbOrTx,
} from './exercises-handler.js';
import {
  applyRoutineFolderMutation,
  applyRoutineMutation,
  pullRoutineChanges,
  pullRoutineFolderChanges,
} from './routines-handler.js';
import { applyWorkoutMutation, pullWorkoutChanges } from './workouts-handler.js';
import {
  applyUserPreferencesMutation,
  pullUserPreferencesChanges,
} from './preferences-handler.js';

export interface SyncEntityHandler {
  entityType: SyncEntityType;
  applyMutation: (
    tx: DbOrTx,
    userId: string,
    mutation: SyncMutation,
    serverNow: Date,
  ) => Promise<SyncMutationResult>;
}

/**
 * Registry of sync entity handlers.
 * Tickets 05-09 can register additional entity types here (folders, routines, workouts, etc.)
 * without modifying the transaction/cursor orchestration loop.
 */
const ENTITY_HANDLERS: Record<SyncEntityType, SyncEntityHandler> = {
  exercise: {
    entityType: 'exercise',
    applyMutation: applyExerciseMutation,
  },
  routine_folder: {
    entityType: 'routine_folder',
    applyMutation: applyRoutineFolderMutation,
  },
  routine: {
    entityType: 'routine',
    applyMutation: applyRoutineMutation,
  },
  workout: {
    entityType: 'workout',
    applyMutation: applyWorkoutMutation,
  },
  user_preferences: {
    entityType: 'user_preferences',
    applyMutation: applyUserPreferencesMutation,
  },
};

/** Advisory-lock namespace for per-user sync writes (first key of the two-int form). */
const USER_SYNC_LOCK_NAMESPACE = 48291042;

/**
 * Serializes every transaction that stamps `syncedAt` for a user's rows (sync, CSV import).
 * Held until the caller's transaction ends. Read the server clock only after acquiring it:
 * then no transaction can commit a `syncedAt` earlier than a cursor already handed out.
 */
export async function lockUserSync(tx: DbOrTx, userId: string): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(${USER_SYNC_LOCK_NAMESPACE}, hashtext(${userId}))`,
  );
}

/**
 * Keeps the user's sync lock until the clock has moved past `serverNow`, so the next holder
 * can never read the same millisecond and stamp rows equal to the cursor this one returns.
 */
async function waitForClockToPass(serverNow: Date, getNow: () => Date): Promise<void> {
  if (getNow().getTime() <= serverNow.getTime()) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

export async function processSyncRequest(
  db: Database,
  userId: string,
  request: SyncPushRequest,
  getNow: () => Date,
): Promise<SyncPullResponse> {
  const since = request.lastSyncedAt ? new Date(request.lastSyncedAt) : null;

  return db.transaction(async (tx) => {
    await lockUserSync(tx, userId);
    const serverNow = getNow();
    const results: SyncMutationResult[] = [];

    for (const mutation of request.mutations) {
      const handler = ENTITY_HANDLERS[mutation.entityType];
      const result = await handler.applyMutation(tx, userId, mutation, serverNow);
      results.push(result);
    }

    const changes: SyncChanges = {
      exercises: await pullExerciseChanges(tx, userId, since),
      routineFolders: await pullRoutineFolderChanges(tx, userId, since),
      routines: await pullRoutineChanges(tx, userId, since),
      workouts: await pullWorkoutChanges(tx, userId, since),
      userPreferences: await pullUserPreferencesChanges(tx, userId, since),
    };

    await waitForClockToPass(serverNow, getNow);

    return {
      serverTime: serverNow.toISOString(),
      results,
      changes,
    };
  });
}
