import { cn } from '@/lib/cn';

interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel: string;
  id?: string;
}

/**
 * Native iOS UISwitch styling (51×31pt track, 27pt white thumb, 44pt accessible hit area).
 */
export function Switch({
  checked,
  onCheckedChange,
  disabled = false,
  ariaLabel,
  id,
}: SwitchProps) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'relative inline-flex h-[44px] w-[51px] shrink-0 items-center justify-center cursor-pointer disabled:cursor-not-allowed disabled:opacity-45',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'relative inline-block h-[31px] w-[51px] rounded-full transition-colors duration-200',
          checked ? 'bg-ios-green' : 'bg-fill-secondary',
        )}
      >
        <span
          className={cn(
            'absolute top-[2px] left-[2px] h-[27px] w-[27px] rounded-full bg-white shadow-[0_2px_4px_rgba(0,0,0,0.2)] transition-transform duration-200',
            checked ? 'translate-x-[20px]' : 'translate-x-0',
          )}
        />
      </span>
    </button>
  );
}
