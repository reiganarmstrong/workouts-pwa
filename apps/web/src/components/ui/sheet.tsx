import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { cn } from '@/lib/cn';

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
const DISMISS_MS = 280;
const SPRING = 'cubic-bezier(0.2, 0.9, 0.25, 1)';

const DETENT_HEIGHT: Record<SheetDetent, string> = {
  fitted: '',
  medium: 'h-[56dvh]',
  large: 'h-[calc(100dvh-var(--safe-top)-10px)]',
};

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

interface SheetContent {
  title: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  children: ReactNode;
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
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);
  const [currentDetent, setCurrentDetent] = useState<SheetDetent>(detent);
  const [dragOffset, setDragOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const dragStartY = useRef<number | null>(null);
  const lastContent = useRef<SheetContent>({ title, leading, trailing, children });
  if (open) {
    lastContent.current = { title, leading, trailing, children };
  }

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      setDragOffset(0);
      setCurrentDetent(detent);
      return;
    }
    if (!rendered) return;
    if (prefersReducedMotion()) {
      setRendered(false);
      return;
    }
    setClosing(true);
    const timer = window.setTimeout(() => {
      setRendered(false);
      setClosing(false);
      setDragOffset(0);
    }, DISMISS_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to open changes only
  }, [open]);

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
      dragStartY.current = event.clientY;
      setDragging(true);
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [open],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (dragStartY.current === null) return;
      const dy = event.clientY - dragStartY.current;
      // Only a medium sheet may be pulled up (towards large), and only a little rubber band.
      setDragOffset(dy >= 0 ? dy : currentDetent === 'medium' ? Math.max(dy, -80) : dy / 6);
    },
    [currentDetent],
  );

  const handlePointerEnd = useCallback(() => {
    if (dragStartY.current === null) return;
    dragStartY.current = null;
    setDragging(false);
    const dy = dragOffset;
    setDragOffset(0);

    if (dy <= -EXPAND_DISTANCE_PX && currentDetent === 'medium') {
      setCurrentDetent('large');
      return;
    }
    if (dy > DISMISS_DISTANCE_PX) {
      if (detent === 'medium' && currentDetent === 'large') {
        setCurrentDetent('medium');
        return;
      }
      onClose();
    }
    // Otherwise spring back.
  }, [currentDetent, detent, dragOffset, onClose]);

  if (!rendered) return null;

  const content = lastContent.current;
  const transform = closing ? 'translateY(100%)' : `translateY(${dragOffset}px)`;
  const transition = dragging
    ? 'none'
    : closing
      ? `transform ${DISMISS_MS}ms ease-in`
      : `transform ${DISMISS_MS}ms ${SPRING}, height ${DISMISS_MS}ms ${SPRING}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={content.title}
      aria-hidden={closing || undefined}
    >
      <div
        className={cn(
          'scrim-present fixed inset-0 bg-[var(--scrim)] transition-opacity duration-[280ms]',
          closing && 'opacity-0',
        )}
        onClick={closing ? undefined : onClose}
        aria-hidden="true"
      />
      <div
        className={cn(
          'sheet-present relative z-10 flex max-h-[calc(100dvh-var(--safe-top)-10px)] w-full max-w-[560px] flex-col overflow-hidden rounded-t-[14px] bg-sheet shadow-2xl sm:rounded-[14px]',
          DETENT_HEIGHT[currentDetent],
          closing && 'pointer-events-none',
          className,
        )}
        style={{ paddingBottom: 'var(--safe-bottom)', transform, transition }}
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
        <div className="flex-1 overflow-y-auto pb-6">{content.children}</div>
      </div>
    </div>
  );
}
