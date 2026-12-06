import { useState, useEffect, useMemo, useRef } from 'react';
import { useProductStore } from '../stores/useProductStore';

import AutoCreatedProductsPanel from '../components/product/AutoCreatedProductsPanel';
import ProductBoardPanel from '../components/product/ProductBoardPanel';
import MarketPricePanel from '../components/product/MarketPricePanel';
import CompetitorPricePanel from '../components/product/CompetitorPricePanel';
import PriceHistoryPage from '../components/product/PriceHistoryPage';
import PageHeader from '../components/PageHeader';
import PriceChangeReportButton from '../components/product/PriceChangeReportButton';
import { useI18n } from '../i18n/useI18n';
import type { TranslationKey } from '../i18n';

// 分類の管理は商品の盤面の見出しへ移した（大王 2026-10-22・草稿 v3）。独立の「分類」タブは無い
type TabKey = 'products' | 'market' | 'competitor' | 'history';

const TABS: { key: TabKey; labelKey: TranslationKey }[] = [
  { key: 'products', labelKey: 'products.tabs.products' },
  { key: 'market', labelKey: 'products.tabs.market' },
  { key: 'competitor', labelKey: 'products.tabs.competitor' },
  { key: 'history', labelKey: 'products.tabs.history' },
];

export default function PriceManagement() {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<TabKey>('products');
  const tabTrackRef = useRef<HTMLDivElement>(null);
  const { loading, fetchAll, products } = useProductStore();
  // 値段が実際に動いたときだけ変わる指紋。印刷ボタンはこれを合図に件数を取り直す
  const priceFingerprint = useMemo(
    () => products.map(p => `${p.id}=${p.unitPrice}`).join(','), [products]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  useEffect(() => {
    const track = tabTrackRef.current;
    if (!track) return;
    const revealCurrent = () => {
      const current = track.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (!current) return;
      const parent = track.getBoundingClientRect();
      const child = current.getBoundingClientRect();
      if (child.right > parent.right) track.scrollLeft += child.right - parent.right;
      else if (child.left < parent.left) track.scrollLeft -= parent.left - child.left;
    };
    revealCurrent();
    window.addEventListener('resize', revealCurrent);
    return () => window.removeEventListener('resize', revealCurrent);
  }, [activeTab, loading]);

  if (loading) {
    return (
      <div className="px-4 pb-4 md:px-6 md:pb-6 max-w-[1600px]">
        <div className="animate-pulse space-y-4">
          <div className="h-8 w-48 bg-surface-alt rounded-lg" />
          <div className="h-12 bg-surface-alt rounded-xl" />
          <div className="h-64 bg-surface-alt rounded-xl" />
        </div>
      </div>
    );
  }

  return (
    <div className="system-page" data-system-page="PriceManagement">
      <PageHeader title={t('products.page.title')} actions={<PriceChangeReportButton refreshKey={priceFingerprint} />} />
      <div className="px-4 pb-8 md:px-6 [@media(min-width:768px)_and_(pointer:fine)]:pb-6 max-w-[1600px] space-y-5 max-md:space-y-3">
      {/* 自動作成された商品（要確認）— 該当 0 件なら描画されない */}
      <AutoCreatedProductsPanel />

      {/* Tab Navigation */}
      {/* 手機は外枠を外し、下線 tab を見出しの直下に貼る（11-19 大王・手機の上端圧縮） */}
      <div className="system-panel bg-surface-card rounded-xl shadow-sm max-md:border-0 max-md:rounded-none max-md:bg-transparent max-md:-mx-4">
        <div ref={tabTrackRef} className="system-tab-track border-b border-line">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              aria-pressed={activeTab === tab.key}
              // 商品管理の打ちかけがあれば ProductBoardPanel が先に止めて「保存して移る」を聞く（10-24 草稿 v1）
              data-leave-guard={activeTab === 'products' && tab.key !== 'products' ? '' : undefined}
              onClick={() => setActiveTab(tab.key)}
              className={`system-action flex items-center gap-1.5 px-3 md:px-5 py-3 max-md:py-0 max-md:min-h-12 text-sm font-medium transition-colors border-b-2 whitespace-nowrap ${
                activeTab === tab.key
                  ? 'border-blue-500 accent-blue'
                  : 'border-transparent text-content-secondary hover:text-content hover:border-line'
              }`}
            >
              <span>{t(tab.labelKey)}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Tab Content */}
      {activeTab === 'products' && <ProductBoardPanel />}
      {activeTab === 'market' && <MarketPricePanel />}
      {activeTab === 'competitor' && <CompetitorPricePanel />}
      {activeTab === 'history' && <PriceHistoryPage />}
      </div>
    </div>
  );
}
