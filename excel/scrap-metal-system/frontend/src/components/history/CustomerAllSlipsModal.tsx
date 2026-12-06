import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CustomerHistoryResponse, CustomerHistorySlip } from '../../types';
import { customerApi } from '../../api/customers';
import { useBackClosesLayer } from '../../hooks/useBackClosesLayer';
import { useI18n } from '../../i18n/useI18n';
import { isTopLayer } from '../../utils/layerStack';
import { formatYen } from '../../utils/money';
import {
  applyFilters,
  defaultViewState,
  sortSlips,
  summarize,
  toggleExpanded,
  type HistorySortKey,
  type ViewState,
} from '../../utils/customerHistoryView';
import CustomerHistorySlipTable from '../customer/CustomerHistorySlipTable';
import Button from '../ui/Button';
import LoadGate from '../ui/LoadGate';
import Modal from '../ui/Modal';
import Skeleton from '../ui/Skeleton';

/** 層の名前。取引履歴の詳細（'history:slip'）の上に重なる */
export const CUSTOMER_ALL_SLIPS_LAYER = 'history:customerSlips';

/** 1 回の取得の上限。開単画面の履歴パネルと同じ（超えたら後端が `truncated` を立てる） */
const HISTORY_CAP = 2000;

/**
 * 取引履歴の詳細から開く「この客の全取引」。
 *
 * <p>2026-10-10 大王「这里可以显示最近5次的，但是需要有个按钮或链接点击后，显示这个人的全部订单历史列表，
 * 然后通过列表每一单都可查详细」。詳細の「最近 5 件」は残し、その見出しの右から開く。</p>
 *
 * <h2>中身は開単画面の履歴パネルと同じ物</h2>
 * <p>取得（`getHistory`：移行前・統合前の客の伝票も 1 本に束ねる）と、一覧の描画
 * （`CustomerHistorySlipTable`：並び替え・明細の展開・800 行超の窓化）をそのまま使う。
 * パネル本体（浮かぶ・引きずる・開単タブの客に合わせる）は持ち込まない ——
 * あれは「伝票を打ちながら見る」ための形で、開閉の状態も開単画面と共有している。</p>
 *
 * <h2>開ける伝票・開けない伝票</h2>
 * <p>現行（PUBLIC）の伝票は「開く」で下の詳細がその伝票に入れ替わる。
 * 移行前（ARCHIVE）の伝票は取引履歴に居ないので明細の展開だけ（判定は `canOpenWebDetail`）。</p>
 *
 * <p>⚠️ 閉じても <b>mount したまま</b>にする（customerId=null）。層の帳簿を返すため ——
 * `HistoryPrintVersionsModal` と同じ作法。</p>
 */
