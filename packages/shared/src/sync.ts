import { z } from 'zod';
import { exerciseSchema } from './exercise.js';
import { routineFolderSchema, routineSchema } from './routine.js';
import { workoutSchema } from './workout.js';
import { userPreferencesSchema } from './preferences.js';

/**
 * Extensible list of synced entity types.
 * Tickets 05-09 can append 'folder', 'routine', 'workout', 'preference', etc.
 * and register matching handlers on the server and Dexie tables on the client.
 */
export const SYNC_ENTITY_TYPES = [
  'exercise',
  'routine_folder',
  'routine',
  'workout',
  'user_preferences',
] as const;
export const syncEntityTypeSchema = z.enum(SYNC_ENTITY_TYPES);
export type SyncEntityType = z.infer<typeof syncEntityTypeSchema>;

export const syncOperationSchema = z.enum(['upsert', 'delete']);
export type SyncOperation = z.infer<typeof syncOperationSchema>;

export const syncMutationSchema = z.object({
  id: z.string().uuid().optional(),
  entityType: syncEntityTypeSchema,
  entityId: z.string().uuid(),
  operation: syncOperationSchema,
  payload: z.unknown().optional(),
  clientUpdatedAt: z.string().datetime(),
});
export type SyncMutation = z.infer<typeof syncMutationSchema>;

export const syncPushRequestSchema = z.object({
  lastSyncedAt: z.string().datetime().nullable().default(null),
  mutations: z.array(syncMutationSchema).max(500).default([]),
});
export type SyncPushRequest = z.infer<typeof syncPushRequestSchema>;

export const syncMutationStatusSchema = z.enum(['applied', 'stale_ignored', 'rejected']);
export type SyncMutationStatus = z.infer<typeof syncMutationStatusSchema>;

export const syncMutationResultSchema = z.object({
  mutationId: z.string().uuid().optional(),
  entityType: syncEntityTypeSchema,
  entityId: z.string().uuid(),
  status: syncMutationStatusSchema,
  reason: z.string().optional(),
});
export type SyncMutationResult = z.infer<typeof syncMutationResultSchema>;

export const syncChangesSchema = z.object({
  exercises: z.array(exerciseSchema),
  routineFolders: z.array(routineFolderSchema),
  routines: z.array(routineSchema),
  workouts: z.array(workoutSchema),
  userPreferences: z.array(userPreferencesSchema),
});
export type SyncChanges = z.infer<typeof syncChangesSchema>;

export const syncPullResponseSchema = z.object({
  serverTime: z.string().datetime(),
  results: z.array(syncMutationResultSchema),
  changes: syncChangesSchema,
});
export type SyncPullResponse = z.infer<typeof syncPullResponseSchema>;
