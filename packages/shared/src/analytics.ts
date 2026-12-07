import type { WeightUnit } from './exercise.js';
import type { Workout, WorkoutSet } from './workout.js';

export const LB_TO_KG = 0.45359237;
export const KG_TO_LB = 1 / LB_TO_KG;

export type PersonalRecordType =
  | 'heaviest_weight'
  | 'best_1rm'
  | 'best_set_volume'
  | 'best_session_volume';

export const PERSONAL_RECORD_LABELS: Record<PersonalRecordType, string> = {
  heaviest_weight: 'Heaviest weight',
  best_1rm: 'Best est. 1RM',
  best_set_volume: 'Best set volume',
  best_session_volume: 'Best session volume',
};

export interface WorkoutStats {
  totalVolume: number;
  completedSets: number;
  totalSets: number;
  durationSeconds: number;
}

export interface PersonalRecord {
  type: PersonalRecordType;
  workoutId: string;
  exerciseId: string;
  setId: string | null;
  value: number;
  canonicalKgValue: number;
  unit: WeightUnit;
  weight: number | null;
  reps: number | null;
  achievedAt: string;
}

export interface ExerciseAllTimeBests {
  heaviest_weight?: PersonalRecord;
  best_1rm?: PersonalRecord;
  best_set_volume?: PersonalRecord;
  best_session_volume?: PersonalRecord;
}

export interface PersonalRecordSummary {
  records: PersonalRecord[];
  byWorkoutId: Record<string, PersonalRecord[]>;
  byExerciseId: Record<string, PersonalRecord[]>;
  bySetId: Record<string, PersonalRecord[]>;
  allTimeBestByExerciseId: Record<string, ExerciseAllTimeBests>;
}

export interface AnalyticsUnitOptions {
  defaultUnit?: WeightUnit;
  exerciseUnits?: Record<string, WeightUnit | null | undefined>;
}

export function convertWeight(value: number, from: WeightUnit, to: WeightUnit): number {
  if (from === to) return value;
  return from === 'lb' ? value * LB_TO_KG : value * KG_TO_LB;
}

function toCanonicalKg(value: number, unit: WeightUnit): number {
  return unit === 'kg' ? value : value * LB_TO_KG;
}

function resolveExerciseUnit(
  exerciseId: string,
  workoutExerciseUnitOverride: WeightUnit | null | undefined,
  options?: AnalyticsUnitOptions,
): WeightUnit {
  return (
    workoutExerciseUnitOverride ??
    options?.exerciseUnits?.[exerciseId] ??
    options?.defaultUnit ??
    'lb'
  );
}

function isWorkingCompletedSet(set: WorkoutSet): boolean {
  return set.isCompleted && set.setType !== 'warmup';
}

function sortWorkoutsChronologically(workouts: Workout[]): Workout[] {
  return workouts
    .filter((w) => w.deletedAt === null)
    .slice()
    .sort((a, b) => {
      const completedDiff = Date.parse(a.completedAt) - Date.parse(b.completedAt);
      if (completedDiff !== 0) return completedDiff;
      const startedDiff = Date.parse(a.startedAt) - Date.parse(b.startedAt);
      if (startedDiff !== 0) return startedDiff;
      return a.id.localeCompare(b.id);
    });
}

/**
 * Estimates one-rep max using the Epley formula:
 * - reps === 1 -> weight
 * - reps > 1   -> weight * (1 + reps / 30)
 * - invalid    -> 0
 */
export function estimateOneRepMax(weight: number, reps: number): number {
  if (
    !Number.isFinite(weight) ||
    !Number.isFinite(reps) ||
    weight <= 0 ||
    reps <= 0
  ) {
    return 0;
  }
  if (reps === 1) {
    return weight;
  }
  return weight * (1 + reps / 30);
}

/**
 * Computes summary statistics for a workout from its completed sets.
 */
export function computeWorkoutStats(workout: Workout): WorkoutStats {
  let totalVolume = 0;
  let completedSets = 0;
  let totalSets = 0;

  for (const exercise of workout.exercises) {
    for (const set of exercise.sets) {
      totalSets += 1;
      if (!set.isCompleted) continue;
      completedSets += 1;
      if (
        set.weight !== null &&
        set.reps !== null &&
        Number.isFinite(set.weight) &&
        Number.isFinite(set.reps) &&
        set.weight > 0 &&
        set.reps > 0
      ) {
        totalVolume += set.weight * set.reps;
      }
    }
  }

  return {
    totalVolume,
    completedSets,
    totalSets,
    durationSeconds: Math.max(0, workout.durationSeconds),
  };
}

