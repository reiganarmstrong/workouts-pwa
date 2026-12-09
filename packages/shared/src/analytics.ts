import type { ExerciseTrackingType, WeightUnit } from './exercise.js';
import type { Workout, WorkoutSet } from './workout.js';

export const LB_TO_KG = 0.45359237;
export const KG_TO_LB = 1 / LB_TO_KG;

export type PersonalRecordType =
  | 'heaviest_weight'
  | 'best_1rm'
  | 'best_set_volume'
  | 'best_session_volume'
  | 'least_assistance';

export const PERSONAL_RECORD_LABELS: Record<PersonalRecordType, string> = {
  heaviest_weight: 'Heaviest weight',
  best_1rm: 'Best est. 1RM',
  best_set_volume: 'Best set volume',
  best_session_volume: 'Best session volume',
  least_assistance: 'Least assistance',
};

/**
 * PR kinds that make sense per tracking type. `weight` is load for weight/reps, added load for
 * bodyweight, assistance (lower is better) for assisted bodyweight, and an optional carried or
 * worn load for duration/distance work, where reps-based estimates are meaningless.
 */
const PR_TYPES_BY_TRACKING_TYPE: Record<ExerciseTrackingType, readonly PersonalRecordType[]> = {
  weight_reps: ['heaviest_weight', 'best_1rm', 'best_set_volume', 'best_session_volume'],
  bodyweight: ['heaviest_weight', 'best_1rm', 'best_set_volume', 'best_session_volume'],
  assisted_bodyweight: ['least_assistance'],
  duration: ['heaviest_weight'],
  distance_duration: ['heaviest_weight'],
};

/** The PR kinds tracked for an exercise of this tracking type. */
export function personalRecordTypesFor(
  trackingType: ExerciseTrackingType,
): readonly PersonalRecordType[] {
  return PR_TYPES_BY_TRACKING_TYPE[trackingType];
}

/** PR kinds where a lower value is the better result. */
const LOWER_IS_BETTER: ReadonlySet<PersonalRecordType> = new Set(['least_assistance']);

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

export type ExerciseAllTimeBests = Partial<Record<PersonalRecordType, PersonalRecord>>;

export interface PersonalRecordSummary {
  records: PersonalRecord[];
  byWorkoutId: Record<string, PersonalRecord[]>;
  byExerciseId: Record<string, PersonalRecord[]>;
  bySetId: Record<string, PersonalRecord[]>;
  allTimeBestByExerciseId: Record<string, ExerciseAllTimeBests>;
}

export interface AnalyticsUnitOptions {
  /** The user's preferred unit; used when neither the workout nor the exercise overrides it. */
  defaultUnit?: WeightUnit;
  exerciseUnits?: Record<string, WeightUnit | null | undefined>;
  /** Tracking type per exercise id; unknown exercises are treated as `weight_reps`. */
  exerciseTrackingTypes?: Record<string, ExerciseTrackingType | null | undefined>;
}

export function convertWeight(value: number, from: WeightUnit, to: WeightUnit): number {
  if (from === to) return value;
  return from === 'lb' ? value * LB_TO_KG : value * KG_TO_LB;
}

function toCanonicalKg(value: number, unit: WeightUnit): number {
  return unit === 'kg' ? value : value * LB_TO_KG;
}

export interface ResolveWeightUnitInput {
  /** Per-workout-exercise override (set while logging). */
  workoutOverride?: WeightUnit | null;
  /** Per-exercise override from the exercise library. */
  exerciseOverride?: WeightUnit | null;
  /** The user's preferred default unit. */
  defaultUnit: WeightUnit;
}

/** The one rule for which unit a weight is in: workout override -> exercise override -> user default. */
export function resolveWeightUnit(input: ResolveWeightUnitInput): WeightUnit {
  return input.workoutOverride ?? input.exerciseOverride ?? input.defaultUnit;
}

function resolveExerciseUnit(
  exerciseId: string,
  workoutExerciseUnitOverride: WeightUnit | null | undefined,
  options?: AnalyticsUnitOptions,
): WeightUnit {
  return resolveWeightUnit({
    workoutOverride: workoutExerciseUnitOverride,
    exerciseOverride: options?.exerciseUnits?.[exerciseId],
    defaultUnit: options?.defaultUnit ?? 'lb',
  });
}

