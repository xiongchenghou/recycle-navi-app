import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { twMerge } from 'tailwind-merge';

/**
 * 汎用ボタン。デザイントークン（surface/content/line）準拠で light/dark 両対応。
 * カスタム余白・幅は className で上書き可能（tailwind-merge で競合解決）。
 */
export const buttonVariants = cva(
  'system-button inline-flex items-center justify-center gap-1.5 rounded-md font-semibold transition-colors ' +
    'disabled:opacity-50 disabled:cursor-not-allowed',
  {
    variants: {
      variant: {
        primary: 'bg-blue-600 text-white hover:bg-blue-700',
        secondary:
          'bg-surface-card text-content border border-line hover:bg-surface-hover',
        danger: 'bg-red-600 text-white hover:bg-red-700',
        success: 'bg-emerald-600 text-white hover:bg-emerald-700',
        ghost: 'bg-transparent text-content hover:bg-surface-hover',
      },
      // ⚠️ 手機では 3 サイズとも押下寸法(--touch-min)を下限にする。
      // 実測(2026-08-16)で sm=32px / md=40px / lg=44px しか無く、**共通部品の既定が
      // 基準を割っていた**（md は 57 箇所で使われている既定値）。対して ui/Input は
      // min-h-[46px] で正しかった — 入力は正しく、ボタンだけが外していた。
      // 下限は `max-md:` だけで足すこと（理由は直下）。`md:min-h-0` と対にするのは禁じ手。
      size: {
        // ⚠️ `md:min-h-0` ではなく `max-md:` を使う。前者は **PC 側に `min-height:0` を出力する**ので、
  //    呼び出し側が渡した `min-h-[50px]` を打ち消してしまう（実測: ログイン送信が PC で 50→44px）。
  //    `max-md:` なら PC に宣言が 1 行も出ないので、呼び出し側の指定がそのまま生きる。
  sm: 'px-3 py-1.5 text-sm max-md:min-h-touch max-md:min-w-touch',
        md: 'px-4 py-2 max-md:min-h-touch max-md:min-w-touch',
        // lg の呼び出しは 2 つだけで、どちらも自前で `min-h-[50px]`（既に 48 以上）。
  //    ここに下限を足すと**逆に 50→48 へ縮める**ので足さない。
  lg: 'px-5 py-2.5',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  }
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={twMerge(buttonVariants({ variant, size }), className)}
      {...props}
    />
  )
);

Button.displayName = 'Button';

export default Button;
