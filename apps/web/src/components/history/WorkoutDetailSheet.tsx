import {
  PERSONAL_RECORD_LABELS,
  SET_TYPE_LABELS,
  computeWorkoutStats,
  type Exercise,
  type ExerciseTrackingType,
  type PersonalRecord,
  type SetType,
  type WeightUnit,
  type Workout,
  type WorkoutExercise,
  type WorkoutSet,
} from '@workouts/shared';
import {
  Check,
  ChevronRight,
  Plus,
  Trash2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { ExercisePickerSheet } from '@/components/routines/ExercisePickerSheet';
import { ActionSheet, type ActionSheetOption } from '@/components/ui/action-sheet';
import { Button } from '@/components/ui/button';
import { InsetGroup, InsetGroupHeader, InsetRow } from '@/components/ui/grouped-list';
import { Input } from '@/components/ui/input';
import { Sheet } from '@/components/ui/sheet';
import { cn } from '@/lib/cn';
import {
  createEmptyWorkoutSet,
  deleteCompletedWorkout,
  updateCompletedWorkout,
} from '@/sync/workout-repo';
import {
  PrBadge,
  formatDurationClock,
  formatDurationSummary,
  formatWeightValue,
} from './PrBadge';

export interface WorkoutDetailSheetProps {
  open: boolean;
  workout: Workout | null;
  exerciseById: Map<string, Exercise>;
  workoutPRs: PersonalRecord[];
  prBySetId: Record<string, PersonalRecord[]>;
  onClose: () => void;
  onSelectExercise?: (exercise: Exercise) => void;
}

function parseNullableNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function parseNullableInt(raw: string): number | null {
  const parsed = parseNullableNumber(raw);
  return parsed === null ? null : Math.round(parsed);
}

function parseDurationInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.includes(':')) {
    const parts = trimmed.split(':');
    if (parts.length === 2) {
      const mins = Number(parts[0]);
      const secs = Number(parts[1]);
      if (Number.isFinite(mins) && Number.isFinite(secs) && mins >= 0 && secs >= 0) {
        return Math.round(mins * 60 + secs);
      }
      return null;
    }
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : null;
}

function formatSetDisplay(
  set: WorkoutSet,
  trackingType: ExerciseTrackingType,
  unit: WeightUnit,
): string {
  switch (trackingType) {
    case 'weight_reps':
      if (set.weight !== null && set.reps !== null) {
        return `${formatWeightValue(set.weight)} ${unit} × ${set.reps}`;
      }
      if (set.reps !== null) return `${set.reps} reps`;
      if (set.weight !== null) return `${formatWeightValue(set.weight)} ${unit}`;
      return '—';
    case 'bodyweight':
      if (set.reps !== null) {
        return set.weight && set.weight > 0
          ? `+${formatWeightValue(set.weight)} ${unit} × ${set.reps}`
          : `BW × ${set.reps}`;
      }
      return '—';
    case 'assisted_bodyweight':
      if (set.reps !== null) {
        return set.weight && set.weight > 0
          ? `-${formatWeightValue(set.weight)} ${unit} × ${set.reps}`
          : `BW × ${set.reps}`;
      }
      return '—';
    case 'duration':
      return set.durationSeconds !== null ? formatDurationClock(set.durationSeconds) : '—';
    case 'distance_duration': {
      const parts: string[] = [];
      if (set.distance !== null) parts.push(`${formatWeightValue(set.distance)}`);
      if (set.durationSeconds !== null) parts.push(formatDurationClock(set.durationSeconds));
      return parts.length > 0 ? parts.join(' · ') : '—';
    }
  }
}

