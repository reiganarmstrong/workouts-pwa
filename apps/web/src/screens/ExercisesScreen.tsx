import {
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_LABELS,
  MUSCLE_GROUPS,
  MUSCLE_GROUP_LABELS,
  TRACKING_TYPE_LABELS,
  type EquipmentCategory,
  type Exercise,
  type MuscleGroup,
} from '@workouts/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronRight, Cloud, CloudOff, Plus, RefreshCw, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ExerciseDetailSheet } from '@/components/exercises/ExerciseDetailSheet';
import { ExerciseSheet } from '@/components/exercises/ExerciseSheet';
import { LargeTitleScreen } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/button';
import { InsetGroup, InsetGroupHeader, InsetRow } from '@/components/ui/grouped-list';
import { workoutsDb } from '@/db/workouts-db';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { useSyncStatus } from '@/sync/sync-engine';

export function ExercisesScreen() {
  const { user } = useAuth();
  const syncStatus = useSyncStatus();

  const [searchQuery, setSearchQuery] = useState('');
  const [muscleFilter, setMuscleFilter] = useState<MuscleGroup | 'all'>('all');
  const [equipmentFilter, setEquipmentFilter] = useState<EquipmentCategory | 'all'>('all');
  const [customOnly, setCustomOnly] = useState(false);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [selectedExercise, setSelectedExercise] = useState<Exercise | null>(null);
  const [detailExercise, setDetailExercise] = useState<Exercise | null>(null);

  // undefined until IndexedDB answers, so an empty state never flashes on open.
  const loadedExercises = useLiveQuery(
    () =>
      workoutsDb.exercises
        .orderBy('name')
        .filter((ex) => ex.deletedAt === null)
        .toArray(),
    [],
  );
  const loaded = loadedExercises !== undefined;
  const allExercises = useMemo(() => loadedExercises ?? [], [loadedExercises]);

  const filteredExercises = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return allExercises.filter((ex) => {
      if (customOnly && ex.isBuiltIn) return false;
      if (muscleFilter !== 'all' && ex.muscleGroup !== muscleFilter) return false;
      if (equipmentFilter !== 'all' && ex.equipment !== equipmentFilter) return false;
      if (query) {
        const haystack = `${ex.name} ${MUSCLE_GROUP_LABELS[ex.muscleGroup]} ${EQUIPMENT_LABELS[ex.equipment]}`.toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });
  }, [allExercises, searchQuery, muscleFilter, equipmentFilter, customOnly]);

  const groupedByLetter = useMemo(() => {
    const groups = new Map<string, Exercise[]>();
    for (const ex of filteredExercises) {
      const firstChar = ex.name.trim().charAt(0).toUpperCase();
      const letter = /[A-Z]/.test(firstChar) ? firstChar : '#';
      const bucket = groups.get(letter);
      if (bucket) {
        bucket.push(ex);
      } else {
        groups.set(letter, [ex]);
      }
    }
    return Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [filteredExercises]);

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    muscleFilter !== 'all' ||
    equipmentFilter !== 'all' ||
    customOnly;

  const openCreateSheet = () => {
    setSelectedExercise(null);
    setSheetOpen(true);
  };

  const openExerciseSheet = (exercise: Exercise) => {
    setDetailExercise(exercise);
  };

  const resetFilters = () => {
    setSearchQuery('');
    setMuscleFilter('all');
    setEquipmentFilter('all');
    setCustomOnly(false);
  };

  return (
    <LargeTitleScreen
      title="Exercises"
      trailing={
        <button
          type="button"
          onClick={openCreateSheet}
          aria-label="New exercise"
          className="flex h-[44px] w-[44px] items-center justify-end text-tint active:opacity-60 cursor-pointer"
        >
          <Plus className="h-6 w-6" strokeWidth={2.2} />
        </button>
      }
    >
      {/* Search bar */}
      <div className="px-4 pb-2">
        <div className="flex min-h-[38px] items-center gap-2 rounded-[10px] bg-fill-tertiary px-3">
          <Search className="h-4 w-4 shrink-0 text-label-secondary" />
          <input
            type="search"
            aria-label="Search exercises"
            placeholder="Search exercises"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-transparent text-body text-label placeholder:text-label-secondary focus:outline-none py-1.5"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="flex h-6 w-6 items-center justify-center rounded-full bg-label-tertiary text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Filter pills row */}
      <div className="flex items-center gap-2 overflow-x-auto px-4 pb-2 no-scrollbar">
        <select
          aria-label="Filter by muscle group"
          value={muscleFilter}
          onChange={(e) => setMuscleFilter(e.target.value as MuscleGroup | 'all')}
          className={cn(
            'min-h-[36px] shrink-0 rounded-full px-3 text-footnote font-semibold focus:outline-none cursor-pointer',
            muscleFilter !== 'all'
              ? 'bg-tint text-white'
              : 'bg-fill-tertiary text-label',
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
          aria-label="Filter by equipment"
          value={equipmentFilter}
          onChange={(e) => setEquipmentFilter(e.target.value as EquipmentCategory | 'all')}
          className={cn(
            'min-h-[36px] shrink-0 rounded-full px-3 text-footnote font-semibold focus:outline-none cursor-pointer',
            equipmentFilter !== 'all'
              ? 'bg-tint text-white'
              : 'bg-fill-tertiary text-label',
          )}
        >
          <option value="all">All equipment</option>
          {EQUIPMENT_CATEGORIES.map((eq) => (
            <option key={eq} value={eq}>
              {EQUIPMENT_LABELS[eq]}
            </option>
          ))}
        </select>

        <button
          type="button"
          aria-pressed={customOnly}
          onClick={() => setCustomOnly((prev) => !prev)}
          className={cn(
            'min-h-[36px] shrink-0 rounded-full px-3 text-footnote font-semibold transition-colors cursor-pointer',
            customOnly ? 'bg-tint text-white' : 'bg-fill-tertiary text-label',
          )}
        >
          Custom
        </button>

        {hasActiveFilters ? (
          <button
            type="button"
            onClick={resetFilters}
            className="min-h-[36px] shrink-0 px-2 text-footnote font-medium text-tint cursor-pointer"
          >
            Reset
          </button>
        ) : null}
      </div>

      {/* Count + sync status strip */}
      <div className="flex items-center justify-between px-4 pb-1 pt-0.5 text-footnote text-label-secondary">
        <span className="tabular-nums">
          {filteredExercises.length}{' '}
          {filteredExercises.length === 1 ? 'exercise' : 'exercises'}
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

      {/* Exercise list */}
      {!loaded ? null : filteredExercises.length === 0 ? (
        <div className="mx-4 mt-4 rounded-[12px] bg-grouped-cell px-6 py-8 text-center">
          <p className="text-headline text-label">
            No exercises found
          </p>
          <p className="mt-1 text-subhead text-label-secondary">
            {hasActiveFilters
              ? 'Try another search or create a custom exercise.'
              : 'Create a custom exercise to start logging.'}
          </p>
          <div className="mt-4 flex justify-center gap-2">
            {hasActiveFilters ? (
              <Button variant="secondary" onClick={resetFilters}>
                Clear filters
              </Button>
            ) : null}
            <Button onClick={openCreateSheet}>New exercise</Button>
          </div>
        </div>
      ) : (
        <div className="pb-4">
          {groupedByLetter.map(([letter, items]) => (
            <section key={letter} aria-label={`Section ${letter}`}>
              <InsetGroupHeader className="pt-3">{letter}</InsetGroupHeader>
              <InsetGroup>
                {items.map((ex) => (
                  <button
                    key={ex.id}
                    type="button"
                    onClick={() => openExerciseSheet(ex)}
                    className="w-full text-left active:bg-fill cursor-pointer transition-colors"
                  >
                    <InsetRow
                      trailing={
                        <div className="flex items-center gap-2">
                          {ex.unitOverride ? (
                            <span className="rounded-[6px] bg-fill-tertiary px-1.5 py-0.5 text-caption2 font-semibold text-label-secondary">
                              {ex.unitOverride}
                            </span>
                          ) : null}
                          {!ex.isBuiltIn ? (
                            <span className="rounded-[6px] bg-tint/15 px-1.5 py-0.5 text-caption2 font-semibold text-tint">
                              Custom
                            </span>
                          ) : null}
                          <ChevronRight className="h-4 w-4 text-label-tertiary" />
                        </div>
                      }
                    >
                      <div className="text-headline text-label truncate">{ex.name}</div>
                      <div className="text-subhead text-label-secondary truncate">
                        {MUSCLE_GROUP_LABELS[ex.muscleGroup]} · {EQUIPMENT_LABELS[ex.equipment]}
                        {ex.trackingType !== 'weight_reps'
                          ? ` · ${TRACKING_TYPE_LABELS[ex.trackingType]}`
                          : ''}
                      </div>
                    </InsetRow>
                  </button>
                ))}
              </InsetGroup>
            </section>
          ))}
        </div>
      )}

      <ExerciseDetailSheet
        open={detailExercise !== null}
        exercise={detailExercise}
        onClose={() => setDetailExercise(null)}
        onEditCustomExercise={(ex) => {
          setDetailExercise(null);
          setSelectedExercise(ex);
          setSheetOpen(true);
        }}
      />

      {user ? (
        <ExerciseSheet
          open={sheetOpen}
          userId={user.id}
          exercise={selectedExercise}
          onClose={() => setSheetOpen(false)}
        />
      ) : null}
    </LargeTitleScreen>
  );
}
