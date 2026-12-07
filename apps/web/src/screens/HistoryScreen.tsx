import {
  computeWorkoutStats,
  detectPersonalRecords,
  type Exercise,
  type WeightUnit,
  type Workout,
  type WorkoutSet,
} from '@workouts/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { Clock, Cloud, CloudOff, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ExerciseDetailSheet } from '@/components/exercises/ExerciseDetailSheet';
import {
  PrBadge,
  formatDurationClock,
  formatDurationSummary,
  formatWeightValue,
} from '@/components/history/PrBadge';
import { WorkoutDetailSheet } from '@/components/history/WorkoutDetailSheet';
import { LargeTitleScreen } from '@/components/layout/AppShell';
import { InsetGroup, InsetRow } from '@/components/ui/grouped-list';
import { workoutsDb } from '@/db/workouts-db';
import { useAuth } from '@/lib/auth';
import { useSyncStatus } from '@/sync/sync-engine';

function pickBestSet(sets: WorkoutSet[]): WorkoutSet | null {
  const completed = sets.filter((s) => s.isCompleted);
  const candidates = completed.length > 0 ? completed : sets;
  if (candidates.length === 0) return null;

  return candidates.reduce<WorkoutSet>((best, cur) => {
    const bestScore = (best.weight ?? 0) * Math.max(1, best.reps ?? 1);
    const curScore = (cur.weight ?? 0) * Math.max(1, cur.reps ?? 1);
    if (curScore > bestScore) return cur;
    if (curScore === bestScore && (cur.weight ?? 0) > (best.weight ?? 0)) return cur;
    return best;
  }, candidates[0]!);
}

function formatBestSetShort(set: WorkoutSet | null, exercise: Exercise | undefined, unit: WeightUnit): string {
  if (!set) return '—';
  const trackingType = exercise?.trackingType ?? 'weight_reps';
  if (trackingType === 'duration') {
    return set.durationSeconds !== null ? formatDurationClock(set.durationSeconds) : '—';
  }
  if (trackingType === 'distance_duration') {
    const parts: string[] = [];
    if (set.distance !== null) parts.push(formatWeightValue(set.distance));
    if (set.durationSeconds !== null) parts.push(formatDurationClock(set.durationSeconds));
    return parts.length > 0 ? parts.join(' · ') : '—';
  }
  if (set.weight !== null && set.reps !== null) {
    return `${formatWeightValue(set.weight)} ${unit} × ${set.reps}`;
  }
  if (set.reps !== null) return `${set.reps} reps`;
  if (set.weight !== null) return `${formatWeightValue(set.weight)} ${unit}`;
  return '—';
}