export default function CustomerAllSlipsModal({
  customerId,
  customerName,
  currentSlipId,
  onOpenSlip,
  onClose,
}: {
  customerId: number | null;
  customerName: string;
  /** 今開いている詳細の伝票。一覧で印を付ける */
  currentSlipId: number | null;
  /** 現行の伝票を開く。開けたら true（呼び出し側が詳細を入れ替え、この一覧を閉じる） */
  onOpenSlip: (slipId: number) => Promise<boolean>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [data, setData] = useState<CustomerHistoryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [opening, setOpening] = useState<string | null>(null);
  // 作廃も既定で見せる（「全部」を見に来た人に数が合わなく見えないように。行は取消線で区別される）
  const [view, setView] = useState<ViewState>(() => ({
    ...defaultViewState(),
    filters: { ...defaultViewState().filters, showVoid: true },
  }));
  const requestRef = useRef(0);
  const open = customerId !== null;
  // 閉じても mount したままなので、開き直した最初の描画に前回の一覧が残る。開いた瞬間（描画中）に捨てる ——
  // 残すと LoadGate が「もう返った」と見て骨架を飛ばし、前回の客の数字を一瞬画いてしまう
  const [openedFor, setOpenedFor] = useState(customerId);
  if (openedFor !== customerId) {
    setOpenedFor(customerId);
    setData(null);
    setFailed(false);
  }

  const close = useCallback(() => {
    // 上に別の層が居るなら、その層が先（ui/Modal の Escape は層を見ないのでここで止める）
    if (!isTopLayer(CUSTOMER_ALL_SLIPS_LAYER)) return;
    requestRef.current += 1;
    onClose();
  }, [onClose]);
  useBackClosesLayer({ isOpen: open, onClose: close, token: CUSTOMER_ALL_SLIPS_LAYER });

  /* ── 取得。**キャッシュしない**（開くたびに今の一覧）。世代で古い応答を捨てる ── */
  useEffect(() => {
    if (customerId === null) return;
    const gen = ++requestRef.current;
    setLoading(true);
    setFailed(false);
    setData(null);
    setOpening(null);
    customerApi.getHistory(customerId, { includeVoid: true, cap: HISTORY_CAP })
      .then((res) => {
        if (gen !== requestRef.current) return;
        setData(res.data);
        setLoading(false);
      })
      .catch(() => {
        if (gen !== requestRef.current) return;
        setFailed(true);
        setLoading(false);
      });
  }, [customerId, reloadToken]);

  const allSlips = useMemo(() => data?.slips ?? [], [data]);
  const summary = useMemo(() => summarize(allSlips), [allSlips]);
  const visible = useMemo(
    () => sortSlips(applyFilters(allSlips, view.filters, ''), view.sort),
    [allSlips, view.filters, view.sort],
  );
  const currentKey = useMemo(() => {
    if (currentSlipId == null) return null;
    return allSlips.find((s) => s.source === 'PUBLIC' && s.id === currentSlipId)?.key ?? null;
  }, [allSlips, currentSlipId]);

  const handleSort = (key: HistorySortKey) => {
    setView((v) => ({
      ...v,
      sort: v.sort.key === key ? { key, dir: v.sort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' },
    }));
  };

  const handleOpen = async (slip: CustomerHistorySlip) => {
    if (opening !== null) return;
    setOpening(slip.key);
    try {
      await onOpenSlip(slip.id);
    } finally {
      setOpening(null);
    }
  };

  if (customerId === null) return null;
  return (
    <Modal
      title={t('history.allSlips.title', { name: customerName || t('history.allSlips.noName') })}
      onClose={close}
      mobileFull
      maxWidth="max-w-2xl"
    >
      {/* 一覧は自前で縦に流れる（窓化の計算が親の高さを要る）。器は固定の高さの flex 列 */}
      <div data-testid="customer-all-slips" className="flex flex-col h-[calc(100dvh-4rem)] md:h-[70vh] text-content">
        {/* 🔴 最高指示 111 ④: 件数・合計の行（上）と一覧が同じ要求で決まるので、返るまで同じ形の骨架を出して一度で画く */}
        <LoadGate settled={data !== null || failed} testId="customer-all-slips-skeleton" skeleton={(
          <>
            <div className="shrink-0 px-4 py-2 border-b border-line space-y-1">
              <Skeleton className="h-4 w-56" />
              <p className="text-[11px] text-content-tertiary">{t('history.allSlips.hint')}</p>
            </div>
            <div className="space-y-2 p-4">
              <p role="status" className="sr-only">{t('customerHistory.loading')}</p>
              {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-8 w-full" />)}
            </div>
          </>
        )}>
        <div className="shrink-0 px-4 py-2 border-b border-line space-y-1">
          {data && (
            <p className="text-xs text-content-secondary flex flex-wrap gap-x-3">
              <span className="tabular-nums">{t('customerHistory.summaryCount', { count: summary.settledCount })}</span>
              {summary.archivedCount > 0 && (
                <span className="tabular-nums">{t('customerHistory.summaryArchived', { count: summary.archivedCount })}</span>
              )}
              <span className="tabular-nums">{t('customerHistory.summaryAmount', { amount: formatYen(summary.totalAmount) })}</span>
            </p>
          )}
          <p className="text-[11px] text-content-tertiary">{t('history.allSlips.hint')}</p>
          {data?.truncated && (
            <p data-testid="customer-all-slips-truncated" className="text-[11px] accent-amber">
              {t('customerHistory.truncated')}
            </p>
          )}
        </div>

        {/* 以下は器（高さ固定の flex 列）の残りを占める同じ場所の入れ替わり。外寸は器が決めるので動かない */}
        {loading && <p role="status" data-no-jump="replace" className="p-4 text-sm text-content-secondary">{t('customerHistory.loading')}</p>}
        {failed && (
          <div role="alert" data-no-jump="replace" className="m-4 space-y-2 rounded-lg border border-line p-3 text-sm">
            <p>{t('customerHistory.loadFailed')}</p>
            <Button variant="secondary" onClick={() => setReloadToken((n) => n + 1)}>{t('customerHistory.retry')}</Button>
          </div>
        )}
        {!loading && !failed && data && allSlips.length === 0 && (
          <p className="p-4 text-sm text-content-secondary">{t('customerHistory.empty')}</p>
        )}
        {!loading && !failed && allSlips.length > 0 && (
          <CustomerHistorySlipTable
            slips={visible}
            expanded={view.expanded}
            sort={view.sort}
            onSort={handleSort}
            onToggleExpand={(key) => setView((v) => ({ ...v, expanded: toggleExpanded(v.expanded, key) }))}
            onOpenSlip={(slip) => { void handleOpen(slip); }}
            openingKey={opening}
            currentKey={currentKey}
          />
        )}
        </LoadGate>
      </div>
    </Modal>
  );
}
