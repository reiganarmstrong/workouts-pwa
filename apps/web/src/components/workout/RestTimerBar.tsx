import { formatTimer, getRemainingSeconds, getTimerProgress } from '@workouts/shared';
import { Check } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/cn';
import { usePresence, useRetainedValue } from '@/lib/motion';
import { useActiveWorkout } from './ActiveWorkoutContext';

interface RestTimerBarProps {
  /**
   * - `sheet`: rendered inside the expanded ActiveWorkoutSheet above safe-bottom
   * - `tab`: rendered inside AppShell above the tab bar when workout is minimized
   */
  placement: 'sheet' | 'tab';
}

export function RestTimerBar({ placement }: RestTimerBarProps) {
  const {
    restTimer: liveTimer,
    restCompleteNotice: liveNotice,
    adjustActiveRestTimer,
    skipRestTimer,
    dismissRestCompleteNotice,
    openActiveWorkout,
  } = useActiveWorkout();

  const [nowMs, setNowMs] = useState(() => Date.now());

  // Keep showing the last bar while it animates out (timer skipped, notice dismissed).
  const { mounted, closing } = usePresence(Boolean(liveTimer || liveNotice));
  const retainedTimer = useRetainedValue(liveTimer);
  const retainedNotice = useRetainedValue(liveNotice);
  const liveMode = liveTimer ? 'timer' : liveNotice ? 'notice' : null;
  const [mode, setMode] = useState(liveMode);
  if (liveMode && liveMode !== mode) setMode(liveMode);
  const restTimer = mode === 'timer' ? (liveTimer ?? (closing ? retainedTimer : null)) : null;
  const restCompleteNotice =
    mode === 'notice' && !liveTimer ? (liveNotice ?? (closing ? retainedNotice : null)) : null;

  useEffect(() => {
    if (!liveTimer) return;
    setNowMs(Date.now());
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 100);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [liveTimer]);

  if (!mounted || (!restTimer && !restCompleteNotice)) {
    return null;
  }

  const containerStyle =
    placement === 'tab'
      ? {
          bottom: 'calc(var(--tab-h) + var(--safe-bottom) + 8px)',
          paddingLeft: 'var(--safe-left)',
          paddingRight: 'var(--safe-right)',
        }
      : {
          bottom: 'calc(var(--safe-bottom) + 12px)',
          paddingLeft: 'var(--safe-left)',
          paddingRight: 'var(--safe-right)',
        };

  const containerClass = cn(
    'fixed inset-x-2 z-40 mx-auto max-w-[560px]',
    closing ? 'accessory-dismiss pointer-events-none' : 'accessory-present',
  );

  if (restCompleteNotice && !restTimer) {
    return (
      <div
        className={containerClass}
        style={containerStyle}
        aria-hidden={closing || undefined}
      >
        <button
          type="button"
          role="status"
          aria-live="polite"
          data-testid="rest-timer-complete"
          onClick={() => {
            dismissRestCompleteNotice();
            if (placement === 'tab') {
              openActiveWorkout();
            }
          }}
          className="flex min-h-[64px] w-full items-center justify-between gap-3 rounded-[18px] bg-ios-green px-4 py-2.5 text-left text-white shadow-[0_8px_28px_rgba(52,199,89,0.34)] active:opacity-85 cursor-pointer"
        >
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/20">
              <Check className="h-5 w-5" strokeWidth={2.6} />
            </span>
            <div className="min-w-0">
              <div className="text-headline text-white">Rest complete</div>
              {restCompleteNotice.exerciseName ? (
                <div className="truncate text-footnote text-white/85">
                  {restCompleteNotice.exerciseName}
                </div>
              ) : null}
            </div>
          </div>
          <span className="shrink-0 text-footnote font-semibold text-white/90">Done</span>
        </button>
      </div>
    );
  }

  if (!restTimer) return null;

  const remainingSeconds = getRemainingSeconds(restTimer, nowMs);
  const progress = getTimerProgress(restTimer, nowMs);
  const widthPct = `${Math.max(0, Math.min(100, progress * 100)).toFixed(2)}%`;

  return (
    <div
      className={containerClass}
      style={containerStyle}
      aria-hidden={closing || undefined}
    >
      <div
        data-testid="rest-timer-bar"
        className="ios-thick-material relative flex min-h-[64px] w-full items-center justify-between gap-2 overflow-hidden rounded-[18px] px-3.5 py-2 shadow-[0_8px_28px_rgba(0,0,0,0.18)]"
      >
        {/* Draining tinted fill behind content */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 bg-[color-mix(in_srgb,var(--system-blue)_16%,transparent)] transition-[width] duration-100 ease-linear"
          style={{ width: widthPct }}
        />

        {/* Countdown + Exercise Name */}
        <div
          onClick={placement === 'tab' ? openActiveWorkout : undefined}
          className={
            placement === 'tab'
              ? 'relative z-10 min-w-0 flex-1 cursor-pointer'
              : 'relative z-10 min-w-0 flex-1'
          }
        >
          <div
            role="timer"
            aria-live="off"
            aria-label={`Rest timer ${formatTimer(remainingSeconds)} remaining`}
            data-testid="rest-timer-countdown"
            className="font-rounded text-[30px] leading-[32px] font-bold tracking-[-0.5px] text-tint tabular-nums"
          >
            {formatTimer(remainingSeconds)}
          </div>
          <div className="truncate text-footnote text-label-secondary">
            {restTimer.exerciseName || 'Rest timer'}
          </div>
        </div>

        {/* Controls: -15s, +15s, Skip (44pt tall, >= 52pt wide) */}
        <div className="relative z-10 flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            aria-label="Subtract 15 seconds"
            onClick={() => void adjustActiveRestTimer(-15)}
            className="flex min-h-[44px] min-w-[52px] items-center justify-center rounded-[12px] bg-fill-tertiary px-2.5 text-subhead font-semibold text-label tabular-nums active:bg-fill cursor-pointer"
          >
            −15s
          </button>
          <button
            type="button"
            aria-label="Add 15 seconds"
            onClick={() => void adjustActiveRestTimer(15)}
            className="flex min-h-[44px] min-w-[52px] items-center justify-center rounded-[12px] bg-fill-tertiary px-2.5 text-subhead font-semibold text-label tabular-nums active:bg-fill cursor-pointer"
          >
            +15s
          </button>
          <button
            type="button"
            aria-label="Skip rest timer"
            onClick={() => void skipRestTimer()}
            className="flex min-h-[44px] min-w-[52px] items-center justify-center rounded-[12px] bg-tint px-3 text-subhead font-semibold text-white active:opacity-75 cursor-pointer"
          >
            Skip
          </button>
        </div>
      </div>
    </div>
  );
}