export function HistoryScreen() {
  const { user } = useAuth();
  const syncStatus = useSyncStatus();

  const [selectedWorkoutId, setSelectedWorkoutId] = useState<string | null>(null);
  const [selectedExercise, setSelectedExercise] = useState<Exercise | null>(null);

  const workouts = useLiveQuery(
    () => {
      if (!user) return [] as Workout[];
      return workoutsDb.workouts
        .filter((w) => w.userId === user.id && w.deletedAt === null)
        .toArray();
    },
    [user?.id],
    [] as Workout[],
  );

  const exercises = useLiveQuery(
    () => workoutsDb.exercises.filter((ex) => ex.deletedAt === null).toArray(),
    [],
    [] as Exercise[],
  );

  const exerciseById = useMemo(
    () => new Map(exercises.map((ex) => [ex.id, ex])),
    [exercises],
  );

  const exerciseUnits = useMemo(() => {
    const map: Record<string, WeightUnit | null> = {};
    for (const ex of exercises) {
      map[ex.id] = ex.unitOverride;
    }
    return map;
  }, [exercises]);

  const prSummary = useMemo(
    () =>
      detectPersonalRecords(workouts, {
        defaultUnit: 'lb',
        exerciseUnits,
      }),
    [workouts, exerciseUnits],
  );

  const sortedWorkouts = useMemo(
    () =>
      workouts
        .slice()
        .sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt)),
    [workouts],
  );

  const groupedByMonth = useMemo(() => {
    const groups: Array<{ monthKey: string; items: Workout[] }> = [];
    const byKey = new Map<string, Workout[]>();

    for (const w of sortedWorkouts) {
      const d = new Date(w.completedAt);
      const monthKey = d.toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
      });
      let bucket = byKey.get(monthKey);
      if (!bucket) {
        bucket = [];
        byKey.set(monthKey, bucket);
        groups.push({ monthKey, items: bucket });
      }
      bucket.push(w);
    }

    return groups;
  }, [sortedWorkouts]);

  const selectedWorkout = useMemo(
    () => (selectedWorkoutId ? workouts.find((w) => w.id === selectedWorkoutId) ?? null : null),
    [selectedWorkoutId, workouts],
  );

  return (
    <LargeTitleScreen title="History">
      {/* Count + sync status strip */}
      <div className="flex items-center justify-between px-4 pb-2 pt-1 text-footnote text-label-secondary">
        <span className="tabular-nums">
          {sortedWorkouts.length}{' '}
          {sortedWorkouts.length === 1 ? 'workout' : 'workouts'}
        </span>

        <button
          type="button"
          onClick={() => void syncStatus.syncNow()}
          className="inline-flex items-center gap-1.5 text-footnote text-label-secondary hover:text-label cursor-pointer"
          data-testid="sync-status"
        >
          {syncStatus.state === 'offline' ? (
            <>
              <CloudOff className="h-3.5 w-3.5 text-ios-orange" />
              <span>
                Offline
                {syncStatus.pendingCount > 0 ? ` · ${syncStatus.pendingCount} pending` : ''}
              </span>
            </>
          ) : syncStatus.state === 'syncing' ? (
            <>
              <RefreshCw className="h-3.5 w-3.5 animate-spin text-tint" />
              <span>Syncing…</span>
            </>
          ) : syncStatus.pendingCount > 0 ? (
            <>
              <Cloud className="h-3.5 w-3.5 text-tint" />
              <span>{syncStatus.pendingCount} pending</span>
            </>
          ) : (
            <>
              <Cloud className="h-3.5 w-3.5 text-ios-green" />
              <span>Synced</span>
            </>
          )}
        </button>
      </div>

      {sortedWorkouts.length === 0 ? (
        <div className="pt-2">
          <InsetGroup>
            <InsetRow
              leading={
                <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-fill-tertiary text-label-secondary">
                  <Clock className="h-5 w-5" />
                </div>
              }
            >
              <div className="text-headline text-label">No workouts logged</div>
              <div className="text-subhead text-label-secondary">
                Completed sessions and personal records will appear here.
              </div>
            </InsetRow>
          </InsetGroup>
        </div>
      ) : (
        <div className="space-y-6 pb-6">
          {groupedByMonth.map(({ monthKey, items }) => (
            <section key={monthKey} aria-label={monthKey}>
              <div className="flex items-baseline justify-between px-4 pb-2">
                <h2 className="text-title3 text-label">{monthKey}</h2>
                <span className="text-subhead text-label-secondary tabular-nums">
                  {items.length} {items.length === 1 ? 'workout' : 'workouts'}
                </span>
              </div>

              <div className="space-y-4 px-4">
                {items.map((workout) => {
                  const stats = computeWorkoutStats(workout);
                  const workoutPRs = prSummary.byWorkoutId[workout.id] ?? [];
                  const prExerciseIds = new Set(workoutPRs.map((pr) => pr.exerciseId));
                  const dateLabel = new Date(workout.completedAt).toLocaleDateString('en-US', {
                    weekday: 'long',
                    month: 'short',
                    day: 'numeric',
                  });
                  const summaryUnit: WeightUnit =
                    workout.exercises.find((ex) => ex.unitOverride)?.unitOverride ??
                    exerciseById.get(workout.exercises[0]?.exerciseId ?? '')?.unitOverride ??
                    'lb';

                  return (
                    <article
                      key={workout.id}
                      data-testid="history-workout-card"
                      className="overflow-hidden rounded-[12px] bg-grouped-cell"
                    >
                      {/* Main clickable card header + stats */}
                      <button
                        type="button"
                        onClick={() => setSelectedWorkoutId(workout.id)}
                        className="block w-full px-4 pt-3.5 pb-3 text-left active:bg-fill/40 transition-colors cursor-pointer"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-headline text-label">{workout.name}</h3>
                          {workoutPRs.length > 0 ? (
                            <PrBadge
                              label={
                                workoutPRs.length === 1 ? '1 PR' : `${workoutPRs.length} PRs`
                              }
                            />
                          ) : null}
                        </div>
                        <div className="mt-0.5 text-subhead text-label-secondary">{dateLabel}</div>

                        <div className="mt-3 flex flex-wrap gap-6 text-footnote text-label-secondary">
                          <div>
                            <div className="text-headline text-label tabular-nums">
                              {formatDurationSummary(stats.durationSeconds)}
                            </div>
                            <div>Duration</div>
                          </div>
                          <div>
                            <div className="text-headline text-label tabular-nums">
                              {formatWeightValue(stats.totalVolume)} {summaryUnit}
                            </div>
                            <div>Volume</div>
                          </div>
                          <div>
                            <div className="text-headline text-label tabular-nums">
                              {stats.completedSets}
                            </div>
                            <div>Sets</div>
                          </div>
                        </div>
                      </button>

                      {/* Exercise summary rows */}
                      {workout.exercises.length > 0 ? (
                        <div className="border-t border-separator/40 divide-y divide-separator/40">
                          {workout.exercises.map((item) => {
                            const exercise = exerciseById.get(item.exerciseId);
                            const unit: WeightUnit =
                              item.unitOverride ?? exercise?.unitOverride ?? 'lb';
                            const completedCount = item.sets.filter((s) => s.isCompleted).length;
                            const setCount = completedCount > 0 ? completedCount : item.sets.length;
                            const bestSet = pickBestSet(item.sets);
                            const hasPr = prExerciseIds.has(item.exerciseId);

                            return (
                              <button
                                key={item.id}
                                type="button"
                                onClick={() => {
                                  if (exercise) {
                                    setSelectedExercise(exercise);
                                  } else {
                                    setSelectedWorkoutId(workout.id);
                                  }
                                }}
                                className="flex min-h-[44px] w-full items-center justify-between gap-2 px-4 py-2 text-left text-subhead active:bg-fill/40 transition-colors cursor-pointer"
                              >
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <span className="shrink-0 text-label-secondary tabular-nums">
                                    {setCount} ×
                                  </span>
                                  <span className="truncate text-label">
                                    {exercise?.name ?? 'Exercise'}
                                  </span>
                                  {hasPr ? <PrBadge /> : null}
                                </span>
                                <span className="shrink-0 text-label-secondary tabular-nums">
                                  {formatBestSetShort(bestSet, exercise, unit)}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      <WorkoutDetailSheet
        open={selectedWorkout !== null}
        workout={selectedWorkout}
        exerciseById={exerciseById}
        workoutPRs={selectedWorkout ? (prSummary.byWorkoutId[selectedWorkout.id] ?? []) : []}
        prBySetId={prSummary.bySetId}
        onClose={() => setSelectedWorkoutId(null)}
        onSelectExercise={(exercise) => {
          setSelectedWorkoutId(null);
          setSelectedExercise(exercise);
        }}
      />

      <ExerciseDetailSheet
        open={selectedExercise !== null}
        exercise={selectedExercise}
        onClose={() => setSelectedExercise(null)}
      />
    </LargeTitleScreen>
  );
}