export function WorkoutDetailSheet({
  open,
  workout,
  exerciseById,
  workoutPRs,
  prBySetId,
  onClose,
  onSelectExercise,
}: WorkoutDetailSheetProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState<Workout | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [setTypeTarget, setSetTypeTarget] = useState<{
    exerciseItemId: string;
    setId: string;
  } | null>(null);

  useEffect(() => {
    if (!open || !workout) return;
    setIsEditing(false);
    setDraft(structuredClone(workout));
    setSaving(false);
    setError(null);
    setConfirmDelete(false);
    setPickerOpen(false);
    setSetTypeTarget(null);
  }, [open, workout]);

  if (!open || !workout || !draft) return null;

  const activeData = isEditing ? draft : workout;
  const stats = computeWorkoutStats(activeData);
  const completedDate = new Date(activeData.completedAt);
  const dateLabel = completedDate.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const timeLabel = completedDate.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });

  // Derive display unit from first weighted exercise or fallback 'lb'
  const summaryUnit: WeightUnit =
    activeData.exercises.find((ex) => ex.unitOverride)?.unitOverride ??
    exerciseById.get(activeData.exercises[0]?.exerciseId ?? '')?.unitOverride ??
    'lb';

  const handleSave = async () => {
    if (saving) return;
    if (!draft.name.trim()) {
      setError('Enter a workout name.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await updateCompletedWorkout(draft);
      setIsEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save workout');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await deleteCompletedWorkout(workout.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete workout');
      setSaving(false);
    }
  };

  const updateExercise = (
    itemId: string,
    updater: (ex: WorkoutExercise) => WorkoutExercise,
  ) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        exercises: prev.exercises.map((ex) => (ex.id === itemId ? updater(ex) : ex)),
      };
    });
  };

  const updateSet = (itemId: string, setId: string, patch: Partial<WorkoutSet>) => {
    updateExercise(itemId, (ex) => ({
      ...ex,
      sets: ex.sets.map((s) => (s.id === setId ? { ...s, ...patch } : s)),
    }));
  };

  const addSet = (itemId: string) => {
    updateExercise(itemId, (ex) => {
      const last = ex.sets[ex.sets.length - 1];
      return {
        ...ex,
        sets: [
          ...ex.sets,
          createEmptyWorkoutSet({
            weight: last?.weight ?? null,
            reps: last?.reps ?? null,
            durationSeconds: last?.durationSeconds ?? null,
            distance: last?.distance ?? null,
            isCompleted: true,
            completedAt: draft.completedAt,
          }),
        ],
      };
    });
  };

  const deleteSet = (itemId: string, setId: string) => {
    updateExercise(itemId, (ex) => ({
      ...ex,
      sets: ex.sets.filter((s) => s.id !== setId),
    }));
  };

  const removeExercise = (itemId: string) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            exercises: prev.exercises.filter((ex) => ex.id !== itemId),
          }
        : prev,
    );
  };

  const handleAddExercise = (exercise: Exercise) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            exercises: [
              ...prev.exercises,
              {
                id: crypto.randomUUID(),
                exerciseId: exercise.id,
                sortOrder: prev.exercises.length,
                restTimerSeconds: 90,
                unitOverride: exercise.unitOverride ?? null,
                supersetGroupId: null,
                notes: null,
                sets: [
                  createEmptyWorkoutSet({
                    isCompleted: true,
                    completedAt: prev.completedAt,
                  }),
                ],
              },
            ],
          }
        : prev,
    );
  };

  const setTypeMenuOptions: ActionSheetOption[] = setTypeTarget
    ? [
        ...(['warmup', 'normal', 'failure', 'drop'] as SetType[]).map((type) => ({
          label: SET_TYPE_LABELS[type],
          onSelect: () => updateSet(setTypeTarget.exerciseItemId, setTypeTarget.setId, { setType: type }),
        })),
        {
          label: 'Delete set',
          destructive: true,
          onSelect: () => deleteSet(setTypeTarget.exerciseItemId, setTypeTarget.setId),
        },
      ]
    : [];

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        title={isEditing ? 'Edit workout' : workout.name}
        leading={
          isEditing ? (
            <Button
              variant="plain"
              onClick={() => {
                setDraft(structuredClone(workout));
                setIsEditing(false);
                setError(null);
              }}
              className="-ml-2"
            >
              Cancel
            </Button>
          ) : (
            <Button variant="plain" onClick={onClose} className="-ml-2">
              Done
            </Button>
          )
        }
        trailing={
          isEditing ? (
            <Button
              variant="plain"
              onClick={() => void handleSave()}
              disabled={saving || !draft.name.trim()}
              className="-mr-2 font-semibold"
            >
              Save
            </Button>
          ) : (
            <Button
              variant="plain"
              onClick={() => {
                setDraft(structuredClone(workout));
                setIsEditing(true);
              }}
              className="-mr-2 font-semibold"
            >
              Edit
            </Button>
          )
        }
      >
        <div className="pt-3" data-testid="workout-detail-sheet">
          {error ? (
            <div className="mx-4 mb-3 rounded-[10px] bg-ios-red/15 px-4 py-3 text-subhead text-ios-red">
              {error}
            </div>
          ) : null}

          {/* Summary header or Name/Notes inputs when editing */}
          {isEditing ? (
            <>
              <InsetGroupHeader>Workout</InsetGroupHeader>
              <InsetGroup>
                <InsetRow className="py-1">
                  <Input
                    aria-label="Edit workout name"
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    maxLength={120}
                    placeholder="Workout name"
                  />
                </InsetRow>
                <InsetRow className="py-2">
                  <textarea
                    aria-label="Edit workout notes"
                    value={draft.notes ?? ''}
                    onChange={(e) => setDraft({ ...draft, notes: e.target.value || null })}
                    rows={2}
                    maxLength={2000}
                    placeholder="Workout notes…"
                    className="w-full resize-none bg-transparent text-body text-label placeholder:text-label-tertiary focus:outline-none"
                  />
                </InsetRow>
              </InsetGroup>
            </>
          ) : (
            <div className="mx-4 rounded-[12px] bg-grouped-cell p-4">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-title3 text-label">{workout.name}</h3>
                {workoutPRs.length > 0 ? (
                  <PrBadge
                    label={workoutPRs.length === 1 ? '1 PR' : `${workoutPRs.length} PRs`}
                  />
                ) : null}
              </div>
              <p className="mt-0.5 text-subhead text-label-secondary">
                {dateLabel} · {timeLabel}
              </p>

              <div className="mt-3 grid grid-cols-3 gap-3 border-t border-separator/50 pt-3">
                <div>
                  <div className="text-headline text-label tabular-nums">
                    {formatDurationSummary(stats.durationSeconds)}
                  </div>
                  <div className="text-footnote text-label-secondary">Duration</div>
                </div>
                <div>
                  <div className="text-headline text-label tabular-nums">
                    {formatWeightValue(stats.totalVolume)} {summaryUnit}
                  </div>
                  <div className="text-footnote text-label-secondary">Volume</div>
                </div>
                <div>
                  <div className="text-headline text-label tabular-nums">
                    {stats.completedSets}
                  </div>
                  <div className="text-footnote text-label-secondary">Sets</div>
                </div>
              </div>

              {workout.notes ? (
                <p className="mt-3 border-t border-separator/50 pt-3 text-subhead text-label-secondary whitespace-pre-wrap">
                  {workout.notes}
                </p>
              ) : null}
            </div>
          )}

          {/* Exercises & Sets */}
          <div className="mt-4 space-y-4">
            {activeData.exercises.map((item, exIndex) => {
              const exercise = exerciseById.get(item.exerciseId);
              const trackingType: ExerciseTrackingType = exercise?.trackingType ?? 'weight_reps';
              const unit: WeightUnit = item.unitOverride ?? exercise?.unitOverride ?? 'lb';
              const exerciseSessionPRs = workoutPRs.filter(
                (pr) => pr.exerciseId === item.exerciseId && pr.type === 'best_session_volume',
              );

              let normalCounter = 0;

              return (
                <div
                  key={item.id}
                  data-testid={`detail-exercise-${exIndex}`}
                  className="mx-4 overflow-hidden rounded-[12px] bg-grouped-cell"
                >
                  {/* Exercise Header */}
                  <div className="flex items-center justify-between gap-2 px-4 pt-3.5 pb-2">
                    <div className="min-w-0 flex-1">
                      {!isEditing && exercise && onSelectExercise ? (
                        <button
                          type="button"
                          onClick={() => onSelectExercise(exercise)}
                          className="inline-flex max-w-full items-center gap-1 text-left text-headline text-tint active:opacity-60 cursor-pointer"
                        >
                          <span className="truncate">{exercise.name}</span>
                          <ChevronRight className="h-4 w-4 shrink-0" />
                        </button>
                      ) : (
                        <div className="truncate text-headline text-tint">
                          {exercise?.name ?? 'Exercise'}
                        </div>
                      )}
                      {exerciseSessionPRs.length > 0 && !isEditing ? (
                        <div className="mt-1 flex flex-wrap gap-1">
                          <PrBadge label="Best session volume" />
                        </div>
                      ) : null}
                    </div>

                    {isEditing ? (
                      <button
                        type="button"
                        aria-label={`Remove ${exercise?.name ?? 'exercise'}`}
                        onClick={() => removeExercise(item.id)}
                        className="flex h-[36px] w-[36px] items-center justify-center rounded-full text-ios-red active:bg-fill cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    ) : null}
                  </div>

                  {item.notes && !isEditing ? (
                    <div className="px-4 pb-2 text-footnote text-label-secondary">{item.notes}</div>
                  ) : null}

                  {/* Sets */}
                  <div className="divide-y divide-separator/40">
                    {item.sets.map((set, setIndex) => {
                      const badgeText =
                        set.setType === 'normal'
                          ? String(++normalCounter)
                          : set.setType === 'warmup'
                            ? 'W'
                            : set.setType === 'failure'
                              ? 'F'
                              : 'D';

                      const badgeColorClass =
                        set.setType === 'warmup'
                          ? 'text-set-warmup bg-[color-mix(in_srgb,var(--set-warmup)_16%,transparent)]'
                          : set.setType === 'failure'
                            ? 'text-set-failure bg-[color-mix(in_srgb,var(--set-failure)_16%,transparent)]'
                            : set.setType === 'drop'
                              ? 'text-set-drop bg-[color-mix(in_srgb,var(--set-drop)_16%,transparent)]'
                              : 'text-label bg-fill-tertiary';

                      const setPRs = !isEditing ? (prBySetId[set.id] ?? []) : [];

                      if (!isEditing) {
                        return (
                          <div
                            key={set.id}
                            data-testid={`detail-set-${exIndex}-${setIndex}`}
                            className="flex min-h-[44px] items-center justify-between gap-2 px-4 py-2"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span
                                className={cn(
                                  'flex h-[26px] w-[28px] shrink-0 items-center justify-center rounded-[7px] text-footnote font-semibold tabular-nums',
                                  badgeColorClass,
                                )}
                              >
                                {badgeText}
                              </span>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span
                                    className={cn(
                                      'text-body font-semibold tabular-nums',
                                      set.isCompleted ? 'text-label' : 'text-label-tertiary line-through',
                                    )}
                                  >
                                    {formatSetDisplay(set, trackingType, unit)}
                                  </span>
                                  {set.rpe !== null ? (
                                    <span className="text-footnote font-semibold text-rpe tabular-nums">
                                      RPE {set.rpe}
                                    </span>
                                  ) : null}
                                </div>
                                {setPRs.length > 0 ? (
                                  <div className="mt-1 flex flex-wrap gap-1">
                                    {setPRs.map((pr) => (
                                      <PrBadge
                                        key={pr.type}
                                        label={PERSONAL_RECORD_LABELS[pr.type]}
                                      />
                                    ))}
                                  </div>
                                ) : null}
                              </div>
                            </div>
                          </div>
                        );
                      }

                      // Edit mode set row
                      return (
                        <div
                          key={set.id}
                          data-testid={`edit-set-${exIndex}-${setIndex}`}
                          className="flex min-h-[48px] items-center gap-2 px-3 py-1.5"
                        >
                          <button
                            type="button"
                            aria-label={`Set ${setIndex + 1} type`}
                            onClick={() =>
                              setSetTypeTarget({ exerciseItemId: item.id, setId: set.id })
                            }
                            className="flex h-[40px] w-[36px] shrink-0 items-center justify-center cursor-pointer"
                          >
                            <span
                              className={cn(
                                'flex h-[28px] w-[30px] items-center justify-center rounded-[8px] text-subhead font-semibold tabular-nums',
                                badgeColorClass,
                              )}
                            >
                              {badgeText}
                            </span>
                          </button>

                          {trackingType === 'duration' ? (
                            <input
                              type="text"
                              aria-label={`Edit set ${setIndex + 1} duration`}
                              defaultValue={
                                set.durationSeconds !== null
                                  ? formatDurationClock(set.durationSeconds)
                                  : ''
                              }
                              onChange={(e) =>
                                updateSet(item.id, set.id, {
                                  durationSeconds: parseDurationInput(e.target.value),
                                })
                              }
                              placeholder="0:00"
                              className="h-[38px] flex-1 rounded-[8px] bg-fill-tertiary px-2 text-center text-body font-semibold text-label tabular-nums focus:outline-none focus:ring-2 focus:ring-tint"
                            />
                          ) : trackingType === 'distance_duration' ? (
                            <>
                              <input
                                type="text"
                                inputMode="decimal"
                                aria-label={`Edit set ${setIndex + 1} distance`}
                                defaultValue={set.distance !== null ? String(set.distance) : ''}
                                onChange={(e) =>
                                  updateSet(item.id, set.id, {
                                    distance: parseNullableNumber(e.target.value),
                                  })
                                }
                                placeholder="Dist"
                                className="h-[38px] w-full flex-1 rounded-[8px] bg-fill-tertiary px-2 text-center text-body font-semibold text-label tabular-nums focus:outline-none focus:ring-2 focus:ring-tint"
                              />
                              <input
                                type="text"
                                aria-label={`Edit set ${setIndex + 1} duration`}
                                defaultValue={
                                  set.durationSeconds !== null
                                    ? formatDurationClock(set.durationSeconds)
                                    : ''
                                }
                                onChange={(e) =>
                                  updateSet(item.id, set.id, {
                                    durationSeconds: parseDurationInput(e.target.value),
                                  })
                                }
                                placeholder="0:00"
                                className="h-[38px] w-full flex-1 rounded-[8px] bg-fill-tertiary px-2 text-center text-body font-semibold text-label tabular-nums focus:outline-none focus:ring-2 focus:ring-tint"
                              />
                            </>
                          ) : (
                            <>
                              <input
                                type="text"
                                inputMode="decimal"
                                aria-label={`Edit set ${setIndex + 1} weight`}
                                value={set.weight !== null ? String(set.weight) : ''}
                                onChange={(e) =>
                                  updateSet(item.id, set.id, {
                                    weight: parseNullableNumber(e.target.value),
                                  })
                                }
                                placeholder={unit}
                                className="h-[38px] w-full flex-1 rounded-[8px] bg-fill-tertiary px-2 text-center text-body font-semibold text-label tabular-nums focus:outline-none focus:ring-2 focus:ring-tint"
                              />
                              <input
                                type="text"
                                inputMode="numeric"
                                aria-label={`Edit set ${setIndex + 1} reps`}
                                value={set.reps !== null ? String(set.reps) : ''}
                                onChange={(e) =>
                                  updateSet(item.id, set.id, {
                                    reps: parseNullableInt(e.target.value),
                                  })
                                }
                                placeholder="Reps"
                                className="h-[38px] w-full flex-1 rounded-[8px] bg-fill-tertiary px-2 text-center text-body font-semibold text-label tabular-nums focus:outline-none focus:ring-2 focus:ring-tint"
                              />
                            </>
                          )}

                          <button
                            type="button"
                            aria-label={`Toggle set ${setIndex + 1} completed`}
                            aria-pressed={set.isCompleted}
                            onClick={() =>
                              updateSet(item.id, set.id, {
                                isCompleted: !set.isCompleted,
                                completedAt: !set.isCompleted ? draft.completedAt : null,
                              })
                            }
                            className="flex h-[40px] w-[40px] shrink-0 items-center justify-center cursor-pointer"
                          >
                            <span
                              className={cn(
                                'flex h-[28px] w-[30px] items-center justify-center rounded-[8px] transition-colors',
                                set.isCompleted
                                  ? 'bg-ios-green text-white'
                                  : 'bg-fill-tertiary text-label-tertiary',
                              )}
                            >
                              <Check className="h-4 w-4" strokeWidth={3} />
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {isEditing ? (
                    <div className="px-4 py-2.5">
                      <button
                        type="button"
                        onClick={() => addSet(item.id)}
                        className="flex min-h-[38px] w-full items-center justify-center gap-1 rounded-[8px] bg-fill-tertiary text-subhead font-semibold text-tint active:opacity-70 cursor-pointer"
                      >
                        <Plus className="h-4 w-4" />
                        Add set
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          {isEditing ? (
            <div className="mx-4 mt-4 space-y-3">
              <Button
                variant="secondary"
                fullWidth
                onClick={() => setPickerOpen(true)}
              >
                <Plus className="h-4 w-4" />
                Add exercise
              </Button>
              <Button fullWidth onClick={() => void handleSave()} disabled={saving}>
                Save changes
              </Button>
            </div>
          ) : (
            <div className="mx-4 mt-6">
              {confirmDelete ? (
                <div className="rounded-[12px] bg-grouped-cell p-4">
                  <p className="mb-3 text-center text-subhead text-label-secondary">
                    Delete “{workout.name}”? It will be removed from your history across all devices.
                  </p>
                  <div className="flex gap-2">
                    <Button
                      variant="secondary"
                      fullWidth
                      onClick={() => setConfirmDelete(false)}
                      disabled={saving}
                    >
                      Keep
                    </Button>
                    <Button
                      variant="destructive"
                      fullWidth
                      onClick={() => void handleDelete()}
                      disabled={saving}
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  variant="plainDestructive"
                  fullWidth
                  onClick={() => setConfirmDelete(true)}
                  className="min-h-[48px] rounded-[12px] bg-grouped-cell font-semibold"
                >
                  <Trash2 className="h-4 w-4" />
                  Delete workout
                </Button>
              )}
            </div>
          )}
        </div>
      </Sheet>

      <ActionSheet
        open={setTypeTarget !== null}
        title="Set type"
        options={setTypeMenuOptions}
        onClose={() => setSetTypeTarget(null)}
      />

      <ExercisePickerSheet
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onSelectExercise={handleAddExercise}
        selectedExerciseIds={new Set(draft.exercises.map((ex) => ex.exerciseId))}
      />
    </>
  );
}
