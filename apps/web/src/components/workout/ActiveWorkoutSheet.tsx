import {
  formatTimer,
  PERSONAL_RECORD_LABELS,
  SET_TYPE_LABELS,
  detectLiveSetPRs,
  detectPersonalRecords,
  type ActiveWorkoutDraft,
  type Exercise,
  type ExerciseTrackingType,
  type Routine,
  type SetType,
  type WeightUnit,
  type Workout,
  type WorkoutExercise,
  type WorkoutSet,
  formatDuration,
  formatSet,
  formatWeight,
  parseDurationInput,
  parseIntInput,
  parseNumberInput,
} from '@workouts/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Check,
  ChevronDown,
  Clock,
  Disc3,
  Dumbbell,
  Link2,
  MoreHorizontal,
  Plus,
  Sun,
  Timer,
} from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { playExitSnapshot, usePresence } from '@/lib/motion';
import { PrBadge } from '@/components/history/PrBadge';
import { ExercisePickerSheet } from '@/components/routines/ExercisePickerSheet';
import { ActionSheet, type ActionSheetOption } from '@/components/ui/action-sheet';
import { Button } from '@/components/ui/button';
import { Sheet } from '@/components/ui/sheet';
import { workoutsDb } from '@/db/workouts-db';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { unlockAudioContext } from '@/lib/web-audio';
import { useWeightUnits } from '@/lib/units';
import { setTypeBadge } from '@/lib/set-type-badge';
import { useUserPreferences } from '@/sync/preferences-repo';
import {
  cleanupOrphanWorkoutSupersets,
  createEmptyWorkoutSet,
  discardActiveWorkout,
  finishActiveWorkout,
  getPreviousPerformance,
  hasRoutineStructureChanged,
  updateActiveWorkout,
} from '@/sync/workout-repo';
import {
  useActiveWorkout,
  useElapsedSeconds,
} from './ActiveWorkoutContext';
import { PlateCalculatorSheet } from './PlateCalculatorSheet';
import { RestTimerBar } from './RestTimerBar';

const MANUAL_TIMER_PRESETS: Array<{ label: string; seconds: number }> = [
  { label: '1:00 (60s)', seconds: 60 },
  { label: '1:30 (90s)', seconds: 90 },
  { label: '2:00 (120s)', seconds: 120 },
  { label: '3:00 (180s)', seconds: 180 },
];

const REST_TIMER_OPTIONS: Array<{ label: string; seconds: number | null }> = [
  { label: 'Off', seconds: null },
  { label: '0:30', seconds: 30 },
  { label: '0:45', seconds: 45 },
  { label: '1:00', seconds: 60 },
  { label: '1:30', seconds: 90 },
  { label: '2:00', seconds: 120 },
  { label: '2:30', seconds: 150 },
  { label: '3:00', seconds: 180 },
  { label: '4:00', seconds: 240 },
  { label: '5:00', seconds: 300 },
];

const RPE_VALUES = [6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10] as const;

interface ExerciseDisplayGroup {
  supersetGroupId: string | null;
  items: Array<{ item: WorkoutExercise; index: number }>;
}

function groupExercisesForDisplay(items: WorkoutExercise[]): ExerciseDisplayGroup[] {
  const groups: ExerciseDisplayGroup[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    const prevGroup = groups[groups.length - 1];
    if (
      item.supersetGroupId !== null &&
      prevGroup &&
      prevGroup.supersetGroupId === item.supersetGroupId
    ) {
      prevGroup.items.push({ item, index: i });
    } else {
      groups.push({
        supersetGroupId: item.supersetGroupId,
        items: [{ item, index: i }],
      });
    }
  }
  return groups;
}

