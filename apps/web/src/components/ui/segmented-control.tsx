import { cn } from '@/lib/cn';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  className,
  ariaLabel,
}: {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (next: T) => void;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        'grid rounded-[9px] bg-fill-tertiary p-[2px]',
        className,
      )}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className={cn(
              'min-h-[32px] min-w-0 truncate whitespace-nowrap rounded-[7px] px-1 text-footnote font-semibold transition-all cursor-pointer',
              selected
                ? 'bg-grouped-cell text-label shadow-[0_1px_3px_rgba(0,0,0,0.12)]'
                : 'text-label-secondary hover:text-label',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
