import { useSyncExternalStore } from 'react';

/**
 * Where the Workout tab shows its "New routine" button. Saved per device.
 * - `side`: beside "Start empty workout", each half width (default)
 * - `stacked`: full width, under "Start empty workout"
 * - `section`: in the Routines section header, next to "New folder"
 * - `title`: a + beside the large "Workout" title
 */
export const ROUTINE_BUTTON_PLACEMENTS = ['side', 'stacked', 'section', 'title'] as const;
export type RoutineButtonPlacement = (typeof ROUTINE_BUTTON_PLACEMENTS)[number];

const STORAGE_KEY = 'workouts.routineButtonPlacement';
const listeners = new Set<() => void>();

function readStored(): RoutineButtonPlacement {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return ROUTINE_BUTTON_PLACEMENTS.find((option) => option === raw) ?? 'side';
  } catch {
    return 'side';
  }
}

let placement: RoutineButtonPlacement = typeof window === 'undefined' ? 'side' : readStored();

export function setRoutineButtonPlacement(next: RoutineButtonPlacement): void {
  placement = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Private mode or blocked storage: still applies for this session.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useRoutineButtonPlacement(): RoutineButtonPlacement {
  return useSyncExternalStore(
    subscribe,
    () => placement,
    () => 'side',
  );
}
