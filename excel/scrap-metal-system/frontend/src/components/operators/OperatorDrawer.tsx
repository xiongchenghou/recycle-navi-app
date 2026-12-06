import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../i18n/useI18n';
import { useBackClosesLayer } from '../../hooks/useBackClosesLayer';
import { isTopLayer } from '../../utils/layerStack';

export const OPERATOR_DETAIL_LAYER = 'operator-detail';

/**
 * 操作員の詳細の入れ物（D 稿 ②⑥）。
 * PC: 右から 500px の浮き層（一覧の上に重ねる＝表の幅も行も 1px も動かない・111）。
 * 手機: 1 頁まるごと、上に「‹ 一覧」。戻る・Escape で閉じる（どちらも層の帳簿の一番上のときだけ）。
 */
export default function OperatorDrawer({ title, mobile, onClose, children }: {
  title: string;
  mobile: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  useBackClosesLayer({ isOpen: true, onClose, token: OPERATOR_DETAIL_LAYER });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      if (!isTopLayer(OPERATOR_DETAIL_LAYER)) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div
      role="dialog"
      aria-modal={mobile ? 'true' : undefined}
      aria-label={t('operators.detail.aria', { name: title })}
      data-testid="operator-drawer"
      // 触屏の iPad（幅 768 以上でも底の導線が出る）で、導線が抽屉の底の釦を覆わないよう、開いている間は導線を下げる
      data-owns-touch-screen=""
      className={mobile
        ? 'fixed inset-0 z-40 flex flex-col bg-surface-card'
        : 'fixed inset-y-0 right-0 z-40 flex w-[500px] max-w-full flex-col border-l border-line bg-surface-card shadow-2xl'}
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-line bg-surface-card px-2 py-2 md:px-4">
        {mobile ? (
          <button type="button" onClick={onClose} data-testid="operator-drawer-back"
            className="inline-flex min-h-touch items-center gap-1 rounded-lg px-2 text-sm font-medium text-blue-600 dark:text-blue-300">
            <span aria-hidden="true">‹</span>{t('operators.detail.back')}
          </button>
        ) : null}
        <h3 className="min-w-0 flex-1 truncate text-base font-bold text-content-heading" title={title}>{title}</h3>
        {!mobile && (
          <button type="button" onClick={onClose} aria-label={t('operators.detail.close')} data-testid="operator-drawer-close"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-content-secondary hover:bg-surface-hover">
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-surface-card">{children}</div>
    </div>,
    document.body,
  );
}