/**
 * Computes chronological personal records across a user's completed workouts.
 * Strictly excludes warmup (`W`) sets, uncompleted sets, and soft-deleted workouts.
 * Ties do NOT trigger new PRs (must be strictly greater than the previous best).
 * Compares weights consistently in canonical kg when units differ across sessions.
 */
export function detectPersonalRecords(
  workouts: Workout[],
  options?: AnalyticsUnitOptions,
): PersonalRecordSummary {
  const ordered = sortWorkoutsChronologically(workouts);

  const records: PersonalRecord[] = [];
  const byWorkoutId: Record<string, PersonalRecord[]> = {};
  const byExerciseId: Record<string, PersonalRecord[]> = {};
  const bySetId: Record<string, PersonalRecord[]> = {};
  const allTimeBestByExerciseId: Record<string, ExerciseAllTimeBests> = {};

  const recordPR = (pr: PersonalRecord) => {
    records.push(pr);
    (byWorkoutId[pr.workoutId] ??= []).push(pr);
    (byExerciseId[pr.exerciseId] ??= []).push(pr);
    if (pr.setId) {
      (bySetId[pr.setId] ??= []).push(pr);
    }
    const bests = (allTimeBestByExerciseId[pr.exerciseId] ??= {});
    bests[pr.type] = pr;
  };

  for (const workout of ordered) {
    // Group working sets by exerciseId within this workout (handles an exercise appearing twice)
    const sessionBuckets = new Map<
      string,
      {
        unit: WeightUnit;
        heaviest: { set: WorkoutSet; value: number; canonicalKg: number; unit: WeightUnit } | null;
        best1rm: { set: WorkoutSet; value: number; canonicalKg: number; unit: WeightUnit } | null;
        bestSetVol: { set: WorkoutSet; value: number; canonicalKg: number; unit: WeightUnit } | null;
        sessionVolCanonicalKg: number;
        sessionVolDisplay: number;
      }
    >();

    for (const workoutExercise of workout.exercises) {
      const unit = resolveExerciseUnit(
        workoutExercise.exerciseId,
        workoutExercise.unitOverride,
        options,
      );

      let bucket = sessionBuckets.get(workoutExercise.exerciseId);
      if (!bucket) {
        bucket = {
          unit,
          heaviest: null,
          best1rm: null,
          bestSetVol: null,
          sessionVolCanonicalKg: 0,
          sessionVolDisplay: 0,
        };
        sessionBuckets.set(workoutExercise.exerciseId, bucket);
      }

      for (const set of workoutExercise.sets) {
        if (!isWorkingCompletedSet(set)) continue;
        if (set.weight === null || !Number.isFinite(set.weight) || set.weight <= 0) continue;

        const weightCanonicalKg = toCanonicalKg(set.weight, unit);
        if (!bucket.heaviest || weightCanonicalKg > bucket.heaviest.canonicalKg) {
          bucket.heaviest = {
            set,
            value: set.weight,
            canonicalKg: weightCanonicalKg,
            unit,
          };
        }

        if (set.reps !== null && Number.isFinite(set.reps) && set.reps > 0) {
          const est1rm = estimateOneRepMax(set.weight, set.reps);
          const est1rmCanonicalKg = toCanonicalKg(est1rm, unit);
          if (est1rm > 0 && (!bucket.best1rm || est1rmCanonicalKg > bucket.best1rm.canonicalKg)) {
            bucket.best1rm = {
              set,
              value: est1rm,
              canonicalKg: est1rmCanonicalKg,
              unit,
            };
          }

          const setVol = set.weight * set.reps;
          const setVolCanonicalKg = toCanonicalKg(setVol, unit);
          if (
            setVol > 0 &&
            (!bucket.bestSetVol || setVolCanonicalKg > bucket.bestSetVol.canonicalKg)
          ) {
            bucket.bestSetVol = {
              set,
              value: setVol,
              canonicalKg: setVolCanonicalKg,
              unit,
            };
          }

          bucket.sessionVolCanonicalKg += setVolCanonicalKg;
          bucket.sessionVolDisplay += convertWeight(setVol, unit, bucket.unit);
        }
      }
    }

    for (const [exerciseId, bucket] of sessionBuckets.entries()) {
      const priorBests = allTimeBestByExerciseId[exerciseId];

      if (bucket.heaviest) {
        const prev = priorBests?.heaviest_weight;
        const isGreater = prev
          ? prev.unit === bucket.heaviest.unit
            ? bucket.heaviest.value > prev.value
            : bucket.heaviest.canonicalKg > prev.canonicalKgValue
          : true;
        if (isGreater) {
          recordPR({
            type: 'heaviest_weight',
            workoutId: workout.id,
            exerciseId,
            setId: bucket.heaviest.set.id,
            value: bucket.heaviest.value,
            canonicalKgValue: bucket.heaviest.canonicalKg,
            unit: bucket.heaviest.unit,
            weight: bucket.heaviest.set.weight,
            reps: bucket.heaviest.set.reps,
            achievedAt: workout.completedAt,
          });
        }
      }

      if (bucket.best1rm) {
        const prev = priorBests?.best_1rm;
        const isGreater = prev
          ? prev.unit === bucket.best1rm.unit
            ? bucket.best1rm.value > prev.value
            : bucket.best1rm.canonicalKg > prev.canonicalKgValue
          : true;
        if (isGreater) {
          recordPR({
            type: 'best_1rm',
            workoutId: workout.id,
            exerciseId,
            setId: bucket.best1rm.set.id,
            value: bucket.best1rm.value,
            canonicalKgValue: bucket.best1rm.canonicalKg,
            unit: bucket.best1rm.unit,
            weight: bucket.best1rm.set.weight,
            reps: bucket.best1rm.set.reps,
            achievedAt: workout.completedAt,
          });
        }
      }

      if (bucket.bestSetVol) {
        const prev = priorBests?.best_set_volume;
        const isGreater = prev
          ? prev.unit === bucket.bestSetVol.unit
            ? bucket.bestSetVol.value > prev.value
            : bucket.bestSetVol.canonicalKg > prev.canonicalKgValue
          : true;
        if (isGreater) {
          recordPR({
            type: 'best_set_volume',
            workoutId: workout.id,
            exerciseId,
            setId: bucket.bestSetVol.set.id,
            value: bucket.bestSetVol.value,
            canonicalKgValue: bucket.bestSetVol.canonicalKg,
            unit: bucket.bestSetVol.unit,
            weight: bucket.bestSetVol.set.weight,
            reps: bucket.bestSetVol.set.reps,
            achievedAt: workout.completedAt,
          });
        }
      }

      if (bucket.sessionVolCanonicalKg > 0) {
        const prev = priorBests?.best_session_volume;
        const isGreater = prev
          ? prev.unit === bucket.unit
            ? bucket.sessionVolDisplay > prev.value
            : bucket.sessionVolCanonicalKg > prev.canonicalKgValue
          : true;
        if (isGreater) {
          recordPR({
            type: 'best_session_volume',
            workoutId: workout.id,
            exerciseId,
            setId: null,
            value: bucket.sessionVolDisplay,
            canonicalKgValue: bucket.sessionVolCanonicalKg,
            unit: bucket.unit,
            weight: null,
            reps: null,
            achievedAt: workout.completedAt,
          });
        }
      }
    }
  }

  return {
    records,
    byWorkoutId,
    byExerciseId,
    bySetId,
    allTimeBestByExerciseId,
  };
}

