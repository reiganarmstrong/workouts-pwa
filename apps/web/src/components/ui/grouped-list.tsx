import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/cn';

export function InsetGroup({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'mx-4 overflow-hidden rounded-[10px] bg-grouped-cell divide-y-[0.5px] divide-separator',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function InsetGroupHeader({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <h2 className={cn('px-8 pb-2 pt-5 text-footnote text-label-secondary', className)}>
      {children}
    </h2>
  );
}

export function InsetGroupFooter({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <p className={cn('px-8 pt-[7px] text-footnote text-label-secondary', className)}>
      {children}
    </p>
  );
}

export interface InsetRowProps extends HTMLAttributes<HTMLDivElement> {
  leading?: ReactNode;
  trailing?: ReactNode;
  children: ReactNode;
}

export function InsetRow({ leading, trailing, children, className, ...props }: InsetRowProps) {
  return (
    <div
      className={cn('flex min-h-[44px] items-center gap-3 px-4 py-[11px]', className)}
      {...props}
    >
      {leading ? <div className="shrink-0">{leading}</div> : null}
      <div className="min-w-0 flex-1">{children}</div>
      {trailing ? <div className="shrink-0">{trailing}</div> : null}
    </div>
  );
}

export function SettingsIconTile({
  colorClass,
  children,
}: {
  colorClass: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'flex h-[29px] w-[29px] items-center justify-center rounded-[7px] text-white',
        colorClass,
      )}
    >
      {children}
    </div>
  );
}
