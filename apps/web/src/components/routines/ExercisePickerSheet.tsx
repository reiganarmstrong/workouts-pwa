import {
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_LABELS,
  MUSCLE_GROUPS,
  MUSCLE_GROUP_LABELS,
  type EquipmentCategory,
  type Exercise,
  type MuscleGroup,
} from '@workouts/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, Plus, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { InsetGroup } from '@/components/ui/grouped-list';
import { Sheet } from '@/components/ui/sheet';
import { workoutsDb } from '@/db/workouts-db';
import { cn } from '@/lib/cn';

export interface ExercisePickerSheetProps {
  open: boolean;
  onClose: () => void;
  onSelectExercise: (exercise: Exercise) => void;
  selectedExerciseIds?: Set<string>;
}

export function ExercisePickerSheet({
  open,
  onClose,
  onSelectExercise,
  selectedExerciseIds,
}: ExercisePickerSheetProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [muscleFilter, setMuscleFilter] = useState<MuscleGroup | 'all'>('all');
  const [equipmentFilter, setEquipmentFilter] = useState<EquipmentCategory | 'all'>('all');

  const exercises = useLiveQuery(
    () =>
      workoutsDb.exercises
        .orderBy('name')
        .filter((ex) => ex.deletedAt === null)
        .toArray(),
    [],
    [] as Exercise[],
  );

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return exercises.filter((ex) => {
      if (muscleFilter !== 'all' && ex.muscleGroup !== muscleFilter) return false;
      if (equipmentFilter !== 'all' && ex.equipment !== equipmentFilter) return false;
      if (q) {
        const haystack =
          `${ex.name} ${MUSCLE_GROUP_LABELS[ex.muscleGroup]} ${EQUIPMENT_LABELS[ex.equipment]}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [exercises, searchQuery, muscleFilter, equipmentFilter]);

  const handleClose = () => {
    setSearchQuery('');
    setMuscleFilter('all');
    setEquipmentFilter('all');
    onClose();
  };

  return (
    <Sheet
      detent="large"
      open={open}
      onClose={handleClose}
      title="Add exercise"
      leading={
        <Button variant="plain" onClick={handleClose} className="-ml-2">
          Done
        </Button>
      }
      className="h-[88dvh]"
    >
      <div className="sticky top-0 z-10 bg-sheet pt-3 pb-2">
        <div className="px-4 pb-2">
          <div className="flex min-h-[38px] items-center gap-2 rounded-[10px] bg-fill-tertiary px-3">
            <Search className="h-4 w-4 shrink-0 text-label-secondary" />
            <input
              type="search"
              aria-label="Search exercise library"
              placeholder="Search exercises"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-transparent py-1.5 text-body text-label placeholder:text-label-secondary focus:outline-none"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear exercise search"
                className="flex h-6 w-6 items-center justify-center rounded-full bg-label-tertiary text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto px-4">
          <select
            aria-label="Filter library by muscle"
            value={muscleFilter}
            onChange={(e) => setMuscleFilter(e.target.value as MuscleGroup | 'all')}
            className={cn(
              'min-h-[34px] shrink-0 rounded-full px-3 text-footnote font-semibold focus:outline-none cursor-pointer',
              muscleFilter !== 'all' ? 'bg-tint text-white' : 'bg-fill-tertiary text-label',
            )}
          >
            <option value="all">All muscles</option>
            {MUSCLE_GROUPS.map((mg) => (
              <option key={mg} value={mg}>
                {MUSCLE_GROUP_LABELS[mg]}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter library by equipment"
            value={equipmentFilter}
            onChange={(e) => setEquipmentFilter(e.target.value as EquipmentCategory | 'all')}
            className={cn(
              'min-h-[34px] shrink-0 rounded-full px-3 text-footnote font-semibold focus:outline-none cursor-pointer',
              equipmentFilter !== 'all' ? 'bg-tint text-white' : 'bg-fill-tertiary text-label',
            )}
          >
            <option value="all">All equipment</option>
            {EQUIPMENT_CATEGORIES.map((eq) => (
              <option key={eq} value={eq}>
                {EQUIPMENT_LABELS[eq]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="pt-2">
        {filtered.length === 0 ? (
          <div className="px-6 py-10 text-center text-subhead text-label-secondary">
            No matching exercises found.
          </div>
        ) : (
          <InsetGroup>
            {filtered.map((exercise) => {
              const alreadyAdded = selectedExerciseIds?.has(exercise.id) ?? false;
              return (
                <button
                  key={exercise.id}
                  type="button"
                  onClick={() => {
                    onSelectExercise(exercise);
                    handleClose();
                  }}
                  className="flex min-h-[52px] w-full items-center gap-3 px-4 py-[11px] text-left transition-colors active:bg-fill cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-body text-label truncate">{exercise.name}</div>
                    <div className="text-footnote text-label-secondary">
                      {MUSCLE_GROUP_LABELS[exercise.muscleGroup]} ·{' '}
                      {EQUIPMENT_LABELS[exercise.equipment]}
                    </div>
                  </div>
                  <div className="shrink-0">
                    {alreadyAdded ? (
                      <span className="inline-flex items-center gap-1 text-footnote font-semibold text-ios-green">
                        <Check className="h-4 w-4" />
                        Add again
                      </span>
                    ) : (
                      <Plus className="h-5 w-5 text-tint" />
                    )}
                  </div>
                </button>
              );
            })}
          </InsetGroup>
        )}
      </div>
    </Sheet>
  );
}
