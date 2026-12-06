import type { HTMLAttributes } from 'react';
import { twMerge } from 'tailwind-merge';

/** ローディングプレースホルダー。サイズは className で指定（例: h-4 w-32）。 */
export default function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={twMerge('animate-pulse bg-surface-skeleton rounded', className)}
      {...props}
    />
  );
}
