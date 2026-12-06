import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useLocation } from 'react-router-dom';
import { productApi } from '../../api/products';
import type { FieldOrderTabsApi, FieldPcEditApi, FieldWriteBackApi } from '../../api/fieldSharedWork';
import { useFieldOrderTabs } from '../../hooks/useFieldOrderTabs';
import { useFieldWriteBack } from '../../hooks/useFieldWriteBack';
import { useFieldPcEdit } from '../../hooks/useFieldPcEdit';
import { useI18n } from '../../i18n/useI18n';
import { useAuthStore } from '../../stores/useAuthStore';
import { useFieldOrderLinkStore } from '../../stores/useFieldOrderLinkStore';
import { useSlipTabStore } from '../../stores/useSlipTabStore';
import { saveDraft } from '../../utils/draftStorage';
import { ensureSlipTabsReady } from '../../utils/slipTabsRestore';
import type { Product } from '../../types';

/**
 * 外場の来場を開単タブへ映す輪詢を <b>PC の全頁</b>で回す（Layout に 1 つだけ・画面には何も描かない）。
 *
 * <p>🔴 以前は開単頁の中で回していたので、現金日結などに居る間は来場を拾わず、札も「チン」も出なかった
 * （開単頁へ戻って初めて出る）。署名到着の札は全頁で出るのに揃っていなかった（大王 2026-10-17 問答卡「修」）。</p>
 *
 * <ul>
 *   <li>起動時にタブ帳簿を下書きから戻す（無ければ空で起動済み）—— 輪詢は帳簿が戻るのを待つ</li>
 *   <li>品目一覧は開単頁が開いている間は開単頁のもの（頁内の単価変更を含む）、それ以外は自分で読む。
 *       自分で読む一覧は<b>頁を移るたびと 60 秒ごとに読み直す</b> —— 商品管理・価格センターで単価を変えた後の
 *       来場に古い単価が入らないように（読取が変わらない限り単価だけは直し直されない）</li>
 *   <li><b>品目一覧が届くまで輪詢を始めない</b> —— 先に来場を映すと品名・単価の空いた行ができ、
 *       読取が変わらない限り二度と埋まらない（F5 直後に実測）。読めなければ 15 秒後に読み直す。
 *       空の一覧（全品目を外した）も「届いた」として輪詢する</li>
 *   <li>開単頁の外で足されたタブは、ここで下書きへ保存する（開単頁の中は開単頁が保存する）。
 *       保存しないと、F5 で来場のタブが消え、既読（localStorage）のせいで二度と開かない</li>
 * </ul>
 */
export default function FieldOrderLink({ api, intervalMs, writeApi }: { api?: FieldOrderTabsApi; intervalMs?: number; writeApi?: FieldWriteBackApi | null } = {}) {
  const { t } = useI18n();
  const { pathname } = useLocation();
  const role = useAuthStore((s) => s.role);
  const shared = useFieldOrderLinkStore((s) => s.products);
  const [own, setOwn] = useState<Product[] | null>(null);
  const canLink = role === 'ADMIN' || role === 'OPERATOR';

  useEffect(() => { ensureSlipTabsReady(); }, []);

  const hasShared = shared !== null;
  useEffect(() => {
    if (!canLink || hasShared) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const load = () => {
      productApi.getAll()
        .then((res) => { if (!stopped) { setOwn(res.data); timer = setTimeout(load, PRODUCTS_REFRESH_MS); } })
        .catch(() => { if (!stopped) timer = setTimeout(load, PRODUCTS_RETRY_MS); });
    };
    load();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [canLink, hasShared, pathname]);

  const initialized = useSlipTabStore((s) => s.initialized);
  const tabs = useSlipTabStore((s) => s.tabs);
  const tabOrder = useSlipTabStore((s) => s.tabOrder);
  const activeTabId = useSlipTabStore((s) => s.activeTabId);
  const onNewSlip = pathname === '/new-slip';
  useEffect(() => {
    if (!initialized || onNewSlip) return undefined;
    const timer = setTimeout(() => {
      if (!saveDraft(useSlipTabStore.getState().getDraftData())) {
        toast.error(t('slip.toast.draftQuotaExceeded'), { id: 'draft-quota', duration: 10000 });
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [initialized, onNewSlip, tabs, tabOrder, activeTabId, t]);

  const products = shared ?? own;
  return products ? <FieldOrderPoll products={products} api={api} intervalMs={intervalMs} writeApi={writeApi} /> : null;
}

const PRODUCTS_RETRY_MS = 15000;
const PRODUCTS_REFRESH_MS = 60000;

function FieldOrderPoll({ products, api, intervalMs, writeApi, pcEditApi }: { products: Product[]; api?: FieldOrderTabsApi; intervalMs?: number; writeApi?: FieldWriteBackApi | null; pcEditApi?: FieldPcEditApi | null }) {
  const link = useFieldOrderTabs(products, api, intervalMs);
  // PC で直した外場の行を外場へ書き戻す（試験で一覧の口だけ渡し、書き戻しの口を渡さないときは書き戻さない）
  useFieldWriteBack(writeApi !== undefined ? writeApi : api ? null : undefined);
  // PC で足した行・消した行・直した車番を外場へ（同じく、試験で書き戻しの口を渡さないときは送らない）
  useFieldPcEdit(pcEditApi !== undefined ? pcEditApi : api ? null : undefined);
  useEffect(() => {
    useFieldOrderLinkStore.getState().setLink(link.status, link.retry);
  // retry は毎回新しい関数だが中身は同じ（retryRef を呼ぶだけ）
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [link.status]);
  useEffect(() => () => useFieldOrderLinkStore.getState().setLink('off', () => {}), []);
  return null;
}
