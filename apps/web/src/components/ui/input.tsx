import type { InputHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {}

export function Input({ className, ...props }: InputProps) {
  return (
    <input
      className={cn(
        'w-full bg-transparent text-body text-label placeholder:text-label-tertiary focus:outline-none min-h-[44px]',
        className,
      )}
      {...props}
    />
  );
}
