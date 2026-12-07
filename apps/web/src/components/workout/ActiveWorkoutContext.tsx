import type {
  ActiveWorkoutDraft,
  Exercise,
  Routine,
  WeightUnit,
  WorkoutExercise,
  WorkoutSet,
} from '@workouts/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { workoutsDb } from '@/db/workouts-db';
import { useAuth } from '@/lib/auth';
import { startEmptyWorkout, startWorkoutFromRoutine } from '@/sync/workout-repo';

export interface SetCompletedHookEvent {
  exercise: Exercise | undefined;
  workoutExercise: WorkoutExercise;
  set: WorkoutSet;
  isLastInSuperset: boolean;
}

export interface PlateCalculatorHookPayload {
  weight: number | null;
  unit: WeightUnit;
  exerciseName: string;
}

export interface ActiveWorkoutExtensions {
  onSetCompleted?: (event: SetCompletedHookEvent) => void;
  onOpenPlateCalculator?: (payload: PlateCalculatorHookPayload) => void;
  restTimerSlot?: ReactNode;
}

interface ActiveWorkoutContextValue {
  activeWorkout: ActiveWorkoutDraft | null;
  isExpanded: boolean;
  openActiveWorkout: () => void;
  minimizeActiveWorkout: () => void;
  beginEmptyWorkout: () => Promise<void>;
  beginRoutineWorkout: (routine: Routine) => Promise<void>;
  extensions: ActiveWorkoutExtensions;
}

const ActiveWorkoutContext = createContext<ActiveWorkoutContextValue | null>(null);

export function formatElapsedClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${ss}`;
  }
  return `${minutes}:${ss}`;
}

export function useElapsedSeconds(startedAt: string | null): number {
  const compute = useCallback(() => {
    if (!startedAt) return 0;
    const ms = Date.parse(startedAt);
    if (!Number.isFinite(ms)) return 0;
    return Math.max(0, Math.floor((Date.now() - ms) / 1000));
  }, [startedAt]);

  const [elapsed, setElapsed] = useState<number>(compute);

  useEffect(() => {
    setElapsed(compute());
    if (!startedAt) return;
    const interval = window.setInterval(() => {
      setElapsed(compute());
    }, 1000);
    return () => window.clearInterval(interval);
  }, [startedAt, compute]);

  return elapsed;
}

export function ActiveWorkoutProvider({
  children,
  extensions = {},
}: {
  children: ReactNode;
  extensions?: ActiveWorkoutExtensions;
}) {
  const { user } = useAuth();
  const [isExpanded, setIsExpanded] = useState(false);
  const hydratedRef = useRef(false);

  const rawActiveWorkout = useLiveQuery(
    async () => {
      if (!user) return null;
      const draft = await workoutsDb.activeWorkout.get('active');
      if (!draft || draft.userId !== user.id) return null;
      return draft;
    },
    [user?.id],
    undefined,
  );

  const activeWorkout = rawActiveWorkout ?? null;

  // Crash-proof restore: if an active workout exists in IndexedDB when the PWA
  // boots or reloads, expand it immediately so the user resumes seamlessly.
  useEffect(() => {
    if (rawActiveWorkout === undefined) return;
    if (!hydratedRef.current) {
      hydratedRef.current = true;
      if (rawActiveWorkout !== null) {
        setIsExpanded(true);
      }
    } else if (rawActiveWorkout === null) {
      setIsExpanded(false);
    }
  }, [rawActiveWorkout]);

  // Reset hydration state when user changes
  useEffect(() => {
    hydratedRef.current = false;
    setIsExpanded(false);
  }, [user?.id]);

  const openActiveWorkout = useCallback(() => {
    setIsExpanded(true);
  }, []);

  const minimizeActiveWorkout = useCallback(() => {
    setIsExpanded(false);
  }, []);

  const beginEmptyWorkout = useCallback(async () => {
    if (!user) return;
    await startEmptyWorkout(user.id);
    setIsExpanded(true);
  }, [user]);

  const beginRoutineWorkout = useCallback(
    async (routine: Routine) => {
      if (!user) return;
      await startWorkoutFromRoutine(user.id, routine);
      setIsExpanded(true);
    },
    [user],
  );

  const value = useMemo<ActiveWorkoutContextValue>(
    () => ({
      activeWorkout,
      isExpanded,
      openActiveWorkout,
      minimizeActiveWorkout,
      beginEmptyWorkout,
      beginRoutineWorkout,
      extensions,
    }),
    [
      activeWorkout,
      isExpanded,
      openActiveWorkout,
      minimizeActiveWorkout,
      beginEmptyWorkout,
      beginRoutineWorkout,
      extensions,
    ],
  );

  return <ActiveWorkoutContext.Provider value={value}>{children}</ActiveWorkoutContext.Provider>;
}

export function useActiveWorkout(): ActiveWorkoutContextValue {
  const ctx = useContext(ActiveWorkoutContext);
  if (!ctx) {
    throw new Error('useActiveWorkout must be used within ActiveWorkoutProvider');
  }
  return ctx;
}
