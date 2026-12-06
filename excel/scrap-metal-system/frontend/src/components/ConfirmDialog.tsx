import React from 'react';
import { useEffect, useState, useCallback, useId, useRef } from 'react';
import { useI18n } from '../i18n/useI18n';

type Variant = 'confirm' | 'warning' | 'error' | 'info';

interface Props {
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  title: string;
  message: string;
  variant?: Variant;
  confirmText?: string;
  cancelText?: string;
  countdown?: number;
  /** 送信中は二重確定・Escape・背景クリックを止める。既定 false */
  busy?: boolean;
  /**
   * 「今後このメッセージを表示しない」チェックの文言。
   * **渡したときだけ**チェックが出る（既存の呼び出しは何も変わらない）。
   */
  dontAskAgainLabel?: string;
  /** チェックを入れて確定したときに呼ばれる。設定の保存は呼び出し側の責任 */
  onDontAskAgain?: () => void;
}

const variantConfig: Record<Variant, { icon: React.JSX.Element; btnClass: string; iconBg: string }> = {
  confirm: {
    icon: (
      <svg className="w-6 h-6 accent-blue" viewBox="0 0 20 20" fill="currentColor">
        <path
          fillRule="evenodd"
          d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z"
          clipRule="evenodd"
        />
      </svg>
    ),
    btnClass: 'bg-blue-600 hover:bg-blue-700 focus:ring-blue-500',
    iconBg: 'bg-blue-500/15',
  },
  warning: {
    icon: (
      <svg className="w-6 h-6 accent-amber" viewBox="0 0 20 20" fill="currentColor">
        <path
          fillRule="evenodd"
          d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z"
          clipRule="evenodd"
        />
      </svg>
    ),
    btnClass: 'bg-amber-600 hover:bg-amber-700 focus:ring-amber-500',
    iconBg: 'bg-amber-500/15',
  },
  error: {
    icon: (
      <svg className="w-6 h-6 accent-red" viewBox="0 0 20 20" fill="currentColor">
        <path
          fillRule="evenodd"
          d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z"
          clipRule="evenodd"
        />
      </svg>
    ),
    btnClass: 'bg-red-600 hover:bg-red-700 focus:ring-red-500',
    iconBg: 'bg-red-500/15',
  },
  info: {
    icon: (
      <svg className="w-6 h-6 text-gray-600" viewBox="0 0 20 20" fill="currentColor">
        <path
          fillRule="evenodd"
          d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z"
          clipRule="evenodd"
        />
      </svg>
    ),
    btnClass: 'bg-blue-600 hover:bg-blue-700 focus:ring-blue-500',
    iconBg: 'bg-surface-alt',
  },
};

