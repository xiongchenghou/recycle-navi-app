/**
 * <b>この頁はもう存在しない。残っているのは出納帳の表 {@link LedgerTab} だけ。</b>
 *
 * <p>2026-09-02 の裁定で `/cash` は `DailyCashSettlementPage`（現金日結）へ移り、
 * ここにあった `CashManagementPage`（入金タブ・精算タブ・日付範囲モード）は
 * <b>ルートからも navConfig からも外れた</b>。それでもファイルは 3,638 行のまま残り、
 * App.tsx からの参照 0・本番バンドルにも 1 バイトも載っていない状態が続いていた。</p>
 *
 * <p>2026-09-17、大王の裁定「中英日页面要一定分开」で画面の日本語を洗ったとき、
 * この死んだ側に 41 件の日本語が見つかった。**画面に届かないので直す意味が無い**一方、
 * 残しておくと次に走査する人が同じ 41 件を数えて同じ判断をやり直すことになる。
 * そこで <b>LedgerTab / LedgerRowActionBar から到達できない 26 宣言・約 2,100 行</b>を落とした
 * （到達可能性は TypeScript の AST で機械的に出した。行の見た目で削ると import 区を巻き込む）。</p>
 *
 * <p>⚠️ <b>ファイル名は実体と合っていない。</b> 中身は出納帳の表であって「現金管理ページ」ではない。
 * 改名しなかったのは、`CashLedgerPage` からの import を含む参照を動かす作業を
 * この便の射程に入れなかったから。動かすときは `components/cash/` へ移すのが素直。</p>
 *
 * <p>消したものは git の履歴に残っている（`git log -p -- src/pages/CashManagementPage.tsx`）。
 * 入金タブ・精算タブを復活させたくなったら、まずそこから取り出すこと。</p>
 */
import {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  Fragment,
  memo,
} from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';

import { cashApi } from '../api/cashManagement';
import VoidSlipDialog from '../components/VoidSlipDialog';
import { useAuthStore } from '../stores/useAuthStore';
import { toast } from 'sonner';
import { Button, Modal, Skeleton } from '../components/ui';
import { deriveBalanceStrip } from '../utils/cashBalanceStrip';
import { deriveDayStatus, buildNextActions } from '../utils/cashDayStatus';
import BalanceFormulaStrip from '../components/cash/BalanceFormulaStrip';
import DayStatusBar from '../components/cash/DayStatusBar';
import { hasNoCarryBaseline } from '../utils/cashBalanceStrip';
import {
  buildLedgerRunningTotals,
  splitLedgerByCash,
} from '../utils/payables';
import {
  ledgerColWidth,
  ledgerColHideClass,
  ledgerColSpan,
  isRunningTotalMeaningful,
  ledgerRunningCellValue,
  isLedgerTimeAxisKey,
  ledgerColLabel,
  formatLedgerTitle,
  sortLedger,
  filterLedger,
  resolveLedgerSort,
  parseLedgerSort,
  serializeLedgerSort,
  LEDGER_DEFAULT_SORT,
  LEDGER_SORT_STORAGE_KEY,
  type LedgerSortKey,
} from '../utils/cashLedgerColumns';
import { ledgerToCsv, ledgerCsvFileName, ledgerDaySummary, ledgerDaySummaryToCsv } from '../utils/cashLedgerCsv';
import type { LedgerBundle } from '../api/cashManagement';
import { applyLedgerFacet, ledgerFacetLabel, type LedgerFacet } from '../utils/cashLedgerFacet';
import {
  ledgerSummaryTail,
  ledgerRegistrationLabel,
  ledgerDeductionMark,
  ledgerPaymentLabel,
  summarizeLedgerUnpaid,
} from '../utils/cashLedgerRow';
import type {
  CashLedgerEntry,
  DailyCashSummary,
} from '../types';
import { useI18n } from '../i18n/useI18n';
import { canActOnLedgerRow, canRemoveLedgerRow } from '../utils/cashLedgerRowAction';
import { useProgressiveCount } from '../hooks/useProgressiveCount';
import LedgerCancelReasonDialog from '../components/LedgerCancelReasonDialog';
import { buildHistoryUrl } from '../utils/historyLinks';
import { isCustomerFirstVisit } from '../utils/customerFirstVisit';

/**
 * 一覧の時刻列。<b>時刻だけを出す</b>。
 *
 * <p>ここに入っているのは「記録した瞬間」であって、その記録が付く<b>帳簿の日ではない</b>。
 * 6/7 を表示しながら今日（8/4）に費用を入れると、行には 8/4 15:46 と出る —
 * 帳簿上は正しく 6/7 に付いているのに、画面だけが「日を間違えた」ように見える。
 * 単日表示では日付は画面上部に 1 つあれば足りるので、行では時刻だけにする。</p>
 *
 * <p>期間表示のときだけ日付を添える（行がどの日のものか他に手がかりが無いため）。</p>
 */
function fmtRowTime(ts: string, withDate: boolean): string {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleString('ja-JP',
      withDate
        ? { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }
        : { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function fmtYen(amount: number): string {
  return `¥${amount.toLocaleString()}`;
}

// ========== Skeleton Loader ==========

function SkeletonCard({ lines = 3 }: { lines?: number }) {
  return (
    <div className="bg-surface-card rounded-xl shadow-sm border border-line p-4">
      <Skeleton className="h-5 w-1/3 mb-4" />
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton key={i} className="h-4 mb-2" style={{ width: `${80 - i * 15}%` }} />
      ))}
    </div>
  );
}

function LedgerSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="system-panel bg-surface-card rounded-xl shadow-sm border border-line p-4">
            <Skeleton className="h-3 w-1/2 mb-3" />
            <Skeleton className="h-7 w-2/3" />
          </div>
        ))}
      </div>
      <SkeletonCard lines={5} />
      <SkeletonCard lines={3} />
    </div>
  );
}

// ========== Empty State ==========

function EmptyState({ icon, message }: { icon: React.ReactNode; message: string }) {
  return (
    <div className="py-12 text-center text-content-tertiary">
      <div className="flex justify-center mb-3">{icon}</div>
      <p className="text-sm">{message}</p>
    </div>
  );
}

// ========== Summary Cards (Tab 1) ==========

export function SummaryCards({
  summary,
  ledger,
  isRangeMode,
  onGo,
  showInlineDetails = true,
  showOperationalCashActions = true,
}: {
  summary: DailyCashSummary;
  ledger: CashLedgerEntry[];
  isRangeMode: boolean;
  /** 式の帯の [＋補充]/点鈔 CTA の遷移先 */
  onGo: (target: 'deposit' | 'settlement') => void;
  /**
   * 補助統計（1枚あたり平均・最高額・最低額・担当者数）の折畳みを出すか。
   *
   * <p>既定 true（/cash は従来どおり）。/ledger だけ false にする —
   * 出納帳の統計区に品目別の実単価（円/kg）が乗る以上、同じ画面に
   * 「1枚あたり平均」という別物の平均額まで並べると、どちらが
   * 「平均単価」なのか読み手が混乱する。</p>
   */
  showInlineDetails?: boolean;
  /** 旧現金管理の書込み CTA。既定 true、読取専用の /ledger だけ false。 */
  showOperationalCashActions?: boolean;
}) {
  const { t } = useI18n();
  // KPI 4枚 grid + 買掛金行は BalanceFormulaStrip（理論残高の式の帯）に置換。
  // 設計: docs/DESIGN-cash-page-redesign.md §1-1 / §3。
  // 口径・式・API は一切変えない — 変えたのは呼び名と並べ方だけ。
  const strip = deriveBalanceStrip(summary, isRangeMode);
  if (!strip) return null;

  // 補助統計（1枚あたり平均・最高額・最低額・担当者数）は既定で畳む。
  // ⚠️ 呼び名を「平均単価」から改めた（出納帳改造で発覚）: 分子 totalSlipPayments ÷
  // 分母 ledger.length は「1枚の伝票あたり平均いくら」であって、円/kg の単価ではない。
  // 「平均単価」を名乗ったまま出納帳の統計区（品目別の本物の円/kg 単価）と同じ画面に
  // 並べると、どちらが単価なのか読み手が混乱する。数式・口径は変えていない。
  const count = ledger.length;
  const avg = count > 0 ? Math.round(summary.totalSlipPayments / count) : 0;
  const maxEntry =
    count > 0 ? ledger.reduce((max, e) => ((e.amount ?? 0) > (max.amount ?? 0) ? e : max), ledger[0]) : null;
  const minEntry =
    count > 0 ? ledger.reduce((min, e) => ((e.amount ?? 0) < (min.amount ?? 0) ? e : min), ledger[0]) : null;
  const operatorCount = new Set(ledger.map((e) => e.operatorName).filter(Boolean)).size;

  return (
    <div className="space-y-3">
      <BalanceFormulaStrip
        summary={summary}
        strip={strip}
        onGo={onGo}
        showOperationalCashActions={showOperationalCashActions}
      />
      {showInlineDetails && count > 0 && (
        <details className="group">
          <summary className="cursor-pointer select-none max-md:min-h-touch text-sm md:text-xs text-content-secondary hover:text-content transition-colors list-none flex items-center gap-1">
            <span className="inline-block transition-transform group-open:rotate-90">▸</span>
            {t('ledgerTab.summary.details')}
          </summary>
          <div className="mt-2 grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-surface-alt border border-line">
              <span className="text-[10px] font-medium text-content-tertiary uppercase">{t('ledgerTab.summary.avgPerSlip')}</span>
              <span className="text-sm font-bold text-content ml-auto">{fmtYen(avg)}</span>
            </div>
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-surface-alt border border-line">
              <span className="text-[10px] font-medium text-content-tertiary uppercase">{t('ledgerTab.summary.highest')}</span>
              <span className="text-sm font-bold accent-emerald ml-auto">{fmtYen(maxEntry?.amount ?? 0)}</span>
              <span className="text-[10px] text-content-secondary truncate max-w-[60px]">
                {maxEntry?.customerName}
              </span>
            </div>
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-surface-alt border border-line">
              <span className="text-[10px] font-medium text-content-tertiary uppercase">{t('ledgerTab.summary.lowest')}</span>
              <span className="text-sm font-bold accent-amber ml-auto">{fmtYen(minEntry?.amount ?? 0)}</span>
              <span className="text-[10px] text-content-secondary truncate max-w-[60px]">
                {minEntry?.customerName}
              </span>
            </div>
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-surface-alt border border-line">
              <span className="text-[10px] font-medium text-content-tertiary uppercase">{t('ledgerTab.summary.staffCount')}</span>
              <span className="text-sm font-bold text-content ml-auto">{t('ledgerTab.summary.peopleUnit', { n: operatorCount })}</span>
            </div>
          </div>
        </details>
      )}
    </div>
  );
}

// ========== Difference Warning Bar ==========

