import { useEffect } from 'react';
import { cn } from '@/lib/cn';

export interface ActionSheetOption {
  label: string;
  onSelect: () => void;
  destructive?: boolean;
  disabled?: boolean;
}

export interface ActionSheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  message?: string;
  options: ActionSheetOption[];
}

export function ActionSheet({ open, onClose, title, message, options }: ActionSheetProps) {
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
      className="fixed inset-0 z-50 flex items-end justify-center px-2"
      style={{ paddingBottom: 'calc(var(--safe-bottom) + 8px)' }}
      role="dialog"
      aria-modal="true"
      aria-label={title ?? 'Actions'}
    >
      <div
        className="fixed inset-0 bg-[var(--scrim)]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-[440px] space-y-2">
        <div className="ios-thick-material overflow-hidden rounded-[14px]">
          {title || message ? (
            <div className="ios-hairline-b px-4 py-3 text-center">
              {title ? <div className="text-footnote font-semibold text-label-secondary">{title}</div> : null}
              {message ? <div className="mt-0.5 text-footnote text-label-secondary">{message}</div> : null}
            </div>
          ) : null}

          <div>
            {options.map((option, idx) => (
              <button
                key={option.label}
                type="button"
                disabled={option.disabled}
                onClick={() => {
                  onClose();
                  option.onSelect();
                }}
                className={cn(
                  'flex min-h-[54px] w-full items-center justify-center px-4 text-[19px] font-normal transition-colors active:bg-fill disabled:opacity-40 cursor-pointer',
                  idx > 0 && 'ios-hairline-t',
                  option.destructive ? 'text-ios-red' : 'text-tint',
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="ios-thick-material flex min-h-[54px] w-full items-center justify-center rounded-[14px] text-[19px] font-semibold text-tint active:bg-fill cursor-pointer"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
