import type { Exercise, Routine, RoutineFolder } from '@workouts/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ChevronDown,
  Cloud,
  CloudOff,
  Dumbbell,
  FolderPlus,
  MoreHorizontal,
  Play,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { LargeTitleScreen } from '@/components/layout/AppShell';
import { FolderSheet } from '@/components/routines/FolderSheet';
import { RoutineEditorSheet } from '@/components/routines/RoutineEditorSheet';
import { useRoutineButtonPlacement } from '@/lib/ui-preferences';
import { useActiveWorkout } from '@/components/workout/ActiveWorkoutContext';
import { ActionSheet, type ActionSheetOption } from '@/components/ui/action-sheet';
import { Button } from '@/components/ui/button';
import { InsetGroup, InsetRow } from '@/components/ui/grouped-list';
import { workoutsDb } from '@/db/workouts-db';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/cn';
import {
  deleteRoutine,
  deleteRoutineFolder,
  duplicateRoutine,
  moveRoutineToFolder,
  reorderRoutine,
  reorderRoutineFolder,
  toggleRoutineFolderCollapsed,
} from '@/sync/routine-repo';
import { useSyncStatus } from '@/sync/sync-engine';

function formatExercisePreview(routine: Routine, exerciseById: Map<string, Exercise>): string {
  if (routine.exercises.length === 0) {
    return 'No exercises added yet';
  }

  return routine.exercises.reduce((acc, item, idx) => {
    const rawName = exerciseById.get(item.exerciseId)?.name ?? 'Exercise';
    const shortName = rawName.replace(/\s*\([^)]*\)\s*$/, '');
    const prev = idx > 0 ? routine.exercises[idx - 1] : undefined;
    const isSupersetContinuation =
      prev !== undefined &&
      item.supersetGroupId !== null &&
      prev.supersetGroupId === item.supersetGroupId;
    const separator = idx === 0 ? '' : isSupersetContinuation ? ' + ' : ', ';
    return `${acc}${separator}${shortName}`;
  }, '');
}

type PendingWorkoutStart =
  | { kind: 'empty' }
  | { kind: 'routine'; routine: Routine };

