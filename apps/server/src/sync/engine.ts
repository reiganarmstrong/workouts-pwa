import type {
  SyncChanges,
  SyncEntityType,
  SyncMutation,
  SyncMutationResult,
  SyncPullResponse,
  SyncPushRequest,
} from '@workouts/shared';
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

export async function processSyncRequest(
  db: Database,
  userId: string,
  request: SyncPushRequest,
  serverNow: Date,
): Promise<SyncPullResponse> {
  const since = request.lastSyncedAt ? new Date(request.lastSyncedAt) : null;

  return db.transaction(async (tx) => {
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

    return {
      serverTime: serverNow.toISOString(),
      results,
      changes,
    };
  });
}
