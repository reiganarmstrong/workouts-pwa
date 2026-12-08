import { createHash } from 'node:crypto';
import type {
  EquipmentCategory,
  ExerciseTrackingType,
  MuscleGroup,
} from '@workouts/shared';
import type { Database } from './client.js';
import { exercises } from './schema.js';

export interface BuiltInExerciseSeed {
  slug: string;
  name: string;
  muscleGroup: MuscleGroup;
  equipment: EquipmentCategory;
  trackingType: ExerciseTrackingType;
  notes?: string;
}

/**
 * Generates a deterministic RFC-4122-formatted UUID from a built-in exercise slug.
 */
export function deterministicExerciseId(slug: string): string {
  const hash = createHash('sha256').update(`workouts:builtin-exercise:${slug}`).digest();
  // Set version 5 (0x50) and variant RFC 4122 (0x80)
  hash[6] = ((hash[6] ?? 0) & 0x0f) | 0x50;
  hash[8] = ((hash[8] ?? 0) & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

type SeedTuple = [
  slug: string,
  name: string,
  muscleGroup: MuscleGroup,
  equipment: EquipmentCategory,
  trackingType: ExerciseTrackingType,
];

const RAW_EXERCISES: SeedTuple[] = [
  // Chest (20)
  ['bench-press-barbell', 'Bench Press (Barbell)', 'chest', 'barbell', 'weight_reps'],
  ['incline-bench-press-barbell', 'Incline Bench Press (Barbell)', 'chest', 'barbell', 'weight_reps'],
  ['decline-bench-press-barbell', 'Decline Bench Press (Barbell)', 'chest', 'barbell', 'weight_reps'],
  ['bench-press-dumbbell', 'Bench Press (Dumbbell)', 'chest', 'dumbbell', 'weight_reps'],
  ['incline-bench-press-dumbbell', 'Incline Bench Press (Dumbbell)', 'chest', 'dumbbell', 'weight_reps'],
  ['decline-bench-press-dumbbell', 'Decline Bench Press (Dumbbell)', 'chest', 'dumbbell', 'weight_reps'],
  ['chest-fly-dumbbell', 'Chest Fly (Dumbbell)', 'chest', 'dumbbell', 'weight_reps'],
  ['incline-chest-fly-dumbbell', 'Incline Chest Fly (Dumbbell)', 'chest', 'dumbbell', 'weight_reps'],
  ['chest-fly-cable', 'Cable Crossover', 'chest', 'cable', 'weight_reps'],
  ['low-to-high-cable-fly', 'Low to High Cable Fly', 'chest', 'cable', 'weight_reps'],
  ['pec-deck-machine', 'Pec Deck (Machine)', 'chest', 'machine', 'weight_reps'],
  ['chest-press-machine', 'Chest Press (Machine)', 'chest', 'machine', 'weight_reps'],
  ['incline-chest-press-machine', 'Incline Chest Press (Machine)', 'chest', 'machine', 'weight_reps'],
  ['bench-press-smith-machine', 'Bench Press (Smith Machine)', 'chest', 'smith_machine', 'weight_reps'],
  ['incline-bench-press-smith', 'Incline Bench Press (Smith Machine)', 'chest', 'smith_machine', 'weight_reps'],
  ['push-up', 'Push Up', 'chest', 'bodyweight', 'bodyweight'],
  ['diamond-push-up', 'Diamond Push Up', 'chest', 'bodyweight', 'bodyweight'],
  ['chest-dip', 'Chest Dip', 'chest', 'bodyweight', 'bodyweight'],
  ['chest-dip-assisted', 'Chest Dip (Assisted)', 'chest', 'machine', 'assisted_bodyweight'],
  ['dumbbell-pullover', 'Pullover (Dumbbell)', 'chest', 'dumbbell', 'weight_reps'],

  // Back (22)
  ['deadlift-barbell', 'Deadlift (Barbell)', 'back', 'barbell', 'weight_reps'],
  ['sumo-deadlift-barbell', 'Sumo Deadlift (Barbell)', 'back', 'barbell', 'weight_reps'],
  ['rack-pull-barbell', 'Rack Pull (Barbell)', 'back', 'barbell', 'weight_reps'],
  ['trap-bar-deadlift', 'Deadlift (Trap Bar)', 'back', 'trap_bar', 'weight_reps'],
  ['bent-over-row-barbell', 'Bent Over Row (Barbell)', 'back', 'barbell', 'weight_reps'],
  ['pendlay-row-barbell', 'Pendlay Row (Barbell)', 'back', 'barbell', 'weight_reps'],
  ['t-bar-row', 'T-Bar Row', 'back', 'barbell', 'weight_reps'],
  ['bent-over-one-arm-row-dumbbell', 'Bent Over One Arm Row (Dumbbell)', 'back', 'dumbbell', 'weight_reps'],
  ['chest-supported-row-dumbbell', 'Chest Supported Row (Dumbbell)', 'back', 'dumbbell', 'weight_reps'],
  ['pull-up', 'Pull Up', 'back', 'bodyweight', 'bodyweight'],
  ['pull-up-assisted', 'Pull Up (Assisted)', 'back', 'machine', 'assisted_bodyweight'],
  ['chin-up', 'Chin Up', 'back', 'bodyweight', 'bodyweight'],
  ['chin-up-assisted', 'Chin Up (Assisted)', 'back', 'machine', 'assisted_bodyweight'],
  ['inverted-row', 'Inverted Row', 'back', 'bodyweight', 'bodyweight'],
  ['lat-pulldown-cable', 'Lat Pulldown (Cable)', 'back', 'cable', 'weight_reps'],
  ['lat-pulldown-close-grip', 'Lat Pulldown - Close Grip (Cable)', 'back', 'cable', 'weight_reps'],
  ['lat-pulldown-single-arm', 'Lat Pulldown - Single Arm (Cable)', 'back', 'cable', 'weight_reps'],
  ['seated-row-cable', 'Seated Row (Cable)', 'back', 'cable', 'weight_reps'],
  ['straight-arm-pulldown-cable', 'Straight Arm Pulldown (Cable)', 'back', 'cable', 'weight_reps'],
  ['iso-lateral-row-machine', 'Iso-Lateral Row (Machine)', 'back', 'machine', 'weight_reps'],
  ['back-extension', 'Back Extension', 'back', 'bodyweight', 'bodyweight'],
  ['shrug-barbell', 'Shrug (Barbell)', 'back', 'barbell', 'weight_reps'],
  ['shrug-dumbbell', 'Shrug (Dumbbell)', 'back', 'dumbbell', 'weight_reps'],

  // Shoulders (21)
  ['overhead-press-barbell', 'Overhead Press (Barbell)', 'shoulders', 'barbell', 'weight_reps'],
  ['seated-overhead-press-barbell', 'Seated Overhead Press (Barbell)', 'shoulders', 'barbell', 'weight_reps'],
  ['push-press-barbell', 'Push Press (Barbell)', 'shoulders', 'barbell', 'weight_reps'],
  ['shoulder-press-dumbbell', 'Shoulder Press (Dumbbell)', 'shoulders', 'dumbbell', 'weight_reps'],
  ['arnold-press-dumbbell', 'Arnold Press (Dumbbell)', 'shoulders', 'dumbbell', 'weight_reps'],
  ['shoulder-press-machine', 'Shoulder Press (Machine)', 'shoulders', 'machine', 'weight_reps'],
  ['overhead-press-smith-machine', 'Overhead Press (Smith Machine)', 'shoulders', 'smith_machine', 'weight_reps'],
  ['lateral-raise-dumbbell', 'Lateral Raise (Dumbbell)', 'shoulders', 'dumbbell', 'weight_reps'],
  ['lateral-raise-cable', 'Lateral Raise (Cable)', 'shoulders', 'cable', 'weight_reps'],
  ['lateral-raise-machine', 'Lateral Raise (Machine)', 'shoulders', 'machine', 'weight_reps'],
  ['front-raise-dumbbell', 'Front Raise (Dumbbell)', 'shoulders', 'dumbbell', 'weight_reps'],
  ['front-raise-cable', 'Front Raise (Cable)', 'shoulders', 'cable', 'weight_reps'],
  ['rear-delt-fly-dumbbell', 'Reverse Fly (Dumbbell)', 'shoulders', 'dumbbell', 'weight_reps'],
  ['rear-delt-fly-machine', 'Reverse Fly (Machine)', 'shoulders', 'machine', 'weight_reps'],
  ['rear-delt-fly-cable', 'Reverse Fly (Cable)', 'shoulders', 'cable', 'weight_reps'],
  ['rear-delt-fly-cable-left', 'Reverse Fly - Left (Cable)', 'shoulders', 'cable', 'weight_reps'],
  ['rear-delt-fly-cable-right', 'Reverse Fly - Right (Cable)', 'shoulders', 'cable', 'weight_reps'],
  ['face-pull-cable', 'Face Pull (Cable)', 'shoulders', 'cable', 'weight_reps'],
  ['upright-row-barbell', 'Upright Row (Barbell)', 'shoulders', 'barbell', 'weight_reps'],
  ['band-pull-apart', 'Band Pull Apart', 'shoulders', 'band', 'bodyweight'],
  ['handstand-push-up', 'Handstand Push Up', 'shoulders', 'bodyweight', 'bodyweight'],

  // Biceps (12)
  ['bicep-curl-barbell', 'Bicep Curl (Barbell)', 'biceps', 'barbell', 'weight_reps'],
  ['bicep-curl-ez-bar', 'Bicep Curl (EZ Bar)', 'biceps', 'ez_bar', 'weight_reps'],
  ['preacher-curl-ez-bar', 'Preacher Curl (EZ Bar)', 'biceps', 'ez_bar', 'weight_reps'],
  ['bicep-curl-dumbbell', 'Bicep Curl (Dumbbell)', 'biceps', 'dumbbell', 'weight_reps'],
  ['hammer-curl-dumbbell', 'Hammer Curl (Dumbbell)', 'biceps', 'dumbbell', 'weight_reps'],
  ['incline-curl-dumbbell', 'Incline Curl (Dumbbell)', 'biceps', 'dumbbell', 'weight_reps'],
  ['concentration-curl-dumbbell', 'Concentration Curl (Dumbbell)', 'biceps', 'dumbbell', 'weight_reps'],
  ['spider-curl-dumbbell', 'Spider Curl (Dumbbell)', 'biceps', 'dumbbell', 'weight_reps'],
  ['bicep-curl-cable', 'Bicep Curl (Cable)', 'biceps', 'cable', 'weight_reps'],
  ['hammer-curl-cable', 'Hammer Curl (Cable)', 'biceps', 'cable', 'weight_reps'],
  ['preacher-curl-machine', 'Preacher Curl (Machine)', 'biceps', 'machine', 'weight_reps'],
  ['reverse-curl-barbell', 'Reverse Curl (Barbell)', 'biceps', 'barbell', 'weight_reps'],

  // Triceps (12)
  ['close-grip-bench-press', 'Close Grip Bench Press (Barbell)', 'triceps', 'barbell', 'weight_reps'],
  ['skullcrusher-ez-bar', 'Skullcrusher (EZ Bar)', 'triceps', 'ez_bar', 'weight_reps'],
  ['skullcrusher-dumbbell', 'Skullcrusher (Dumbbell)', 'triceps', 'dumbbell', 'weight_reps'],
  ['triceps-extension-dumbbell', 'Triceps Extension (Dumbbell)', 'triceps', 'dumbbell', 'weight_reps'],
  ['triceps-kickback-dumbbell', 'Triceps Kickback (Dumbbell)', 'triceps', 'dumbbell', 'weight_reps'],
  ['triceps-pushdown-cable', 'Triceps Pushdown (Cable - Straight Bar)', 'triceps', 'cable', 'weight_reps'],
  ['triceps-pushdown-rope', 'Triceps Pushdown (Cable - Rope)', 'triceps', 'cable', 'weight_reps'],
  ['overhead-triceps-extension-cable', 'Overhead Triceps Extension (Cable)', 'triceps', 'cable', 'weight_reps'],
  ['triceps-dip', 'Triceps Dip', 'triceps', 'bodyweight', 'bodyweight'],
  ['triceps-dip-assisted', 'Triceps Dip (Assisted)', 'triceps', 'machine', 'assisted_bodyweight'],
  ['bench-dip', 'Bench Dip', 'triceps', 'bodyweight', 'bodyweight'],
  ['triceps-extension-machine', 'Triceps Extension (Machine)', 'triceps', 'machine', 'weight_reps'],

  // Forearms (5)
  ['wrist-curl-barbell', 'Wrist Curl (Barbell)', 'forearms', 'barbell', 'weight_reps'],
  ['wrist-curl-dumbbell', 'Wrist Curl (Dumbbell)', 'forearms', 'dumbbell', 'weight_reps'],
  ['reverse-wrist-curl-barbell', 'Reverse Wrist Curl (Barbell)', 'forearms', 'barbell', 'weight_reps'],
  ['farmers-walk', "Farmer's Walk", 'forearms', 'dumbbell', 'distance_duration'],
  ['dead-hang', 'Dead Hang', 'forearms', 'bodyweight', 'duration'],

  // Core (16)
  ['plank', 'Plank', 'core', 'bodyweight', 'duration'],
  ['side-plank', 'Side Plank', 'core', 'bodyweight', 'duration'],
  ['hollow-body-hold', 'Hollow Body Hold', 'core', 'bodyweight', 'duration'],
  ['l-sit', 'L-Sit', 'core', 'bodyweight', 'duration'],
  ['crunch', 'Crunch', 'core', 'bodyweight', 'bodyweight'],
  ['bicycle-crunch', 'Bicycle Crunch', 'core', 'bodyweight', 'bodyweight'],
  ['sit-up', 'Sit Up', 'core', 'bodyweight', 'bodyweight'],
  ['decline-crunch', 'Decline Crunch', 'core', 'bodyweight', 'bodyweight'],
  ['hanging-leg-raise', 'Hanging Leg Raise', 'core', 'bodyweight', 'bodyweight'],
  ['hanging-knee-raise', 'Hanging Knee Raise', 'core', 'bodyweight', 'bodyweight'],
  ['captains-chair-leg-raise', "Captain's Chair Leg Raise", 'core', 'bodyweight', 'bodyweight'],
  ['ab-wheel-rollout', 'Ab Wheel Rollout', 'core', 'other', 'bodyweight'],
  ['cable-crunch', 'Cable Crunch', 'core', 'cable', 'weight_reps'],
  ['woodchopper-cable', 'Woodchopper (Cable)', 'core', 'cable', 'weight_reps'],
  ['pallof-press-cable', 'Pallof Press (Cable)', 'core', 'cable', 'weight_reps'],
  ['russian-twist', 'Russian Twist', 'core', 'bodyweight', 'bodyweight'],

  // Quadriceps (18)
  ['squat-barbell', 'Squat (Barbell)', 'quadriceps', 'barbell', 'weight_reps'],
  ['front-squat-barbell', 'Front Squat (Barbell)', 'quadriceps', 'barbell', 'weight_reps'],
  ['box-squat-barbell', 'Box Squat (Barbell)', 'quadriceps', 'barbell', 'weight_reps'],
  ['pause-squat-barbell', 'Pause Squat (Barbell)', 'quadriceps', 'barbell', 'weight_reps'],
  ['squat-smith-machine', 'Squat (Smith Machine)', 'quadriceps', 'smith_machine', 'weight_reps'],
  ['goblet-squat-dumbbell', 'Goblet Squat (Dumbbell)', 'quadriceps', 'dumbbell', 'weight_reps'],
  ['goblet-squat-kettlebell', 'Goblet Squat (Kettlebell)', 'quadriceps', 'kettlebell', 'weight_reps'],
  ['bulgarian-split-squat-dumbbell', 'Bulgarian Split Squat (Dumbbell)', 'quadriceps', 'dumbbell', 'weight_reps'],
  ['bulgarian-split-squat-dumbbell-left', 'Bulgarian Split Squat - Left (Dumbbell)', 'quadriceps', 'dumbbell', 'weight_reps'],
  ['bulgarian-split-squat-dumbbell-right', 'Bulgarian Split Squat - Right (Dumbbell)', 'quadriceps', 'dumbbell', 'weight_reps'],
  ['lunge-barbell', 'Lunge (Barbell)', 'quadriceps', 'barbell', 'weight_reps'],
  ['lunge-dumbbell', 'Lunge (Dumbbell)', 'quadriceps', 'dumbbell', 'weight_reps'],
  ['walking-lunge-dumbbell', 'Walking Lunge (Dumbbell)', 'quadriceps', 'dumbbell', 'weight_reps'],
  ['step-up-dumbbell', 'Step Up (Dumbbell)', 'quadriceps', 'dumbbell', 'weight_reps'],
  ['leg-press-machine', 'Leg Press (Machine)', 'quadriceps', 'machine', 'weight_reps'],
  ['hack-squat-machine', 'Hack Squat (Machine)', 'quadriceps', 'machine', 'weight_reps'],
  ['leg-extension-machine', 'Leg Extension (Machine)', 'quadriceps', 'machine', 'weight_reps'],
  ['wall-sit', 'Wall Sit', 'quadriceps', 'bodyweight', 'duration'],

  // Hamstrings (10)
  ['romanian-deadlift-barbell', 'Romanian Deadlift (Barbell)', 'hamstrings', 'barbell', 'weight_reps'],
  ['romanian-deadlift-dumbbell', 'Romanian Deadlift (Dumbbell)', 'hamstrings', 'dumbbell', 'weight_reps'],
  ['stiff-leg-deadlift-barbell', 'Stiff Leg Deadlift (Barbell)', 'hamstrings', 'barbell', 'weight_reps'],
  ['good-morning-barbell', 'Good Morning (Barbell)', 'hamstrings', 'barbell', 'weight_reps'],
  ['lying-leg-curl-machine', 'Lying Leg Curl (Machine)', 'hamstrings', 'machine', 'weight_reps'],
  ['seated-leg-curl-machine', 'Seated Leg Curl (Machine)', 'hamstrings', 'machine', 'weight_reps'],
  ['standing-leg-curl-machine', 'Standing Leg Curl (Machine)', 'hamstrings', 'machine', 'weight_reps'],
  ['nordic-hamstring-curl', 'Nordic Hamstring Curl', 'hamstrings', 'bodyweight', 'bodyweight'],
  ['glute-ham-raise', 'Glute Ham Raise', 'hamstrings', 'bodyweight', 'bodyweight'],
  ['kettlebell-swing', 'Kettlebell Swing', 'hamstrings', 'kettlebell', 'weight_reps'],

  // Glutes (9)
  ['hip-thrust-barbell', 'Hip Thrust (Barbell)', 'glutes', 'barbell', 'weight_reps'],
  ['hip-thrust-machine', 'Hip Thrust (Machine)', 'glutes', 'machine', 'weight_reps'],
  ['glute-bridge-barbell', 'Glute Bridge (Barbell)', 'glutes', 'barbell', 'weight_reps'],
  ['glute-bridge-bodyweight', 'Glute Bridge', 'glutes', 'bodyweight', 'bodyweight'],
  ['cable-pull-through', 'Cable Pull Through', 'glutes', 'cable', 'weight_reps'],
  ['cable-glute-kickback', 'Glute Kickback (Cable)', 'glutes', 'cable', 'weight_reps'],
  ['hip-abduction-machine', 'Hip Abduction (Machine)', 'glutes', 'machine', 'weight_reps'],
  ['hip-adduction-machine', 'Hip Adduction (Machine)', 'glutes', 'machine', 'weight_reps'],
  ['banded-clamshell', 'Clamshell (Band)', 'glutes', 'band', 'bodyweight'],

  // Calves (6)
  ['standing-calf-raise-machine', 'Standing Calf Raise (Machine)', 'calves', 'machine', 'weight_reps'],
  ['seated-calf-raise-machine', 'Seated Calf Raise (Machine)', 'calves', 'machine', 'weight_reps'],
  ['calf-press-leg-press', 'Calf Press on Leg Press', 'calves', 'machine', 'weight_reps'],
  ['standing-calf-raise-barbell', 'Standing Calf Raise (Barbell)', 'calves', 'barbell', 'weight_reps'],
  ['standing-calf-raise-dumbbell', 'Standing Calf Raise (Dumbbell)', 'calves', 'dumbbell', 'weight_reps'],
  ['standing-calf-raise-smith', 'Standing Calf Raise (Smith Machine)', 'calves', 'smith_machine', 'weight_reps'],

  // Olympic & Full Body (11)
  ['power-clean', 'Power Clean (Barbell)', 'olympic', 'barbell', 'weight_reps'],
  ['hang-clean', 'Hang Clean (Barbell)', 'olympic', 'barbell', 'weight_reps'],
  ['clean-and-jerk', 'Clean and Jerk (Barbell)', 'olympic', 'barbell', 'weight_reps'],
  ['snatch-barbell', 'Snatch (Barbell)', 'olympic', 'barbell', 'weight_reps'],
  ['power-snatch', 'Power Snatch (Barbell)', 'olympic', 'barbell', 'weight_reps'],
  ['thruster-barbell', 'Thruster (Barbell)', 'full_body', 'barbell', 'weight_reps'],
  ['thruster-dumbbell', 'Thruster (Dumbbell)', 'full_body', 'dumbbell', 'weight_reps'],
  ['turkish-get-up', 'Turkish Get Up (Kettlebell)', 'full_body', 'kettlebell', 'weight_reps'],
  ['burpee', 'Burpee', 'full_body', 'bodyweight', 'bodyweight'],
  ['sled-push', 'Sled Push', 'full_body', 'other', 'distance_duration'],
  ['battle-ropes', 'Battle Ropes', 'full_body', 'other', 'duration'],

  // Cardio (10)
  ['running-outdoor', 'Running', 'cardio', 'cardio', 'distance_duration'],
  ['running-treadmill', 'Running (Treadmill)', 'cardio', 'cardio', 'distance_duration'],
  ['cycling-outdoor', 'Cycling', 'cardio', 'cardio', 'distance_duration'],
  ['cycling-indoor', 'Cycling (Indoor)', 'cardio', 'cardio', 'distance_duration'],
  ['rowing-machine', 'Rowing (Machine)', 'cardio', 'cardio', 'distance_duration'],
  ['elliptical-trainer', 'Elliptical Trainer', 'cardio', 'cardio', 'distance_duration'],
  ['stair-climber', 'Stair Climber', 'cardio', 'cardio', 'duration'],
  ['jump-rope', 'Jump Rope', 'cardio', 'other', 'duration'],
  ['walking', 'Walking', 'cardio', 'cardio', 'distance_duration'],
  ['swimming', 'Swimming', 'cardio', 'cardio', 'distance_duration'],
];

export const BUILT_IN_EXERCISES: BuiltInExerciseSeed[] = RAW_EXERCISES.map(
  ([slug, name, muscleGroup, equipment, trackingType]) => ({
    slug,
    name,
    muscleGroup,
    equipment,
    trackingType,
  }),
);

// Fixed epoch timestamp for built-in seeds so idempotent restarts don't churn sync cursors
const DEFAULT_SEED_TIMESTAMP = new Date('2025-01-01T00:00:00.000Z');

export async function seedBuiltInExercises(
  db: Database,
  now: Date = DEFAULT_SEED_TIMESTAMP,
): Promise<{ total: number }> {
  const values = BUILT_IN_EXERCISES.map((item) => ({
    id: deterministicExerciseId(item.slug),
    slug: item.slug,
    userId: null,
    name: item.name,
    muscleGroup: item.muscleGroup,
    equipment: item.equipment,
    trackingType: item.trackingType,
    unitOverride: null,
    notes: item.notes ?? null,
    isBuiltIn: true,
    updatedAt: now,
    syncedAt: now,
    deletedAt: null,
  }));

  await db
    .insert(exercises)
    .values(values)
    .onConflictDoNothing({ target: exercises.slug });

  return { total: values.length };
}