export function DifferenceWarning({ summary }: { summary: DailyCashSummary }) {
  const { t } = useI18n();
  if (!summary.cashCount) return null;
  // 繰越の基準が無い日は差額の概念が無い（帯も「—」を出す）。ここで赤い警告を出すと
  // 同じ画面で矛盾し、しかも本番は初回点鈔が必ずこの日なので数百万の偽アラームになる
  if (hasNoCarryBaseline(summary)) return null;

  // L13: 締め後に伝票が変更されると、保存済みの理論残高(expectedTotal)と
  // 今再計算した理論残高(expectedRemaining)がズレる。凍結値の difference は
  // もう真実ではない — 「差額なし(0)」で黙るのが一番危険なので、先に過期検知を出す。
  const stale =
    summary.cashCount.expectedTotal != null &&
    summary.cashCount.expectedTotal !== summary.expectedRemaining;
  if (stale) {
    return (
      <div className="mt-4 px-4 py-3 rounded-xl flex items-center gap-3 accent-amber-bg border accent-amber-border">
        <div className="flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center bg-amber-500/15">
          <svg className="w-5 h-5 accent-amber" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z"
            />
          </svg>
        </div>
        <div className="text-sm accent-amber">
          <span className="font-semibold">{t('ledgerTab.diff.staleTitle')}</span>{' '}
          <span className="text-xs">
            {t('ledgerTab.diff.staleBody', { before: fmtYen(summary.cashCount.expectedTotal), after: fmtYen(summary.expectedRemaining) })}
          </span>
        </div>
      </div>
    );
  }

  if (summary.cashCount.difference === 0) return null;

  const diff = summary.cashCount.difference;
  const isSevere = Math.abs(diff) > 1000;

  return (
    <div
      className={`mt-4 px-4 py-3 rounded-xl flex items-center gap-3 ${isSevere ? 'accent-red-bg border accent-red-border' : 'accent-amber-bg border accent-amber-border'}`}
    >
      <div
        className={`flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center ${isSevere ? 'bg-red-500/15' : 'bg-amber-500/15'}`}
      >
        <svg
          className={`w-5 h-5 ${isSevere ? 'accent-red' : 'accent-amber'}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z"
          />
        </svg>
      </div>
      <div className={`text-sm ${isSevere ? 'accent-red' : 'accent-amber'}`}>
        <span className="font-semibold">{t('ledgerTab.diff.mismatchTitle')}</span>{' '}
        <span className="font-bold">{fmtYen(diff)}</span>
        <span className="text-xs ml-2">
          {t('ledgerTab.diff.mismatchDetail', { counted: fmtYen(summary.cashCount.countedTotal), expected: fmtYen(summary.cashCount.expectedTotal) })}
        </span>
      </div>
    </div>
  );
}

// ========== Sortable Header ==========
// 型・sortLedger・filterLedger は utils/cashLedgerColumns.ts へ移した（テストで守るため）

function SortArrow({ active, dir }: { active: boolean; dir: 'asc' | 'desc' }) {
  if (!active)
    return <span className="system-caption ml-0.5 text-content-tertiary opacity-0 group-hover:opacity-60 text-[10px]">⇅</span>;
  return <span className="system-caption ml-0.5 text-blue-400 text-[10px]">{dir === 'asc' ? '▲' : '▼'}</span>;
}

// ========== 支払方法バッジ（出納帳明細） ==========

/**
 * 支払セル。1日60〜90行のほぼ全部が現金なので、現金にも色を付けると非現金が埋もれる。
 * 現金は淡いテキストに留め、後日払う約束（月結・振込）だけ色を持たせて浮かせる。
 *
 * <p>大王「万一払い終わっていない月結・振込があれば、業務上それが分かるように」。
 * 判定は {@link ledgerPaymentLabel} が全部持っている — ここは並べるだけ。</p>
 */
export function PaymentBadge({ entry }: { entry: CashLedgerEntry }) {
  const { t } = useI18n();
  const label = ledgerPaymentLabel(entry);
  // 🔴 `label.*` は i18n のキー。TranslationKey は string の部分型なので
  // そのまま {label.title} と書いても **tsc は通り、画面にキー名が出る**。必ず t() を通すこと。
  const title = t(label.title, { method: t(label.method) });

  if (label.tone === 'cash') {
    return (
      <span className="system-caption text-[10px] text-content-tertiary" title={title}>
        {t(label.method)}
      </span>
    );
  }

  // 未払(open) は目を引かせる／済(settled) は静かに／異常(ghost) は赤で止める
  const tone =
    label.tone === 'settled'
      ? 'text-content-tertiary border-line'
      : label.tone === 'ghost'
        ? 'accent-red-bg accent-red accent-red-border'
        : 'accent-amber-bg accent-amber accent-amber-border';

  return (
    <span
      title={title}
      className={`system-caption inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-bold border whitespace-nowrap ${tone}`}
    >
      {t(label.method)}
      {label.suffix && <span className="font-normal opacity-90">・{t(label.suffix)}</span>}
    </span>
  );
}

/**
 * 「初回」バッジ — 顧客名の前に置く。判定根拠は後端の customerSeq
 * （SlipMapper.findCustomerSequences）で取引履歴と共通。
 *
 * <p>かつては独立した「顧客区分」列で「初回 / 19回目」を出していたが、列を畳んだ。
 * 「この客は初めてか」は現金を渡す前に知りたい情報だが、<b>出納帳は記帳した後に見る画面</b>
 * なので、渡す前の判断には元から間に合っていない。回数の数字は取引履歴の再掲でしかなく、
 * 80px の 1 列を常時使う値打ちが無い。初回だけは目立たせる意味があるので残す。</p>
 */
export function FirstTimeBadge({ entry }: { entry: Pick<CashLedgerEntry, 'customerFirstVisit'> }) {
  const { t } = useI18n();
  if (!isCustomerFirstVisit(entry)) return null;
  return (
    <span className="system-caption inline-block shrink-0 px-1.5 py-0.5 text-[10px] font-bold bg-emerald-600 text-white rounded">
      {t('ledgerTab.firstTimeBadge')}
    </span>
  );
}

/**
 * 出納帳の行内操作バー（設計 §5-A・裁定4/9）。
 *
 * <p>「外す」は確認ダイアログを出さず即実行 + 撤销条（sonner の action ボタン）。
 * 「伝票ごと作廃」は既存の {@code slipApi.delete} をそのまま呼ぶ
 * （/cash の {@code executeDeleteSlip} 第1段と同じ呼び方 — 物理削除は含めない。
 * 復元は取引履歴の既存機能を使うため、ここでは撤销条を出さない）。</p>
 */
export function LedgerRowActionBar({
  entry,
  role,
  onDone,
  showBlockedNote = false,
  layout = 'bar',
}: {
  entry: CashLedgerEntry;
  role: string | null;
  onDone: () => void;
  /** 押せない理由を title だけでなく字で並べるか（/ledger 改版・裁定 178〔仮番〕）。/cash/old は渡さない＝今までどおり */
  showBlockedNote?: boolean;
  /** 'menu' = /ledger の ⋯ 浮き層の中で縦に並べる（大王 11-02「⋯改成弹出小菜单」）。/cash/old は渡さない＝横並びのまま */
  layout?: 'bar' | 'menu';
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const operatorName = useAuthStore((s) => s.operatorName);
  const [busy, setBusy] = useState(false);
  const canAct = canActOnLedgerRow(role);
  const canRemove = canRemoveLedgerRow(role);
  const [removeOpen, setRemoveOpen] = useState(false);
  // ⚠️ ledgerRowActionBlockedReason は Task 3 の fix round で削除済み（i18n key と二重管理だったため）。
  // 理由の文言は t() から直接取る — ここが業務判断（誰が押せるか）を持たず、文言だけを持つ形。
  const blockedReason = canAct ? null : t('ledger.rowAction.blocked');
  const removeBlockedReason = canRemove ? null : t('ledger.rowAction.blocked');

  const handleRemove = async (reason: string) => {
    setRemoveOpen(false);
    setBusy(true);
    const originalConfirmedAt = entry.confirmedAt;
    try {
      const res = await cashApi.cancelLedgerEntry(entry.id, reason);
      if (res.data?.warning) toast.warning(res.data.warning, { duration: 12000 });
      toast.success(t('ledger.rowAction.removeDone'), {
        action: {
          label: t('ledger.rowAction.removeUndo'),
          onClick: () => {
            void cashApi
              .confirmSlip(entry.slipId, originalConfirmedAt)
              .then(() => {
                toast.success(t('ledger.rowAction.removeUndone'));
                // ⚠️ 撤销の成功時も onDone() を呼ぶ — 呼ばないと表が更新されず、
                // 「撤销条は成功と言うのに行は表に戻らない」まま次の無関係な
                // 再描画まで残り続ける(裁定4の趣旨に反する)。フォワード側
                // (この関数自身の成功パス)・handleVoid と同じパターン。
                onDone();
              })
              .catch(() => toast.error(t('ledger.rowAction.undoFailed')));
          },
        },
      });
      onDone();
    } catch {
      toast.error(t('ledger.rowAction.removeFailed'));
    } finally {
      setBusy(false);
    }
  };

  // 🔴 作廃は<b>確認ダイアログを通す</b>（理由必須・客名と金額を見せる）。以前はここで
  // 点一下＝即作廃・理由は固定文言で、共用アカウントでは誰が何のために押したか残らなかった
  const [voidOpen, setVoidOpen] = useState(false);
  // 「外す」の前に聞く: この伝票はこのあと 作廃 か 保留（未記入へ戻して残す）か。
  // 外しただけで放っておかれた伝票が、印刷済みのまま永遠に「未記入」に溜まっていた（2026-10-09 Q 実測の 14 笔の形）
  const [removeAskOpen, setRemoveAskOpen] = useState(false);
  const isMenu = layout === 'menu';
  const item = isMenu ? 'w-full text-left md:py-2 !border-transparent' : '';

  // 確認の窓。浮き層（menu）の中に置くと浮き層の重なり順（z-40）に閉じ込められ、上の層に隠れる —— body へ出す
  const dialogs = (
    <>
      {removeAskOpen && (
        <Modal
          title={t('ledger.rowAction.removeAsk.title')}
          ariaLabel={t('ledger.rowAction.removeAsk.title')}
          maxWidth="max-w-md"
          onClose={() => setRemoveAskOpen(false)}
        >
          <div className="space-y-3 p-4 md:p-6" data-testid="remove-ask">
            <p className="text-sm text-content-secondary">{t('ledger.rowAction.removeAsk.lead', { no: entry.slipNo })}</p>
            <div className="flex flex-col gap-2">
              <Button
                variant="secondary"
                className="min-h-12 justify-start text-left"
                onClick={() => { setRemoveAskOpen(false); setRemoveOpen(true); }}
              >
                {t('ledger.rowAction.removeAsk.keep')}
              </Button>
              <Button
                variant="danger"
                className="min-h-12 justify-start text-left"
                disabled={!canAct}
                title={blockedReason ?? undefined}
                onClick={() => { setRemoveAskOpen(false); setVoidOpen(true); }}
              >
                {t('ledger.rowAction.removeAsk.void')}
              </Button>
              <Button variant="ghost" className="min-h-12" onClick={() => setRemoveAskOpen(false)}>
                {t('ledger.rowAction.removeAsk.cancel')}
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {removeOpen && (
        <LedgerCancelReasonDialog
          title={t('ledger.rowAction.remove')}
          summary={t('ledgerCancel.rowSummary', { no: String(entry.slipNo), amount: `¥${Number(entry.amount ?? 0).toLocaleString()}` })}
          confirmText={t('ledger.rowAction.remove')}
          onCancel={() => setRemoveOpen(false)}
          onConfirm={(reason) => void handleRemove(reason)}
        />
      )}
      {voidOpen && (
        <VoidSlipDialog
          targets={[{
            id: entry.slipId,
            slipNo: Number(entry.slipNo),
            customerName: entry.customerName ?? '',
            totalAmount: entry.amount ?? 0,
            paymentMethod: entry.paymentMethod,
          }]}
          onClose={() => setVoidOpen(false)}
          onVoided={onDone}
        />
      )}
    </>
  );

  return (
    <div className={isMenu ? 'flex flex-col items-stretch gap-0.5' : 'flex items-center gap-2 flex-wrap'}>
      <button
        type="button"
        disabled={!canRemove || busy}
        title={removeBlockedReason ?? undefined}
        onClick={() => setRemoveAskOpen(true)}
        role={isMenu ? 'menuitem' : undefined}
        className={`${item} system-action px-3 max-md:min-h-touch md:py-1.5 text-xs font-semibold rounded-md border border-line text-content-secondary hover:bg-surface-hover hover:text-content disabled:opacity-40 disabled:cursor-not-allowed`}
      >
        {t('ledger.rowAction.remove')}
      </button>
      <button
        type="button"
        disabled={!canAct || busy}
        title={blockedReason ?? undefined}
        onClick={() => setVoidOpen(true)}
        role={isMenu ? 'menuitem' : undefined}
        className={`${item} system-action px-3 max-md:min-h-touch md:py-1.5 text-xs font-semibold rounded-md border border-line accent-red hover:bg-surface-hover disabled:opacity-40 disabled:cursor-not-allowed`}
      >
        {t('ledger.rowAction.void')}
      </button>
      <button
        type="button"
        onClick={() => navigate(buildHistoryUrl({ slipNo: entry.slipNo }))}
        role={isMenu ? 'menuitem' : undefined}
        className={`${item} system-action px-3 max-md:min-h-touch md:py-1.5 text-xs rounded-md text-content-secondary hover:bg-surface-hover hover:text-content`}
      >
        {t('ledger.rowAction.viewSlip')}
      </button>
      {showBlockedNote && (
        <span
          className={`system-caption text-xs text-content-tertiary ${isMenu ? 'mt-1 border-t border-line px-3 pb-1 pt-2 whitespace-normal' : ''}`}
          data-testid="ledger-row-action-note"
          data-no-jump="toggle"
        >
          {canAct ? t('ledger.rowAction.adminNote') : t('ledger.rowAction.blockedNote')}
        </span>
      )}
      {isMenu ? createPortal(dialogs, document.body) : dialogs}
    </div>
  );
}

/**
 * 出納帳の 1 行。
 *
 * <p><b>なぜ 1 つに畳んであるのか</b>: 期間表示（日付グループの中）と単日で、以前は
 * ほぼ同じ JSX が 2 つ並んでいた。日付列の有無しか違わないのに全セルが二重にあり、
 * 「片方だけ直して片方を忘れる」形になっていた。この画面には描画テストが無いので、
 * それを機械で検出する手立ても無い。<b>列を触るなら、ここ 1 箇所を触る。</b></p>
 *
 * <p>判断（摘要の作り方・未払の見分け）は `utils/cashLedgerRow.ts` の純関数が持ち、
 * ここは並べるだけ — そちらは vitest で固定されている。</p>
 */
const LedgerRow = memo(function LedgerRow({
  entry,
  rowNo,
  showDate,
  running,
  runningMeaningful,
  onRowClick,
  expandedRowId,
  onToggleRow,
  role,
  onRowRemoved,
}: {
  entry: CashLedgerEntry;
  /** この表の行番号（1 始まり）。期間表示では日付グループごとに振り直す。
      後端の `entry.daySeq`（その日の何枚目の伝票か）とは別物 — あちらは
      記帳していない伝票も採番するので出納帳では番号が飛ぶ */
  rowNo: number;
  /** 期間表示のときだけ日付列を出す（単日は表の見出しに日付があるので行には要らない） */
  showDate: boolean;
  running: number | null | undefined;
  runningMeaningful: boolean;
  /**
   * クリック時のコールバック。**`entry` はここで受け取る**（呼び出し側に
   * `() => onRowClick(entry)` を内联で書かせない）。内联 arrow は毎レンダーで
   * 新しい参照になり、下の `memo` を無意味にする — 1500 行の月次表示で
   * 検索・並べ替えのたびに全行が再描画される主因だった。
   */
  onRowClick: (entry: CashLedgerEntry) => void;
  /**
   * 行内展開の操作バー（設計 §5-A・裁定9）。`onToggleRow` を渡すと行クリックは
   * `onRowClick` の代わりにこのバーの開閉になる。/cash は渡さない — 既定 `undefined`
   * のときは従来通り `onRowClick` の即モーダルに倒れる（`isExpandable` 判定1箇所）。
   */
  expandedRowId?: number | null;
  onToggleRow?: (entry: CashLedgerEntry) => void;
  /** 操作バーの権限判定に使う。role が無ければバー自体を出さない */
  role?: string | null;
  onRowRemoved?: () => void;
}) {
  const payment = ledgerPaymentLabel(entry);
  const runningCell = ledgerRunningCellValue(running, runningMeaningful);
  // 行の地色で引くのは「まだ払っていない」ものだけ。済んだ月結・振込は帳簿としては
  // 現金と同じく決着済みなので、色を残すと 1日60〜90行のうち相当数が塗られて意味が薄れる。
  const rowTone =
    payment.tone === 'ghost'
      ? 'bg-red-50 dark:bg-red-500/10 hover:bg-red-100 dark:hover:bg-red-500/20'
      : payment.tone === 'open'
        ? 'bg-amber-50 dark:bg-amber-500/10 hover:bg-amber-100 dark:hover:bg-amber-500/20'
        : 'hover:bg-surface-hover';
  const isExpandable = onToggleRow !== undefined;
  const isExpanded = isExpandable && expandedRowId === entry.id;
  // 操作バー行の colSpan は列定義の唯一の出どころ ledgerColSpan()（cashLedgerColumns.ts）
  // から取る — 9/10 を直書きすると、列を足し引きしたときここだけ取り残される
  // （上の日付グループ見出し行の colSpan={ledgerColSpan(isRangeMode)} と同じ理由。
  // showDate はこの行が期間表示由来かを直接表すので isRangeMode と同値）。
  const colSpan = ledgerColSpan(showDate);

  return (
    <>
      <tr
        /*
           行そのものが「その日の現金管理へ下钻る」ボタン。実測 43px しか無く、
           しかも `<tr onClick>` は role を持たないので**押下対象を数える走査に現れなかった**
           （2026-08-17、`findGhostTargets` を足して初めて見えた 140 行）。

           ⚠️ **高さは `<tr>` ではなく `<td>` に置く。** 実ブラウザで両方試した:
             `tr` に height:48px → 43px のまま（表の行では効かない）
             `td` に height:48px → **48px になる**（行はセルの高さで決まる）
             `td` に min-height → 43px のまま（table-cell に min-height は効かない）
           行の高さ = セルの最大値なので、先頭セル 1 つに置けば行全体が伸びる。
           PC は `md:h-auto` で従来のまま。 */
        className={`transition-colors cursor-pointer ${rowTone}`}
        onClick={() => (isExpandable ? onToggleRow(entry) : onRowClick(entry))}
      >
        <td className="px-2 py-2.5 h-touch md:h-auto text-center text-[10px] text-content-tertiary font-mono whitespace-nowrap align-top">
          {rowNo}
        </td>
        {showDate && (
          <td className="px-3 py-2.5 text-content-secondary text-xs whitespace-nowrap align-top">
            {entry.entryDate}
          </td>
        )}
        <td className="px-4 py-2.5 font-medium accent-blue whitespace-nowrap align-top">{entry.slipNo}</td>
        {/* 摘要 = 顧客名 + 品目 + 仕入。大王が何年も読んできた形で、一行で
            「誰から何を買ったか」が分かるのが要点。折り返しを許すので行高は可変 */}
        <td className="px-4 py-2.5 text-content align-top">
          <div className="flex items-start gap-1.5 min-w-0">
            <FirstTimeBadge entry={entry} />
            <span className="break-words">
              <span className="font-medium">{entry.customerName}</span>
              {/* 登録番号（大王 09-27）。顧客名の直後に小さく。番号の無い客は何も出さない（場所も取らない） */}
              {ledgerRegistrationLabel(entry) && (
                <span className="text-2xs tabular-nums text-content-tertiary whitespace-nowrap" data-testid="ledger-registration">
                  {ledgerRegistrationLabel(entry)}
                </span>
              )}
              <span className="text-content-secondary"> {ledgerSummaryTail(entry)}</span>
              {(() => {
                const mark = ledgerDeductionMark(entry);
                return mark ? (
                  <span
                    title={mark.title}
                    className="ml-1 whitespace-nowrap rounded border border-amber-300 bg-amber-50 px-1 text-[10px] font-bold text-amber-700 dark:border-amber-700/60 dark:bg-amber-900/20 dark:text-amber-300"
                  >{mark.label}</span>
                ) : null;
              })()}
            </span>
          </div>
        </td>
        <td className="px-4 py-2.5 text-content-secondary whitespace-nowrap align-top">{entry.plateNo}</td>
        <td className="px-3 py-2.5 whitespace-nowrap align-top">
          <PaymentBadge entry={entry} />
        </td>
        <td className="px-4 py-2.5 text-right whitespace-nowrap align-top">
          <span className={`font-semibold ${payment.tone === 'open' ? 'accent-amber' : 'text-content'}`}>
            {fmtYen(entry.amount)}
          </span>
        </td>
        {/* 差引残高 = その日に現金で出た累計（負数・日ごとに 0 から）。非現金・時刻以外の並び・検索中は「—」（裁定 179） */}
        <td
          className={`px-3 py-2.5 text-right text-xs font-mono whitespace-nowrap align-top ${
            runningMeaningful ? 'text-content-tertiary' : 'text-content-tertiary/40'
          }`}
        >
          {runningCell == null ? '—' : fmtYen(runningCell)}
        </td>
        <td
          className={`px-4 py-2.5 text-content-secondary text-xs whitespace-nowrap align-top ${ledgerColHideClass('operatorName')}`}
        >
          {entry.operatorName}
        </td>
        <td className="px-4 py-2.5 text-content-secondary whitespace-nowrap align-top">
          {fmtRowTime(entry.confirmedAt, showDate)}
        </td>
      </tr>
      {isExpanded && (
        <tr className="bg-surface-alt/60">
          <td colSpan={colSpan} className="px-4 py-2.5">
            <LedgerRowActionBar
              entry={entry}
              role={role ?? null}
              onDone={() => {
                onToggleRow?.(entry);
                onRowRemoved?.();
              }}
            />
          </td>
        </tr>
      )}
    </>
  );
});

// ========== Tab 1: Ledger Tab ==========

interface LedgerTabProps {
  summary: DailyCashSummary | null;
  ledger: CashLedgerEntry[];
  loading: boolean;
  /**
   * 手元の帳簿が<b>今の期間の物ではない</b>（期間を替えて読込み中）。真なら日付ナビだけ残して骨架を出す ——
   * 前の日の合計が「月」の見出しの下に残って、月の数字に見えた（2026-10-29 大王「点月后月总额没反应」・裁定 120 等齐再画）
   */
  stale?: boolean;
  operatorName: string;
  isRangeMode: boolean;
  /** 表の見出しに出す日付。**全画面にすると上部の日付ピッカーが隠れる**ので、
      ここが「いつの帳簿を見ているか」を名乗る唯一の場所になる */
  dateFrom: string;
  dateTo: string;
  /** 行クリックで明細モーダルを開く。記帳取消・削除はそのモーダルの中にある */
  onRowClick: (entry: CashLedgerEntry) => void;
  /**
   * 一日一枚の各段に差し込む中身。タブを廃したので、入金フォームと点鈔は
   * この画面の「朝」「日中」「夕」に住む。<b>slot にしているのは、それぞれの
   * 内部状態（金種の入力途中など）を自分の組件に残したまま置き場所だけ変えるため</b>。
   * ここで JSX ごと移すと、入力中の枚数が親の再描画で消える経路ができる。
   */
  morningSlot?: React.ReactNode;
  /** 日中の先頭（補充の入口）。テーブルより前に置いて行数で位置が動かないようにする */
  daytimeAsideSlot?: React.ReactNode;
  /** 夕の点鈔 */
  eveningSlot?: React.ReactNode;
  /**
   * 出納帳の統計区。式の帯の下・表の上に差す。/cash は渡さない＝1px も変わらない。
   * slot にしているのは morningSlot 等と同じ理由 — 統計区の内部状態（展開・絞込み）を
   * 自分の組件に残したまま置き場所だけここへ渡すため。
   */
  statsSlot?: React.ReactNode;
  /**
   * 統計区からの連動絞込み。制御は親（統計区の state）が持つ — `LedgerTab` は
   * 「表示された facet で表を絞る」「絞込みチップの × で {@link onClearFacet} を呼ぶ」
   * だけをする。/cash は渡さない（統計区が無いので facet も無い）。
   */
  facet?: LedgerFacet | null;
  onClearFacet?: () => void;
  /**
   * 補助統計の折畳みを出すか。既定 true（/cash 従来どおり）。/ledger は false —
   * 理由は {@link SummaryCards} の showInlineDetails と同じ（呼び名の重複回避）。
   */
  showInlineDetails?: boolean;
  /**
   * 補充・点鈔など旧物理現金フローの書込み CTA を出すか。
   * 既定 true で旧 /cash の再利用先は変わらない。
   */
  showOperationalCashActions?: boolean;
  /**
   * 式の帯の CTA（[＋補充]/点鈔）の遷移先を上書きする。
   *
   * <p>⚠️ 日モードの出納帳では必須（省略可だが実質必須）。既定の handleGo は
   * morningRef/eveningRef の該当セクションへスクロールするが、/ledger は
   * morningSlot/eveningSlot を渡さないため、その section は最初から描画されない
   * （ref は null）。上書きしないと押しても何も起きない死んだボタンになる。</p>
   */
  onGoSection?: (target: 'deposit' | 'settlement') => void;
  /**
   * 行内展開の操作バー（設計 §5-A・裁定9）。渡すと行クリックが `onRowClick` の
   * 代わりにこのバーの開閉になる。/cash は渡さない — 従来通り `onRowClick` で
   * 即モーダルが開く。/ledger だけがこの経路を使う。
   */
  expandedRowId?: number | null;
  onToggleRow?: (entry: CashLedgerEntry) => void;
  /** 操作バーの権限判定・実行後のコールバックをまとめて渡す（role が無ければバー自体を出さない） */
  role?: string | null;
  onRowRemoved?: () => void;
  /**
   * 貼付き帯（ステータス帯と同じ場所、スクロールしても画面最上部に残る）へ差す
   * 日付ナビ。/ledger 専用 — 大王 2026-09-01「明細まで下げると日付が選べない」への回答。
   * /cash は渡さない＝1px も変わらない。範囲モード（statusが null になる）でもこの帯自体は
   * 残るので、日付ナビだけがそこに乗る形になる。
   */
  stickyDateNav?: React.ReactNode;
  /**
   * 貼付き帯（{@link stickyDateNav} と同じ、画面最上部に残る帯）の右端に、いま画面に
   * 出ている行（検索・絞込み後 = {@link sorted}）の合計金額を出すか。既定 false
   * （/cash は渡さない）。/ledger 専用 — 大王の指摘「上下に拉らないと合計が見えない」
   * への回答。⚠️ 最初の実装は表カードの下に別の帯として置いていたが、大王
   * 2026-09-02「合計は下じゃなくて、この上の固定ナビの帯に出してほしい」で
   * 日付ナビと同じ帯へ統合した。
   */
  showStickyTotal?: boolean;
  /**
   * 表を頁の上へ寄せる（/ledger 専用・大王 2026-10-09「一进来就是交易表」）。式の帯
   * （{@link SummaryCards}）と「日中」の見出しを出さず、段間の余白を詰める。
   * 式の帯は `statsSlot` の摘要条が原位展開で持つ — 数字は消さない。/cash は渡さない＝1px も変わらない。
   */
  compactTop?: boolean;
}

/**
 * 出納帳の本体。/cash（一日一枚の運用画面）と /ledger（月次の査帳ページ）の両方から使う。
 * データは props 注入・日常操作（朝/日中/夕）は slot — slot を渡さなければ純粋な閲覧になる。
 * ここを二重実装しないために export している（見た目の契約は cashLedgerColumns.ts が守る）。
 */
export function LedgerTab({
  summary,
  ledger,
  loading,
  stale = false,
  operatorName: _operatorName,
  isRangeMode,
  dateFrom,
  dateTo,
  onRowClick,
  morningSlot,
  daytimeAsideSlot,
  eveningSlot,
  statsSlot,
  facet = null,
  onClearFacet,
  showInlineDetails = true,
  showOperationalCashActions = true,
  onGoSection,
  role,
  onRowRemoved,
  stickyDateNav,
  showStickyTotal = false,
  compactTop = false,
}: LedgerTabProps) {
  const { t } = useI18n();
  const morningRef = useRef<HTMLElement>(null);
  const daytimeRef = useRef<HTMLElement>(null);
  const eveningRef = useRef<HTMLElement>(null);
  // 並びは前回の選択を記憶する（大王の裁定 2026-08-08）。壊れた値は parseLedgerSort が
  // 黙って既定へ落とす。保存は handleSort と「既定に戻す」の中だけ —
  // useEffect で保存すると、resolveLedgerSort が表示用に落とした結果まで保存されて
  // 利用者の選択が黙って消える。
  const [initialSort] = useState(() => {
    try {
      return parseLedgerSort(window.localStorage.getItem(LEDGER_SORT_STORAGE_KEY));
    } catch {
      return LEDGER_DEFAULT_SORT; // プライベートブラウズ等で localStorage 自体が例外を投げる
    }
  });
  const [sortKey, setSortKey] = useState<LedgerSortKey>(initialSort.key);
  // 既定は<b>新しい順</b>（大王の裁定 2026-08-21）。現金累計は確認時刻の昇順に
  // 現金行だけを足したもの（buildLedgerRunningTotals が内部で昇順に固定、並べ替えても
  // 値そのものは変わらない）だが、desc 表示でも「最上行 ＝ 式の帯の『− 現金伝票』」で
  // 締めの検算ができる（isRunningTotalMeaningful 参照。以前は asc 既定で最終行が基準だった）。
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(initialSort.dir);
  const [searchQuery, setSearchQuery] = useState('');
  // 出納帳テーブルの全画面表示。1 日 60〜90 行に対して窓は十数行しか出ない日があるので、
  // 「この一覧だけを大きく見たい」への答え。同じ DOM の class を切り替えるだけにして、
  // 検索・並び順・スクロール位置を全画面の出入りで失わない(portal で作り直すと消える)。
  const [ledgerFullscreen, setLedgerFullscreen] = useState(false);
  // 行内展開の操作バー（設計 §5-A・裁定9）。開閉状態はここが持つ — 呼び出し元は
  // role/onRowRemoved だけを渡す。role が渡されていれば(undefined でなければ)展開経路を使う
  // — /cash は role を渡さないので isRowExpandable は常に false のまま、従来通り即モーダル。
  const [expandedRowId, setExpandedRowId] = useState<number | null>(null);
  const isRowExpandable = role !== undefined;
  // useCallback 必須 —— 毎回新しい関数だと LedgerRow の memo が全行で外れる（1 行開くたび月の 1,800 行を描き直していた）
  const handleToggleRow = useCallback((entry: CashLedgerEntry) => {
    setExpandedRowId((cur) => (cur === entry.id ? null : entry.id));
  }, []);

  // 全画面中は Escape で戻れる(IME 守衛は Modal と同じ)。背面ページは丸ごと覆われて
  // 触れないので、後ろのスクロールも止める。行明細モーダルは同じ z-50 でも DOM が
  // 後ろにあるので、全画面のまま行クリック→明細→閉じる、が普通に回る。
  useEffect(() => {
    if (!ledgerFullscreen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key !== 'Escape') return;
      // 上に明細・確認モーダル(黒遮罩)が開いているときは譲る — Escape は最上層だけを
      // 閉じるのが玉ねぎの皮の順。これが無いと 1 回の Esc で明細と全画面が同時に落ちる(実測)
      if (document.querySelector('div.fixed.inset-0[class*="bg-black"]')) return;
      setLedgerFullscreen(false);
    };
    document.addEventListener('keydown', handler);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handler);
      document.body.style.overflow = prevOverflow;
    };
  }, [ledgerFullscreen]);

  // 現金累計が読める並びか。読めないときは列を淡くして全部「—」にする（裁定 179・判定は純関数側。
  // 時間軸のキーなら向きは問わない — asc/desc どちらでも数値は正しい）
  // 表示時の解決（state は書き換えない）: 単日モードで entryDate が記憶されていても、
  // 画面上は既定（時刻降順=最新が最上段）で並べる。範囲へ戻れば記憶した日付順が戻る。
  const resolvedSort = resolveLedgerSort({ key: sortKey, dir: sortDir }, isRangeMode);
  const isSearching = searchQuery.trim() !== '';
  const runningTotalMeaningful = isRunningTotalMeaningful(
    resolvedSort.key,
    resolvedSort.dir,
    isSearching
  );

  // 未払の集計は**絞り込む前の `ledger`** から取る。検索や並べ替えで隠れている行の
  // 未払まで数えたいので（「今画面に見えている分」ではなく「この期間の事実」）。
  const unpaidSummary = useMemo(() => summarizeLedgerUnpaid(ledger), [ledger]);

  // 連番 + 現金累計マップ（日時昇順で固定割り当て）— hooks はすべて条件returnの前に配置。
  // かつてここは非現金も混ぜて足しており、最終行の累計が理論残高とも
  // 「現金伝票支払」カードとも一致しなかった。合わない数字を毎日眺めることになるので、
  // 累計は現金だけを進め、非現金行は null（画面では「—」）にする（裁定 179・2026-10-30）。
  const seqMap = useMemo(() => buildLedgerRunningTotals(ledger), [ledger]);

  // 担当者別集計
  const operatorStats = useMemo(() => {
    const map = new Map<string, { count: number; total: number }>();
    ledger.forEach((e) => {
      const name = e.operatorName || t('ledgerTab.operatorStats.unknownStaff');
      const stat = map.get(name) || { count: 0, total: 0 };
      stat.count++;
      stat.total += e.amount ?? 0;
      map.set(name, stat);
    });
    const totalAmount = ledger.reduce((s, e) => s + (e.amount ?? 0), 0);
    return { entries: [...map.entries()].sort((a, b) => b[1].total - a[1].total), totalAmount };
  }, [ledger, t]);

  // ⚠️ memo 化必須。1500 行月次表示で、検索の1文字打つたび・全画面の出入りのたびに
  // filter + sort をやり直していた（依存していない再描画でも走る）。
  // 副作用として dateGroups の memo も初めて命中するようになる — あちらは
  // sorted に依存しており、sorted が毎回新しい参照だと絶対にヒットしなかった。
  const filtered = useMemo(() => filterLedger(ledger, searchQuery), [ledger, searchQuery]);
  // 統計区からの連動絞込み。検索文字列とは独立した層 — 絞ってから検索する、の両方が効く。
  const faceted = useMemo(() => applyLedgerFacet(filtered, facet), [filtered, facet]);
  const sorted = useMemo(
    () => sortLedger(faceted, resolvedSort.key, resolvedSort.dir),
    [faceted, resolvedSort.key, resolvedSort.dir]
  );

  /* 🔴 1 回の取引（続き伝票・拆单）と印紙代（大王 2026-10-12「csv要能实际反应出今天到底收了多少的200日元的印花税」）。
     判定は後端（日結と同じ CashSpentService）。取れなかった日は CSV の取引 5 列を空欄にし、画面でそう言う */
  const [bundles, setBundles] = useState<ReadonlyMap<number, LedgerBundle>>(() => new Map());
  const [bundlesFailed, setBundlesFailed] = useState(false);
  /* 取るのは「期間を替えたとき」と「同じ期間の帳簿を取り直したとき（取消・記入の後）」だけ。
     以前は依存に ledger を入れていたので、期間を替えるたびに 2 回取っていた（替えた瞬間＋その期間の帳簿が届いた瞬間・
     2026-10-30 本番実測: 月の 1 回 290ms が 2 回）。期間を替えた直後に届く帳簿は、その期間の分なので取り直さない */
  const bundleSeq = useRef(0);
  const bundlesAwaitLedger = useRef(false);
  const prevLedgerForBundles = useRef(ledger);
  const fetchBundles = useCallback((from: string, to: string | undefined) => {
    const seq = ++bundleSeq.current;
    Promise.resolve().then(() => cashApi.getLedgerBundles(from, to && to !== from ? to : undefined))
      .then((r) => { if (seq === bundleSeq.current) { setBundles(new Map((r.data ?? []).map((b) => [b.ledgerId, b]))); setBundlesFailed(false); } })
      .catch(() => { if (seq === bundleSeq.current) setBundlesFailed(true); });
  }, []);
  useEffect(() => {
    bundlesAwaitLedger.current = true;
    fetchBundles(dateFrom, dateTo);
    return () => { bundleSeq.current++; }; // 前の期間の応答を捨てる（外れた後に届いても反映しない）
  }, [dateFrom, dateTo, fetchBundles]);
  useEffect(() => {
    if (prevLedgerForBundles.current === ledger) return; // 初回（上の effect が取っている）
    prevLedgerForBundles.current = ledger;
    if (bundlesAwaitLedger.current) { bundlesAwaitLedger.current = false; return; }
    fetchBundles(dateFrom, dateTo);
    // 期間は依存に入れない —— 期間の変化は上の effect が受け持つ（入れるとまた 2 回取る）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ledger]);
  const daySummary = useMemo(() => ledgerDaySummary(sorted, bundles), [sorted, bundles]);

  // 貼付き合計（/ledger 専用）。sorted = いま画面に出ている行そのもの（検索・絞込み後）。
  // 未払集計（上の unpaidSummary）と違い、こちらは意図的に「見えている分」を合計する —
  // 「このN件を検索して一致した分がいくらか」を知りたい場面なので、絞込みに追随させる。
  const sortedTotal = useMemo(() => sorted.reduce((s, e) => s + (e.amount ?? 0), 0), [sorted]);

  /**
   * 貼付き合計バッジの中身（/ledger 専用）。大王 2026-09-02「合計は下じゃなくて、
   * この上の固定ナビの帯に出してほしい」への回答として、通常表示の貼付き帯へ移した。
   *
   * <p>⚠️ さらに 2026-09-02「全画面にした時にこの2つ（日付ナビ・合計）が消える」。
   * 全画面表示は表カードそのものが `fixed inset-0 z-50` になり、通常表示の貼付き帯
   * （z-20）の<b>真上を覆ってしまう</b>ので、そちらは見えなくなる。だから同じ中身を
   * 全画面用のヘッダ行（{@link ledgerFullscreen} の shrink-0 行、あちらは元から
   * 全画面中も見え続ける）にも出す — 変数に切り出して二重実装を避ける。</p>
   */
  const totalBadge =
    showStickyTotal && ledger.length > 0 ? (
      <span className="system-number flex items-baseline gap-2 text-sm font-bold text-content tabular-nums">
        <span className="system-caption text-xs font-normal text-content-secondary">
          {searchQuery || facet
            ? t('ledgerTab.countFiltered', { shown: faceted.length, total: ledger.length })
            : t('ledgerTab.countRecorded', { count: summary?.ledgerCount ?? ledger.length })}
        </span>
        {t('ledgerTab.stickyTotal.amount', { amount: fmtYen(sortedTotal) })}
      </span>
    ) : null;

  // 日付別グルーピング（範囲モード時）。見出しの合計は現金と非現金を分けて出す —
  // 混ぜた合計は、その日のどの残高とも一致しない数字になる。
  const dateGroups = useMemo(() => {
    if (!isRangeMode) return null;
    const map = new Map<string, typeof sorted>();
    sorted.forEach((e) => {
      const date = e.entryDate || '';
      if (!map.has(date)) map.set(date, []);
      map.get(date)!.push(e);
    });
    // グループの並びは時間軸のキー（entryDate/confirmedAt）のときだけ dir に従う。
    // それ以外のキーで並べ替えるとグループが「初出順」になり日付が飛ぶ癖があるので、
    // その場合は常に日付昇順に固定する（大王の裁定 2026-08-21・既定desc化に合わせて改定。
    // confirmedAt が既定キーなので、これが無いと「グループ内は新しい順、グループ同士は
    // 古い順」という非対称になる）。
    const groupDir = isLedgerTimeAxisKey(resolvedSort.key) ? resolvedSort.dir : 'asc';
    return [...map.entries()]
      .sort(([a], [b]) => (groupDir === 'asc' ? a.localeCompare(b) : b.localeCompare(a)))
      .map(
        ([date, entries]) =>
          [date, { entries, count: entries.length, ...splitLedgerByCash(entries) }] as const
      );
  }, [sorted, isRangeMode, resolvedSort.key, resolvedSort.dir]);

  // 月表示は頭の 120 行を先に描き、残りは 1 フレームずつ下へ足す（useProgressiveCount の注記）
  const renderCount = useProgressiveCount(sorted.length, sorted);
  const visibleDateGroups = useMemo(() => {
    if (!dateGroups) return null;
    let left = renderCount;
    const out: NonNullable<typeof dateGroups>[number][] = [];
    for (const g of dateGroups) {
      if (left <= 0) break;
      // 日の見出しの件数・合計はその日の全行のまま（g[1].count 等）。描く行だけを切る
      out.push(g[1].entries.length <= left ? g : ([g[0], { ...g[1], entries: g[1].entries.slice(0, left) }] as const));
      left -= g[1].entries.length;
    }
    return out;
  }, [dateGroups, renderCount]);

  /**
   * CSV 保存。**画面に出ている行をそのまま**出す（検索・並べ替え後の `sorted`）。
   * 目で見たものとファイルの中身が違うと、どちらを信じるか分からなくなる。
   *
   * 差引残高は画面と同じ `seqMap` から引く — CSV 側で数え直すと口径が割れる。
   */
  const handleExportCsv = useCallback(() => {
    const csv = ledgerToCsv(sorted, (e) => seqMap.get(e.id)?.running, bundles);
    if (bundlesFailed) toast.warning(t('ledgerTab.bundlesUnavailable'));
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = ledgerCsvFileName(dateFrom, dateTo);
    a.click();
    URL.revokeObjectURL(url);
  }, [sorted, seqMap, dateFrom, dateTo, bundles, bundlesFailed, t]);

  /** 当日（期間）の締めの小さな CSV。明細の CSV の末尾には足さない（大王 10-12 問答卡「页上显示＋另存一个小 CSV」） */
  const handleExportSummaryCsv = useCallback(() => {
    const blob = new Blob([ledgerDaySummaryToCsv(daySummary, dateFrom, dateTo)], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = ledgerCsvFileName(dateFrom, dateTo).replace('出納帳_', '出納帳合計_');
    a.click();
    URL.revokeObjectURL(url);
  }, [daySummary, dateFrom, dateTo]);

  if (stale && stickyDateNav) {
    return (
      <div className="space-y-4">
        <div className="sticky top-0 z-20 -mx-4 px-4 py-2 bg-surface-content/95 backdrop-blur supports-[backdrop-filter]:bg-surface-content/80 md:-mx-6 md:px-6">
          <div className="flex flex-wrap items-center gap-2">{stickyDateNav}</div>
        </div>
        <LedgerSkeleton />
      </div>
    );
  }
  if ((loading && !summary) || stale) return <LedgerSkeleton />;

  const handleSort = (key: LedgerSortKey) => {
    const next =
      sortKey === key
        ? { key, dir: (sortDir === 'asc' ? 'desc' : 'asc') as 'asc' | 'desc' }
        : { key, dir: (key === 'amount' ? 'desc' : 'asc') as 'asc' | 'desc' };
    setSortKey(next.key);
    setSortDir(next.dir);
    try {
      window.localStorage.setItem(LEDGER_SORT_STORAGE_KEY, serializeLedgerSort(next));
    } catch {
      /* 記憶できない環境では毎回既定で開くだけ — 動作は損なわない */
    }
  };

  /** 「既定に戻す」。表示条件は state で判定する — resolved で判定すると、
   *  単日モードで entryDate が落ちている間にチップが消え、記憶を捨てる手段が無くなる */
  const isNonDefaultSort =
    sortKey !== LEDGER_DEFAULT_SORT.key || sortDir !== LEDGER_DEFAULT_SORT.dir;
  const handleResetSort = () => {
    setSortKey(LEDGER_DEFAULT_SORT.key);
    setSortDir(LEDGER_DEFAULT_SORT.dir);
    try {
      window.localStorage.removeItem(LEDGER_SORT_STORAGE_KEY); // 「記憶していない」状態へ本当に戻す
    } catch {
      /* noop */
    }
  };

  const thClass =
    'px-4 py-2.5 text-xs font-semibold text-content-secondary uppercase tracking-wider cursor-pointer select-none group hover:bg-surface-hover transition-colors';

  // 帯の CTA の遷移。タブが無くなったので、切り替えではなく<b>その段まで運ぶ</b>。
  // 「入金へ」を押して画面が入れ替わると、今どこを見ていたか分からなくなる —
  // 一日一枚では朝も日中も夕も同じ 1 枚の上にあるので、スクロールで繋ぐのが正しい。
  const scrollToSection = (el: HTMLElement | null) => {
    if (!el) return;
    el.scrollIntoView({ behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  };
  const handleGo = (target: 'deposit' | 'settlement') => {
    // /ledger のように morningSlot/eveningSlot を渡さない呼び出し元は、
    // 該当 section がそもそも描画されずスクロール先が無い。onGoSection で上書きさせる。
    if (onGoSection) { onGoSection(target); return; }
    // 補充フォームは日中の右列に1つだけ。朝の「補充を記録」もここへ連れてくる
    if (target === 'deposit') { scrollToSection(daytimeRef.current); return; }
    scrollToSection(eveningRef.current);
  };
  const strip = deriveBalanceStrip(summary, isRangeMode);
  const dayStatus = deriveDayStatus(summary, isRangeMode, strip);
  const nextActions = buildNextActions(summary, strip, dayStatus, t);
  // /cash は朝(morningSlot)・夕(eveningSlot)を必ず渡す。/ledger は渡さないので
  // その2段は最初から描画されない — 段ジャンプに行き先が無いのに浮かせない
  const hasDaySections = Boolean(morningSlot || eveningSlot);

  return (
    <div className={compactTop ? 'space-y-2' : 'space-y-5'}>
      {/*
        固定するのは<b>ステータス帯だけ</b>。
        設計では式の帯も一緒に貼り付ける案だったが、実測で 2 つ合わせて 317px —
        1440×950 の画面の 1/3 が常時埋まり、下の伝票が 5 行しか見えなくなる。
        「次にやること」はどの段にいても要るが、「今いくらか」は一度読めば足りるので、
        式の帯は流す。数字は消していない（＝スクロールで戻れば同じ場所にある）。
      */}
      {/* 背景は surface-content（ページ本体の地色）。
          Tailwind は未定義のクラス名を黙って落とすので、色名を間違えると
          「blur だけ効いて地色が無い」= 下を流れる行が帯の余白から透ける状態になる。

          負マージンの分岐は<b>ページ本体の padding と同じ断点</b>にすること。
          本体は p-4 md:p-6 なのに、ここが lg:-mx-6 だと 768〜1023px の間だけ
          左右 8px ずつ地色が届かず、その隙間から行が透ける（上と同種の見落とし） */}
      <div className="sticky top-0 z-20 -mx-4 px-4 py-2 bg-surface-content/95 backdrop-blur supports-[backdrop-filter]:bg-surface-content/80 md:-mx-6 md:px-6">
        <div className="flex flex-wrap items-center gap-2">
          {/* 締めステータス帯 — 差額 0 で締めた日にも「✓ 締め済み」が出る（従来は何も出なかった） */}
          <DayStatusBar
            status={dayStatus}
            actions={showOperationalCashActions ? nextActions : []}
            onGo={handleGo}
          />
          {/* 日付ナビ（/ledger のみ渡される）。この帯ごと画面最上部に貼り付くので、
              明細まで下げても「今どの日/月を見ているか」と「別の日へ跳ぶ」が消えない。
              範囲モードでは DayStatusBar が null を返す（status.kind==='range'）ので、
              その場合はこれだけが乗る */}
          {stickyDateNav}
          {/* 貼付き合計（{@link totalBadge}）。ml-auto で右端に寄せる（狭い画面では
              flex-wrap で次の行へ落ちる） */}
          {totalBadge && <div className="ml-auto">{totalBadge}</div>}
        </div>
      </div>
      {/* 理論残高の式の帯（KPI 4枚の置き換え）+ 畳んだ補助統計 */}
      {summary && !compactTop && (
        <SummaryCards
          summary={summary}
          ledger={ledger}
          isRangeMode={isRangeMode}
          onGo={handleGo}
          showInlineDetails={showInlineDetails}
          showOperationalCashActions={showOperationalCashActions}
        />
      )}
      {/* 前日未締めの全文は式の帯の繰越ボックス（amberNote）だけが出す。
          かつては同じ100文字がここに赤バナーでもう一度出ていた — 同じ警告を
          2度読ませても対処は1つしか無い */}
      {summary && !isRangeMode && <DifferenceWarning summary={summary} />}

      {/* 出納帳の統計区。/cash は渡さない＝ここは何も描かれない */}
      {statsSlot}

      {/*
        朝 → 日中 → 夕 は<b>1 日の時間の流れ</b>なので、期間表示のときは名乗らせない。
        「今月」を見ているのに「🌅 朝」と出ていると、それが月内のどの朝の話なのか
        言えていない。期間表示では時間の比喩を外し、中身の名前だけにする。
      */}
      {/* ═══ 🌅 朝 ─ 金庫から出した現金 ═══ */}
      {morningSlot && (
        <section ref={morningRef} className="scroll-mt-20">
          <SectionHeading
            title={isRangeMode ? t('ledgerTab.section.refill.title') : t('ledgerTab.mobile.morningLabel')}
            subtitle={isRangeMode ? t('ledgerTab.section.refill.subtitleRange') : t('ledgerTab.section.refill.subtitleDay')}
          />
          {morningSlot}
        </section>
      )}

      {/* ═══ ☀️ 日中 ─ 伝票（機械が作った行）と手で入れた記録 ═══ */}
      <section ref={daytimeRef} className="scroll-mt-20">
        {!compactTop && (
          <SectionHeading
            title={isRangeMode ? t('ledgerTab.section.transactions.title') : t('ledgerTab.section.daytime.title')}
            subtitle={t('ledgerTab.section.daytime.subtitle')}
          />
        )}
        {/*
          縦一本。左右に割らない。

          かつては左＝伝票／右＝人が入れた行（入金＋費用）に割っていた。
          「＋費用を 100 行の伝票の下に埋めない」ためで、当時は正しかった。
          その費用は 2026-08-07 に小口現金ページへ出た（下の註を参照）ので、
          <b>割る理由の側が先に消えていた</b>。残ったのは既定で畳んだ補充フォーム 1 つ。

          そして割ったままの代償が実測で出ていた:
            1440 − サイドバー208 − p-6の48 = 1184px、その 8/12 で左列 783px。
            テーブルは min-w-[960px]。<b>どの画面幅でも 960 > 783 で横スクロール</b>。
            比率を 9/12 に緩めても 883px で届かない = 分割そのものを外すしかない。

          補充はテーブルの<b>上</b>に置く。もとの要求「＋ボタンが伝票の行数で漂わない」は
          「横にある」ことではなく「テーブルより前にある」ことで満たせる。
          伝票が 0 行でも 200 行でも入口の位置は動かない。
          日中の主語は読み（伝票行は印刷フローの「記録確認」で自動記帳され、
          人がこの段で書くのは補充だけ・1 日数回）なので、幅は読み側へ渡す。
        */}
        <div className="space-y-5">

          {/* 人が入れる唯一の記録＝補充。テーブルより前に置いて位置を固定する */}
          {daytimeAsideSlot}

      {/* Ledger Table(全画面時は同じ DOM が fixed で画面全体に広がる) */}
      <div
        data-owns-touch-screen={ledgerFullscreen ? '' : undefined}
        className={`system-field-row ${
          ledgerFullscreen
            ? // !mt-0: 親の space-y-5 の margin-top が fixed でも残り、上に 20px の隙間が開く(実測)。
              // z-50: サイドバー(aside, relative z-50)と同値にして DOM 順で勝つ。数字を上げると
              // 行明細モーダル(z-50, DOM がさらに後ろ)まで沈めてしまうので、50 のまま順序で解く
              'fixed inset-0 z-50 !mt-0 bg-surface-card flex flex-col overflow-hidden'
            : 'bg-surface-card rounded-xl shadow-sm border border-line overflow-hidden'
        }`}
      >
        <div className="px-5 py-3 border-b border-line flex flex-wrap items-center justify-between gap-3 bg-surface-alt shrink-0">
          <h3 className="system-section-title font-semibold text-content text-sm shrink-0">
            {formatLedgerTitle(dateFrom, dateTo)}
          </h3>
          {/* 全画面表示中だけ、日付ナビと貼付き合計をここにも出す。大王 2026-09-02
              「全画面にした時にこの2つが消える」への回答 — 全画面は表カードが
              `fixed inset-0 z-50` になって通常表示の貼付き帯（z-20）を覆ってしまうので、
              全画面中はここ（このヘッダ行自体は全画面中も shrink-0 で見え続ける）が
              唯一の居場所になる。通常表示では出さない（外の貼付き帯と二重になる） */}
          {ledgerFullscreen && stickyDateNav}
          {ledgerFullscreen && totalBadge}
          {/* 並びを変えている間だけ出す。既定の並び（時刻の降順=最新が最上段）へ一発で戻る導線。
              表示条件は state — resolved で判定すると単日モード中にチップが消えて
              記憶を捨てる手段が無くなる */}
          {isNonDefaultSort && (
            <button
              type="button"
              onClick={handleResetSort}
              title={t('ledgerTab.resetSortTooltip')}
              className="system-action shrink-0 inline-flex items-center gap-1 px-3 max-md:min-h-touch text-sm md:px-2 md:py-0.5 md:text-[11px] rounded-full font-medium border border-line text-content-secondary hover:bg-surface-hover transition"
            >
              <span aria-hidden="true">↺</span>
              {t('ledgerTab.resetSort')}
            </button>
          )}
          {/* 未払があるときだけ出す。常時「未払 0件」と書くと、実際に有る日の重さが伝わらない。
              大王の運用では月結・振込も締めまでに全部払い終える前提なので、ここに数字が
              出ている状態そのものが異常の signal になる */}
          {unpaidSummary.count > 0 && (
            <a
              href="/payables"
              target="_blank"
              rel="noopener noreferrer"
              title={t('ledgerTab.unpaidLinkTooltip')}
              className="system-caption shrink-0 inline-flex items-center gap-1.5 px-3 max-md:min-h-touch text-sm md:px-2.5 md:py-1 md:text-xs rounded-lg font-bold accent-amber-bg accent-amber border accent-amber-border hover:brightness-95 transition"
            >
              <span aria-hidden="true">⚠</span>
              {t('ledgerTab.unpaidLink', { count: unpaidSummary.count, amount: fmtYen(unpaidSummary.total) })}
            </a>
          )}
          {/* 統計区からの連動絞込みチップ。facet は親（統計区）の state — ×はそこへ null を返すだけ */}
          {facet && (
            <span className="system-caption shrink-0 inline-flex items-center gap-1.5 px-3 max-md:min-h-touch text-sm md:px-2.5 md:py-1 md:text-xs rounded-lg font-bold accent-blue-bg accent-blue border accent-blue-border">
              {ledgerFacetLabel(facet)}
              <button
                type="button"
                onClick={onClearFacet}
                aria-label={t('ledgerTab.clearFacet')}
                className="system-action hover:brightness-75"
              >
                ✕
              </button>
            </span>
          )}
          {/* Search */}
          <div className="system-field-row flex-1 max-w-xs relative">
            <input
              type="text"
              placeholder={t('ledgerTab.searchPlaceholder')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="system-field w-full border border-line rounded-lg pl-8 pr-8 max-md:min-h-touch text-sm md:py-1.5 md:text-xs bg-surface-input text-content   "
            />
            <svg
              className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-content-tertiary"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth={2}
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z"
              />
            </svg>
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="system-action system-action--inline absolute right-2 top-1/2 -translate-y-1/2 text-content-tertiary hover:text-content text-xs"
              >
                ✕
              </button>
            )}
          </div>
          {/* 裸の「65件」は何の 65 か言っていなかった。出納帳に出るのは記帳済みの伝票だけで、
              まだ記帳していない伝票はここに現れない — その口径を数字の隣で名乗る。 */}
          <span className="system-caption text-xs text-content-secondary shrink-0" title={t('ledgerTab.countLoadedOnly')}>
            {searchQuery || facet
              ? t('ledgerTab.countFiltered', { shown: faceted.length, total: ledger.length })
              : t('ledgerTab.countRecorded', { count: summary?.ledgerCount ?? ledger.length })}
          </span>
          {/* 大王は何年も Excel で査帳してきた。画面で読めるようになっても、
              手元へ持って行って自分のやり方で並べ替える道が要る。
              出すのは**いま画面に出ている行**（検索・並べ替えを掛けた結果）— 目で見たものと
              ファイルの中身が違うと、どちらを信じるか分からなくなる */}
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={sorted.length === 0}
            title={
              sorted.length === 0
                ? t('ledgerTab.csvDisabledTooltip')
                : t('ledgerTab.csvEnabledTooltip', { count: sorted.length })
            }
            className="system-action shrink-0 px-3 max-md:min-h-touch text-sm md:px-2 md:py-1.5 md:text-xs rounded-lg border border-line text-content-secondary hover:bg-surface-hover hover:text-content disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {t('ledgerTab.csvButton')}
          </button>
          {sorted.length > 0 && (
            <span className="system-caption shrink-0 text-xs text-content-secondary" data-testid="ledger-day-summary">
              {bundlesFailed
                ? t('ledgerTab.bundlesUnavailable')
                : t('ledgerTab.daySummary', {
                    transactions: daySummary.transactions, slips: daySummary.slips,
                    stampCount: daySummary.stampCount, stampTotal: daySummary.stampTotal.toLocaleString('ja-JP'),
                    cashActual: daySummary.cashActual.toLocaleString('ja-JP'),
                  })}
            </span>
          )}
          <button
            type="button"
            onClick={handleExportSummaryCsv}
            disabled={sorted.length === 0 || bundlesFailed}
            data-testid="ledger-day-summary-csv"
            className="system-action shrink-0 px-3 max-md:min-h-touch text-sm md:px-2 md:py-1.5 md:text-xs rounded-lg border border-line text-content-secondary hover:bg-surface-hover hover:text-content disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {t('ledgerTab.daySummaryCsv')}
          </button>
          <button
            type="button"
            onClick={() => setLedgerFullscreen((v) => !v)}
            title={ledgerFullscreen ? t('ledgerTab.fullscreenExit') : t('ledgerTab.fullscreenEnter')}
            aria-label={ledgerFullscreen ? t('ledgerTab.fullscreenExitAria') : t('ledgerTab.fullscreenEnterAria')}
            className="system-action shrink-0 max-md:min-w-touch max-md:min-h-touch inline-flex items-center justify-center md:block md:p-1.5 rounded-lg border border-line text-content-secondary hover:bg-surface-hover hover:text-content"
          >
            {ledgerFullscreen ? (
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M9 9V4.5M9 9H4.5M9 9L3.75 3.75M9 15v4.5M9 15H4.5M9 15l-5.25 5.25M15 9h4.5M15 9V4.5M15 9l5.25-5.25M15 15h4.5M15 15v4.5m0-4.5l5.25 5.25"
                />
              </svg>
            ) : (
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15"
                />
              </svg>
            )}
          </button>
        </div>
        {/*
          内側スクロール容器は<b>残す</b>。thead の sticky はこの容器の中で効いているので、
          容器を外してページスクロールに委ねると、上のステータス帯（page sticky）と
          重なって帯の高さを測って top を打つ羽目になる — 固定するのは帯 1 枚だけ、という
          この画面の約束（実測: 2 枚貼ると 317px ＝ 画面の 1/3）が崩れる。

          高さは画面に追随させる。500px 固定だと 1440×950 でも 14 行しか出ず、
          1 日 60〜90 行に対して窓が小さすぎた。低い画面では 360px で床を打つ。
        */}
        <div
          className={`system-data-region ${
            ledgerFullscreen
              ? 'flex-1 overflow-y-auto overflow-x-auto'
              : 'max-h-[max(360px,calc(100vh-320px))] overflow-y-auto overflow-x-auto'
          }`}
        >
          {sorted.length > 0 ? (
            /*
              min-w は<b>下限</b>。列を整理して自然幅は 1440 の日中段（1184px）に収まるので、
              広い画面では効かない。効くのはビューポート 1024px 未満（＝スマホ・タブレット）で、
              そこでは今までどおり横スクロールして 1 行を読ませる。消すと 9 列が潰れる。
            */
            <table className="system-table w-full text-sm min-w-[960px]">
              <thead className="sticky top-0 z-10 bg-surface-alt">
                <tr className="border-b border-line">
                  {/* この列は「この表の行番号」。大王の裁定（2026-08-09）:
                      「今日の実取引が何件かを算账時に一目で知りたい。飛んでも欠けてもいけない」。
                      以前は後端の daySeq（その日の何枚目の伝票か＝開単順・記帳していない伝票も採番）で、
                      印刷済みで未記帳の伝票があると出納帳の番号が 1,2,4 と飛んでいた。

                      ⚠️ これは c0fce5f(8/4)「二画面で同じ番号にする」の部分巻き戻し。
                      同じ番号に見えて別物にならないよう、**名前で区別する** —
                      出納帳は `#`（この表の行番号）、取引履歴は「当日 N 件目」（その日の何枚目の伝票か）。
                      期間表示では日付グループごとに 1 から振り直す（各グループの最後の番号＝その日の記帳件数）。 */}
                  <th
                    className={`px-2 py-2.5 text-center text-[10px] font-semibold text-content-tertiary ${ledgerColWidth('daySeq')}`}
                    title={t('ledgerTab.rowNumberTooltip')}
                  >
                    {ledgerColLabel('daySeq')}
                  </th>
                  {isRangeMode && (
                    <th
                      className={`${thClass} text-left ${ledgerColWidth('entryDate')}`}
                      onClick={() => handleSort('entryDate')}
                      title={t('ledgerTab.dateSortTooltip')}
                    >
                      {ledgerColLabel('entryDate')}
                      <SortArrow active={resolvedSort.key === 'entryDate'} dir={resolvedSort.dir} />
                    </th>
                  )}
                  <th className={`${thClass} text-left ${ledgerColWidth('slipNo')}`} onClick={() => handleSort('slipNo')}>
                    {ledgerColLabel('slipNo')}
                    <SortArrow active={resolvedSort.key === 'slipNo'} dir={resolvedSort.dir} />
                  </th>
                  {/* 幅指定なし＝残りを吸う。摘要（顧客名＋品目＋仕入）と「初回」バッジが同居する。
                      ソートは顧客名で行う — 品目込みの文字列で並べても読む意味が無い */}
                  <th className={`${thClass} text-left`} onClick={() => handleSort('customerName')} title={t('ledgerTab.customerSortTooltip')}>
                    {ledgerColLabel('customerName')}
                    <SortArrow active={resolvedSort.key === 'customerName'} dir={resolvedSort.dir} />
                  </th>
                  <th className={`${thClass} text-left ${ledgerColWidth('plateNo')}`} onClick={() => handleSort('plateNo')}>
                    {ledgerColLabel('plateNo')}
                    <SortArrow active={resolvedSort.key === 'plateNo'} dir={resolvedSort.dir} />
                  </th>
                  {/* 支払方法はその行が「その日の清算に入るか」を決める唯一の列。金額の直前に置く
                      （この隣接は cashLedgerColumns.test.ts が固定している） */}
                  <th className={`${thClass} text-left ${ledgerColWidth('paymentMethod')}`} onClick={() => handleSort('paymentMethod')} title={t('ledgerTab.paymentSortTooltip')}>
                    {ledgerColLabel('paymentMethod')}
                    <SortArrow active={resolvedSort.key === 'paymentMethod'} dir={resolvedSort.dir} />
                  </th>
                  <th className={`${thClass} text-right ${ledgerColWidth('amount')}`} onClick={() => handleSort('amount')}>
                    {ledgerColLabel('amount')}
                    <SortArrow active={resolvedSort.key === 'amount'} dir={resolvedSort.dir} />
                  </th>
                  <th
                    className={`px-3 py-2.5 text-right text-[10px] font-semibold uppercase tracking-wider ${ledgerColWidth('runningTotal')} ${
                      runningTotalMeaningful ? 'text-content-tertiary' : 'text-content-tertiary/40'
                    }`}
                    title={
                      runningTotalMeaningful
                        ? t('ledgerTab.runningTotalTooltip')
                        : t('ledgerTab.runningTotalTooltipInactive')
                    }
                  >
                    {ledgerColLabel('runningTotal')}
                  </th>
                  {/* 直下の担当者別集計が同じ情報を持つので、狭い画面では譲る */}
                  <th className={`${thClass} text-left ${ledgerColWidth('operatorName')} ${ledgerColHideClass('operatorName')}`} onClick={() => handleSort('operatorName')}>
                    {ledgerColLabel('operatorName')}
                    <SortArrow active={resolvedSort.key === 'operatorName'} dir={resolvedSort.dir} />
                  </th>
                  <th className={`${thClass} text-left ${ledgerColWidth('confirmedAt')}`} onClick={() => handleSort('confirmedAt')}>
                    {ledgerColLabel('confirmedAt')}
                    <SortArrow active={resolvedSort.key === 'confirmedAt'} dir={resolvedSort.dir} />
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y t-divide">
                {isRangeMode && visibleDateGroups
                  ? visibleDateGroups.map(([date, group]) => (
                      <Fragment key={date}>
                        <tr className="bg-surface-alt/50">
                          {/* 列数を直書きしない — 列を足し引きしたとき、この行だけ幅が壊れる */}
                          <td colSpan={ledgerColSpan(isRangeMode)} className="px-4 py-1.5">
                            {/* 見出しの数字は<b>その日の差引残高（最終行）と同じ口径</b>で出す。
                                以前はここが「現金 ¥×」（現金だけ）で、行の累計は期間通算だった —
                                同じ画面に 2 つの口径が同居していて、突き合わせようがなかった。
                                内訳（現金いくら／月結・振込いくら）は括弧で添える。 */}
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="system-caption text-xs font-semibold text-content">{date}</span>
                              <span className="system-caption text-[10px] text-content-secondary">
                                {t('ledgerTab.dateGroup.countAndBuy', { count: group.count, amount: fmtYen(group.cashTotal + group.nonCashTotal) })}
                              </span>
                              {group.nonCashCount > 0 && (
                                <span className="system-caption text-[10px] text-content-tertiary">
                                  {t('ledgerTab.dateGroup.breakdown', { cash: fmtYen(group.cashTotal), count: group.nonCashCount, amount: fmtYen(group.nonCashTotal) })}
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                        {group.entries.map((entry, rowIdx) => (
                          <LedgerRow
                            key={entry.id}
                            entry={entry}
                            rowNo={rowIdx + 1}
                            showDate
                            running={seqMap.get(entry.id)?.running}
                            runningMeaningful={runningTotalMeaningful}
                            onRowClick={onRowClick}
                            expandedRowId={isRowExpandable ? (expandedRowId === entry.id ? expandedRowId : null) : undefined}
                            onToggleRow={isRowExpandable ? handleToggleRow : undefined}
                            role={role}
                            onRowRemoved={onRowRemoved}
                          />
                        ))}
                      </Fragment>
                    ))
                  : sorted.slice(0, renderCount).map((entry, rowIdx) => (
                      <LedgerRow
                        key={entry.id}
                        entry={entry}
                        rowNo={rowIdx + 1}
                        showDate={false}
                        running={seqMap.get(entry.id)?.running}
                        runningMeaningful={runningTotalMeaningful}
                        onRowClick={onRowClick}
                        expandedRowId={isRowExpandable ? (expandedRowId === entry.id ? expandedRowId : null) : undefined}
                        onToggleRow={isRowExpandable ? handleToggleRow : undefined}
                        role={role}
                        onRowRemoved={onRowRemoved}
                      />
                    ))}
              </tbody>
            </table>
          ) : (
            <EmptyState
              icon={
                <svg
                  className="w-10 h-10 text-content-tertiary"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={1.5}
                    d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                  />
                </svg>
              }
              message={
                searchQuery
                  ? t('ledgerTab.empty.noSearchMatch')
                  : isRangeMode
                    ? t('ledgerTab.empty.noRangeRecords')
                    : t('ledgerTab.empty.noTodayRecords')
              }
            />
          )}
        </div>
      </div>

      {/* 担当者別集計 — 差額が出た日に「誰に聞くか」を調べるための表なので、
          毎日開いている必要は無い。畳んでおいて、見出しに合計だけ出す。
          （担当者が 1 人しかいない日はこれが全部なので、なおさら開かなくてよい） */}
      {ledger.length > 0 && operatorStats.entries.length > 0 && (
        <details className="bg-surface-card rounded-xl shadow-sm border border-line overflow-hidden group">
          <summary className="px-5 max-md:min-h-touch md:py-2.5 border-b border-line bg-surface-alt flex items-center justify-between gap-3 cursor-pointer list-none">
            <h3 className="system-section-title font-semibold text-content text-sm flex items-center gap-2">
              <span className="system-caption text-content-tertiary text-xs transition-transform group-open:rotate-90">▶</span>
              {t('ledgerTab.operatorStats.title')}
            </h3>
            <span className="system-caption text-xs text-content-secondary">
              {t('ledgerTab.operatorStats.summaryLine', { people: operatorStats.entries.length, count: ledger.length, amount: fmtYen(operatorStats.totalAmount) })}
            </span>
          </summary>
          <div className="system-data-region overflow-x-auto">
            <table className="system-table w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className="px-5 py-2 text-left text-xs font-semibold text-content-secondary">{t('ledgerTab.operatorStats.name')}</th>
                  <th className="px-4 py-2 text-right text-xs font-semibold text-content-secondary">{t('ledgerTab.operatorStats.count')}</th>
                  <th className="px-4 py-2 text-right text-xs font-semibold text-content-secondary">{t('ledgerTab.operatorStats.amount')}</th>
                  <th className="px-4 py-2 text-right text-xs font-semibold text-content-secondary">{t('ledgerTab.operatorStats.share')}</th>
                </tr>
              </thead>
              <tbody className="divide-y t-divide">
                {operatorStats.entries.map(([name, stat]) => (
                  <tr key={name} className="hover:bg-surface-hover">
                    <td className="px-5 py-2 text-content font-medium">{name}</td>
                    <td className="px-4 py-2 text-right text-content-secondary">{stat.count}{t('ledger.kpi.countUnit')}</td>
                    <td className="px-4 py-2 text-right font-semibold text-content">{fmtYen(stat.total)}</td>
                    <td className="px-4 py-2 text-right text-content-secondary">
                      {operatorStats.totalAmount > 0
                        ? `${((stat.total / operatorStats.totalAmount) * 100).toFixed(1)}%`
                        : '-'}
                    </td>
                  </tr>
                ))}
                <tr className="bg-surface-alt font-semibold border-t-2 border-line">
                  <td className="px-5 py-2 text-content">{t('ledgerTab.operatorStats.total')}</td>
                  <td className="px-4 py-2 text-right text-content">{ledger.length}{t('ledger.kpi.countUnit')}</td>
                  <td className="px-4 py-2 text-right text-content">{fmtYen(operatorStats.totalAmount)}</td>
                  <td className="px-4 py-2 text-right text-content">100%</td>
                </tr>
              </tbody>
            </table>
          </div>
        </details>
      )}

      {/* 費用はこのページから撤去した。経費は小口現金（専用の財布）— 「小口現金」ページで
          記録する。手元の現金とは別勘定なので、ここに並べると式に無い数字が毎日目に入る */}

        </div>
      </section>

      {/* ═══ 🌙 夕 ─ 点鈔して締める ═══ */}
      {eveningSlot && (
        <section ref={eveningRef} className="scroll-mt-20">
          <SectionHeading
            title={isRangeMode ? t('ledgerTab.section.count.title') : t('ledgerTab.mobile.eveningLabel')}
            subtitle={isRangeMode ? t('ledgerTab.section.count.subtitleRange') : t('ledgerTab.section.evening.subtitleDay')}
          />
          {/*
            点鈔は「その日の金庫を数える」作業なので、期間表示では成立しない
            （書込ガードで確定ボタンは既に押せない）。それでも空の金種グリッドを
            出しておくと、数え入れてから押せないと気づくことになる。
            <b>入れる場所を出さないほうが親切</b>なので、代わりに戻り方を出す。
          */}
          {isRangeMode ? (
            <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-line px-5 py-4 text-sm text-content-secondary">
              {t('ledgerTab.section.count.rangeNotice')}
              <span className="ml-1">{t('ledgerTab.section.count.pickDayHint')}</span>
            </div>
          ) : (
            eveningSlot
          )}
        </section>
      )}

      {/*
        モバイルの段ジャンプ。375px では 1 日ぶんが 4,100px 近くになり、
        費用を 1 件入れるにも延々とスクロールすることになる。タブを外した以上、
        <b>段へ戻る手段</b>は要る。

        設計案は [＋入金][＋費用][🌙点鈔] の書込ボタン 3 つだったが、
        「入金」が朝と日中の両方にあって指す先が決まらないうえ、
        画面下端の固定ボタンで書込フォームがいきなり開くのは小さい画面ほど誤爆する。
        段へ運ぶだけにして、書込ボタンは各段の中（＝文脈のある場所）に置いたままにする。

        bottom は既存の MobileBottomNav（fixed bottom-0 / 64px・Layout の main の pb と同じ値）の上。
      */}
      {/*
        ⚠️ /ledger のように morningSlot/eveningSlot を渡さない呼び出し元では
        朝・夕の段そのものが描画されない。段が無いのに段ジャンプだけ浮いていると、
        押しても何も起きない死んだボタンになる（実際に /ledger で起きていた）。
        「日中」だけは常設だが、行き先が1つしか無いナビは要らない — 段が2つ以上
        揃っているときだけ出す。
      */}
      {hasDaySections && (
        <nav
          aria-label={t('ledgerTab.mobile.sectionsNav')}
          className="md:hidden fixed inset-x-0 z-40 px-3"
          style={{ bottom: 'calc(64px + env(safe-area-inset-bottom, 0px))' }}
        >
          <div className="system-panel flex gap-1.5 rounded-full border border-line bg-surface-card/95 backdrop-blur shadow-lg p-1">
            {([
              [t('ledgerTab.mobile.morningLabel'), () => scrollToSection(morningRef.current)],
              [t('ledgerTab.mobile.daytimeLabel'), () => scrollToSection(daytimeRef.current)],
              [t('ledgerTab.mobile.eveningLabel'), () => scrollToSection(eveningRef.current)],
            ] as const).map(([label, go]) => (
              <button
                key={label}
                type="button"
                onClick={go}
                className="system-action flex-1 min-h-touch md:min-h-[44px] flex items-center justify-center gap-1.5 rounded-full text-xs font-semibold text-content-secondary hover:bg-surface-hover active:bg-surface-hover transition-colors"
              >
                {label}
              </button>
            ))}
          </div>
        </nav>
      )}
      {/* 固定バーの裏に最後の行が隠れないよう、末尾に逃げ場を作る（バー自体が無ければ不要） */}
      {hasDaySections && <div className="md:hidden h-16" aria-hidden />}
    </div>
  );
}

function SectionHeading({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="flex items-baseline gap-2 mb-2.5 px-0.5">
      <h2 className="text-sm font-bold text-content-heading">{title}</h2>
      <span className="text-xs text-content-tertiary">{subtitle}</span>
      <span className="flex-1 border-b border-line/70 translate-y-[-2px]" />
    </div>
  );
}
