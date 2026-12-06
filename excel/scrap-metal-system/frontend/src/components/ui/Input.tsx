import { forwardRef, useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { twMerge } from 'tailwind-merge';
import { useI18n } from '../../i18n/useI18n';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** 表示ラベル。htmlFor は自動で関連付けられる */
  label?: ReactNode;
  /** エラーメッセージ。指定時は赤枠 + aria-invalid */
  error?: string;
  /** 入力欄左側のアイコン */
  leadingIcon?: ReactNode;
  /** type="password" 時に表示/非表示トグルを出す */
  showPasswordToggle?: boolean;
}

/**
 * ラベル・エラー・パスワード表示切替つき汎用入力欄。
 * デザイントークン（surface/content/line）準拠で light/dark 両対応。
 */
const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ label, error, leadingIcon, showPasswordToggle, className, id, type, ...props }, ref) => {
    const { t } = useI18n();
    const autoId = useId();
    const inputId = id ?? autoId;
    const errorId = `${inputId}-error`;
    const [revealed, setRevealed] = useState(false);
    const isPassword = type === 'password';
    const effectiveType = isPassword && revealed ? 'text' : type;

    return (
      <div className="w-full">
        {label && (
          <label htmlFor={inputId} className="block text-sm font-medium text-content-secondary mb-1.5">
            {label}
          </label>
        )}
        <div className="relative">
          {leadingIcon && (
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-content-tertiary pointer-events-none">
              {leadingIcon}
            </span>
          )}
          <input
            ref={ref}
            id={inputId}
            type={effectiveType}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            className={twMerge(
              'system-field w-full min-h-[48px] rounded-md border bg-surface-input text-content px-3.5 py-2.5',
              'placeholder:text-content-tertiary transition-colors',
              leadingIcon && 'pl-10',
              isPassword && showPasswordToggle && 'pr-14',
              error ? 'border-red-500' : 'border-line',
              className
            )}
            {...props}
          />
          {isPassword && showPasswordToggle && (
            <button
              type="button"
              // 押しても入力欄から光標を奪わない（押した後そのまま続きを打てる・登録頁改版⑧）
              onMouseDown={e => e.preventDefault()}
              onClick={() => {
                setRevealed(v => !v);
                document.getElementById(inputId)?.focus({ preventScroll: true });
              }}
              aria-label={t(revealed ? 'common.password.hide' : 'common.password.show')}
              aria-pressed={revealed}
              tabIndex={-1}
              className="system-field-toggle absolute right-0 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-content-secondary hover:text-content hover:bg-surface-hover transition-colors"
            >
              {revealed ? (
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88" />
                </svg>
              ) : (
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              )}
            </button>
          )}
        </div>
        {error && (
          <p id={errorId} className="system-field-error mt-1.5 text-sm text-red-600 dark:text-red-300">
            {error}
          </p>
        )}
      </div>
    );
  }
);

Input.displayName = 'Input';

export default Input;