export interface LiveSetPROptions extends AnalyticsUnitOptions {
  setUnit?: WeightUnit;
  priorSummary?: PersonalRecordSummary;
}

/**
 * Checks whether a single completed working set in an active workout beats the
 * user's historical all-time bests for `exerciseId` across `priorWorkouts`.
 */
export function detectLiveSetPRs(
  exerciseId: string,
  set: WorkoutSet,
  priorWorkouts: Workout[],
  options?: LiveSetPROptions,
): PersonalRecordType[] {
  if (!isWorkingCompletedSet(set)) return [];
  if (set.weight === null || !Number.isFinite(set.weight) || set.weight <= 0) return [];

  const summary = options?.priorSummary ?? detectPersonalRecords(priorWorkouts, options);
  const priorBests = summary.allTimeBestByExerciseId[exerciseId];
  const unit = options?.setUnit ?? resolveExerciseUnit(exerciseId, null, options);

  const achieved: PersonalRecordType[] = [];

  const weightCanonicalKg = toCanonicalKg(set.weight, unit);
  const prevHeaviest = priorBests?.heaviest_weight;
  if (
    !prevHeaviest ||
    (prevHeaviest.unit === unit
      ? set.weight > prevHeaviest.value
      : weightCanonicalKg > prevHeaviest.canonicalKgValue)
  ) {
    achieved.push('heaviest_weight');
  }

  if (set.reps !== null && Number.isFinite(set.reps) && set.reps > 0) {
    const est1rm = estimateOneRepMax(set.weight, set.reps);
    const est1rmCanonicalKg = toCanonicalKg(est1rm, unit);
    const prev1rm = priorBests?.best_1rm;
    if (
      est1rm > 0 &&
      (!prev1rm ||
        (prev1rm.unit === unit
          ? est1rm > prev1rm.value
          : est1rmCanonicalKg > prev1rm.canonicalKgValue))
    ) {
      achieved.push('best_1rm');
    }

    const setVol = set.weight * set.reps;
    const setVolCanonicalKg = toCanonicalKg(setVol, unit);
    const prevSetVol = priorBests?.best_set_volume;
    if (
      setVol > 0 &&
      (!prevSetVol ||
        (prevSetVol.unit === unit
          ? setVol > prevSetVol.value
          : setVolCanonicalKg > prevSetVol.canonicalKgValue))
    ) {
      achieved.push('best_set_volume');
    }
  }

  return achieved;
}

