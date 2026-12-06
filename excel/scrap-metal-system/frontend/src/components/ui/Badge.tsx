import type { HTMLAttributes } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { twMerge } from 'tailwind-merge';

/** ステータス表示用バッジ。 */
export const badgeVariants = cva(
  'system-badge inline-flex items-center rounded font-semibold whitespace-nowrap',
  {
    variants: {
      variant: {
        gray: 'bg-surface-badge text-content-secondary',
        blue: 'bg-blue-500/15 text-blue-700 dark:text-blue-300',
        emerald: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
        orange: 'bg-orange-500/15 text-orange-700 dark:text-orange-300',
        amber: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
        red: 'bg-red-500/15 text-red-600 dark:text-red-400',
      },
      size: {
        sm: 'px-2 py-0.5 text-[13px]',
        md: 'px-2 py-0.5 text-sm',
      },
    },
    defaultVariants: {
      variant: 'gray',
      size: 'md',
    },
  }
);

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export default function Badge({ className, variant, size, ...props }: BadgeProps) {
  return <span className={twMerge(badgeVariants({ variant, size }), className)} {...props} />;
}
