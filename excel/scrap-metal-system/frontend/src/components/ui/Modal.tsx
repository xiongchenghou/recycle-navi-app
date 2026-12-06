import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { useI18n } from '../../i18n/useI18n';

/**
 * モーダルの殻（覆い + 中央の箱 + 見出し）。
 *
 * <p>この画面群では覆いを各ファイルが手書きしていて、
 * <b>Escape で閉じるものと閉じないものが混在していた</b>。閉じ方が揃っていないと
 * 「閉じられない画面」を掴んだときに人は固まる。ここに集めて挙動を一つにする。</p>
 *
 * <p>置き換えるのは<b>殻だけ</b>で、中身の組み方には手を入れない
 * （それぞれのフォームの構造には理由があり、まとめて直すと差分が読めなくなる）。</p>
 *
 * <p>意図的にやっていないこと: portal 化。この 2 つの使用点は親に
 * overflow が居ないので不要で、入れると z-index の議論が増える。
 * portal が要るものは既に個別に持っている（AccountSelect のピッカー）。</p>
 */
export default function Modal({
  title,
  onClose,
  children,
  maxWidth = 'max-w-lg',
  ariaLabel,
  mobileFull = false,
  closeLabel,
  scoped = false,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  /** Tailwind の最大幅クラス。既定は max-w-lg */
  maxWidth?: string;
  /** 読み上げ用。省略時は title を文字列として使えないので必ず渡す側で考える */
  ariaLabel?: string;
  /** 狭幅（〜md）で全画面にする。フォームの長いモーダル向け（買掛の支払モーダルと同じ形態） */
  mobileFull?: boolean;
  closeLabel?: string;
  /** true: 画面全体ではなく、いちばん近い position:relative の祖先（本標签の内容区）だけを覆う。標签栏は押せる（Q-20261008-10） */
  scoped?: boolean;
}) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  useEffect(() => {
    const dialog = dialogRef.current;
    const previous = returnFocusRef.current;
    // Keep an existing autofocus choice; otherwise place focus on the dialog, never a destructive action.
    const active = document.activeElement;
    const childAlreadyFocused = active !== previous && active instanceof Element && active.closest('[role="dialog"]');
    if (dialog && !dialog.contains(active) && !childAlreadyFocused) dialog.focus({ preventScroll: true });
    return () => {
      if (previous?.isConnected && (!document.activeElement || document.activeElement === document.body || dialog?.contains(document.activeElement))) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  useEffect(() => {
    const containTab = (event: KeyboardEvent) => {
      const dialog = dialogRef.current;
      if (event.key !== 'Tab' || event.defaultPrevented || !dialog) return;
      // Portalled child pickers own their keys and must not be pulled back into the parent.
      if (!(event.target instanceof Element) || event.target.closest('[role="dialog"]') !== dialog) return;
      const controls = Array.from(dialog.querySelectorAll<HTMLElement>(
        'button:not(:disabled), a[href], input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      )).filter(element => element.tabIndex >= 0 && !element.closest('[hidden], [aria-hidden="true"]') && getComputedStyle(element).display !== 'none' && getComputedStyle(element).visibility !== 'hidden');
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (!first) { event.preventDefault(); dialog.focus(); return; }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog)) {
        event.preventDefault(); first.focus();
      }
    };
    document.addEventListener('keydown', containTab);
    return () => document.removeEventListener('keydown', containTab);
  }, []);

  /**
   * 最新の `onClose`。<b>レイアウト effect で更新する</b>（描画の確定と同じ拍）。
   *
   * 🔴 <b>listener の依存配列に `onClose` を置き直さない。</b> 置くと、
   * 描画が終わってから passive effect が走るまでの隙間で、document には
   * <b>一つ前の描画の閉包</b>が張られたままになる。その閉包が「送信中だから
   * 閉じない」などの古い状態を見ていると、Escape が黙って無視される。
   * 通信の応答で画面が変わった直後に押すと実際に起きる（人が当てるのは難しいが、
   * `CashCountDialog` の例が CI で偶発的に赤くなっていた実例：
   * 400 の拒否文言が出た瞬間の Escape が、`working: true` の閉包に食われていた）。
   */
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => { onCloseRef.current = onClose; });

  // Escape で閉じる。覆いのクリックと同じ「やめる」導線を鍵盤にも用意する
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // IME 変換中の Escape(変換取消)でフォームごと閉じない — 商品名・理由は
      // 日本語入力が必経で、閉じると入力が丢える(AccountPickerPanel と同じ守衛)
      if (e.isComposing || e.keyCode === 229) return;
      const focusedDialog = document.activeElement?.closest('[role="dialog"]');
      if (focusedDialog && focusedDialog !== dialogRef.current) return;
      if (e.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, []);

  return (
    <div
      role="presentation"
      className={`pointer-events-auto ${scoped ? 'absolute' : 'fixed'} inset-0 bg-black/40 flex items-center justify-center z-[60]`}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        className="system-modal__backdrop absolute inset-0 cursor-default border-0 bg-transparent p-0"
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel ?? (typeof title === 'string' ? title : undefined)}
        className={`system-modal relative ${mobileFull ? 'system-modal--mobile-full' : ''} bg-surface-card shadow-xl w-full ${maxWidth} overflow-y-auto ${
          mobileFull
            ? 'h-full max-h-full rounded-none md:h-auto md:max-h-[90vh] md:rounded-xl md:mx-4'
            : 'rounded-xl mx-4 max-h-[90vh]'
        }`}
      >
        <div className="system-modal__header border-b border-line">
          <h3 className="system-modal__title font-bold text-content-heading">{title}</h3>
          <button type="button" className="system-modal__close" aria-label={closeLabel ?? t('ui.dialog.closeEsc')} onClick={onClose}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