function trackingTypeOf(exerciseId: string, options?: AnalyticsUnitOptions): ExerciseTrackingType {
  return options?.exerciseTrackingTypes?.[exerciseId] ?? 'weight_reps';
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

export type OneRepMaxFormula = 'epley' | 'brzycki';

function isValidLift(weight: number, reps: number): boolean {
  return Number.isFinite(weight) && Number.isFinite(reps) && weight > 0 && reps > 0;
}

function estimateOneRepMaxEpley(weight: number, reps: number): number {
  if (!isValidLift(weight, reps)) return 0;
  if (reps === 1) return weight;
  return weight * (1 + reps / 30);
}

/**
 * Brzycki estimate: weight * 36 / (37 - reps). Returns the weight for a single, and 0 for
 * invalid input or 37+ reps, where the formula diverges.
 */
export function estimateOneRepMaxBrzycki(weight: number, reps: number): number {
  if (!isValidLift(weight, reps) || reps >= 37) return 0;
  if (reps === 1) return weight;
  return (weight * 36) / (37 - reps);
}

/**
 * Estimates one-rep max. Defaults to Epley (used by charts and PRs):
 * - reps === 1 -> weight
 * - reps > 1   -> weight * (1 + reps / 30)
 * - invalid    -> 0
 * Pass `'brzycki'` for weight * 36 / (37 - reps).
 */
export function estimateOneRepMax(
  weight: number,
  reps: number,
  formula: OneRepMaxFormula = 'epley',
): number {
  return formula === 'brzycki'
    ? estimateOneRepMaxBrzycki(weight, reps)
    : estimateOneRepMaxEpley(weight, reps);
}

function positiveOrZero(value: number | null): number {
  return value !== null && Number.isFinite(value) && value > 0 ? value : 0;
}

export interface WorkoutStatsOptions extends AnalyticsUnitOptions {
  /** Unit to express `totalVolume` in. Defaults to `defaultUnit`. */
  displayUnit?: WeightUnit;
}

/**
 * Computes summary statistics for a workout from its completed sets.
 * Volume is converted into one unit; assistance and duration/distance loads are not volume.
 */
export function computeWorkoutStats(workout: Workout, options?: WorkoutStatsOptions): WorkoutStats {
  const targetUnit = options?.displayUnit ?? options?.defaultUnit ?? 'lb';
  let totalVolume = 0;
  let completedSets = 0;
  let totalSets = 0;

  for (const exercise of workout.exercises) {
    const unit = resolveExerciseUnit(exercise.exerciseId, exercise.unitOverride, options);
    const countsVolume = PR_TYPES_BY_TRACKING_TYPE[
      trackingTypeOf(exercise.exerciseId, options)
    ].includes('best_set_volume');
    for (const set of exercise.sets) {
      totalSets += 1;
      if (!set.isCompleted) continue;
      completedSets += 1;
      const weight = positiveOrZero(set.weight);
      const reps = positiveOrZero(set.reps);
      if (countsVolume && weight > 0 && reps > 0) {
        totalVolume += convertWeight(weight * reps, unit, targetUnit);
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

interface Candidate {
  type: PersonalRecordType;
  value: number;
  canonicalKg: number;
  unit: WeightUnit;
}

/** Per-set PR candidates (everything except session volume) for one tracking type. */
function setCandidates(
  set: WorkoutSet,
  unit: WeightUnit,
  trackingType: ExerciseTrackingType,
): Candidate[] {
  if (!isWorkingCompletedSet(set)) return [];
  const allowed = PR_TYPES_BY_TRACKING_TYPE[trackingType];
  const reps = positiveOrZero(set.reps);
  const candidates: Candidate[] = [];
  const push = (type: PersonalRecordType, value: number) => {
    if (allowed.includes(type)) {
      candidates.push({ type, value, canonicalKg: toCanonicalKg(value, unit), unit });
    }
  };

  if (allowed.includes('least_assistance')) {
    // 0 assistance (unassisted) is a valid and best result; the set must have reps.
    if (set.weight !== null && Number.isFinite(set.weight) && set.weight >= 0 && reps > 0) {
      push('least_assistance', set.weight);
    }
    return candidates;
  }

  const weight = positiveOrZero(set.weight);
  if (weight <= 0) return candidates;
  push('heaviest_weight', weight);
  if (reps > 0) {
    push('best_1rm', estimateOneRepMax(weight, reps));
    push('best_set_volume', weight * reps);
  }
  return candidates;
}

function beats(
  type: PersonalRecordType,
  candidate: { value: number; canonicalKg: number; unit: WeightUnit },
  prev: PersonalRecord | undefined,
): boolean {
  if (!prev) return true;
  const [a, b] =
    prev.unit === candidate.unit
      ? [candidate.value, prev.value]
      : [candidate.canonicalKg, prev.canonicalKgValue];
  return LOWER_IS_BETTER.has(type) ? a < b : a > b;
}

const SET_PR_ORDER: readonly PersonalRecordType[] = [
  'heaviest_weight',
  'best_1rm',
  'best_set_volume',
  'least_assistance',
];

/**
 * The PRs one session sets against `allTimeBests` (the bests from every earlier session).
 * Within the session only the single best set per PR kind can win, so a lighter set done
 * after a heavier one never counts. Session volume PRs have `setId: null`.
 */
function sessionPersonalRecords(
  workout: Pick<Workout, 'id' | 'exercises'>,
  achievedAt: string,
  allTimeBests: Record<string, ExerciseAllTimeBests>,
  options?: AnalyticsUnitOptions,
): PersonalRecord[] {
  // Group working sets by exerciseId within this workout (handles an exercise appearing twice)
  const sessionBuckets = new Map<
    string,
    {
      unit: WeightUnit;
      bestByType: Map<PersonalRecordType, Candidate & { set: WorkoutSet }>;
      sessionVolCanonicalKg: number;
      sessionVolDisplay: number;
    }
  >();

  for (const workoutExercise of workout.exercises) {
    const { exerciseId } = workoutExercise;
    const unit = resolveExerciseUnit(exerciseId, workoutExercise.unitOverride, options);
    const trackingType = trackingTypeOf(exerciseId, options);

    let bucket = sessionBuckets.get(exerciseId);
    if (!bucket) {
      bucket = { unit, bestByType: new Map(), sessionVolCanonicalKg: 0, sessionVolDisplay: 0 };
      sessionBuckets.set(exerciseId, bucket);
    }

    for (const set of workoutExercise.sets) {
      for (const candidate of setCandidates(set, unit, trackingType)) {
        const current = bucket.bestByType.get(candidate.type);
        const better = !current
          ? true
          : LOWER_IS_BETTER.has(candidate.type)
            ? candidate.canonicalKg < current.canonicalKg
            : candidate.canonicalKg > current.canonicalKg;
        if (better) bucket.bestByType.set(candidate.type, { ...candidate, set });
        if (candidate.type === 'best_set_volume') {
          bucket.sessionVolCanonicalKg += candidate.canonicalKg;
          bucket.sessionVolDisplay += convertWeight(candidate.value, unit, bucket.unit);
        }
      }
    }
  }

  const records: PersonalRecord[] = [];
  for (const [exerciseId, bucket] of sessionBuckets.entries()) {
    const priorBests = allTimeBests[exerciseId];

    for (const type of SET_PR_ORDER) {
      const best = bucket.bestByType.get(type);
      if (!best || !beats(type, best, priorBests?.[type])) continue;
      records.push({
        type,
        workoutId: workout.id,
        exerciseId,
        setId: best.set.id,
        value: best.value,
        canonicalKgValue: best.canonicalKg,
        unit: best.unit,
        weight: best.set.weight,
        reps: best.set.reps,
        achievedAt,
      });
    }

    if (bucket.sessionVolCanonicalKg > 0) {
      const session = {
        value: bucket.sessionVolDisplay,
        canonicalKg: bucket.sessionVolCanonicalKg,
        unit: bucket.unit,
      };
      if (beats('best_session_volume', session, priorBests?.best_session_volume)) {
        records.push({
          type: 'best_session_volume',
          workoutId: workout.id,
          exerciseId,
          setId: null,
          value: session.value,
          canonicalKgValue: session.canonicalKg,
          unit: session.unit,
          weight: null,
          reps: null,
          achievedAt,
        });
      }
    }
  }
  return records;
}

/**
 * Computes chronological personal records across a user's completed workouts.
 * Strictly excludes warmup (`W`) sets, uncompleted sets, and soft-deleted workouts.
 * Ties do NOT trigger new PRs (must be strictly better than the previous best).
 * Compares weights consistently in canonical kg when units differ across sessions.
 * PR kinds depend on the exercise's tracking type (see `exerciseTrackingTypes`).
 */
export function detectPersonalRecords(
  workouts: Workout[],
  options?: AnalyticsUnitOptions,
): PersonalRecordSummary {
  const records: PersonalRecord[] = [];
  const byWorkoutId: Record<string, PersonalRecord[]> = {};
  const byExerciseId: Record<string, PersonalRecord[]> = {};
  const bySetId: Record<string, PersonalRecord[]> = {};
  const allTimeBestByExerciseId: Record<string, ExerciseAllTimeBests> = {};

  for (const workout of sortWorkoutsChronologically(workouts)) {
    for (const pr of sessionPersonalRecords(
      workout,
      workout.completedAt,
      allTimeBestByExerciseId,
      options,
    )) {
      records.push(pr);
      (byWorkoutId[pr.workoutId] ??= []).push(pr);
      (byExerciseId[pr.exerciseId] ??= []).push(pr);
      if (pr.setId) {
        (bySetId[pr.setId] ??= []).push(pr);
      }
      (allTimeBestByExerciseId[pr.exerciseId] ??= {})[pr.type] = pr;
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

export interface ActiveWorkoutPROptions extends AnalyticsUnitOptions {
  /** Precomputed `detectPersonalRecords(priorWorkouts, options)`, to avoid recomputing history. */
  priorSummary?: PersonalRecordSummary;
}

/**
 * Live PR badges for an in-progress workout, keyed by set id. Uses the same rules as
 * `detectPersonalRecords` with the active workout treated as the newest session, so each PR
 * kind goes to the session's single best set (and moves if a later set beats it).
 */
export function detectActiveWorkoutPRs(
  activeWorkout: Pick<Workout, 'id' | 'exercises'>,
  priorWorkouts: Workout[],
  options?: ActiveWorkoutPROptions,
): Record<string, PersonalRecordType[]> {
  const summary = options?.priorSummary ?? detectPersonalRecords(priorWorkouts, options);
  const bySetId: Record<string, PersonalRecordType[]> = {};
  for (const pr of sessionPersonalRecords(
    activeWorkout,
    '',
    summary.allTimeBestByExerciseId,
    options,
  )) {
    if (pr.setId) (bySetId[pr.setId] ??= []).push(pr.type);
  }
  return bySetId;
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
