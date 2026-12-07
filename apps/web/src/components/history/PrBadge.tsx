import { Trophy } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface PrBadgeProps {
  label?: string;
  className?: string;
  'data-testid'?: string;
}

export function PrBadge({ label = 'PR', className, 'data-testid': testId }: PrBadgeProps) {
  return (
    <span
      data-testid={testId ?? 'pr-badge'}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full bg-pr-fill px-2 py-0.5 text-caption2 font-bold text-pr tabular-nums',
        className,
      )}
    >
      <Trophy className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