export interface ExerciseProgressPoint {
  date: string;
  workoutId: string;
  workoutName: string;
  est1rm: number;
  maxWeight: number;
  totalVolume: number;
  maxReps: number;
  completedSets: number;
  unit: WeightUnit;
  sets: WorkoutSet[];
}

export interface ProgressSeriesOptions extends AnalyticsUnitOptions {
  displayUnit?: WeightUnit;
}

/**
 * Builds a chronological progress series for a single exercise across completed workouts.
 * Excludes soft-deleted workouts, warmups, and uncompleted sets from metric calculations.
 */
export function buildExerciseProgressSeries(
  exerciseId: string,
  workouts: Workout[],
  options?: ProgressSeriesOptions,
): ExerciseProgressPoint[] {
  const ordered = sortWorkoutsChronologically(workouts);
  const targetUnit = options?.displayUnit ?? resolveExerciseUnit(exerciseId, null, options);
  const points: ExerciseProgressPoint[] = [];

  for (const workout of ordered) {
    const matchingExercises = workout.exercises.filter((ex) => ex.exerciseId === exerciseId);
    if (matchingExercises.length === 0) continue;

    let est1rm = 0;
    let maxWeight = 0;
    let totalVolume = 0;
    let maxReps = 0;
    let completedSets = 0;
    const workingSets: WorkoutSet[] = [];

    for (const workoutExercise of matchingExercises) {
      const unit = resolveExerciseUnit(exerciseId, workoutExercise.unitOverride, options);

      for (const set of workoutExercise.sets) {
        if (!isWorkingCompletedSet(set)) continue;
        completedSets += 1;
        workingSets.push(set);

        const weightInTarget =
          set.weight !== null && Number.isFinite(set.weight) && set.weight > 0
            ? convertWeight(set.weight, unit, targetUnit)
            : 0;
        const reps =
          set.reps !== null && Number.isFinite(set.reps) && set.reps > 0 ? set.reps : 0;

        if (weightInTarget > maxWeight) {
          maxWeight = weightInTarget;
        }
        if (reps > maxReps) {
          maxReps = reps;
        }
        if (weightInTarget > 0 && reps > 0) {
          const set1rm = estimateOneRepMax(weightInTarget, reps);
          if (set1rm > est1rm) {
            est1rm = set1rm;
          }
          totalVolume += weightInTarget * reps;
        }
      }
    }

    if (completedSets === 0) continue;

    points.push({
      date: workout.completedAt,
      workoutId: workout.id,
      workoutName: workout.name,
      est1rm,
      maxWeight,
      totalVolume,
      maxReps,
      completedSets,
      unit: targetUnit,
      sets: workingSets,
    });
  }

  return points;
}