export function WorkoutScreen() {
  const { user } = useAuth();
  const routineButtonPlacement = useRoutineButtonPlacement();
  const syncStatus = useSyncStatus();
  const {
    activeWorkout,
    openActiveWorkout,
    beginEmptyWorkout,
    beginRoutineWorkout,
  } = useActiveWorkout();
  const [pendingStart, setPendingStart] = useState<PendingWorkoutStart | null>(null);

  const handleStartEmpty = () => {
    if (activeWorkout) {
      setPendingStart({ kind: 'empty' });
      return;
    }
    void beginEmptyWorkout();
  };

  const handleStartRoutine = (routine: Routine) => {
    if (activeWorkout) {
      setPendingStart({ kind: 'routine', routine });
      return;
    }
    void beginRoutineWorkout(routine);
  };

  const [folderSheetOpen, setFolderSheetOpen] = useState(false);
  const [editingFolder, setEditingFolder] = useState<RoutineFolder | null>(null);

  const [routineSheetOpen, setRoutineSheetOpen] = useState(false);
  const [editingRoutine, setEditingRoutine] = useState<Routine | null>(null);
  const [defaultRoutineFolderId, setDefaultRoutineFolderId] = useState<string | null>(null);

  const [folderMenuTarget, setFolderMenuTarget] = useState<RoutineFolder | null>(null);
  const [routineMenuTarget, setRoutineMenuTarget] = useState<Routine | null>(null);
  const [moveRoutineTarget, setMoveRoutineTarget] = useState<Routine | null>(null);

  // Folders and routines stay undefined until IndexedDB answers, so the empty
  // state never flashes on open.
  const loadedFolders = useLiveQuery(
    async () => {
      if (!user) return [] as RoutineFolder[];
      const rows = await workoutsDb.routineFolders
        .filter((f) => f.userId === user.id && f.deletedAt === null)
        .toArray();
      return rows.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
    },
    [user?.id],
  );
  const folders = useMemo(() => loadedFolders ?? [], [loadedFolders]);

  const loadedRoutines = useLiveQuery(
    async () => {
      if (!user) return [] as Routine[];
      const rows = await workoutsDb.routines
        .filter((r) => r.userId === user.id && r.deletedAt === null)
        .toArray();
      return rows.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
    },
    [user?.id],
  );
  const routines = useMemo(() => loadedRoutines ?? [], [loadedRoutines]);
  const loaded = loadedFolders !== undefined && loadedRoutines !== undefined;

  const exercises = useLiveQuery(
    () => workoutsDb.exercises.filter((ex) => ex.deletedAt === null).toArray(),
    [],
    [] as Exercise[],
  );

  const exerciseById = useMemo(
    () => new Map(exercises.map((ex) => [ex.id, ex])),
    [exercises],
  );

  const routinesByFolder = useMemo(() => {
    const activeFolderIds = new Set(folders.map((f) => f.id));
    const grouped = new Map<string | null, Routine[]>();
    grouped.set(null, []);
    for (const folder of folders) {
      grouped.set(folder.id, []);
    }
    for (const routine of routines) {
      const key =
        routine.folderId !== null && activeFolderIds.has(routine.folderId)
          ? routine.folderId
          : null;
      grouped.get(key)!.push(routine);
    }
    return grouped;
  }, [folders, routines]);

  const ungroupedRoutines = routinesByFolder.get(null) ?? [];

  const openNewFolder = () => {
    setEditingFolder(null);
    setFolderSheetOpen(true);
  };

  const openRenameFolder = (folder: RoutineFolder) => {
    setEditingFolder(folder);
    setFolderSheetOpen(true);
  };

  const openNewRoutine = (folderId: string | null = null) => {
    setEditingRoutine(null);
    setDefaultRoutineFolderId(folderId);
    setRoutineSheetOpen(true);
  };

  const openEditRoutine = (routine: Routine) => {
    setEditingRoutine(routine);
    setDefaultRoutineFolderId(routine.folderId);
    setRoutineSheetOpen(true);
  };

  const folderMenuOptions: ActionSheetOption[] = useMemo(() => {
    if (!folderMenuTarget || !user) return [];
    const index = folders.findIndex((f) => f.id === folderMenuTarget.id);
    return [
      {
        label: 'Add routine to folder',
        onSelect: () => openNewRoutine(folderMenuTarget.id),
      },
      {
        label: 'Rename folder',
        onSelect: () => openRenameFolder(folderMenuTarget),
      },
      {
        label: 'Move up',
        disabled: index <= 0,
        onSelect: () => void reorderRoutineFolder(user.id, folderMenuTarget.id, 'up'),
      },
      {
        label: 'Move down',
        disabled: index === -1 || index >= folders.length - 1,
        onSelect: () => void reorderRoutineFolder(user.id, folderMenuTarget.id, 'down'),
      },
      {
        label: 'Delete folder',
        destructive: true,
        onSelect: () => void deleteRoutineFolder(user.id, folderMenuTarget.id),
      },
    ];
  }, [folderMenuTarget, folders, user]);

  const routineMenuOptions: ActionSheetOption[] = useMemo(() => {
    if (!routineMenuTarget || !user) return [];
    const siblings = routinesByFolder.get(routineMenuTarget.folderId) ?? [];
    const index = siblings.findIndex((r) => r.id === routineMenuTarget.id);
    return [
      {
        label: 'Edit routine',
        onSelect: () => openEditRoutine(routineMenuTarget),
      },
      {
        label: 'Duplicate',
        onSelect: () => void duplicateRoutine(user.id, routineMenuTarget.id),
      },
      {
        label: 'Move to folder',
        onSelect: () => setMoveRoutineTarget(routineMenuTarget),
      },
      {
        label: 'Move up',
        disabled: index <= 0,
        onSelect: () => void reorderRoutine(user.id, routineMenuTarget.id, 'up'),
      },
      {
        label: 'Move down',
        disabled: index === -1 || index >= siblings.length - 1,
        onSelect: () => void reorderRoutine(user.id, routineMenuTarget.id, 'down'),
      },
      {
        label: 'Delete routine',
        destructive: true,
        onSelect: () => void deleteRoutine(user.id, routineMenuTarget.id),
      },
    ];
  }, [routineMenuTarget, routinesByFolder, user]);

  const moveFolderOptions: ActionSheetOption[] = useMemo(() => {
    if (!moveRoutineTarget || !user) return [];
    return [
      {
        label: 'None (Top level)',
        disabled: moveRoutineTarget.folderId === null,
        onSelect: () => void moveRoutineToFolder(user.id, moveRoutineTarget.id, null),
      },
      ...folders.map((folder) => ({
        label: folder.name,
        disabled: moveRoutineTarget.folderId === folder.id,
        onSelect: () => void moveRoutineToFolder(user.id, moveRoutineTarget.id, folder.id),
      })),
    ];
  }, [moveRoutineTarget, folders, user]);

  const renderRoutineCard = (routine: Routine, index: number) => {
    const preview = formatExercisePreview(routine, exerciseById);
    const totalSets = routine.exercises.reduce((sum, ex) => sum + ex.targetSets.length, 0);

    return (
      <div
        key={routine.id}
        data-testid={`routine-card-${routine.id}`}
        className={cn('relative px-4 py-3', index > 0 && 'ios-hairline-t')}
      >
        <div className="flex items-start justify-between gap-2">
          <button
            type="button"
            onClick={() => openEditRoutine(routine)}
            className="min-w-0 flex-1 text-left cursor-pointer"
          >
            <div className="text-headline text-label truncate">{routine.name}</div>
            <div className="mt-1 line-clamp-2 text-subhead text-label-secondary">{preview}</div>
            <div className="mt-1 text-footnote text-label-tertiary tabular-nums">
              {routine.exercises.length}{' '}
              {routine.exercises.length === 1 ? 'exercise' : 'exercises'}
              {totalSets > 0 ? ` · ${totalSets} ${totalSets === 1 ? 'set' : 'sets'}` : ''}
              {routine.notes ? ` · ${routine.notes}` : ''}
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
            <Button
              variant="capsule"
              aria-label={`Start ${routine.name}`}
              onClick={() => handleStartRoutine(routine)}
            >
              Start
            </Button>
            <button
              type="button"
              aria-label={`Routine options for ${routine.name}`}
              onClick={() => setRoutineMenuTarget(routine)}
              className="flex h-[36px] w-[36px] items-center justify-center rounded-full text-label-secondary active:bg-fill cursor-pointer"
            >
              <MoreHorizontal className="h-5 w-5" />
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <LargeTitleScreen
      title="Workout"
      trailing={
        routineButtonPlacement === 'title' ? (
          <button
            type="button"
            onClick={() => openNewRoutine(null)}
            aria-label="New routine"
            className="flex h-[44px] w-[44px] items-center justify-end text-tint active:opacity-60 cursor-pointer"
          >
            <Plus className="h-6 w-6" strokeWidth={2.2} />
          </button>
        ) : undefined
      }
    >
      {/* Primary actions; where "New routine" goes is a Settings → Appearance choice */}
      {routineButtonPlacement === 'side' ? (
        <div className="grid grid-cols-2 gap-2 px-4 pt-2">
          <Button
            onClick={handleStartEmpty}
            aria-label="Start empty workout"
            className="px-3 text-[15px]"
          >
            <Play className="h-4 w-4 shrink-0" fill="currentColor" />
            Empty workout
          </Button>
          <Button
            variant="secondary"
            onClick={() => openNewRoutine(null)}
            className="px-3 text-[15px]"
          >
            <Plus className="h-5 w-5 shrink-0" />
            New routine
          </Button>
        </div>
      ) : (
        <div className="space-y-2 px-4 pt-2">
          <Button fullWidth onClick={handleStartEmpty}>
            <Plus className="h-5 w-5" />
            Start empty workout
          </Button>
          {routineButtonPlacement === 'stacked' ? (
            <Button fullWidth variant="secondary" onClick={() => openNewRoutine(null)}>
              <Plus className="h-5 w-5" />
              New routine
            </Button>
          ) : null}
        </div>
      )}

      {/* Sync status strip */}
      <div className="flex items-center justify-between px-4 pt-3 text-footnote text-label-secondary">
        <span className="tabular-nums">
          {routines.length} {routines.length === 1 ? 'routine' : 'routines'}
          {folders.length > 0
            ? ` · ${folders.length} ${folders.length === 1 ? 'folder' : 'folders'}`
            : ''}
        </span>
        <button
          type="button"
          onClick={() => void syncStatus.syncNow()}
          data-testid="sync-status"
          className="inline-flex items-center gap-1.5 text-footnote font-medium text-label-secondary active:opacity-60 cursor-pointer"
        >
          {syncStatus.state === 'offline' ? (
            <>
              <CloudOff className="h-3.5 w-3.5 text-ios-orange" />
              <span>
                Offline{syncStatus.pendingCount > 0 ? ` · ${syncStatus.pendingCount} pending` : ''}
              </span>
            </>
          ) : syncStatus.state === 'syncing' || syncStatus.lastSyncedAt === null ? (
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

      {/* Routines Section Header */}
      <div className="flex items-center justify-between px-4 pt-4 pb-1">
        <h2 className="text-title3 text-label">Routines</h2>
        <div className="flex items-center gap-4">
          {routineButtonPlacement === 'section' ? (
            <button
              type="button"
              onClick={() => openNewRoutine(null)}
              className="inline-flex min-h-[44px] items-center gap-1.5 text-body text-tint active:opacity-60 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>New routine</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={openNewFolder}
            className="inline-flex min-h-[44px] items-center gap-1.5 text-body text-tint active:opacity-60 cursor-pointer"
          >
            <FolderPlus className="h-4 w-4" />
            <span>New folder</span>
          </button>
        </div>
      </div>

      {/* Empty state */}
      {!loaded ? null : folders.length === 0 && ungroupedRoutines.length === 0 ? (
        <InsetGroup>
          <InsetRow
            leading={
              <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-fill-tertiary text-tint">
                <Dumbbell className="h-5 w-5" />
              </div>
            }
          >
            <div className="text-headline text-label">No routines yet</div>
            <div className="text-subhead text-label-secondary">
              Create your first routine, or organize templates into folders.
            </div>
          </InsetRow>
        </InsetGroup>
      ) : (
        <div className="space-y-3 pb-4">
          {/* Collapsible Folders */}
          {folders.map((folder) => {
            const folderRoutines = routinesByFolder.get(folder.id) ?? [];
            const isOpen = !folder.isCollapsed;

            return (
              <section key={folder.id} aria-label={folder.name}>
                <div className="flex items-center justify-between px-4 py-1">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => user && void toggleRoutineFolderCollapsed(user.id, folder.id)}
                    className="flex min-h-[40px] min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                  >
                    <ChevronDown
                      className={cn(
                        'h-4 w-4 shrink-0 text-tint transition-transform duration-200',
                        !isOpen && '-rotate-90',
                      )}
                      strokeWidth={2.6}
                    />
                    <span className="text-headline text-label truncate">{folder.name}</span>
                    <span className="ml-auto pr-2 text-subhead text-label-secondary tabular-nums">
                      {folderRoutines.length}
                    </span>
                  </button>

                  <button
                    type="button"
                    aria-label={`Folder options for ${folder.name}`}
                    onClick={() => setFolderMenuTarget(folder)}
                    className="flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-full text-label-secondary active:bg-fill cursor-pointer"
                  >
                    <MoreHorizontal className="h-5 w-5" />
                  </button>
                </div>

                {isOpen ? (
                  <InsetGroup>
                    {folderRoutines.length === 0 ? (
                      <InsetRow
                        trailing={
                          <button
                            type="button"
                            onClick={() => openNewRoutine(folder.id)}
                            className="text-subhead font-semibold text-tint cursor-pointer"
                          >
                            Add routine
                          </button>
                        }
                      >
                        <span className="text-subhead text-label-secondary">
                          No routines in this folder
                        </span>
                      </InsetRow>
                    ) : (
                      folderRoutines.map((routine, idx) => renderRoutineCard(routine, idx))
                    )}
                  </InsetGroup>
                ) : null}
              </section>
            );
          })}

          {/* Top-level ungrouped routines */}
          {ungroupedRoutines.length > 0 ? (
            <section aria-label="Ungrouped routines">
              {folders.length > 0 ? (
                <div className="px-4 pt-1 pb-1.5 text-footnote text-label-secondary">
                  Other routines
                </div>
              ) : null}
              <InsetGroup>
                {ungroupedRoutines.map((routine, idx) => renderRoutineCard(routine, idx))}
              </InsetGroup>
            </section>
          ) : null}
        </div>
      )}

      {user ? (
        <>
          <FolderSheet
            open={folderSheetOpen}
            onClose={() => setFolderSheetOpen(false)}
            userId={user.id}
            folder={editingFolder}
          />

          <RoutineEditorSheet
            open={routineSheetOpen}
            onClose={() => setRoutineSheetOpen(false)}
            userId={user.id}
            routine={editingRoutine}
            defaultFolderId={defaultRoutineFolderId}
            folders={folders}
            exerciseById={exerciseById}
          />
        </>
      ) : null}

      <ActionSheet
        open={folderMenuTarget !== null}
        onClose={() => setFolderMenuTarget(null)}
        title={folderMenuTarget?.name}
        message="Deleting a folder keeps its routines at the top level."
        options={folderMenuOptions}
      />

      <ActionSheet
        open={routineMenuTarget !== null}
        onClose={() => setRoutineMenuTarget(null)}
        title={routineMenuTarget?.name}
        options={routineMenuOptions}
      />

      <ActionSheet
        open={moveRoutineTarget !== null}
        onClose={() => setMoveRoutineTarget(null)}
        title={moveRoutineTarget ? `Move "${moveRoutineTarget.name}"` : undefined}
        options={moveFolderOptions}
      />

      <ActionSheet
        open={pendingStart !== null}
        onClose={() => setPendingStart(null)}
        title="Workout in progress"
        message={
          activeWorkout
            ? `You already have "${activeWorkout.name || 'Active workout'}" running.`
            : undefined
        }
        options={
          pendingStart
            ? [
                {
                  label: 'Resume current workout',
                  onSelect: () => openActiveWorkout(),
                },
                {
                  label:
                    pendingStart.kind === 'routine'
                      ? `Discard & start "${pendingStart.routine.name}"`
                      : 'Discard & start empty workout',
                  destructive: true,
                  onSelect: () => {
                    if (pendingStart.kind === 'routine') {
                      void beginRoutineWorkout(pendingStart.routine);
                    } else {
                      void beginEmptyWorkout();
                    }
                  },
                },
              ]
            : []
        }
      />
    </LargeTitleScreen>
  );
}
