import { useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import HonninBulkSection from './HonninBulkSection';
import HonninSearchSection from './HonninSearchSection';

export type HonninTab = 'search' | 'period';

/**
 * 法定台帳 → 本人確認書の 2 つの出し方（大王 2026-11-21・D 稿 MgrHVjdQsfAcT9xKsnFztZ）。
 * 「探して選ぶ」（新）と「期間でまとめて」（2026-11-18 のまま）を札で切り替える。
 *
 * <p>どちらも<b>開いたまま隠す</b>（`hidden`）—— 札を替えただけで、期間でまとめて落としている途中の
 * まとめ落としを止めない・探した結果と勾を捨てない。</p>
 */
export default function HonninSection({ entry }: { entry: { slipNo: number } | { customerId: number } | null }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<HonninTab>('search');
  const tabClass = (on: boolean) => `system-action min-h-11 max-md:min-h-touch rounded-t-lg border border-b-0 px-4 text-sm font-semibold ${
    on ? 'border-line bg-surface-card text-content' : 'border-transparent text-content-secondary hover:bg-surface-hover'}`;

  return (
    <div data-testid="honnin-section">
      <div role="tablist" aria-label={t('honninSearch.tabs.aria')} className="flex gap-1 border-b border-line">
        {(['search', 'period'] as HonninTab[]).map(k => (
          <button key={k} type="button" role="tab" id={`honnin-tab-${k}`} aria-selected={tab === k}
            aria-controls={`honnin-panel-${k}`} data-testid={`honnin-tab-${k}`}
            className={`${tabClass(tab === k)} -mb-px`} onClick={() => setTab(k)}>
            {t(`honninSearch.tabs.${k}`)}
          </button>
        ))}
      </div>
      <section id="honnin-panel-search" role="tabpanel" aria-labelledby="honnin-tab-search" hidden={tab !== 'search'}
        className="rounded-b-xl border border-t-0 border-line bg-surface-card px-4 py-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-content">{t('honninSearch.heading')}</h2>
          <span className="rounded bg-surface-alt px-1.5 py-0.5 text-[11px] font-semibold text-content-secondary">
            {t('honninBulk.adminOnly')}
          </span>
        </div>
        <HonninSearchSection entry={entry} />
      </section>
      <div id="honnin-panel-period" role="tabpanel" aria-labelledby="honnin-tab-period" hidden={tab !== 'period'}>
        <HonninBulkSection />
      </div>
    </div>
  );
}
