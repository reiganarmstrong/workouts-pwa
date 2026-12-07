import { useEffect, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function Sheet({
  open,
  onClose,
  title,
  leading,
  trailing,
  children,
  className,
}: SheetProps) {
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

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="fixed inset-0 bg-[var(--scrim)] transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className={cn(
          'relative z-10 flex max-h-[calc(100dvh-var(--safe-top)-10px)] w-full max-w-[560px] flex-col overflow-hidden rounded-t-[14px] bg-sheet shadow-2xl sm:rounded-[14px]',
          className,
        )}
        style={{ paddingBottom: 'var(--safe-bottom)' }}
      >
        {/* Grabber */}
        <div className="flex justify-center pt-[6px] pb-[2px]">
          <div className="h-[5px] w-[36px] rounded-full bg-label-quaternary" />
        </div>

        {/* Sheet navigation bar */}
        <div className="ios-hairline-b grid min-h-[44px] grid-cols-[1fr_auto_1fr] items-center px-4 pb-1">
          <div className="flex items-center justify-start">{leading}</div>
          <h2 className="text-headline text-label text-center truncate px-2">{title}</h2>
          <div className="flex items-center justify-end">{trailing}</div>
        </div>

        {/* Scrollable sheet body */}
        <div className="flex-1 overflow-y-auto pb-6">{children}</div>
      </div>
    </div>
  );
}
