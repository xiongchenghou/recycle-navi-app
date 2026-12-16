import HonninBulkSection from './HonninBulkSection';
import HonninSearchSection from './HonninSearchSection';

/**
 * 法定台帳 → 本人確認書の 2 つの出し方。札は頁の見出しに在る（大王 2026-12-17 問答卡・草稿 YT1VQy1aPB11ETV31sKNZc）。
 *
 * <p>どちらも<b>開いたまま隠す</b>（`hidden`）—— 札を替えただけで、期間でまとめて落としている途中の
 * まとめ落としを止めない・探した結果と勾を捨てない。</p>
 */
export default function HonninSection({ tab, entry }: {
  tab: string;
  entry: { slipNo: number } | { customerId: number } | null;
}) {
  return (
    <>
      <section id="legal-ledger-panel-search" role="tabpanel" aria-labelledby="legal-ledger-tab-search" hidden={tab !== 'search'}
        className="hs-panel">
        <HonninSearchSection entry={entry} />
      </section>
      <div id="legal-ledger-panel-period" role="tabpanel" aria-labelledby="legal-ledger-tab-period" hidden={tab !== 'period'}
        className="px-4 pb-4 md:px-6 md:pb-6">
        <HonninBulkSection />
      </div>
    </>
  );
}
