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

export function formatWeightValue(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 10) / 10;
  return rounded.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  });
}

export function formatDurationSummary(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const totalMinutes = Math.floor(safe / 60);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  if (mins > 0) {
    return `${mins}m`;
  }
  return safe > 0 ? `${safe}s` : '0m';
}

export function formatDurationClock(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
