import type { HTMLAttributes, ReactNode } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { twMerge } from 'tailwind-merge';

const alertVariants = cva('system-alert flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-sm', {
  variants: {
    variant: {
      error: 'accent-red-bg accent-red-border accent-red',
      info: 'accent-blue-bg accent-blue-border accent-blue',
      warning: 'accent-amber-bg accent-amber-border accent-amber',
    },
  },
  defaultVariants: { variant: 'error' },
});

export interface AlertProps
  extends HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof alertVariants> {
  children: ReactNode;
}

/**
 * インラインの通知ブロック。エラーは role=alert + aria-live で読み上げ対象。
 */
export default function Alert({ variant, className, children, ...props }: AlertProps) {
  const isError = variant !== 'info';
  return (
    <div
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      className={twMerge(alertVariants({ variant }), className)}
      {...props}
    >
      <svg className="w-5 h-5 shrink-0 mt-px" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        {variant === 'info' ? (
          <path strokeLinecap="round" strokeLinejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" />
        ) : (
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
        )}
      </svg>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
