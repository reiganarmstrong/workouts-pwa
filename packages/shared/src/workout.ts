import { z } from 'zod';
import { weightUnitSchema } from './exercise.js';
import { setTypeSchema } from './routine.js';

export const workoutSetSchema = z.object({
  id: z.string().uuid(),
  setType: setTypeSchema.default('normal'),
  weight: z.number().nonnegative().max(10000).nullable().default(null),
  reps: z.number().int().nonnegative().max(10000).nullable().default(null),
  durationSeconds: z.number().int().nonnegative().max(86400).nullable().default(null),
  distance: z.number().nonnegative().max(1000000).nullable().default(null),
  rpe: z.number().min(1).max(10).nullable().default(null),
  isCompleted: z.boolean().default(false),
  completedAt: z.string().datetime().nullable().default(null),
});
export type WorkoutSet = z.infer<typeof workoutSetSchema>;

export const workoutExerciseSchema = z.object({
  id: z.string().uuid(),
  exerciseId: z.string().uuid(),
  sortOrder: z.number().int().min(0),
  restTimerSeconds: z.number().int().min(0).max(3600).nullable().default(null),
  unitOverride: weightUnitSchema.nullable().default(null),
  supersetGroupId: z.string().uuid().nullable().default(null),
  notes: z.string().max(1000).nullable().default(null),
  sets: z.array(workoutSetSchema).max(100).default([]),
});
export type WorkoutExercise = z.infer<typeof workoutExerciseSchema>;

export const workoutSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  routineId: z.string().uuid().nullable(),
  name: z.string().trim().min(1).max(120),
  notes: z.string().max(2000).nullable(),
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime(),
  durationSeconds: z.number().int().min(0).max(604800),
  exercises: z.array(workoutExerciseSchema).max(100),
  updatedAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable(),
});
export type Workout = z.infer<typeof workoutSchema>;

export const workoutUpsertPayloadSchema = z.object({
  routineId: z.string().uuid().nullable().default(null),
  name: z.string().trim().min(1, 'Workout name is required').max(120),
  notes: z.string().max(2000).nullable().default(null),
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime(),
  durationSeconds: z.number().int().min(0).max(604800),
  exercises: z.array(workoutExerciseSchema).max(100).default([]),
});
export type WorkoutUpsertPayload = z.infer<typeof workoutUpsertPayloadSchema>;

export const workoutsListResponseSchema = z.object({
  workouts: z.array(workoutSchema),
});
export type WorkoutsListResponse = z.infer<typeof workoutsListResponseSchema>;

/**
 * Extensible rest timer slot persisted on ActiveWorkoutDraft for Ticket 07.
 */
export const activeWorkoutRestTimerSchema = z.object({
  timerId: z.string().min(1).max(128).optional(),
  endsAt: z.string().datetime(),
  totalSeconds: z.number().int().positive(),
  exerciseId: z.string().uuid().nullable().default(null),
  exerciseName: z.string().max(120).nullable().default(null),
});
export type ActiveWorkoutRestTimer = z.infer<typeof activeWorkoutRestTimerSchema>;

/**
 * Client-only IndexedDB draft persisted on every tap/keystroke so killing
 * or reloading the iOS PWA mid-workout restores the exact session.
 */
export const activeWorkoutDraftSchema = z.object({
  id: z.literal('active'),
  userId: z.string().uuid(),
  routineId: z.string().uuid().nullable().default(null),
  name: z.string().max(120),
  notes: z.string().max(2000).nullable().default(null),
  startedAt: z.string().datetime(),
  exercises: z.array(workoutExerciseSchema).max(100).default([]),
  updatedAt: z.string().datetime(),
  restTimer: activeWorkoutRestTimerSchema.nullable().default(null),
});
export type ActiveWorkoutDraft = z.infer<typeof activeWorkoutDraftSchema>;