/** 汎用確認ダイアログ（window.confirm の代替） */
export default function ConfirmDialog({
  open,
  onConfirm,
  onCancel,
  title,
  message,
  variant = 'confirm',
  confirmText,
  cancelText,
  countdown,
  busy = false,
  dontAskAgainLabel,
  onDontAskAgain,
}: Props) {
  const { t } = useI18n();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  /** 「今後表示しない」— 開くたびに未チェックへ戻す（前回の選択を持ち越さない） */
  const [dontAsk, setDontAsk] = useState(false);
  useEffect(() => { if (open) setDontAsk(false); }, [open]);

  const [remaining, setRemaining] = useState(countdown ?? 0);

  useEffect(() => {
    if (!open || !countdown) return;
    setRemaining(countdown);
    const interval = setInterval(() => {
      setRemaining((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [open, countdown]);

  // Auto-confirm when countdown reaches 0
  const handleAutoConfirm = useCallback(() => {
    if (countdown && remaining === 0 && open && !busy) {
      onConfirm();
    }
  }, [remaining, countdown, open, busy, onConfirm]);

  useEffect(() => {
    handleAutoConfirm();
  }, [handleAutoConfirm]);

  // 開いたら安全側のキャンセルへ移し、閉じたら元の操作位置へ戻す。
  useEffect(() => {
    if (!open) return;
    previousFocus.current = document.activeElement instanceof HTMLElement
      ? document.activeElement : null;
    cancelRef.current?.focus();
    return () => {
      const target = previousFocus.current;
      if (target?.isConnected) target.focus();
    };
  }, [open]);

  // Escape と Tab の焦点循環。背後の画面へフォーカスを漏らさない。
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // 日本語 IME の変換候補を Escape で取り消しただけなら、確認画面は閉じない。
        // Safari / 一部ブラウザは composition 中を legacy keyCode 229 で通知する。
        if (e.isComposing || e.keyCode === 229) return;
        if (!busy) onCancel();
        return;
      }
      if (e.key !== 'Tab') return;
      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      ) ?? []).filter(element => !element.hasAttribute('hidden'));
      if (focusable.length === 0) { e.preventDefault(); return; }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first.focus();
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const config = variantConfig[variant];
  const defaultConfirmText = confirmText ?? t('ui.dialog.ok');
  const defaultCancelText = cancelText ?? t('ui.dialog.cancel');

  // 確認はいつも一番上（Modal z-[60]・下拉の浮き層 z-[70] より上）
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center">
      {/* Overlay */}
      <div role="presentation" className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => { if (!busy) onCancel(); }} />

      {/* Dialog card */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={busy || undefined}
        className="relative bg-surface-card rounded-2xl shadow-2xl max-w-lg w-full mx-4 p-5 md:p-8 dialog-enter"
      >
        <div className="flex items-start gap-3 md:gap-5">
          {/* Icon */}
          <div
            className={`shrink-0 w-10 h-10 md:w-12 md:h-12 rounded-full ${config.iconBg} flex items-center justify-center`}
          >
            {config.icon}
          </div>

          {/* Content */}
          <div className="flex-1 min-w-0">
            <h3 id={titleId} className="text-lg md:text-xl font-bold text-content">{title}</h3>
            <p className="mt-2 md:mt-2.5 text-sm md:text-base text-content-secondary leading-relaxed">{message}</p>
          </div>
        </div>

        {/* Action buttons */}
        {/* 「今後表示しない」— 文言が渡されたときだけ出す。
            ⚠️ この確認を切ると、取り消せない操作が無確認で走るようになる。
            呼び出し側は必ず受け皿（取り消し手段）を用意すること。 */}
        {dontAskAgainLabel && (
          <label className="flex items-center gap-2.5 mt-5 md:mt-6 pt-4 border-t border-line cursor-pointer select-none">
            <input
              type="checkbox"
              checked={dontAsk}
              onChange={(e) => setDontAsk(e.target.checked)}
              className="w-4 h-4 rounded accent-amber-600 cursor-pointer"
            />
            <span className="text-xs md:text-sm text-content-secondary">{dontAskAgainLabel}</span>
          </label>
        )}

        <div className="flex flex-col-reverse md:flex-row justify-end gap-3 md:gap-4 mt-6 md:mt-8">
          <button
            ref={cancelRef}
            disabled={busy}
            onClick={() => { if (!busy) onCancel(); }}
            /* ⚠️ bg-white を足さないこと。bg-surface-alt と併記すると Tailwind の
               出力順で bg-white が勝ち、背景がテーマに追従せず白で固定される。
               文字は text-content（ダークでほぼ白）なので白地に白文字になり、
               実測コントラスト比 1.05:1 ＝ 事実上見えなくなる（2026-08-16 修正）。
               ライトでは --card-alt が白に近いため差が出ず、ダーク専用に発現した。
               同じ形の正本: TabCloseDialog.tsx のキャンセルボタン。 */
            /* ⚠️ 手機は 48px（--touch-min）。`min-h-[44px]` は 2026-08-16 の裁定前の
               旧基準の残りで、実測でも 44px しか無かった（375px・2026-09-02）。
               PC の 44px は動かさないので `max-md:` で足す — `md:min-h-0` は
               「元に戻す」ではなく PC 側へ min-height:0 を出力して呼び出し側を
               打ち消す既知の事故元なので使わない。
               `shrink-0` は縦並び（flex-col-reverse）で高さを削られないための保険。 */
            className="px-5 md:px-6 py-3 md:min-h-[44px] max-md:min-h-touch shrink-0 text-sm md:text-base font-medium text-content bg-surface-alt border border-line rounded-xl hover:bg-surface-hover focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-gray-300 transition-colors disabled:cursor-wait disabled:opacity-60"
          >
            {defaultCancelText}
          </button>
          <button
            disabled={busy}
            onClick={() => {
              if (busy) return;
              if (dontAsk) onDontAskAgain?.();
              onConfirm();
            }}
            /* 寸法の規約はキャンセル側の注記を参照（手機 48px・PC は据え置き） */
            className={`px-5 md:px-6 py-3 md:min-h-[44px] max-md:min-h-touch shrink-0 text-sm md:text-base font-medium text-white rounded-xl focus:outline-none focus:ring-2 focus:ring-offset-2 transition-colors disabled:cursor-wait disabled:opacity-60 ${config.btnClass}`}
          >
            {countdown && remaining > 0 ? `${defaultConfirmText} (${remaining})` : defaultConfirmText}
          </button>
        </div>
      </div>
    </div>
  );
}
