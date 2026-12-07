import {
  resolveWeightUnit,
  type AnalyticsUnitOptions,
  type Exercise,
  type ExerciseTrackingType,
  type WeightUnit,
} from '@workouts/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo } from 'react';
import { workoutsDb } from '@/db/workouts-db';
import { useUserPreferences } from '@/sync/preferences-repo';

export interface WeightUnits {
  /** The user's preferred unit. */
  defaultUnit: WeightUnit;
  /** Workout override -> exercise override -> user default. */
  unitFor: (exerciseId: string, workoutOverride?: WeightUnit | null) => WeightUnit;
  /** Units and tracking types for shared analytics (PRs, charts, volume). */
  analyticsOptions: Required<AnalyticsUnitOptions>;
}

/**
 * The single source of truth for which unit a weight is shown and compared in.
 * Includes soft-deleted exercises so historical workouts keep their units.
 */
export function useWeightUnits(): WeightUnits {
  const { preferences } = useUserPreferences();
  const exercises = useLiveQuery(() => workoutsDb.exercises.toArray(), [], [] as Exercise[]);
  const defaultUnit = preferences.defaultUnit;

  return useMemo(() => {
    const exerciseUnits: Record<string, WeightUnit | null> = {};
    const exerciseTrackingTypes: Record<string, ExerciseTrackingType> = {};
    for (const ex of exercises) {
      exerciseUnits[ex.id] = ex.unitOverride;
      exerciseTrackingTypes[ex.id] = ex.trackingType;
    }
    return {
      defaultUnit,
      unitFor: (exerciseId, workoutOverride) =>
        resolveWeightUnit({
          workoutOverride,
          exerciseOverride: exerciseUnits[exerciseId],
          defaultUnit,
        }),
      analyticsOptions: { defaultUnit, exerciseUnits, exerciseTrackingTypes },
    };
  }, [exercises, defaultUnit]);
}
