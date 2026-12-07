import { z } from 'zod';

export const EXERCISE_TRACKING_TYPES = [
  'weight_reps',
  'bodyweight',
  'assisted_bodyweight',
  'duration',
  'distance_duration',
] as const;

export const exerciseTrackingTypeSchema = z.enum(EXERCISE_TRACKING_TYPES);
export type ExerciseTrackingType = z.infer<typeof exerciseTrackingTypeSchema>;

export const TRACKING_TYPE_LABELS: Record<ExerciseTrackingType, string> = {
  weight_reps: 'Weight & Reps',
  bodyweight: 'Bodyweight',
  assisted_bodyweight: 'Assisted Bodyweight',
  duration: 'Duration',
  distance_duration: 'Distance & Duration',
};

export const WEIGHT_UNITS = ['lb', 'kg'] as const;
export const weightUnitSchema = z.enum(WEIGHT_UNITS);
export type WeightUnit = z.infer<typeof weightUnitSchema>;

export const MUSCLE_GROUPS = [
  'chest',
  'back',
  'shoulders',
  'biceps',
  'triceps',
  'forearms',
  'core',
  'quadriceps',
  'hamstrings',
  'glutes',
  'calves',
  'full_body',
  'cardio',
  'olympic',
  'other',
] as const;

export const muscleGroupSchema = z.enum(MUSCLE_GROUPS);
export type MuscleGroup = z.infer<typeof muscleGroupSchema>;

export const MUSCLE_GROUP_LABELS: Record<MuscleGroup, string> = {
  chest: 'Chest',
  back: 'Back',
  shoulders: 'Shoulders',
  biceps: 'Biceps',
  triceps: 'Triceps',
  forearms: 'Forearms',
  core: 'Core',
  quadriceps: 'Quadriceps',
  hamstrings: 'Hamstrings',
  glutes: 'Glutes',
  calves: 'Calves',
  full_body: 'Full Body',
  cardio: 'Cardio',
  olympic: 'Olympic',
  other: 'Other',
};

export const EQUIPMENT_CATEGORIES = [
  'barbell',
  'dumbbell',
  'machine',
  'cable',
  'bodyweight',
  'kettlebell',
  'band',
  'ez_bar',
  'smith_machine',
  'trap_bar',
  'cardio',
  'other',
] as const;

export const equipmentCategorySchema = z.enum(EQUIPMENT_CATEGORIES);
export type EquipmentCategory = z.infer<typeof equipmentCategorySchema>;

export const EQUIPMENT_LABELS: Record<EquipmentCategory, string> = {
  barbell: 'Barbell',
  dumbbell: 'Dumbbell',
  machine: 'Machine',
  cable: 'Cable',
  bodyweight: 'Bodyweight',
  kettlebell: 'Kettlebell',
  band: 'Band',
  ez_bar: 'EZ Bar',
  smith_machine: 'Smith Machine',
  trap_bar: 'Trap Bar',
  cardio: 'Cardio',
  other: 'Other',
};

export const exerciseSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid().nullable(),
  name: z.string().trim().min(1).max(120),
  muscleGroup: muscleGroupSchema,
  equipment: equipmentCategorySchema,
  trackingType: exerciseTrackingTypeSchema,
  unitOverride: weightUnitSchema.nullable(),
  notes: z.string().max(1000).nullable(),
  isBuiltIn: z.boolean(),
  updatedAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable(),
});
export type Exercise = z.infer<typeof exerciseSchema>;

export const exerciseUpsertPayloadSchema = z.object({
  name: z.string().trim().min(1, 'Exercise name is required').max(120),
  muscleGroup: muscleGroupSchema,
  equipment: equipmentCategorySchema,
  trackingType: exerciseTrackingTypeSchema,
  unitOverride: weightUnitSchema.nullable().default(null),
  notes: z.string().max(1000).nullable().default(null),
});
export type ExerciseUpsertPayload = z.infer<typeof exerciseUpsertPayloadSchema>;

export const exercisesListResponseSchema = z.object({
  exercises: z.array(exerciseSchema),
});
export type ExercisesListResponse = z.infer<typeof exercisesListResponseSchema>;
