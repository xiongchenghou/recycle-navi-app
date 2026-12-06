import { forwardRef, type HTMLAttributes } from 'react';
import { twMerge } from 'tailwind-merge';

/**
 * 面(サーフェス)コンポーネント。カード状のコンテナ。
 */
const Card = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={twMerge('system-card bg-surface-card border border-line rounded-lg', className)}
      {...props}
    />
  )
);

Card.displayName = 'Card';

export default Card;
