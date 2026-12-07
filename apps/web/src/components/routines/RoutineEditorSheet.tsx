import {
  EQUIPMENT_LABELS,
  MUSCLE_GROUP_LABELS,
  SET_TYPE_LABELS,
  type Exercise,
  type Routine,
  type RoutineExercise,
  type RoutineFolder,
  type RoutineTargetSet,
  type SetType,
  type WeightUnit,
} from '@workouts/shared';
import { ArrowDown, ArrowUp, Link2, Plus, Timer, Trash2, Unlink2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ExercisePickerSheet } from '@/components/routines/ExercisePickerSheet';
import { ActionSheet } from '@/components/ui/action-sheet';
import { Button } from '@/components/ui/button';
import { InsetGroup, InsetGroupHeader, InsetRow } from '@/components/ui/grouped-list';
import { Sheet } from '@/components/ui/sheet';
import { cn } from '@/lib/cn';
import { createRoutine, deleteRoutine, updateRoutine } from '@/sync/routine-repo';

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

export interface RoutineEditorSheetProps {
  open: boolean;
  onClose: () => void;
  userId: string;
  routine: Routine | null;
  defaultFolderId?: string | null;
  folders: RoutineFolder[];
  exerciseById: Map<string, Exercise>;
}

function createEmptySet(overrides?: Partial<RoutineTargetSet>): RoutineTargetSet {
  return {
    id: crypto.randomUUID(),
    setType: 'normal',
    targetWeight: null,
    targetReps: null,
    targetDurationSeconds: null,
    targetDistance: null,
    targetRpe: null,
    ...overrides,
  };
}

function cleanupOrphanSupersets(items: RoutineExercise[]): RoutineExercise[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (item.supersetGroupId) {
      counts.set(item.supersetGroupId, (counts.get(item.supersetGroupId) ?? 0) + 1);
    }
  }
  return items.map((item, idx) => ({
    ...item,
    sortOrder: idx,
    supersetGroupId:
      item.supersetGroupId && (counts.get(item.supersetGroupId) ?? 0) >= 2
        ? item.supersetGroupId
        : null,
  }));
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

interface ExerciseDisplayGroup {
  supersetGroupId: string | null;
  items: Array<{ item: RoutineExercise; index: number }>;
}

