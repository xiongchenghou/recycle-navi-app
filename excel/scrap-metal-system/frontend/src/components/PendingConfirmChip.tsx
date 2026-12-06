import { useEffect, useRef, useState } from 'react';
import type { SlipTabState } from '../types';
import { useI18n } from '../i18n/useI18n';
import { pendingBadgeKey, pendingTabsOf } from '../utils/pendingConfirm';
import { useSlipTabStore } from '../stores/useSlipTabStore';

/** 右上の「未処理 N」。押すと一覧、行を押すとその標签へ戻って確認を開き直す（Q-20261008-10） */
export default function PendingConfirmChip({ tabs, onSelectTab }: {
  tabs: readonly SlipTabState[]; onSelectTab: (tabId: string) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const pending = pendingTabsOf(tabs);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  useEffect(() => { if (pending.length === 0) setOpen(false); }, [pending.length]);
  return (
    // 枠は待ちが無くても同じ幅で取る（裁定 111: 小札が出入りしても標签と「＋」を 1px も動かさない）。
    // 92px は最も長い「未処理 99」が入る幅（FieldTerminalBanner の固定の格と同じ考え方）
    <div ref={rootRef} className="relative flex w-[92px] shrink-0 justify-end" data-testid="pending-confirm-slot">
      {pending.length > 0 && (
        <div className="shrink-0" data-testid="pending-confirm-chip">
          <button
            type="button"
            onClick={() => setOpen(value => !value)}
            aria-haspopup="true"
            aria-expanded={open}
            aria-label={t('ui.tab.pending.chipAria', { n: pending.length })}
            className="whitespace-nowrap rounded-full border border-[#b25000] bg-white px-3 py-1 text-[13px] font-bold text-[#b25000] dark:border-orange-300 dark:bg-orange-950 dark:text-orange-200"
          >
            {t('ui.tab.pending.chip', { n: pending.length })}
          </button>
          {open && (
            <div role="menu" className="absolute right-0 top-full z-[70] mt-1 w-[360px] max-w-[90vw] rounded-xl border border-line bg-surface-card p-3 shadow-xl">
              <div className="mb-1 text-sm font-bold text-content">{t('ui.tab.pending.listTitle')}</div>
              <ul>
                {pending.map(tab => (
                  <li key={tab.id} className="flex items-center gap-2 border-b border-line py-2 last:border-0">
                    <span className="rounded-full border border-[#b25000] bg-white px-2 py-0.5 text-xs font-bold text-[#b25000] dark:bg-orange-950 dark:text-orange-200">
                      {t(pendingBadgeKey(tab.pendingConfirm!))}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm text-content">{[tab.plateNo, tab.customerName].filter(Boolean).join(' ') || tab.id.slice(0, 6)}</span>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setOpen(false); onSelectTab(tab.id); useSlipTabStore.getState().requestConfirmReopen(tab.id); }}
                      className="shrink-0 text-sm font-semibold text-blue-600 dark:text-blue-400"
                    >
                      {t('ui.tab.pending.goto')}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
