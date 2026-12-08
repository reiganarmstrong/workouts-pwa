import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { cn } from '@/lib/cn';
import { DISMISS_EASE, DISMISS_MS, SPRING_EASE, motionMs, usePresence } from '@/lib/motion';

/**
 * Sheet heights per design system §4.6:
 * - `fitted`: as tall as its content, up to the large detent (default)
 * - `medium`: about 56% of the screen; dragging up snaps it to large
 * - `large`: full height minus the top safe area and 10pt
 */
export type SheetDetent = 'fitted' | 'medium' | 'large';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  children: ReactNode;
  className?: string;
  detent?: SheetDetent;
}

/** Drag the grabber or top bar further than this to dismiss (§4.6). */
const DISMISS_DISTANCE_PX = 110;
/** Drag a medium sheet up at least this far to snap it to large. */
const EXPAND_DISTANCE_PX = 60;
/** A flick faster than this (px/ms) dismisses or expands regardless of distance. */
const FLICK_VELOCITY = 0.5;
const SETTLE_MS = 320;

const DETENT_HEIGHT: Record<SheetDetent, string> = {
  fitted: '',
  medium: 'h-[56dvh]',
  large: 'h-[calc(100dvh-var(--safe-top)-10px)]',
};

interface SheetContent {
  title: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  children: ReactNode;
}

interface DragState {
  startY: number;
  lastY: number;
  lastTime: number;
  velocity: number;
  offset: number;
}