function groupExercisesForDisplay(items: RoutineExercise[]): ExerciseDisplayGroup[] {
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

export function RoutineEditorSheet({
  open,
  onClose,
  userId,
  routine,
  defaultFolderId = null,
  folders,
  exerciseById,
}: RoutineEditorSheetProps) {
  const [name, setName] = useState('');
  const [folderId, setFolderId] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<RoutineExercise[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [setTypeMenu, setSetTypeMenu] = useState<{
    exerciseItemId: string;
    setId: string;
  } | null>(null);

  const isEditing = routine !== null;

  useEffect(() => {
    if (!open) return;
    if (routine) {
      setName(routine.name);
      setFolderId(routine.folderId);
      setNotes(routine.notes ?? '');
      setItems(
        routine.exercises.map((ex, idx) => ({
          ...ex,
          sortOrder: idx,
          targetSets: ex.targetSets.map((s) => ({ ...s })),
        })),
      );
    } else {
      setName('');
      setFolderId(defaultFolderId);
      setNotes('');
      setItems([]);
    }
    setError(null);
    setSaving(false);
    setPickerOpen(false);
    setSetTypeMenu(null);
  }, [open, routine, defaultFolderId]);

  const selectedExerciseIds = useMemo(() => new Set(items.map((it) => it.exerciseId)), [items]);
  const displayGroups = useMemo(() => groupExercisesForDisplay(items), [items]);

  const handleAddExercise = (exercise: Exercise) => {
    setItems((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        exerciseId: exercise.id,
        sortOrder: prev.length,
        restTimerSeconds: null,
        unitOverride: null,
        supersetGroupId: null,
        notes: null,
        targetSets: [createEmptySet(), createEmptySet(), createEmptySet()],
      },
    ]);
  };

  const handleRemoveExercise = (itemId: string) => {
    setItems((prev) => cleanupOrphanSupersets(prev.filter((it) => it.id !== itemId)));
  };

  const handleMoveExercise = (index: number, direction: 'up' | 'down') => {
    const swapIndex = direction === 'up' ? index - 1 : index + 1;
    setItems((prev) => {
      if (swapIndex < 0 || swapIndex >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      if (!moved) return prev;
      next.splice(swapIndex, 0, moved);
      return next.map((it, idx) => ({ ...it, sortOrder: idx }));
    });
  };

  const handleSupersetWithNext = (index: number) => {
    setItems((prev) => {
      const current = prev[index];
      const nextItem = prev[index + 1];
      if (!current || !nextItem) return prev;

      const groupId = current.supersetGroupId ?? nextItem.supersetGroupId ?? crypto.randomUUID();
      return prev.map((it, idx) =>
        idx === index || idx === index + 1 ? { ...it, supersetGroupId: groupId } : it,
      );
    });
  };

  const handleUngroupSuperset = (itemId: string) => {
    setItems((prev) =>
      cleanupOrphanSupersets(
        prev.map((it) => (it.id === itemId ? { ...it, supersetGroupId: null } : it)),
      ),
    );
  };

  const updateExerciseItem = (itemId: string, updater: (item: RoutineExercise) => RoutineExercise) => {
    setItems((prev) => prev.map((it) => (it.id === itemId ? updater(it) : it)));
  };

  const handleAddSet = (itemId: string) => {
    updateExerciseItem(itemId, (item) => {
      const last = item.targetSets[item.targetSets.length - 1];
      return {
        ...item,
        targetSets: [
          ...item.targetSets,
          createEmptySet({
            setType: 'normal',
            targetWeight: last?.targetWeight ?? null,
            targetReps: last?.targetReps ?? null,
            targetDurationSeconds: last?.targetDurationSeconds ?? null,
            targetDistance: last?.targetDistance ?? null,
            targetRpe: last?.targetRpe ?? null,
          }),
        ],
      };
    });
  };

  const handleUpdateSet = (
    itemId: string,
    setId: string,
    patch: Partial<RoutineTargetSet>,
  ) => {
    updateExerciseItem(itemId, (item) => ({
      ...item,
      targetSets: item.targetSets.map((s) => (s.id === setId ? { ...s, ...patch } : s)),
    }));
  };

  const handleRemoveSet = (itemId: string, setId: string) => {
    updateExerciseItem(itemId, (item) => ({
      ...item,
      targetSets: item.targetSets.filter((s) => s.id !== setId),
    }));
  };

  const handleSave = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Enter a routine name.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const payload = {
        folderId,
        name: trimmed,
        notes: notes.trim() ? notes.trim() : null,
        exercises: cleanupOrphanSupersets(items),
      };

      if (routine) {
        await updateRoutine(userId, routine.id, payload);
      } else {
        await createRoutine(userId, payload);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save routine');
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!routine) return;
    setSaving(true);
    try {
      await deleteRoutine(userId, routine.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete routine');
      setSaving(false);
    }
  };

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        title={isEditing ? 'Edit routine' : 'New routine'}
        leading={
          <Button variant="plain" onClick={onClose} className="-ml-2">
            Cancel
          </Button>
        }
        trailing={
          <Button
            variant="plain"
            onClick={() => void handleSave()}
            disabled={saving || !name.trim()}
            className="-mr-2 font-semibold"
          >
            {saving ? 'Saving…' : 'Save'}
          </Button>
        }
        className="h-[92dvh]"
      >
        <div className="space-y-2 pb-4">
          <InsetGroupHeader>Details</InsetGroupHeader>
          <InsetGroup>
            <InsetRow>
              <input
                type="text"
                aria-label="Routine name"
                placeholder="Routine name (e.g. Push A)"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
                className="w-full bg-transparent text-headline text-label placeholder:text-label-tertiary focus:outline-none"
              />
            </InsetRow>
            <InsetRow
              trailing={
                <select
                  aria-label="Folder"
                  value={folderId ?? ''}
                  onChange={(e) => setFolderId(e.target.value ? e.target.value : null)}
                  className="bg-transparent text-right text-body text-tint focus:outline-none cursor-pointer max-w-[200px]"
                >
                  <option value="">None (Top level)</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              }
            >
              <span className="text-body text-label">Folder</span>
            </InsetRow>
            <InsetRow>
              <textarea
                aria-label="Routine notes"
                placeholder="Notes (optional)"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
                maxLength={2000}
                className="w-full resize-none bg-transparent text-subhead text-label placeholder:text-label-tertiary focus:outline-none"
              />
            </InsetRow>
          </InsetGroup>

          <div className="flex items-center justify-between px-4 pt-4 pb-1">
            <h3 className="text-title3 text-label">Exercises</h3>
            <span className="text-footnote text-label-secondary tabular-nums">
              {items.length} {items.length === 1 ? 'exercise' : 'exercises'}
            </span>
          </div>

          {items.length === 0 ? (
            <InsetGroup>
              <InsetRow>
                <div className="py-2 text-center">
                  <div className="text-subhead text-label-secondary">
                    Add an exercise to build this routine.
                  </div>
                </div>
              </InsetRow>
            </InsetGroup>
          ) : (
            <div className="space-y-3 px-4">
              {displayGroups.map((group, groupIdx) => {
                const isSuperset = group.supersetGroupId !== null && group.items.length >= 2;
                return (
                  <div
                    key={group.supersetGroupId ?? group.items[0]?.item.id ?? groupIdx}
                    className={cn(isSuperset && 'relative pl-3')}
                  >
                    {isSuperset ? (
                      <>
                        <div
                          aria-hidden="true"
                          className="absolute left-0 top-6 bottom-1 w-[3px] rounded-full bg-superset"
                        />
                        <div className="pb-1 text-footnote font-semibold text-superset">
                          Superset
                        </div>
                      </>
                    ) : null}

                    <div className="space-y-3">
                      {group.items.map(({ item, index }) => {
                        const exercise = exerciseById.get(item.exerciseId);
                        const exerciseName = exercise?.name ?? 'Unknown exercise';
                        const trackingType = exercise?.trackingType ?? 'weight_reps';
                        const isDurationOnly = trackingType === 'duration';
                        const isDistanceDuration = trackingType === 'distance_duration';
                        const hasNext = index < items.length - 1;
                        let normalSetCounter = 0;

                        return (
                          <div
                            key={item.id}
                            data-testid={`routine-exercise-${index}`}
                            className="overflow-hidden rounded-[12px] bg-grouped-cell"
                          >
                            {/* Exercise header */}
                            <div className="ios-hairline-b flex items-start justify-between gap-2 px-3.5 py-3">
                              <div className="min-w-0 flex-1">
                                <div className="text-headline text-tint truncate">{exerciseName}</div>
                                {exercise ? (
                                  <div className="text-footnote text-label-secondary">
                                    {MUSCLE_GROUP_LABELS[exercise.muscleGroup]} ·{' '}
                                    {EQUIPMENT_LABELS[exercise.equipment]}
                                  </div>
                                ) : null}
                              </div>

                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={index === 0}
                                  onClick={() => handleMoveExercise(index, 'up')}
                                  aria-label={`Move ${exerciseName} up`}
                                  className="flex h-9 w-9 items-center justify-center rounded-[8px] text-label-secondary active:bg-fill disabled:opacity-30 cursor-pointer"
                                >
                                  <ArrowUp className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  disabled={!hasNext}
                                  onClick={() => handleMoveExercise(index, 'down')}
                                  aria-label={`Move ${exerciseName} down`}
                                  className="flex h-9 w-9 items-center justify-center rounded-[8px] text-label-secondary active:bg-fill disabled:opacity-30 cursor-pointer"
                                >
                                  <ArrowDown className="h-4 w-4" />
                                </button>
                                {item.supersetGroupId ? (
                                  <button
                                    type="button"
                                    onClick={() => handleUngroupSuperset(item.id)}
                                    aria-label={`Ungroup ${exerciseName} from superset`}
                                    title="Ungroup from superset"
                                    className="flex h-9 items-center gap-1 rounded-[8px] bg-fill-tertiary px-2 text-footnote font-semibold text-superset active:opacity-70 cursor-pointer"
                                  >
                                    <Unlink2 className="h-3.5 w-3.5" />
                                    <span>Ungroup</span>
                                  </button>
                                ) : hasNext ? (
                                  <button
                                    type="button"
                                    onClick={() => handleSupersetWithNext(index)}
                                    aria-label={`Superset ${exerciseName} with next exercise`}
                                    title="Superset with next exercise"
                                    className="flex h-9 items-center gap-1 rounded-[8px] bg-fill-tertiary px-2 text-footnote font-semibold text-tint active:opacity-70 cursor-pointer"
                                  >
                                    <Link2 className="h-3.5 w-3.5" />
                                    <span>Superset</span>
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  onClick={() => handleRemoveExercise(item.id)}
                                  aria-label={`Remove ${exerciseName}`}
                                  className="flex h-9 w-9 items-center justify-center rounded-[8px] text-ios-red active:bg-fill cursor-pointer"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </div>

                            {/* Exercise settings: rest timer, unit override, notes */}
                            <div className="ios-hairline-b space-y-2.5 px-3.5 py-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <label className="inline-flex items-center gap-1.5 text-footnote text-label-secondary">
                                  <Timer className="h-3.5 w-3.5 text-tint" />
                                  <span>Rest</span>
                                  <select
                                    aria-label={`Rest timer for ${exerciseName}`}
                                    value={item.restTimerSeconds ?? ''}
                                    onChange={(e) =>
                                      updateExerciseItem(item.id, (ex) => ({
                                        ...ex,
                                        restTimerSeconds: e.target.value
                                          ? Number(e.target.value)
                                          : null,
                                      }))
                                    }
                                    className="rounded-[8px] bg-fill-tertiary px-2 py-1 text-footnote font-semibold text-label tabular-nums focus:outline-none cursor-pointer"
                                  >
                                    {REST_TIMER_OPTIONS.map((opt) => (
                                      <option
                                        key={opt.label}
                                        value={opt.seconds === null ? '' : opt.seconds}
                                      >
                                        {opt.label}
                                      </option>
                                    ))}
                                  </select>
                                </label>

                                <div
                                  role="group"
                                  aria-label={`Unit override for ${exerciseName}`}
                                  className="inline-flex rounded-[8px] bg-fill-tertiary p-0.5"
                                >
                                  {(
                                    [
                                      { label: 'Default', value: null },
                                      { label: 'lb', value: 'lb' },
                                      { label: 'kg', value: 'kg' },
                                    ] as Array<{ label: string; value: WeightUnit | null }>
                                  ).map((opt) => {
                                    const active = item.unitOverride === opt.value;
                                    return (
                                      <button
                                        key={opt.label}
                                        type="button"
                                        aria-pressed={active}
                                        onClick={() =>
                                          updateExerciseItem(item.id, (ex) => ({
                                            ...ex,
                                            unitOverride: opt.value,
                                          }))
                                        }
                                        className={cn(
                                          'min-h-[28px] rounded-[6px] px-2.5 text-footnote font-semibold transition-colors cursor-pointer',
                                          active
                                            ? 'bg-grouped-cell text-label shadow-xs'
                                            : 'text-label-secondary',
                                        )}
                                      >
                                        {opt.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>

                              <input
                                type="text"
                                aria-label={`Notes for ${exerciseName}`}
                                placeholder="Exercise note (e.g. pause on chest)"
                                value={item.notes ?? ''}
                                onChange={(e) =>
                                  updateExerciseItem(item.id, (ex) => ({
                                    ...ex,
                                    notes: e.target.value || null,
                                  }))
                                }
                                maxLength={1000}
                                className="w-full rounded-[8px] bg-fill-quaternary px-2.5 py-1.5 text-footnote text-label placeholder:text-label-tertiary focus:outline-none"
                              />
                            </div>

                            {/* Target sets */}
                            <div className="px-3.5 py-2">
                              <div className="grid grid-cols-[40px_1fr_1fr_56px_32px] items-center gap-1.5 pb-1 text-center text-caption1 font-medium text-label-secondary">
                                <span>Set</span>
                                {isDurationOnly ? (
                                  <>
                                    <span className="col-span-2">Duration (s)</span>
                                    <span>RPE</span>
                                  </>
                                ) : isDistanceDuration ? (
                                  <>
                                    <span>Distance</span>
                                    <span>Duration (s)</span>
                                    <span>RPE</span>
                                  </>
                                ) : (
                                  <>
                                    <span>{item.unitOverride ?? 'Weight'}</span>
                                    <span>Reps</span>
                                    <span>RPE</span>
                                  </>
                                )}
                                <span className="sr-only">Remove</span>
                              </div>

                              <div className="space-y-1.5">
                                {item.targetSets.map((set, setIdx) => {
                                  if (set.setType === 'normal') {
                                    normalSetCounter += 1;
                                  }
                                  const badgeText =
                                    set.setType === 'warmup'
                                      ? 'W'
                                      : set.setType === 'failure'
                                        ? 'F'
                                        : set.setType === 'drop'
                                          ? 'D'
                                          : String(normalSetCounter);

                                  return (
                                    <div
                                      key={set.id}
                                      className="grid min-h-[44px] grid-cols-[40px_1fr_1fr_56px_32px] items-center gap-1.5"
                                    >
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setSetTypeMenu({
                                            exerciseItemId: item.id,
                                            setId: set.id,
                                          })
                                        }
                                        aria-label={`Set ${setIdx + 1} type ${SET_TYPE_LABELS[set.setType]} for ${exerciseName}`}
                                        className={cn(
                                          'mx-auto flex h-[30px] w-[32px] items-center justify-center rounded-[8px] text-subhead font-semibold tabular-nums cursor-pointer',
                                          set.setType === 'warmup' &&
                                            'text-set-warmup bg-[color-mix(in_srgb,var(--set-warmup)_16%,transparent)]',
                                          set.setType === 'failure' &&
                                            'text-set-failure bg-[color-mix(in_srgb,var(--set-failure)_16%,transparent)]',
                                          set.setType === 'drop' &&
                                            'text-set-drop bg-[color-mix(in_srgb,var(--set-drop)_16%,transparent)]',
                                          set.setType === 'normal' &&
                                            'bg-fill-tertiary text-label',
                                        )}
                                      >
                                        {badgeText}
                                      </button>

                                      {isDurationOnly ? (
                                        <input
                                          type="number"
                                          inputMode="numeric"
                                          min={0}
                                          aria-label={`Set ${setIdx + 1} duration seconds`}
                                          placeholder="60"
                                          value={set.targetDurationSeconds ?? ''}
                                          onChange={(e) =>
                                            handleUpdateSet(item.id, set.id, {
                                              targetDurationSeconds: parseNullableInt(
                                                e.target.value,
                                              ),
                                            })
                                          }
                                          className="col-span-2 h-[38px] w-full rounded-[8px] bg-fill-tertiary px-2 text-center text-body font-semibold text-label tabular-nums placeholder:text-label-tertiary focus:outline-none"
                                        />
                                      ) : isDistanceDuration ? (
                                        <>
                                          <input
                                            type="number"
                                            inputMode="decimal"
                                            min={0}
                                            step="any"
                                            aria-label={`Set ${setIdx + 1} distance`}
                                            placeholder="0"
                                            value={set.targetDistance ?? ''}
                                            onChange={(e) =>
                                              handleUpdateSet(item.id, set.id, {
                                                targetDistance: parseNullableNumber(e.target.value),
                                              })
                                            }
                                            className="h-[38px] w-full rounded-[8px] bg-fill-tertiary px-2 text-center text-body font-semibold text-label tabular-nums placeholder:text-label-tertiary focus:outline-none"
                                          />
                                          <input
                                            type="number"
                                            inputMode="numeric"
                                            min={0}
                                            aria-label={`Set ${setIdx + 1} duration seconds`}
                                            placeholder="60"
                                            value={set.targetDurationSeconds ?? ''}
                                            onChange={(e) =>
                                              handleUpdateSet(item.id, set.id, {
                                                targetDurationSeconds: parseNullableInt(
                                                  e.target.value,
                                                ),
                                              })
                                            }
                                            className="h-[38px] w-full rounded-[8px] bg-fill-tertiary px-2 text-center text-body font-semibold text-label tabular-nums placeholder:text-label-tertiary focus:outline-none"
                                          />
                                        </>
                                      ) : (
                                        <>
                                          <input
                                            type="number"
                                            inputMode="decimal"
                                            min={0}
                                            step="any"
                                            aria-label={`Set ${setIdx + 1} weight for ${exerciseName}`}
                                            placeholder="—"
                                            value={set.targetWeight ?? ''}
                                            onChange={(e) =>
                                              handleUpdateSet(item.id, set.id, {
                                                targetWeight: parseNullableNumber(e.target.value),
                                              })
                                            }
                                            className="h-[38px] w-full rounded-[8px] bg-fill-tertiary px-2 text-center text-body font-semibold text-label tabular-nums placeholder:text-label-tertiary focus:outline-none"
                                          />
                                          <input
                                            type="number"
                                            inputMode="numeric"
                                            min={0}
                                            aria-label={`Set ${setIdx + 1} reps for ${exerciseName}`}
                                            placeholder="—"
                                            value={set.targetReps ?? ''}
                                            onChange={(e) =>
                                              handleUpdateSet(item.id, set.id, {
                                                targetReps: parseNullableInt(e.target.value),
                                              })
                                            }
                                            className="h-[38px] w-full rounded-[8px] bg-fill-tertiary px-2 text-center text-body font-semibold text-label tabular-nums placeholder:text-label-tertiary focus:outline-none"
                                          />
                                        </>
                                      )}

                                      <input
                                        type="number"
                                        inputMode="decimal"
                                        min={1}
                                        max={10}
                                        step="0.5"
                                        aria-label={`Set ${setIdx + 1} RPE for ${exerciseName}`}
                                        placeholder="—"
                                        value={set.targetRpe ?? ''}
                                        onChange={(e) => {
                                          const val = parseNullableNumber(e.target.value);
                                          handleUpdateSet(item.id, set.id, {
                                            targetRpe:
                                              val !== null && val >= 1 && val <= 10 ? val : null,
                                          });
                                        }}
                                        className="h-[38px] w-full rounded-[8px] bg-fill-tertiary px-1 text-center text-subhead font-semibold text-rpe tabular-nums placeholder:text-label-tertiary focus:outline-none"
                                      />

                                      <button
                                        type="button"
                                        onClick={() => handleRemoveSet(item.id, set.id)}
                                        aria-label={`Remove set ${setIdx + 1}`}
                                        className="flex h-8 w-8 items-center justify-center rounded-[8px] text-label-tertiary hover:text-ios-red active:bg-fill cursor-pointer"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>

                              <button
                                type="button"
                                onClick={() => handleAddSet(item.id)}
                                className="mt-2.5 flex min-h-[38px] w-full items-center justify-center gap-1 rounded-[8px] bg-fill-tertiary text-subhead font-semibold text-tint active:opacity-70 cursor-pointer"
                              >
                                <Plus className="h-4 w-4" />
                                Add set
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="px-4 pt-3">
            <Button variant="secondary" fullWidth onClick={() => setPickerOpen(true)}>
              <Plus className="h-5 w-5" />
              Add exercise
            </Button>
          </div>

          {error ? (
            <p role="alert" className="px-4 pt-2 text-footnote text-ios-red">
              {error}
            </p>
          ) : null}

          <div className="px-4 pt-2">
            <Button
              fullWidth
              disabled={saving || !name.trim()}
              onClick={() => void handleSave()}
            >
              {saving ? 'Saving…' : isEditing ? 'Save routine' : 'Create routine'}
            </Button>
          </div>

          {isEditing ? (
            <div className="px-4 pt-2">
              <Button
                variant="plainDestructive"
                fullWidth
                disabled={saving}
                onClick={() => void handleDelete()}
              >
                Delete routine
              </Button>
            </div>
          ) : null}
        </div>
      </Sheet>

      <ExercisePickerSheet
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onSelectExercise={handleAddExercise}
        selectedExerciseIds={selectedExerciseIds}
      />

      <ActionSheet
        open={setTypeMenu !== null}
        onClose={() => setSetTypeMenu(null)}
        title="Set type"
        options={
          setTypeMenu
            ? [
                ...(['warmup', 'normal', 'failure', 'drop'] as SetType[]).map((st) => ({
                  label: SET_TYPE_LABELS[st],
                  onSelect: () =>
                    handleUpdateSet(setTypeMenu.exerciseItemId, setTypeMenu.setId, {
                      setType: st,
                    }),
                })),
                {
                  label: 'Delete set',
                  destructive: true,
                  onSelect: () =>
                    handleRemoveSet(setTypeMenu.exerciseItemId, setTypeMenu.setId),
                },
              ]
            : []
        }
      />
    </>
  );
}
