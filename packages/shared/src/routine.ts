import { z } from 'zod';
import { weightUnitSchema } from './exercise.js';

export const SET_TYPES = ['warmup', 'normal', 'failure', 'drop'] as const;
export const setTypeSchema = z.enum(SET_TYPES);
export type SetType = z.infer<typeof setTypeSchema>;

export const SET_TYPE_LABELS: Record<SetType, string> = {
  warmup: 'Warm-up',
  normal: 'Normal',
  failure: 'Failure',
  drop: 'Drop set',
};

export const SET_TYPE_SHORT_LABELS: Record<SetType, string> = {
  warmup: 'W',
  normal: 'N',
  failure: 'F',
  drop: 'D',
};

export const routineTargetSetSchema = z.object({
  id: z.string().uuid(),
  setType: setTypeSchema.default('normal'),
  targetWeight: z.number().nonnegative().max(10000).nullable().default(null),
  targetReps: z.number().int().nonnegative().max(10000).nullable().default(null),
  targetDurationSeconds: z.number().int().nonnegative().max(86400).nullable().default(null),
  targetDistance: z.number().nonnegative().max(1000000).nullable().default(null),
  targetRpe: z.number().min(1).max(10).nullable().default(null),
});
export type RoutineTargetSet = z.infer<typeof routineTargetSetSchema>;

export const routineExerciseSchema = z.object({
  id: z.string().uuid(),
  exerciseId: z.string().uuid(),
  sortOrder: z.number().int().min(0),
  restTimerSeconds: z.number().int().min(0).max(3600).nullable().default(null),
  unitOverride: weightUnitSchema.nullable().default(null),
  supersetGroupId: z.string().uuid().nullable().default(null),
  notes: z.string().max(1000).nullable().default(null),
  targetSets: z.array(routineTargetSetSchema).max(50).default([]),
});
export type RoutineExercise = z.infer<typeof routineExerciseSchema>;

export const routineFolderSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  name: z.string().trim().min(1).max(120),
  sortOrder: z.number().int().min(0),
  isCollapsed: z.boolean(),
  updatedAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable(),
});
export type RoutineFolder = z.infer<typeof routineFolderSchema>;

export const routineFolderUpsertPayloadSchema = z.object({
  name: z.string().trim().min(1, 'Folder name is required').max(120),
  sortOrder: z.number().int().min(0).default(0),
  isCollapsed: z.boolean().default(false),
});
export type RoutineFolderUpsertPayload = z.infer<typeof routineFolderUpsertPayloadSchema>;

export const routineSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  folderId: z.string().uuid().nullable(),
  name: z.string().trim().min(1).max(120),
  notes: z.string().max(2000).nullable(),
  sortOrder: z.number().int().min(0),
  exercises: z.array(routineExerciseSchema).max(100),
  updatedAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable(),
});
export type Routine = z.infer<typeof routineSchema>;

export const routineUpsertPayloadSchema = z.object({
  folderId: z.string().uuid().nullable().default(null),
  name: z.string().trim().min(1, 'Routine name is required').max(120),
  notes: z.string().max(2000).nullable().default(null),
  sortOrder: z.number().int().min(0).default(0),
  exercises: z.array(routineExerciseSchema).max(100).default([]),
});
export type RoutineUpsertPayload = z.infer<typeof routineUpsertPayloadSchema>;

export const routinesListResponseSchema = z.object({
  folders: z.array(routineFolderSchema),
  routines: z.array(routineSchema),
});
export type RoutinesListResponse = z.infer<typeof routinesListResponseSchema>;