export function Sheet({
  open,
  onClose,
  title,
  leading,
  trailing,
  children,
  className,
  detent = 'fitted',
}: SheetProps) {
  // Stay mounted through the dismiss animation, showing the last open content.
  const { mounted, closing } = usePresence(open, DISMISS_MS);
  const [currentDetent, setCurrentDetent] = useState<SheetDetent>(detent);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setCurrentDetent(detent);
  }

  const sheetRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const drag = useRef<DragState | null>(null);

  const lastContent = useRef<SheetContent>({ title, leading, trailing, children });
  if (open) {
    lastContent.current = { title, leading, trailing, children };
  }

  // Motion runs on the DOM directly: dragging doesn't re-render the sheet's
  // content, and a dismiss continues from wherever the finger let go.
  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    const scrim = scrimRef.current;
    if (!sheet || !scrim) return;
    if (closing) {
      drag.current = null;
      const durationMs = motionMs(DISMISS_MS);
      if (durationMs <= 0) {
        sheet.style.transition = 'none';
        sheet.style.transform = 'translateY(100%)';
        scrim.style.transition = 'none';
        scrim.style.opacity = '0';
        return;
      }
      // If dismissed via button/backdrop (not drag), commit the current visual position
      // before starting the exit transition so removing .sheet-present in the same frame
      // doesn't cause WebKit/Blink to skip the transition.
      if (!sheet.style.transform) {
        const currentTransform = window.getComputedStyle(sheet).transform;
        sheet.style.transition = 'none';
        sheet.style.transform =
          currentTransform && currentTransform !== 'none' ? currentTransform : 'translateY(0)';
        const currentOpacity = window.getComputedStyle(scrim).opacity;
        scrim.style.transition = 'none';
        scrim.style.opacity = currentOpacity || '1';
        void sheet.offsetHeight;
      }
      sheet.style.transition = `transform ${durationMs}ms ${DISMISS_EASE}`;
      sheet.style.transform = 'translateY(100%)';
      scrim.style.transition = `opacity ${durationMs}ms ${DISMISS_EASE}`;
      scrim.style.opacity = '0';
    } else {
      // Opened (or reopened mid-dismiss): let the present animation run from scratch.
      sheet.style.transition = '';
      sheet.style.transform = '';
      scrim.style.transition = '';
      scrim.style.opacity = '';
    }
  }, [mounted, closing]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!open || event.button !== 0) return;
      // Controls in the top bar keep working; only drags on the bar itself move the sheet.
      if ((event.target as HTMLElement).closest('button, a, input, select, textarea')) return;
      drag.current = {
        startY: event.clientY,
        lastY: event.clientY,
        lastTime: event.timeStamp,
        velocity: 0,
        offset: 0,
      };
      if (sheetRef.current) sheetRef.current.style.transition = 'none';
      if (scrimRef.current) scrimRef.current.style.transition = 'none';
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [open],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const state = drag.current;
      const sheet = sheetRef.current;
      if (!state || !sheet) return;

      const elapsed = event.timeStamp - state.lastTime;
      if (elapsed > 0) {
        // Smoothed so one jittery sample can't decide a flick.
        const instant = (event.clientY - state.lastY) / elapsed;
        state.velocity = state.velocity * 0.4 + instant * 0.6;
      }
      state.lastY = event.clientY;
      state.lastTime = event.timeStamp;

      const dy = event.clientY - state.startY;
      // Only a medium sheet may be pulled up (towards large); otherwise a little rubber band.
      state.offset = dy >= 0 ? dy : currentDetent === 'medium' ? Math.max(dy, -80) : dy / 6;
      sheet.style.transform = `translateY(${state.offset}px)`;

      if (scrimRef.current) {
        const progress = Math.min(Math.max(state.offset / sheet.offsetHeight, 0), 1);
        scrimRef.current.style.opacity = String(1 - progress);
      }
    },
    [currentDetent],
  );

  const handlePointerEnd = useCallback(() => {
    const state = drag.current;
    if (!state) return;
    drag.current = null;
    const { offset: dy, velocity } = state;

    const expand =
      currentDetent === 'medium' &&
      (dy <= -EXPAND_DISTANCE_PX || (velocity < -FLICK_VELOCITY && dy < 0));
    const pulledDown = dy > DISMISS_DISTANCE_PX || (velocity > FLICK_VELOCITY && dy > 10);

    if (pulledDown && !(detent === 'medium' && currentDetent === 'large')) {
      // The closing layout effect animates off from the current position.
      onClose();
      return;
    }

    // Settle: spring back into place, possibly at a new detent.
    const sheet = sheetRef.current;
    const scrim = scrimRef.current;
    if (sheet) {
      const settleMs = motionMs(SETTLE_MS);
      sheet.style.transition = `transform ${settleMs}ms ${SPRING_EASE}, height ${settleMs}ms ${SPRING_EASE}`;
      sheet.style.transform = 'translateY(0)';
    }
    if (scrim) {
      scrim.style.transition = `opacity ${motionMs(SETTLE_MS)}ms ${SPRING_EASE}`;
      scrim.style.opacity = '';
    }
    if (expand) {
      setCurrentDetent('large');
    } else if (pulledDown) {
      setCurrentDetent('medium');
    }
  }, [currentDetent, detent, onClose]);

  if (!mounted) return null;

  const content = lastContent.current;

  return (
    <div
      className={cn(
        'fixed inset-0 z-50 flex items-end justify-center sm:items-center',
        closing && 'pointer-events-none',
      )}
      role="dialog"
      aria-modal="true"
      aria-label={content.title}
      aria-hidden={closing || undefined}
    >
      <div
        ref={scrimRef}
        className={cn('fixed inset-0 bg-[var(--scrim)]', !closing && 'scrim-present')}
        onClick={closing ? undefined : onClose}
        aria-hidden="true"
      />
      <div
        ref={sheetRef}
        className={cn(
          'relative z-10 flex max-h-[calc(100dvh-var(--safe-top)-10px)] w-full max-w-[560px] flex-col overflow-hidden rounded-t-[14px] bg-sheet shadow-2xl will-change-transform sm:rounded-[14px]',
          // Dropped on close so a sheet dismissed mid-present doesn't fight the exit.
          !closing && 'sheet-present',
          DETENT_HEIGHT[currentDetent],
          className,
        )}
        style={{ paddingBottom: 'var(--safe-bottom)' }}
        data-detent={currentDetent}
      >
        {/* Grabber + navigation bar: drag here to dismiss (or resize a medium sheet) */}
        <div
          data-testid="sheet-drag-handle"
          className="shrink-0 touch-none select-none"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
        >
          <div className="flex justify-center pt-[6px] pb-[2px]">
            <div className="h-[5px] w-[36px] rounded-full bg-label-quaternary" />
          </div>

          <div className="ios-hairline-b grid min-h-[44px] grid-cols-[1fr_auto_1fr] items-center px-4 pb-1">
            <div className="flex items-center justify-start">{content.leading}</div>
            <h2 className="text-headline text-label text-center truncate px-2">{content.title}</h2>
            <div className="flex items-center justify-end">{content.trailing}</div>
          </div>
        </div>

        {/* Scrollable sheet body */}
        <div className="flex-1 overflow-y-auto overscroll-y-contain pb-6">{content.children}</div>
      </div>
    </div>
  );
}
