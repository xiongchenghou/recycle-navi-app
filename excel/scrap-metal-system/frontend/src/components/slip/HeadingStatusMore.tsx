import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../../i18n/useI18n';

/**
 * 伝票番号の席の「+N」（方案 A・utils/slipHeadingStatus.ts）。押すと浮き層で残りの札を見せる —— 席の外寸は変えない（裁定 111）。
 * 中身は閉じていても DOM に残す（hidden）：状態の live region の文を保ち、写真の釦の状態も失わない。
 */
export default function HeadingStatusMore({ count, children }: { count: number; children: ReactNode }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  if (count <= 0) return null;
  return (
    <span ref={ref} className="relative inline-flex shrink-0">
      <button type="button" data-testid="heading-status-more" aria-expanded={open} title={t('slip.heading.moreStatus')}
        onClick={() => setOpen(v => !v)}
        className="rounded-full border border-line px-2 py-0.5 !text-xs font-semibold text-content-secondary hover:border-blue-400 hover:text-blue-600">
        +{count}
      </button>
      {/* hidden 属性は Tailwind の flex に負けるので class で消す */}
      <span data-testid="heading-status-more-panel" data-open={open ? 'true' : 'false'}
        className={`absolute left-0 top-full z-40 mt-1.5 ${open ? 'flex' : 'hidden'} min-w-max flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-card p-2 shadow-lg`}>
        {children}
      </span>
    </span>
  );
}
