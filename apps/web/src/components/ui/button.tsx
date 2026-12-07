import { cva, type VariantProps } from 'class-variance-authority';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 font-semibold transition-opacity active:opacity-70 disabled:pointer-events-none disabled:opacity-40 select-none cursor-pointer',
  {
    variants: {
      variant: {
        primary: 'bg-tint text-white rounded-[12px] text-headline min-h-[50px] px-4',
        secondary: 'bg-fill-tertiary text-tint rounded-[12px] text-headline min-h-[50px] px-4',
        destructive: 'bg-ios-red text-white rounded-[12px] text-headline min-h-[50px] px-4',
        // 34pt visible, 44pt hit area via an ::after extender (§4.7)
        capsule:
          "relative bg-tint text-white rounded-full text-subhead font-semibold min-h-[34px] px-3.5 after:absolute after:inset-x-0 after:-inset-y-[5px] after:content-['']",
        plain: 'text-tint text-body font-normal min-h-[44px] px-2',
        plainDestructive: 'text-ios-red text-body font-normal min-h-[44px] px-2',
      },
      fullWidth: {
        true: 'w-full',
        false: '',
      },
    },
    defaultVariants: {
      variant: 'primary',
      fullWidth: false,
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, fullWidth, type = 'button', ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(buttonVariants({ variant, fullWidth }), className)}
      {...props}
    />
  );
}
