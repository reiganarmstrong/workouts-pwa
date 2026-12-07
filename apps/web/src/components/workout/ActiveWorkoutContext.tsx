import {
  adjustRestTimer,
  createRestTimer,
  isTimerComplete,
  type ActiveWorkoutDraft,
  type Exercise,
  type RestTimerState,
  type Routine,
  type WeightUnit,
  type WorkoutExercise,
  type WorkoutSet,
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
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { isPushEnabledLocally } from '@/lib/push-notifications';
import { useWakeLock, useWakeLockPreference } from '@/lib/use-wake-lock';
import { playRestCompleteChime, unlockAudioContext } from '@/lib/web-audio';
import {
  startEmptyWorkout,
  startWorkoutFromRoutine,
  updateActiveWorkout,
} from '@/sync/workout-repo';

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

export interface RestCompleteNotice {
  exerciseName: string | null;
}

interface ActiveWorkoutContextValue {
  activeWorkout: ActiveWorkoutDraft | null;
  isExpanded: boolean;
  openActiveWorkout: () => void;
  minimizeActiveWorkout: () => void;
  beginEmptyWorkout: () => Promise<void>;
  beginRoutineWorkout: (routine: Routine) => Promise<void>;
  extensions: ActiveWorkoutExtensions;
  restTimer: RestTimerState | null;
  restCompleteNotice: RestCompleteNotice | null;
  startRestTimer: (
    durationSeconds: number,
    options?: { exerciseId?: string | null; exerciseName?: string | null },
  ) => Promise<void>;
  adjustActiveRestTimer: (deltaSeconds: number) => Promise<void>;
  skipRestTimer: () => Promise<void>;
  dismissRestCompleteNotice: () => void;
  wakeLockSupported: boolean;
  wakeLockEnabled: boolean;
  wakeLockActive: boolean;
  toggleWakeLock: () => void;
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

function normalizePersistedTimer(
  raw: ActiveWorkoutDraft['restTimer'],
): RestTimerState | null {
  if (!raw) return null;
  return {
    timerId: raw.timerId ?? `legacy-${raw.endsAt}`,
    endsAt: raw.endsAt,
    totalSeconds: raw.totalSeconds,
    exerciseId: raw.exerciseId ?? null,
    exerciseName: raw.exerciseName ?? null,
  };
}

function shouldSyncServerPush(): boolean {
  if (typeof navigator === 'undefined') return false;
  return navigator.onLine && isPushEnabledLocally();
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
  const [restCompleteNotice, setRestCompleteNotice] = useState<RestCompleteNotice | null>(null);
  const noticeTimeoutRef = useRef<number | null>(null);
  const completedTimerIdRef = useRef<string | null>(null);

  const [wakeLockDefault] = useWakeLockPreference();
  const [wakeLockOverride, setWakeLockOverride] = useState<boolean | null>(null);
  const wakeLockEnabled = wakeLockOverride ?? wakeLockDefault;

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
  const restTimer = useMemo(
    () => normalizePersistedTimer(activeWorkout?.restTimer ?? null),
    [activeWorkout?.restTimer],
  );

  const { supported: wakeLockSupported, isLocked: wakeLockActive } = useWakeLock(
    Boolean(activeWorkout && wakeLockEnabled),
  );

  const clearNoticeTimeout = useCallback(() => {
    if (noticeTimeoutRef.current !== null) {
      window.clearTimeout(noticeTimeoutRef.current);
      noticeTimeoutRef.current = null;
    }
  }, []);

  const dismissRestCompleteNotice = useCallback(() => {
    clearNoticeTimeout();
    setRestCompleteNotice(null);
  }, [clearNoticeTimeout]);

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
      setWakeLockOverride(null);
    }
  }, [rawActiveWorkout]);

  // Reset hydration state when user changes
  useEffect(() => {
    hydratedRef.current = false;
    setIsExpanded(false);
    setWakeLockOverride(null);
    dismissRestCompleteNotice();
  }, [user?.id, dismissRestCompleteNotice]);

  useEffect(() => clearNoticeTimeout, [clearNoticeTimeout]);

  // Monitor persisted `endsAt` for foreground completion (accurate across backgrounding/reloads)
  useEffect(() => {
    if (!user || !restTimer) return;

    const checkCompletion = () => {
      const nowMs = Date.now();
      if (!isTimerComplete(restTimer, nowMs)) return;
      if (completedTimerIdRef.current === restTimer.timerId) return;
      completedTimerIdRef.current = restTimer.timerId;

      const endsAtMs = Date.parse(restTimer.endsAt);
      const overdueMs = Number.isFinite(endsAtMs) ? nowMs - endsAtMs : 0;

      void updateActiveWorkout(user.id, (draft) => ({
        ...draft,
        restTimer: null,
      }));

      // Only trigger foreground chime + banner if we're visible and not waking up long after expiry
      if (document.visibilityState === 'visible' && overdueMs < 15_000) {
        playRestCompleteChime();
        setRestCompleteNotice({ exerciseName: restTimer.exerciseName ?? null });
        clearNoticeTimeout();
        noticeTimeoutRef.current = window.setTimeout(() => {
          setRestCompleteNotice(null);
          noticeTimeoutRef.current = null;
        }, 2600);
      }
    };

    checkCompletion();
    const interval = window.setInterval(checkCompletion, 250);
    document.addEventListener('visibilitychange', checkCompletion);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', checkCompletion);
    };
  }, [user, restTimer, clearNoticeTimeout]);

  const startRestTimer = useCallback(
    async (
      durationSeconds: number,
      options?: { exerciseId?: string | null; exerciseName?: string | null },
    ) => {
      if (!user) return;
      unlockAudioContext();
      dismissRestCompleteNotice();

      // Cancel previous pending server push if replacing an existing timer
      if (restTimer?.timerId && shouldSyncServerPush()) {
        void api.cancelTimerPush(restTimer.timerId).catch(() => {});
      }

      const nextTimer = createRestTimer(
        durationSeconds,
        Date.now(),
        options?.exerciseName ?? null,
        { exerciseId: options?.exerciseId ?? null },
      );
      completedTimerIdRef.current = null;

      await updateActiveWorkout(user.id, (draft) => ({
        ...draft,
        restTimer: nextTimer,
      }));

      if (shouldSyncServerPush()) {
        void api
          .scheduleTimerPush({
            timerId: nextTimer.timerId,
            endsAt: nextTimer.endsAt,
            label: nextTimer.exerciseName,
          })
          .catch(() => {
            // Silently degrade to client-only foreground alerts when offline or unavailable
          });
      }
    },
    [user, restTimer?.timerId, dismissRestCompleteNotice],
  );

  const adjustActiveRestTimer = useCallback(
    async (deltaSeconds: number) => {
      if (!user || !restTimer) return;
      unlockAudioContext();
      const nowMs = Date.now();
      const updated = adjustRestTimer(restTimer, deltaSeconds, nowMs);

      if (isTimerComplete(updated, nowMs)) {
        if (shouldSyncServerPush()) {
          void api.cancelTimerPush(restTimer.timerId).catch(() => {});
        }
        await updateActiveWorkout(user.id, (draft) => ({
          ...draft,
          restTimer: null,
        }));
        return;
      }

      await updateActiveWorkout(user.id, (draft) => ({
        ...draft,
        restTimer: updated,
      }));

      if (shouldSyncServerPush()) {
        void api
          .scheduleTimerPush({
            timerId: updated.timerId,
            endsAt: updated.endsAt,
            label: updated.exerciseName,
          })
          .catch(() => {
            // Silently degrade when offline
          });
      }
    },
    [user, restTimer],
  );

  const skipRestTimer = useCallback(async () => {
    dismissRestCompleteNotice();
    if (restTimer?.timerId && shouldSyncServerPush()) {
      void api.cancelTimerPush(restTimer.timerId).catch(() => {});
    }
    if (!user) return;
    await updateActiveWorkout(user.id, (draft) => ({
      ...draft,
      restTimer: null,
    }));
  }, [user, restTimer?.timerId, dismissRestCompleteNotice]);

  const toggleWakeLock = useCallback(() => {
    setWakeLockOverride((prev) => !(prev ?? wakeLockDefault));
  }, [wakeLockDefault]);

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
      restTimer,
      restCompleteNotice,
      startRestTimer,
      adjustActiveRestTimer,
      skipRestTimer,
      dismissRestCompleteNotice,
      wakeLockSupported,
      wakeLockEnabled,
      wakeLockActive,
      toggleWakeLock,
    }),
    [
      activeWorkout,
      isExpanded,
      openActiveWorkout,
      minimizeActiveWorkout,
      beginEmptyWorkout,
      beginRoutineWorkout,
      extensions,
      restTimer,
      restCompleteNotice,
      startRestTimer,
      adjustActiveRestTimer,
      skipRestTimer,
      dismissRestCompleteNotice,
      wakeLockSupported,
      wakeLockEnabled,
      wakeLockActive,
      toggleWakeLock,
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
