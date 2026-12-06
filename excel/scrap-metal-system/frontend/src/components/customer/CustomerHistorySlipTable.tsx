import { useMemo, useRef, useState } from 'react';
import type { CustomerHistorySlip } from '../../types';
import type { TranslationKey } from '../../i18n';
import { useI18n } from '../../i18n/useI18n';
import { formatYen } from '../../utils/money';
import { snapshotUnit } from '../../utils/slipItemSummary';
import {
  canOpenWebDetail,
  isDraftSlip,
  isVoidSlip,
  slipDate,
  slipDigestParts,
  slipPriceChips,
  slipWeightsByUnit,
  type HistorySort,
  type HistorySortKey,
} from '../../utils/customerHistoryView';
import { buildHistoryUrl } from '../../utils/historyLinks';

/**
 * 履歴の伝票一覧。**絞り込みと並び替えは済んだ配列**を受け取るだけ
 *（判断は `utils/customerHistoryView` に置く —— JSX に埋めると誰も守れない）。
 *
 * <h2>1 枚を 2 行で描く（大王裁定 2026-09-18・改法 2）</h2>
 *
 * <p>以前は 7 列を 1 行に並べる表だった。面板の既定幅 560px に対し表は 700px 要り、
 * <b>横へはみ出した「支払」「状態」が視野の外</b>、品目は 192px で切られ、
 * さらに明細は `colSpan` でその超幅を<b>相続</b>するので「金額」列まで押し出されていた。
 * 大王の 3 つの不満（狭い・明細が見えない・左右が出ない）は全部これ 1 つが根。</p>
 *
 * <p>だから表をやめた。1 枚につき:</p>
 * <ol>
 *   <li><b>1 行目</b> 日付・伝票番号（大王指定で外に残す）・重量・金額</li>
 *   <li><b>2 行目</b> <b>品目ごとの単価の札</b> —— この面板を開くのは客が目の前に居る
 *       瞬間で、決めたいのは「今日いくら付けるか」。前回の単価が一覧で読めれば、
 *       同じ品目の上がり下がりが日付順に縦へ並ぶ</li>
 * </ol>
 *
 * <p>「支払方法」と<b>通常の</b>状態（印刷済・記入済）は展開側へ移した —— 値段を
 * 決める判断には要らない。⚠️ ただし<b>作廃と下書きは 1 行目に残す</b>。
 * あれは「この 1 枚は数に入らない」という警告で、畳んだまま見える必要がある。</p>
 *
 * <h2>行数が多い日の描き方</h2>
 *
 * <p>10 年通っている客は 2,000 枚ある。全部を DOM に置くと、面板を開いた瞬間に
 * 入力画面ごと固まる。<b>見えているぶん ± 20 行だけ</b>描き、上下は高さだけの
 * 空き箱で埋める。依存は足さない（自前で 30 行）。</p>
 *
 * <p>行の高さは<b>見積り</b>（展開中の行は明細のぶん高く、札が折り返す行はもう少し高い）。
 * 実測ではないので数 px ずれるが、窓を出すのは 800 行を超えた日だけなので実害が出ない。</p>
 */

/** 2 行式にしたぶん 34 → 44。札が 1 段で収まる場合の見積り */
const ROW_H = 44;
const DETAIL_ROW_H = 22;
const DETAIL_PAD = 40;
const OVERSCAN = 20;
/** これを超えたら窓で描く。下回るうちは素直に全部出すほうが速くて正確 */
export const WINDOW_THRESHOLD = 800;
/** jsdom・描画前は clientHeight が 0。0 のまま計算すると 1 行も出ない */
const FALLBACK_VIEWPORT_H = 400;

const PAYMENT_KEYS: Record<string, TranslationKey> = {
  CASH: 'purchaseMatrix.payment.CASH',
  MONTHLY: 'purchaseMatrix.payment.MONTHLY',
  TRANSFER: 'purchaseMatrix.payment.TRANSFER',
  PAY_LATER: 'purchaseMatrix.payment.PAY_LATER',
};

/**
 * 伝票の状態の言い方。**生の値をそのまま画面へ出さない** ——
 * 中文の画面に `LEDGER_CONFIRMED` が混ざると「一画面は一言語」の裁定
 *（2026-09-17）に反するうえ、業務の人には読めない。
 *
 * <p>知らない状態が来たら生の値を出す（黙って消すと「状態が無い伝票」に見える）。
 * 知らない値が画面に出ること自体が「新しい状態が増えた」の合図になる。</p>
 */
