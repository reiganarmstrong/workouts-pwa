import { formatTimer } from '@workouts/shared';
import { ChevronUp } from 'lucide-react';
import {
  useActiveWorkout,
  useElapsedSeconds,
} from './ActiveWorkoutContext';

export function MinimizedWorkoutBar() {
  const { activeWorkout, isExpanded, openActiveWorkout, restTimer, restCompleteNotice } =
    useActiveWorkout();
  const elapsedSeconds = useElapsedSeconds(activeWorkout?.startedAt ?? null);

  // Rest timer takes priority over the minimized workout bar when both apply (§4.4)
  if (!activeWorkout || isExpanded || restTimer || restCompleteNotice) {
    return null;
  }

  return (
    <div
      className="accessory-present fixed inset-x-2 z-30 mx-auto max-w-[560px]"
      style={{
        bottom: 'calc(var(--tab-h) + var(--safe-bottom) + 8px)',
        paddingLeft: 'var(--safe-left)',
        paddingRight: 'var(--safe-right)',
      }}
    >
      <button
        type="button"
        onClick={openActiveWorkout}
        data-testid="minimized-workout-bar"
        aria-label={`Resume ${activeWorkout.name || 'active workout'}`}
        className="ios-thick-material flex min-h-[56px] w-full items-center gap-3 rounded-[18px] px-4 py-2 text-left shadow-[0_6px_24px_rgba(0,0,0,0.16)] active:opacity-80 cursor-pointer"
      >
        <span
          className="h-2.5 w-2.5 shrink-0 rounded-full bg-ios-green"
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-headline text-label">
            {activeWorkout.name || 'Active workout'}
          </span>
          <span className="block text-footnote text-label-secondary tabular-nums">
            {formatTimer(elapsedSeconds)}
          </span>
        </span>
        <ChevronUp className="h-5 w-5 shrink-0 text-label-secondary" />
      </button>
    </div>
  );
}