export function ActiveWorkoutSheet() {
  const { user } = useAuth();
  const { preferences } = useUserPreferences();
  const {
    activeWorkout,
    isExpanded,
    minimizeActiveWorkout,
    extensions,
    startRestTimer,
    skipRestTimer,
    wakeLockSupported,
    wakeLockEnabled,
    toggleWakeLock,
  } = useActiveWorkout();
  const elapsedSeconds = useElapsedSeconds(activeWorkout?.startedAt ?? null);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [manualTimerOpen, setManualTimerOpen] = useState(false);
  const [plateCalcTarget, setPlateCalcTarget] = useState<{
    weight: number | null;
    unit: WeightUnit;
    exerciseName: string | null;
    applyTo?: { exerciseItemId: string; setId: string };
  } | null>(null);
  const [setTypeTarget, setSetTypeTarget] = useState<{
    exerciseItemId: string;
    setId: string;
  } | null>(null);
  const [rpeTarget, setRpeTarget] = useState<{
    exerciseItemId: string;
    setId: string;
    currentRpe: number | null;
  } | null>(null);
  const [exerciseMenuTarget, setExerciseMenuTarget] = useState<{
    item: WorkoutExercise;
    index: number;
  } | null>(null);
  const [restTimerTargetId, setRestTimerTargetId] = useState<string | null>(null);
  const [visibleNotesIds, setVisibleNotesIds] = useState<Record<string, boolean>>({});
  const [rawInputOverrides, setRawInputOverrides] = useState<Record<string, string>>({});
  const justFocusedInputRef = useRef<HTMLInputElement | null>(null);

  const selectAllInputProps = {
    onFocus: (e: ReactFocusEvent<HTMLInputElement>) => {
      const input = e.currentTarget;
      justFocusedInputRef.current = input;
      if (!input.value) return;
      input.select();
      window.requestAnimationFrame(() => {
        if (document.activeElement === input) {
          input.setSelectionRange(0, input.value.length);
        }
      });
    },
    onMouseUp: (e: ReactMouseEvent<HTMLInputElement>) => {
      if (justFocusedInputRef.current === e.currentTarget) {
        justFocusedInputRef.current = null;
        e.preventDefault();
      }
    },
  };

  const [finishConfirmOpen, setFinishConfirmOpen] = useState(false);
  const [updateRoutineChecked, setUpdateRoutineChecked] = useState(true);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const finishAlert = usePresence(finishConfirmOpen, 200);
  const discardAlert = usePresence(discardConfirmOpen, 200);

  // Slide the full-screen workout down when it closes (minimize, finish, discard).
  // Its data is gone after Finish/Discard, so animate a snapshot of the last frame.
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const bodyScrollTop = useRef(0);
  const sheetVisible = Boolean(user && activeWorkout && isExpanded);
  useLayoutEffect(() => {
    if (!sheetVisible) return;
    const node = sheetRef.current;
    return () => {
      playExitSnapshot(node, { className: 'workout-dismiss', scrollTop: bodyScrollTop.current });
    };
  }, [sheetVisible]);

  const exercises = useLiveQuery(
    () => workoutsDb.exercises.filter((ex) => ex.deletedAt === null).toArray(),
    [],
    [] as Exercise[],
  );

  const exerciseById = useMemo(
    () => new Map(exercises.map((ex) => [ex.id, ex])),
    [exercises],
  );

  const priorWorkouts = useLiveQuery(
    () => {
      if (!user) return [] as Workout[];
      return workoutsDb.workouts
        .filter((w) => w.userId === user.id && w.deletedAt === null)
        .toArray();
    },
    [user?.id],
    [] as Workout[],
  );

  const { unitFor, analyticsOptions } = useWeightUnits();

  const priorPRSummary = useMemo(
    () => detectPersonalRecords(priorWorkouts, analyticsOptions),
    [priorWorkouts, analyticsOptions],
  );

  const sourceRoutine = useLiveQuery(
    async () => {
      if (!activeWorkout?.routineId) return null;
      const found = await workoutsDb.routines.get(activeWorkout.routineId);
      return found && found.deletedAt === null ? found : null;
    },
    [activeWorkout?.routineId],
    null as Routine | null,
  );

  // Load previous performance for every exercise in the active workout
  const exerciseIdsKey = useMemo(
    () =>
      activeWorkout
        ? Array.from(new Set(activeWorkout.exercises.map((e) => e.exerciseId)))
            .sort()
            .join(',')
        : '',
    [activeWorkout],
  );

  const [previousByExerciseId, setPreviousByExerciseId] = useState<Map<string, WorkoutSet[]>>(
    () => new Map(),
  );

  useEffect(() => {
    if (!user || !exerciseIdsKey) {
      setPreviousByExerciseId(new Map());
      return;
    }
    let cancelled = false;
    const ids = exerciseIdsKey.split(',').filter(Boolean);
    void Promise.all(
      ids.map(async (exId) => [exId, await getPreviousPerformance(user.id, exId)] as const),
    ).then((entries) => {
      if (!cancelled) {
        setPreviousByExerciseId(new Map(entries));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [user, exerciseIdsKey]);

  const routineChanged = useMemo(
    () => (activeWorkout ? hasRoutineStructureChanged(activeWorkout, sourceRoutine) : false),
    [activeWorkout, sourceRoutine],
  );

  if (!user || !activeWorkout || !isExpanded) {
    return null;
  }

  const displayGroups = groupExercisesForDisplay(activeWorkout.exercises);
  const selectedExerciseIds = new Set(activeWorkout.exercises.map((ex) => ex.exerciseId));
  const completedSetCount = activeWorkout.exercises.reduce(
    (sum, ex) => sum + ex.sets.filter((s) => s.isCompleted).length,
    0,
  );
  const totalSetCount = activeWorkout.exercises.reduce((sum, ex) => sum + ex.sets.length, 0);

  const mutate = (fn: (draft: ActiveWorkoutDraft) => ActiveWorkoutDraft) => {
    void updateActiveWorkout(user.id, fn);
  };

  const openPlateCalculator = (target: {
    weight: number | null;
    unit: WeightUnit;
    exerciseName: string | null;
    applyTo?: { exerciseItemId: string; setId: string };
  }) => {
    setPlateCalcTarget(target);
    extensions.onOpenPlateCalculator?.({
      weight: target.weight,
      unit: target.unit,
      exerciseName: target.exerciseName ?? 'Plate calculator',
    });
  };

  const handleAddExercise = (exercise: Exercise) => {
    mutate((draft) => ({
      ...draft,
      exercises: [
        ...draft.exercises,
        {
          id: crypto.randomUUID(),
          exerciseId: exercise.id,
          sortOrder: draft.exercises.length,
          restTimerSeconds: preferences.defaultRestTimerSeconds,
          unitOverride: exercise.unitOverride ?? null,
          supersetGroupId: null,
          notes: null,
          sets: [createEmptyWorkoutSet()],
        },
      ],
    }));
  };

  const handleRemoveExercise = (itemId: string) => {
    mutate((draft) => ({
      ...draft,
      exercises: cleanupOrphanWorkoutSupersets(draft.exercises.filter((it) => it.id !== itemId)),
    }));
  };

  const handleMoveExercise = (index: number, direction: 'up' | 'down') => {
    const swapIndex = direction === 'up' ? index - 1 : index + 1;
    mutate((draft) => {
      if (swapIndex < 0 || swapIndex >= draft.exercises.length) return draft;
      const next = [...draft.exercises];
      const [moved] = next.splice(index, 1);
      if (!moved) return draft;
      next.splice(swapIndex, 0, moved);
      return {
        ...draft,
        exercises: next.map((it, idx) => ({ ...it, sortOrder: idx })),
      };
    });
  };

  const handleSupersetWithNext = (index: number) => {
    mutate((draft) => {
      const current = draft.exercises[index];
      const nextItem = draft.exercises[index + 1];
      if (!current || !nextItem) return draft;
      const groupId = current.supersetGroupId ?? nextItem.supersetGroupId ?? crypto.randomUUID();
      return {
        ...draft,
        exercises: draft.exercises.map((it, idx) =>
          idx === index || idx === index + 1 ? { ...it, supersetGroupId: groupId } : it,
        ),
      };
    });
  };

  const handleUngroupSuperset = (itemId: string) => {
    mutate((draft) => ({
      ...draft,
      exercises: cleanupOrphanWorkoutSupersets(
        draft.exercises.map((it) => (it.id === itemId ? { ...it, supersetGroupId: null } : it)),
      ),
    }));
  };

  const handleAddSet = (itemId: string) => {
    mutate((draft) => ({
      ...draft,
      exercises: draft.exercises.map((ex) => {
        if (ex.id !== itemId) return ex;
        const last = ex.sets[ex.sets.length - 1];
        return {
          ...ex,
          sets: [
            ...ex.sets,
            createEmptyWorkoutSet({
              setType: 'normal',
              weight: last?.weight ?? null,
              reps: last?.reps ?? null,
              durationSeconds: last?.durationSeconds ?? null,
              distance: last?.distance ?? null,
              rpe: null,
              isCompleted: false,
              completedAt: null,
            }),
          ],
        };
      }),
    }));
  };

  const handleUpdateSet = (itemId: string, setId: string, patch: Partial<WorkoutSet>) => {
    mutate((draft) => ({
      ...draft,
      exercises: draft.exercises.map((ex) =>
        ex.id === itemId
          ? {
              ...ex,
              sets: ex.sets.map((s) => (s.id === setId ? { ...s, ...patch } : s)),
            }
          : ex,
      ),
    }));
  };

  const handleDeleteSet = (itemId: string, setId: string) => {
    mutate((draft) => ({
      ...draft,
      exercises: draft.exercises.map((ex) =>
        ex.id === itemId ? { ...ex, sets: ex.sets.filter((s) => s.id !== setId) } : ex,
      ),
    }));
  };

  const handleCopyPreviousIntoSet = (
    itemId: string,
    setId: string,
    prevSet: WorkoutSet | undefined,
  ) => {
    if (!prevSet) return;
    // Clear any raw text overrides for this set so the copied values display immediately
    setRawInputOverrides((prev) => {
      const next = { ...prev };
      delete next[`${setId}:weight`];
      delete next[`${setId}:reps`];
      delete next[`${setId}:duration`];
      delete next[`${setId}:distance`];
      return next;
    });
    handleUpdateSet(itemId, setId, {
      weight: prevSet.weight,
      reps: prevSet.reps,
      durationSeconds: prevSet.durationSeconds,
      distance: prevSet.distance,
    });
  };

  const handleToggleComplete = (
    item: WorkoutExercise,
    itemIndex: number,
    set: WorkoutSet,
    prevSet: WorkoutSet | undefined,
  ) => {
    const nextCompleted = !set.isCompleted;
    const completedAt = nextCompleted ? new Date().toISOString() : null;

    // Auto-fill empty values from previous performance when checking off a set
    const patch: Partial<WorkoutSet> = {
      isCompleted: nextCompleted,
      completedAt,
    };

    if (nextCompleted && prevSet) {
      if (set.weight === null && prevSet.weight !== null) patch.weight = prevSet.weight;
      if (set.reps === null && prevSet.reps !== null) patch.reps = prevSet.reps;
      if (set.durationSeconds === null && prevSet.durationSeconds !== null) {
        patch.durationSeconds = prevSet.durationSeconds;
      }
      if (set.distance === null && prevSet.distance !== null) patch.distance = prevSet.distance;
    }

    handleUpdateSet(item.id, set.id, patch);

    if (nextCompleted) {
      unlockAudioContext();
      const nextEx = activeWorkout.exercises[itemIndex + 1];
      const isLastInSuperset =
        item.supersetGroupId === null ||
        !nextEx ||
        nextEx.supersetGroupId !== item.supersetGroupId;
      const exercise = exerciseById.get(item.exerciseId);

      if (isLastInSuperset && item.restTimerSeconds !== null && item.restTimerSeconds > 0) {
        void startRestTimer(item.restTimerSeconds, {
          exerciseId: item.exerciseId,
          exerciseName: exercise?.name ?? null,
        });
      }

      if (extensions.onSetCompleted) {
        extensions.onSetCompleted({
          exercise,
          workoutExercise: item,
          set: { ...set, ...patch },
          isLastInSuperset,
        });
      }
    }
  };

  const handleConfirmFinish = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await skipRestTimer();
      await finishActiveWorkout(user.id, {
        updateSourceRoutine: Boolean(sourceRoutine && routineChanged && updateRoutineChecked),
      });
      setFinishConfirmOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDiscard = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await skipRestTimer();
      await discardActiveWorkout();
      setDiscardConfirmOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const setTypeMenuOptions: ActionSheetOption[] = setTypeTarget
    ? [
        ...(['warmup', 'normal', 'failure', 'drop'] as SetType[]).map((type) => ({
          label: SET_TYPE_LABELS[type],
          onSelect: () => handleUpdateSet(setTypeTarget.exerciseItemId, setTypeTarget.setId, { setType: type }),
        })),
        {
          label: 'Delete set',
          destructive: true,
          onSelect: () => handleDeleteSet(setTypeTarget.exerciseItemId, setTypeTarget.setId),
        },
      ]
    : [];

  const exerciseMenuOptions: ActionSheetOption[] = exerciseMenuTarget
    ? (() => {
        const { item, index } = exerciseMenuTarget;
        const hasNext = index < activeWorkout.exercises.length - 1;
        const inSuperset = item.supersetGroupId !== null;
        return [
          {
            label:
              item.restTimerSeconds !== null
                ? `Rest timer (${formatDuration(item.restTimerSeconds, 'clock')})`
                : 'Rest timer (Off)',
            onSelect: () => setRestTimerTargetId(item.id),
          },
          {
            label: item.notes ? 'Edit exercise note' : 'Add exercise note',
            onSelect: () =>
              setVisibleNotesIds((prev) => ({
                ...prev,
                [item.id]: true,
              })),
          },
          {
            label: 'Move up',
            disabled: index <= 0,
            onSelect: () => handleMoveExercise(index, 'up'),
          },
          {
            label: 'Move down',
            disabled: !hasNext,
            onSelect: () => handleMoveExercise(index, 'down'),
          },
          inSuperset
            ? {
                label: 'Ungroup from superset',
                onSelect: () => handleUngroupSuperset(item.id),
              }
            : {
                label: 'Superset with next exercise',
                disabled: !hasNext,
                onSelect: () => handleSupersetWithNext(index),
              },
          {
            label: 'Remove exercise',
            destructive: true,
            onSelect: () => handleRemoveExercise(item.id),
          },
        ];
      })()
    : [];

  const restTimerOptions: ActionSheetOption[] = restTimerTargetId
    ? REST_TIMER_OPTIONS.map((opt) => ({
        label: opt.label,
        onSelect: () =>
          mutate((draft) => ({
            ...draft,
            exercises: draft.exercises.map((ex) =>
              ex.id === restTimerTargetId ? { ...ex, restTimerSeconds: opt.seconds } : ex,
            ),
          })),
      }))
    : [];

  const renderExerciseBlock = (item: WorkoutExercise, index: number) => {
    const exercise = exerciseById.get(item.exerciseId);
    const trackingType: ExerciseTrackingType = exercise?.trackingType ?? 'weight_reps';
    const unit: WeightUnit = unitFor(item.exerciseId, item.unitOverride);
    const prevSets = previousByExerciseId.get(item.exerciseId) ?? [];
    const showNoteInput = Boolean(item.notes) || Boolean(visibleNotesIds[item.id]);
    const isBarbell = exercise?.equipment === 'barbell';

    let normalCounter = 0;

    // Set (40) · Previous (flex) · lb/kg (68) · Reps (56) · RPE (40) · ✓ (44), 6pt gaps (§5.1).
    // Duration-only exercises have a single Time column in the lb/kg slot.
    const gridColsClass =
      trackingType === 'duration'
        ? 'grid-cols-[40px_minmax(0,1fr)_68px_40px_44px]'
        : 'grid-cols-[40px_minmax(0,1fr)_68px_56px_40px_44px]';

    const heaviestPlannedWeight = item.sets.reduce<number | null>((max, s) => {
      if (s.weight === null) return max;
      return max === null || s.weight > max ? s.weight : max;
    }, null);

    return (
      <div key={item.id} data-testid={`active-exercise-${index}`} className="py-3">
        {/* Exercise header */}
        <div className="flex items-center justify-between gap-2 px-4">
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-headline text-tint">
              {exercise?.name ?? 'Exercise'}
            </h3>
            {item.restTimerSeconds !== null ? (
              <div className="mt-0.5 flex items-center gap-1 text-footnote text-label-secondary tabular-nums">
                <Timer className="h-3.5 w-3.5" />
                <span>Rest {formatDuration(item.restTimerSeconds, 'clock')}</span>
              </div>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {isBarbell ? (
              <button
                type="button"
                aria-label={`Plate calculator for ${exercise?.name ?? 'exercise'}`}
                onClick={() =>
                  openPlateCalculator({
                    weight: heaviestPlannedWeight,
                    unit,
                    exerciseName: exercise?.name ?? 'Exercise',
                  })
                }
                className="flex h-[44px] w-[44px] items-center justify-center rounded-full text-tint active:bg-fill cursor-pointer"
              >
                <Disc3 className="h-5 w-5" />
              </button>
            ) : null}

            <button
              type="button"
              aria-label={`Exercise options for ${exercise?.name ?? 'exercise'}`}
              onClick={() => setExerciseMenuTarget({ item, index })}
              className="flex h-[44px] w-[44px] items-center justify-center rounded-full text-label-secondary active:bg-fill cursor-pointer"
            >
              <MoreHorizontal className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Per-exercise note */}
        {showNoteInput ? (
          <div className="px-4 pt-2">
            <input
              type="text"
              aria-label={`Notes for ${exercise?.name ?? 'exercise'}`}
              value={item.notes ?? ''}
              {...selectAllInputProps}
              onChange={(e) => {
                const value = e.target.value;
                mutate((draft) => ({
                  ...draft,
                  exercises: draft.exercises.map((ex) =>
                    ex.id === item.id ? { ...ex, notes: value || null } : ex,
                  ),
                }));
              }}
              placeholder="Add exercise note…"
              className="h-[36px] w-full rounded-[8px] bg-fill-quaternary px-3 text-subhead text-label placeholder:text-label-tertiary focus:outline-none focus:ring-2 focus:ring-tint"
            />
          </div>
        ) : null}

        {/* Set table header */}
        <div
          className={cn(
            'mt-2 grid items-center gap-1.5 px-4 pb-1 text-center text-footnote text-label-secondary',
            gridColsClass,
          )}
        >
          <span>Set</span>
          <span>Previous</span>
          {trackingType === 'weight_reps' ? (
            <>
              <span>{unit}</span>
              <span>Reps</span>
            </>
          ) : trackingType === 'bodyweight' ? (
            <>
              <span>+{unit}</span>
              <span>Reps</span>
            </>
          ) : trackingType === 'assisted_bodyweight' ? (
            <>
              <span>-{unit}</span>
              <span>Reps</span>
            </>
          ) : trackingType === 'duration' ? (
            <span>Time</span>
          ) : (
            <>
              <span>Dist</span>
              <span>Time</span>
            </>
          )}
          <span>RPE</span>
          <span aria-hidden="true" />
        </div>

        {/* Set rows */}
        <div className="space-y-0.5">
          {item.sets.map((set, setIndex) => {
            if (set.setType === 'normal') normalCounter += 1;
            const { text: badgeText, className: badgeColorClass } = setTypeBadge(
              set.setType,
              normalCounter,
            );

            const prevSet = prevSets[setIndex];
            const prevLabel = formatSet(prevSet, trackingType, { style: 'compact' });

            const weightKey = `${set.id}:weight`;
            const repsKey = `${set.id}:reps`;
            const durationKey = `${set.id}:duration`;
            const distanceKey = `${set.id}:distance`;

            const weightValue =
              rawInputOverrides[weightKey] ??
              (set.weight !== null ? formatWeight(set.weight, { style: 'plain' }) : '');
            const repsValue =
              rawInputOverrides[repsKey] ?? (set.reps !== null ? String(set.reps) : '');
            const durationValue =
              rawInputOverrides[durationKey] ??
              (set.durationSeconds !== null ? formatDuration(set.durationSeconds, 'clock') : '');
            const distanceValue =
              rawInputOverrides[distanceKey] ??
              (set.distance !== null ? formatWeight(set.distance, { style: 'plain' }) : '');

            const livePRs = set.isCompleted
              ? detectLiveSetPRs(item.exerciseId, set, priorWorkouts, {
                  ...analyticsOptions,
                  setUnit: unit,
                  priorSummary: priorPRSummary,
                })
              : [];

            return (
              <div key={set.id}>
                {livePRs.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1 px-4 pt-1 pb-0.5">
                    {livePRs.map((prType) => (
                      <PrBadge
                        key={prType}
                        data-testid="live-pr-badge"
                        label={`PR · ${PERSONAL_RECORD_LABELS[prType]}`}
                      />
                    ))}
                  </div>
                ) : null}
                <div
                  data-testid={`set-row-${index}-${setIndex}`}
                  data-completed={set.isCompleted ? 'true' : 'false'}
                  className={cn(
                    'grid min-h-[48px] items-center gap-1.5 px-4 py-1 transition-colors',
                    gridColsClass,
                    set.isCompleted && 'bg-[var(--row-complete)]',
                  )}
                >
                {/* Set type badge */}
                <button
                  type="button"
                  aria-label={`Set ${setIndex + 1} type: ${SET_TYPE_LABELS[set.setType]}`}
                  onClick={() => setSetTypeTarget({ exerciseItemId: item.id, setId: set.id })}
                  className="flex h-[44px] w-full items-center justify-center cursor-pointer"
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

                {/* Previous performance */}
                <button
                  type="button"
                  disabled={!prevSet}
                  aria-label={`Previous performance: ${prevLabel}`}
                  onClick={() => handleCopyPreviousIntoSet(item.id, set.id, prevSet)}
                  className="min-h-[44px] truncate text-center text-subhead text-label-secondary tabular-nums disabled:cursor-default enabled:active:opacity-60 enabled:cursor-pointer"
                >
                  {prevLabel}
                </button>

                {/* Tracking-type specific inputs */}
                {trackingType === 'weight_reps' ||
                trackingType === 'bodyweight' ||
                trackingType === 'assisted_bodyweight' ? (
                  <>
                    <div className="relative flex items-center">
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={`Set ${setIndex + 1} weight in ${unit}`}
                        placeholder={
                          prevSet?.weight !== null && prevSet?.weight !== undefined
                            ? formatWeight(prevSet.weight, { style: 'plain' })
                            : ''
                        }
                        value={weightValue}
                        {...selectAllInputProps}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setRawInputOverrides((prev) => ({ ...prev, [weightKey]: raw }));
                          handleUpdateSet(item.id, set.id, { weight: parseNumberInput(raw) });
                        }}
                        onBlur={() => {
                          setRawInputOverrides((prev) => {
                            const next = { ...prev };
                            delete next[weightKey];
                            return next;
                          });
                        }}
                        className={cn(
                          'h-[40px] w-full rounded-[8px] bg-fill-tertiary text-center text-body font-semibold text-label tabular-nums placeholder:text-label-tertiary focus:outline-none focus:ring-2 focus:ring-tint',
                          isBarbell ? 'pl-1.5 pr-6' : 'px-1.5',
                        )}
                      />
                      {isBarbell ? (
                        <button
                          type="button"
                          aria-label={`Plate calculator for set ${setIndex + 1}`}
                          onClick={() =>
                            openPlateCalculator({
                              weight: set.weight ?? prevSet?.weight ?? null,
                              unit,
                              exerciseName: exercise?.name ?? null,
                              applyTo: { exerciseItemId: item.id, setId: set.id },
                            })
                          }
                          className="absolute right-0.5 flex h-[36px] w-[24px] items-center justify-center rounded-[6px] text-label-tertiary active:bg-fill active:text-tint hover:text-tint cursor-pointer after:absolute after:-inset-y-1 after:-left-3 after:-right-2 after:content-['']"
                        >
                          <Disc3 className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label={`Set ${setIndex + 1} reps`}
                      placeholder={
                        prevSet?.reps !== null && prevSet?.reps !== undefined
                          ? String(prevSet.reps)
                          : ''
                      }
                      value={repsValue}
                      {...selectAllInputProps}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setRawInputOverrides((prev) => ({ ...prev, [repsKey]: raw }));
                        handleUpdateSet(item.id, set.id, { reps: parseIntInput(raw) });
                      }}
                      onBlur={() => {
                        setRawInputOverrides((prev) => {
                          const next = { ...prev };
                          delete next[repsKey];
                          return next;
                        });
                      }}
                      className="h-[40px] w-full rounded-[8px] bg-fill-tertiary px-1.5 text-center text-body font-semibold text-label tabular-nums placeholder:text-label-tertiary focus:outline-none focus:ring-2 focus:ring-tint"
                    />
                  </>
                ) : trackingType === 'duration' ? (
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label={`Set ${setIndex + 1} duration`}
                    placeholder={
                      prevSet?.durationSeconds !== null && prevSet?.durationSeconds !== undefined
                        ? formatDuration(prevSet.durationSeconds, 'clock')
                        : '0:00'
                    }
                    value={durationValue}
                    {...selectAllInputProps}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setRawInputOverrides((prev) => ({ ...prev, [durationKey]: raw }));
                      handleUpdateSet(item.id, set.id, {
                        durationSeconds: parseDurationInput(raw),
                      });
                    }}
                    onBlur={() => {
                      setRawInputOverrides((prev) => {
                        const next = { ...prev };
                        delete next[durationKey];
                        return next;
                      });
                    }}
                    className="h-[40px] w-full rounded-[8px] bg-fill-tertiary px-1.5 text-center text-body font-semibold text-label tabular-nums placeholder:text-label-tertiary focus:outline-none focus:ring-2 focus:ring-tint"
                  />
                ) : (
                  <>
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label={`Set ${setIndex + 1} distance`}
                      placeholder={
                        prevSet?.distance !== null && prevSet?.distance !== undefined
                          ? formatWeight(prevSet.distance, { style: 'plain' })
                          : ''
                      }
                      value={distanceValue}
                      {...selectAllInputProps}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setRawInputOverrides((prev) => ({ ...prev, [distanceKey]: raw }));
                        handleUpdateSet(item.id, set.id, { distance: parseNumberInput(raw) });
                      }}
                      onBlur={() => {
                        setRawInputOverrides((prev) => {
                          const next = { ...prev };
                          delete next[distanceKey];
                          return next;
                        });
                      }}
                      className="h-[40px] w-full rounded-[8px] bg-fill-tertiary px-1.5 text-center text-body font-semibold text-label tabular-nums placeholder:text-label-tertiary focus:outline-none focus:ring-2 focus:ring-tint"
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label={`Set ${setIndex + 1} duration`}
                      placeholder={
                        prevSet?.durationSeconds !== null && prevSet?.durationSeconds !== undefined
                          ? formatDuration(prevSet.durationSeconds, 'clock')
                          : '0:00'
                      }
                      value={durationValue}
                      {...selectAllInputProps}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setRawInputOverrides((prev) => ({ ...prev, [durationKey]: raw }));
                        handleUpdateSet(item.id, set.id, {
                          durationSeconds: parseDurationInput(raw),
                        });
                      }}
                      onBlur={() => {
                        setRawInputOverrides((prev) => {
                          const next = { ...prev };
                          delete next[durationKey];
                          return next;
                        });
                      }}
                      className="h-[40px] w-full rounded-[8px] bg-fill-tertiary px-1.5 text-center text-body font-semibold text-label tabular-nums placeholder:text-label-tertiary focus:outline-none focus:ring-2 focus:ring-tint"
                    />
                  </>
                )}

                {/* RPE picker trigger */}
                <button
                  type="button"
                  aria-label={`Set ${setIndex + 1} RPE: ${set.rpe ?? 'not set'}`}
                  onClick={() =>
                    setRpeTarget({
                      exerciseItemId: item.id,
                      setId: set.id,
                      currentRpe: set.rpe,
                    })
                  }
                  className={cn(
                    'flex h-[44px] w-full items-center justify-center text-subhead font-semibold tabular-nums active:opacity-60 cursor-pointer',
                    set.rpe !== null ? 'text-rpe' : 'text-label-tertiary',
                  )}
                >
                  {set.rpe !== null ? formatWeight(set.rpe, { style: 'plain' }) : '—'}
                </button>

                {/* Completion check-off button */}
                <button
                  type="button"
                  aria-pressed={set.isCompleted}
                  aria-label={`Complete set ${setIndex + 1}`}
                  onClick={() => handleToggleComplete(item, index, set, prevSet)}
                  className="flex h-[44px] w-full items-center justify-center cursor-pointer"
                >
                  <span
                    className={cn(
                      'flex h-[30px] w-[32px] items-center justify-center rounded-[8px] transition-colors',
                      set.isCompleted
                        ? 'bg-ios-green text-white'
                        : 'bg-fill-tertiary text-label-tertiary',
                    )}
                  >
                    <Check className="h-4 w-4" strokeWidth={2.8} />
                  </span>
                </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Add set button */}
        <div className="px-4 pt-2">
          <button
            type="button"
            onClick={() => handleAddSet(item.id)}
            className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-[8px] bg-fill-tertiary text-subhead font-semibold text-label active:bg-fill cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Add set</span>
          </button>
        </div>
      </div>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Active workout"
      data-testid="active-workout-sheet"
      ref={sheetRef}
      className="workout-present fixed inset-0 z-40 flex flex-col bg-bg text-label"
    >
      {/* Translucent iOS Nav Bar */}
      <header
        className="ios-hairline-b fixed inset-x-0 top-0 z-10"
        style={{
          // Fixed, full-width and opaque with no backdrop-filter: the only top bar
          // iOS 26 Home Screen apps don't cover with the system edge blur.
          backgroundColor: 'var(--bar-opaque)',
          paddingTop: 'var(--safe-top)',
          paddingLeft: 'calc(8px + var(--safe-left))',
          paddingRight: 'calc(12px + var(--safe-right))',
        }}
      >
        <div className="grid h-[44px] grid-cols-[1fr_auto_1fr] items-center">
          <div className="flex items-center justify-start gap-0.5">
            <button
              type="button"
              onClick={minimizeActiveWorkout}
              aria-label="Minimize workout"
              className="flex h-[44px] w-[44px] items-center justify-center text-tint active:opacity-60 cursor-pointer"
            >
              <ChevronDown className="h-6 w-6" strokeWidth={2.2} />
            </button>
            <button
              type="button"
              onClick={() => {
                unlockAudioContext();
                setManualTimerOpen(true);
              }}
              aria-label="Start rest timer"
              data-testid="manual-rest-timer-button"
              className="flex h-[44px] w-[44px] items-center justify-center text-tint active:opacity-60 cursor-pointer"
            >
              <Timer className="h-5 w-5" strokeWidth={2.1} />
            </button>
            <button
              type="button"
              onClick={() =>
                openPlateCalculator({
                  weight: null,
                  unit: preferences.defaultUnit,
                  exerciseName: null,
                })
              }
              aria-label="Plate calculator"
              className="flex h-[44px] w-[44px] items-center justify-center text-tint active:opacity-60 cursor-pointer"
            >
              <Disc3 className="h-5 w-5" />
            </button>
            {wakeLockSupported ? (
              <button
                type="button"
                onClick={toggleWakeLock}
                aria-pressed={wakeLockEnabled}
                aria-label={wakeLockEnabled ? 'Keep screen awake: on' : 'Keep screen awake: off'}
                data-testid="wake-lock-toggle-button"
                className={cn(
                  'flex h-[44px] w-[44px] items-center justify-center active:opacity-60 cursor-pointer',
                  wakeLockEnabled ? 'text-ios-orange' : 'text-label-tertiary',
                )}
              >
                <Sun className="h-5 w-5" strokeWidth={2.1} />
              </button>
            ) : null}
          </div>

          <div className="min-w-0 text-center">
            <div className="truncate text-headline text-label">
              {activeWorkout.name || 'Active workout'}
            </div>
            <div
              data-testid="active-workout-elapsed"
              className="text-caption1 text-label-secondary tabular-nums"
            >
              {formatTimer(elapsedSeconds)}
            </div>
          </div>

          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={() => {
                setUpdateRoutineChecked(true);
                setFinishConfirmOpen(true);
              }}
              className="relative min-h-[34px] rounded-full bg-ios-green px-3.5 text-subhead font-semibold text-white active:opacity-75 cursor-pointer after:absolute after:inset-x-0 after:-inset-y-[5px] after:content-['']"
            >
              Finish
            </button>
          </div>
        </div>
      </header>

      {/* Scrollable Body */}
      <div
        data-scroll-restore
        onScroll={(event) => {
          bodyScrollTop.current = event.currentTarget.scrollTop;
        }}
        className="flex-1 overflow-y-auto overscroll-y-contain"
        style={{
          paddingTop: 'calc(var(--safe-top) + var(--nav-h))',
          paddingBottom: 'calc(var(--safe-bottom) + 96px)',
          paddingLeft: 'var(--safe-left)',
          paddingRight: 'var(--safe-right)',
        }}
      >
        <div className="mx-auto w-full max-w-[560px]">
          {/* Editable Title + Clock + Notes */}
          <div className="px-4 pt-3 pb-2">
            <input
              type="text"
              aria-label="Workout name"
              value={activeWorkout.name}
              {...selectAllInputProps}
              onChange={(e) => {
                const value = e.target.value;
                mutate((draft) => ({ ...draft, name: value }));
              }}
              placeholder="Workout name"
              className="w-full bg-transparent text-title1 text-label placeholder:text-label-tertiary focus:outline-none"
            />
            <div className="mt-1 flex items-center gap-1.5 text-subhead text-label-secondary tabular-nums">
              <Clock className="h-4 w-4" />
              <span>{formatTimer(elapsedSeconds)}</span>
              {totalSetCount > 0 ? (
                <span>
                  · {completedSetCount}/{totalSetCount} sets
                </span>
              ) : null}
            </div>
            <input
              type="text"
              aria-label="Workout notes"
              value={activeWorkout.notes ?? ''}
              {...selectAllInputProps}
              onChange={(e) => {
                const value = e.target.value;
                mutate((draft) => ({ ...draft, notes: value || null }));
              }}
              placeholder="Workout notes"
              className="mt-2 w-full bg-transparent text-subhead text-label-secondary placeholder:text-label-tertiary focus:outline-none"
            />
          </div>

          {/* Exercises List or Empty State */}
          {activeWorkout.exercises.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-12 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-[12px] bg-fill-tertiary text-tint">
                <Dumbbell className="h-6 w-6" />
              </div>
              <div className="mt-3 text-title3 text-label">Empty workout</div>
              <div className="mt-1 text-subhead text-label-secondary">
                Add an exercise to start logging sets.
              </div>
            </div>
          ) : (
            <div className="divide-y divide-separator/40">
              {displayGroups.map((group) => {
                const isSuperset = group.supersetGroupId !== null && group.items.length > 1;
                if (!isSuperset) {
                  return group.items.map(({ item, index }) => renderExerciseBlock(item, index));
                }

                return (
                  <div
                    key={group.supersetGroupId}
                    data-testid={`superset-group-${group.supersetGroupId}`}
                    className="relative my-2 ml-3 border-l-[3px] border-superset"
                  >
                    <div className="flex items-center gap-1.5 px-4 pt-1 text-footnote font-semibold text-superset">
                      <Link2 className="h-3.5 w-3.5" />
                      <span>Superset</span>
                    </div>
                    {group.items.map(({ item, index }) => renderExerciseBlock(item, index))}
                  </div>
                );
              })}
            </div>
          )}

          {/* Footer Actions */}
          <div className="space-y-2.5 px-4 pt-5 pb-6">
            <Button variant="secondary" fullWidth onClick={() => setPickerOpen(true)}>
              <Plus className="h-5 w-5" />
              Add exercise
            </Button>
            <Button
              variant="plainDestructive"
              fullWidth
              onClick={() => setDiscardConfirmOpen(true)}
            >
              Discard workout
            </Button>
          </div>
        </div>
      </div>

      {/* Persistent Rest Timer Bar + Optional Extension Slot */}
      <RestTimerBar placement="sheet" />
      {extensions.restTimerSlot}

      {/* Manual Standalone Rest Timer Preset Sheet */}
      <ActionSheet
        open={manualTimerOpen}
        onClose={() => setManualTimerOpen(false)}
        title="Start rest timer"
        options={MANUAL_TIMER_PRESETS.map((preset) => ({
          label: preset.label,
          onSelect: () => {
            void startRestTimer(preset.seconds, { exerciseName: 'Manual timer' });
          },
        }))}
      />

      {/* Exercise Picker */}
      <ExercisePickerSheet
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        selectedExerciseIds={selectedExerciseIds}
        onSelectExercise={handleAddExercise}
      />

      {/* Plate Calculator Sheet */}
      <PlateCalculatorSheet
        open={plateCalcTarget !== null}
        onClose={() => setPlateCalcTarget(null)}
        initialWeight={plateCalcTarget?.weight ?? null}
        initialUnit={plateCalcTarget?.unit ?? preferences.defaultUnit}
        exerciseName={plateCalcTarget?.exerciseName ?? null}
        onApplyWeight={
          plateCalcTarget?.applyTo
            ? (weight) => {
                const { exerciseItemId, setId } = plateCalcTarget.applyTo!;
                setRawInputOverrides((prev) => {
                  const next = { ...prev };
                  delete next[`${setId}:weight`];
                  return next;
                });
                handleUpdateSet(exerciseItemId, setId, { weight });
              }
            : null
        }
      />

      {/* Set Type Action Sheet */}
      <ActionSheet
        open={setTypeTarget !== null}
        onClose={() => setSetTypeTarget(null)}
        title="Set type"
        options={setTypeMenuOptions}
      />

      {/* Exercise Options Action Sheet */}
      <ActionSheet
        open={exerciseMenuTarget !== null}
        onClose={() => setExerciseMenuTarget(null)}
        title={
          exerciseMenuTarget
            ? (exerciseById.get(exerciseMenuTarget.item.exerciseId)?.name ?? 'Exercise')
            : undefined
        }
        options={exerciseMenuOptions}
      />

      {/* Rest Timer Preset Action Sheet */}
      <ActionSheet
        open={restTimerTargetId !== null}
        onClose={() => setRestTimerTargetId(null)}
        title="Default rest timer"
        options={restTimerOptions}
      />

      {/* Fitted RPE Picker Sheet */}
      <Sheet
        open={rpeTarget !== null}
        onClose={() => setRpeTarget(null)}
        title="RPE"
      >
        <div className="px-4 pt-3 pb-4">
          <p className="mb-3 text-center text-footnote text-label-secondary">
            Rate of perceived exertion (6 = light, 10 = maximum effort)
          </p>
          <div className="grid grid-cols-3 gap-2">
            {RPE_VALUES.map((val) => {
              const selected = rpeTarget?.currentRpe === val;
              return (
                <button
                  key={val}
                  type="button"
                  onClick={() => {
                    if (rpeTarget) {
                      handleUpdateSet(rpeTarget.exerciseItemId, rpeTarget.setId, { rpe: val });
                    }
                    setRpeTarget(null);
                  }}
                  className={cn(
                    'font-rounded flex min-h-[48px] items-center justify-center rounded-[10px] text-headline tabular-nums transition-colors cursor-pointer',
                    selected
                      ? 'bg-rpe text-white'
                      : 'bg-grouped-cell text-label active:bg-fill',
                  )}
                >
                  {val}
                </button>
              );
            })}
          </div>
          {rpeTarget?.currentRpe !== null ? (
            <div className="mt-3">
              <Button
                variant="plainDestructive"
                fullWidth
                onClick={() => {
                  if (rpeTarget) {
                    handleUpdateSet(rpeTarget.exerciseItemId, rpeTarget.setId, { rpe: null });
                  }
                  setRpeTarget(null);
                }}
              >
                Clear RPE
              </Button>
            </div>
          ) : null}
        </div>
      </Sheet>

      {/* Finish Workout Confirmation Alert */}
      {finishAlert.mounted ? (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-label="Finish workout"
          aria-hidden={finishAlert.closing || undefined}
          className={cn(
            'fixed inset-0 z-50 flex items-center justify-center px-6',
            finishAlert.closing && 'pointer-events-none',
          )}
        >
          <div
            className={cn(
              'fixed inset-0 bg-[var(--scrim)]',
              finishAlert.closing ? 'scrim-dismiss' : 'scrim-present',
            )}
            onClick={() => !submitting && setFinishConfirmOpen(false)}
            aria-hidden="true"
          />
          <div
            className={cn(
              'ios-thick-material relative z-10 w-full max-w-[300px] overflow-hidden rounded-[14px] text-center',
              finishAlert.closing ? 'alert-dismiss' : 'alert-present',
            )}
          >
            <div className="px-4 pt-5 pb-4">
              <h2 className="text-headline text-label">Finish workout?</h2>
              <p className="mt-1 text-footnote text-label-secondary tabular-nums">
                {completedSetCount} of {totalSetCount}{' '}
                {totalSetCount === 1 ? 'set' : 'sets'} completed ·{' '}
                {formatTimer(elapsedSeconds)}
              </p>

              {sourceRoutine && routineChanged ? (
                <label className="mt-3 flex items-center justify-center gap-2 rounded-[10px] bg-fill-quaternary px-3 py-2 text-left text-footnote text-label cursor-pointer">
                  <input
                    type="checkbox"
                    checked={updateRoutineChecked}
                    onChange={(e) => setUpdateRoutineChecked(e.target.checked)}
                    className="h-4 w-4 accent-[var(--system-blue)]"
                  />
                  <span>Update &ldquo;{sourceRoutine.name}&rdquo; with changes</span>
                </label>
              ) : null}
            </div>

            <div className="ios-hairline-t grid grid-cols-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setFinishConfirmOpen(false)}
                className="flex min-h-[44px] items-center justify-center text-body text-tint active:bg-fill cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirmFinish()}
                className="flex min-h-[44px] items-center justify-center border-l border-separator/40 text-headline text-ios-green active:bg-fill cursor-pointer"
              >
                {submitting ? 'Saving…' : 'Finish'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Discard Workout Confirmation Alert */}
      {discardAlert.mounted ? (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-label="Discard workout"
          aria-hidden={discardAlert.closing || undefined}
          className={cn(
            'fixed inset-0 z-50 flex items-center justify-center px-6',
            discardAlert.closing && 'pointer-events-none',
          )}
        >
          <div
            className={cn(
              'fixed inset-0 bg-[var(--scrim)]',
              discardAlert.closing ? 'scrim-dismiss' : 'scrim-present',
            )}
            onClick={() => !submitting && setDiscardConfirmOpen(false)}
            aria-hidden="true"
          />
          <div
            className={cn(
              'ios-thick-material relative z-10 w-full max-w-[300px] overflow-hidden rounded-[14px] text-center',
              discardAlert.closing ? 'alert-dismiss' : 'alert-present',
            )}
          >
            <div className="px-4 pt-5 pb-4">
              <h2 className="text-headline text-label">Discard workout?</h2>
              <p className="mt-1 text-footnote text-label-secondary">
                All sets logged in this session will be deleted.
              </p>
            </div>

            <div className="ios-hairline-t grid grid-cols-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setDiscardConfirmOpen(false)}
                className="flex min-h-[44px] items-center justify-center text-body text-tint active:bg-fill cursor-pointer"
              >
                Keep going
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirmDiscard()}
                className="flex min-h-[44px] items-center justify-center border-l border-separator/40 text-headline text-ios-red active:bg-fill cursor-pointer"
              >
                Discard
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