const STATUS_KEYS: Record<string, TranslationKey> = {
  PRINTED: 'customerHistory.status.printed',
  LEDGER_CONFIRMED: 'customerHistory.status.ledgerConfirmed',
  SAVED: 'customerHistory.status.draft',
  VOID: 'customerHistory.status.void',
};

const SORT_KEYS: readonly { key: HistorySortKey; label: TranslationKey }[] = [
  { key: 'date', label: 'customerHistory.column.date' },
  { key: 'product', label: 'customerHistory.column.digest' },
  { key: 'weight', label: 'customerHistory.column.weight' },
  { key: 'amount', label: 'customerHistory.column.amount' },
];

/** 重量は<b>単位ごと</b>に出す。kg と本を足した数字は意味を持たない */
export function formatSlipWeight(slip: CustomerHistorySlip): string {
  const byUnit = slipWeightsByUnit(slip);
  if (byUnit.length > 0) {
    return byUnit.map(w => `${w.weight.toLocaleString('ja-JP')}${w.unit}`).join('・');
  }
  if (typeof slip.totalNetWeight === 'number' && slip.totalNetWeight !== 0) {
    return slip.totalNetWeight.toLocaleString('ja-JP');
  }
  return '-';
}

function lowerBound(offsets: number[], value: number): number {
  let lo = 0;
  let hi = offsets.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (offsets[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export interface CustomerHistorySlipTableProps {
  slips: CustomerHistorySlip[];
  expanded: string[];
  sort: HistorySort;
  onSort: (key: HistorySortKey) => void;
  onToggleExpand: (key: string) => void;
  /**
   * 現行の伝票を<b>その場で</b>開く（取引履歴の「この客の全取引」）。
   * 渡さないときは従来どおり新しいタブで取引履歴を開く（開単画面の履歴パネル）。
   */
  onOpenSlip?: (slip: CustomerHistorySlip) => void;
  /** 開いている途中の行（二度押しさせない） */
  openingKey?: string | null;
  /** いま詳細で見ている伝票の行。印を付けて「開く」は出さない */
  currentKey?: string | null;
}

export default function CustomerHistorySlipTable({
  slips, expanded, sort, onSort, onToggleExpand, onOpenSlip, openingKey = null, currentKey = null,
}: CustomerHistorySlipTableProps) {
  const { t } = useI18n();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);

  const expandedSet = useMemo(() => new Set(expanded), [expanded]);
  const windowed = slips.length > WINDOW_THRESHOLD;

  const offsets = useMemo(() => {
    if (!windowed) return null;
    const acc = [0];
    for (const slip of slips) {
      const extra = expandedSet.has(slip.key) ? DETAIL_PAD + slip.items.length * DETAIL_ROW_H : 0;
      acc.push(acc[acc.length - 1] + ROW_H + extra);
    }
    return acc;
  }, [slips, expandedSet, windowed]);

  let start = 0;
  let end = slips.length;
  if (windowed && offsets) {
    const viewportH = scrollRef.current?.clientHeight || FALLBACK_VIEWPORT_H;
    start = Math.max(0, lowerBound(offsets, scrollTop) - OVERSCAN);
    end = Math.min(slips.length, lowerBound(offsets, scrollTop + viewportH) + OVERSCAN);
  }
  const padTop = windowed && offsets ? offsets[start] : 0;
  const padBottom = windowed && offsets ? offsets[slips.length] - offsets[end] : 0;

  const arrow = (key: HistorySortKey) => (sort.key === key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : '');

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* ── 並び替え。表をやめたので見出しが無く、ここが唯一の入口 ── */}
      <div
        data-testid="history-sortbar"
        className="flex items-center gap-1 px-2 py-1 border-b border-line bg-surface-table-header text-2xs text-content-secondary"
      >
        <span className="text-content-tertiary mr-1">{t('customerHistory.sortBy')}</span>
        {SORT_KEYS.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            data-testid={`history-sort-${key}`}
            aria-pressed={sort.key === key}
            onClick={() => onSort(key)}
            className={`system-action max-md:min-h-touch px-1.5 py-0.5 rounded whitespace-nowrap ${
              sort.key === key ? 'font-bold text-content bg-surface-card' : 'hover:bg-surface-hover'
            }`}
          >
            {t(label)}{arrow(key)}
          </button>
        ))}
      </div>

      <div
        ref={scrollRef}
        onScroll={e => setScrollTop(e.currentTarget.scrollTop)}
        className="flex-1 min-h-0 overflow-auto"
      >
        {padTop > 0 && <div aria-hidden="true" style={{ height: padTop }} />}
        {slips.slice(start, end).map((slip) => {
          const voided = isVoidSlip(slip);
          const draft = isDraftSlip(slip);
          const open = expandedSet.has(slip.key);
          const chips = slipPriceChips(slip);
          const digest = slipDigestParts(slip);
          const payment = slip.paymentMethod ? PAYMENT_KEYS[slip.paymentMethod] : undefined;
          const isCurrent = currentKey !== null && slip.key === currentKey;
          return (
            <div key={slip.key} className="border-b border-line">
              {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events */}
              <div
                data-testid={`history-row-${slip.key}`}
                onClick={() => onToggleExpand(slip.key)}
                className={`px-2 py-1 cursor-pointer hover:bg-surface-hover text-2xs ${
                  voided ? 'line-through text-content-tertiary opacity-70' : 'text-content'
                } ${isCurrent ? 'bg-blue-50 dark:bg-blue-900/20' : ''}`}
              >
                {/* 1 行目: いつ・どの伝票 …… どれだけ・いくら */}
                <div className="flex items-baseline gap-2">
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-label={slipDate(slip)}
                    onClick={(e) => { e.stopPropagation(); onToggleExpand(slip.key); }}
                    className="system-action system-action--inline max-md:min-h-touch text-content-tertiary"
                  >
                    {open ? '▾' : '▸'}
                  </button>
                  <span className="tabular-nums whitespace-nowrap">{slipDate(slip)}</span>
                  <span className="tabular-nums whitespace-nowrap text-content-secondary">
                    {slip.slipNo}
                  </span>
                  {slip.source === 'ARCHIVE' && (
                    <span className="px-1 rounded bg-surface-badge text-4xs text-content-tertiary whitespace-nowrap">
                      {t('customerHistory.badge.archived')}
                    </span>
                  )}
                  {/* 作廃・下書きは「この 1 枚は数に入らない」の警告なので畳んでも見える所に置く */}
                  {voided && <span className="accent-amber whitespace-nowrap">{t('customerHistory.status.void')}</span>}
                  {draft && <span className="text-content-tertiary whitespace-nowrap">{t('customerHistory.status.draft')}</span>}
                  {isCurrent && (
                    <span data-testid={`history-current-${slip.key}`} className="text-4xs text-blue-600 dark:text-blue-300 whitespace-nowrap">
                      {t('history.detail.currentOrder')}
                    </span>
                  )}
                  {onOpenSlip && canOpenWebDetail(slip) && !isCurrent && (
                    <button
                      type="button"
                      data-testid={`history-open-${slip.key}`}
                      disabled={openingKey !== null}
                      onClick={(e) => { e.stopPropagation(); onOpenSlip(slip); }}
                      className="system-action max-md:min-h-touch px-1.5 py-0.5 rounded border border-line text-3xs text-blue-600 dark:text-blue-300 hover:bg-surface-hover whitespace-nowrap no-underline disabled:opacity-50"
                    >
                      {openingKey === slip.key ? t('history.allSlips.opening') : t('history.allSlips.open')}
                    </button>
                  )}
                  {!onOpenSlip && canOpenWebDetail(slip) && (
                    <button
                      type="button"
                      data-testid={`history-open-${slip.key}`}
                      title={t('customerHistory.openInHistory')}
                      aria-label={t('customerHistory.openInHistory')}
                      onClick={(e) => {
                        e.stopPropagation();
                        // 移行前の伝票は取引履歴に居ないので、この導線は現行の伝票だけ。
                        // URL の組み立ては 1 か所へ寄せてある（手書きは守衛が禁じる）。
                        window.open(buildHistoryUrl({ slipNo: slip.slipNo }), '_blank');
                      }}
                      className="system-action system-action--inline max-md:min-h-touch text-content-tertiary hover:text-content"
                    >
                      ↗
                    </button>
                  )}
                  <span className="flex-1" />
                  <span className="tabular-nums whitespace-nowrap text-content-secondary">
                    {formatSlipWeight(slip)}
                  </span>
                  <span className="tabular-nums whitespace-nowrap font-bold">
                    {formatYen(slip.totalAmount)}
                  </span>
                </div>

                {/* 2 行目: 品目ごとの単価。**空にしない** —— 単価を持たない伝票では
                    従来どおり品名だけを出す（空行が出ると壊れて見える） */}
                <div className="flex flex-wrap items-baseline gap-x-1 gap-y-0.5 mt-0.5 pl-4">
                  {chips.length > 0 ? chips.map(chip => (
                    <span
                      key={chip.lineNo}
                      data-testid={`history-chip-${slip.key}-${chip.lineNo}`}
                      className="inline-flex items-baseline gap-1 px-1 py-px rounded border border-line whitespace-nowrap"
                    >
                      <span>{chip.productName}</span>
                      {chip.kind === 'unitPrice' ? (
                        <span className="tabular-nums font-bold accent-amber">
                          {formatYen(chip.unitPrice)}{chip.unit ? `/${chip.unit}` : ''}
                        </span>
                      ) : (
                        // 控除行は単価を持たない。¥0 と出すと「単価 0 で買った」に見える
                        <span className="tabular-nums text-content-secondary">{formatYen(chip.amount)}</span>
                      )}
                    </span>
                  )) : (
                    <span className="text-content-secondary">
                      {digest.names.join('・')}
                      {digest.more > 0 && (
                        <span className="ml-1 text-content-tertiary">
                          {t('customerHistory.digestMore', { count: digest.more })}
                        </span>
                      )}
                    </span>
                  )}
                </div>
              </div>

              {open && (
                <div
                  data-testid={`history-detail-${slip.key}`}
                  className="bg-surface-alt/50 px-3 py-2 text-3xs"
                >
                  {/* 値段を決める判断には要らないので、ここまで下ろした 2 つ */}
                  <div className="flex flex-wrap gap-x-4 gap-y-1 mb-1 text-content-secondary">
                    <span>
                      {t('customerHistory.column.payment')}{t('common.colon')}
                      {payment ? t(payment) : (slip.paymentMethod ?? '-')}
                    </span>
                    {slip.status && (
                      <span>
                        {t('customerHistory.column.status')}{t('common.colon')}
                        {STATUS_KEYS[slip.status] ? t(STATUS_KEYS[slip.status]) : slip.status}
                      </span>
                    )}
                  </div>
                  {/* 明細。**表を入れ子にしない** —— 入れ子にすると外側の幅を相続して
                      右端の「金額」が視野の外へ出る（これが「明細が見えない」の正体） */}
                  <div className="grid grid-cols-[1fr_auto_auto_auto] gap-x-3 gap-y-0.5">
                    <span className="text-content-tertiary border-b border-line pb-0.5">
                      {t('customerHistory.detail.product')}
                    </span>
                    <span className="text-content-tertiary text-right border-b border-line pb-0.5">
                      {t('customerHistory.detail.weight')}
                    </span>
                    <span className="text-content-tertiary text-right border-b border-line pb-0.5">
                      {t('customerHistory.detail.unitPrice')}
                    </span>
                    <span className="text-content-tertiary text-right border-b border-line pb-0.5">
                      {t('customerHistory.detail.amount')}
                    </span>
                    {slip.items.map(item => [
                      <span key={`${item.lineNo}-n`} className="min-w-0 break-words">
                        {item.productName}
                        {item.category && (
                          <span className="ml-1 text-content-tertiary">{item.category}</span>
                        )}
                      </span>,
                      <span key={`${item.lineNo}-w`} className="text-right tabular-nums whitespace-nowrap">
                        {typeof item.netWeight === 'number'
                          ? `${item.netWeight.toLocaleString('ja-JP')}${snapshotUnit(item)}`
                          : '-'}
                      </span>,
                      <span key={`${item.lineNo}-u`} className="text-right tabular-nums whitespace-nowrap">
                        {typeof item.unitPrice === 'number' ? formatYen(item.unitPrice) : '-'}
                      </span>,
                      <span key={`${item.lineNo}-a`} className="text-right tabular-nums whitespace-nowrap">
                        {formatYen(item.amount)}
                      </span>,
                    ])}
                  </div>
                  {slip.remarks && <p className="mt-1 text-content-tertiary">{slip.remarks}</p>}
                </div>
              )}
            </div>
          );
        })}
        {padBottom > 0 && <div aria-hidden="true" style={{ height: padBottom }} />}
      </div>
    </div>
  );
}
