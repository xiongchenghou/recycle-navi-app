/**
 * 出納帳に居てはいけない/居るのが怪しい行の判断（2026-08-22）。
 *
 * <p><b>なぜこの窓が要るのか。</b> 出納帳の一覧・理論残高・統計区は仕入だけを見るように
 * なった。おかげで金額はその瞬間から正しくなるが、行そのものは `cash_ledger_entries` に
 * 残り、`uk_ledger_slip` も在庫入庫も買掛金も抱えたままになる。
 * <b>数えずに隠すのは元のバグより悪い</b>ので、外した行はここで人へ返す。</p>
 *
 * <p>判断を JSX に書かない（並行窓口の作法 ⑦）。画面は並べるだけ。</p>
 */

import type { LedgerMisfiledRow } from '../types';
import type { TranslateParams, TranslationKey } from '../i18n';

/** 画面から渡す訳し手（util は文案を持たない — 大王の裁定 2026-09-17「中英日页面要一定分开」） */
type LedgerTranslate = (key: TranslationKey, params?: TranslateParams) => string;
import { formatYen } from './money';

export interface MisfiledSummary {
  count: number;
  totalAmount: number;
  /** 伝票が既に売り = この行はそもそも存在してはいけない */
  saleCount: number;
  /** 相手は売り先だが伝票は仕入 = 人が見て決める */
  suspectCount: number;
}

export function summarizeMisfiled(rows: readonly LedgerMisfiledRow[]): MisfiledSummary {
  let totalAmount = 0;
  let saleCount = 0;
  for (const r of rows) {
    totalAmount += r.amount ?? 0;
    if (r.reason === 'SALE_IN_LEDGER') saleCount += 1;
  }
  return {
    count: rows.length,
    totalAmount,
    saleCount,
    suspectCount: rows.length - saleCount,
  };
}

export interface MisfiledFace {
  /** 行に出す短い理由（i18n のキー。画面が t() を通す） */
  label: TranslationKey;
  /** 'error' = 明らかに間違い / 'warn' = 人が見て決める */
  tone: 'error' | 'warn';
}

/**
 * 2 つの理由は<b>直し方が違う</b>ので、画面でも別の顔にする。
 * 混ぜると「確実に間違っている行」と「たぶん間違っている行」が同じ重さに見え、
 * 後者を機械的に押してしまう（V19 が警告している「立て過ぎ」方向の事故）。
 */
export function misfiledFace(row: Pick<LedgerMisfiledRow, 'reason'>): MisfiledFace {
  return row.reason === 'SALE_IN_LEDGER'
    ? { label: 'ledgerFix.face.saleSlip' as const, tone: 'error' as const }
    : { label: 'ledgerFix.face.partnerIsBuyer' as const, tone: 'warn' as const };
}

/** 出納帳から外して売りにできるのは ADMIN だけ。支払方法の制約は後端と同じ理由で前端でも見る */
export function canRepairMisfiled(
  row: Pick<LedgerMisfiledRow, 'paymentMethod'>,
  role: string | null | undefined
): boolean {
  if (role !== 'ADMIN') return false;
  // 月結・振込は後端 correctSlipType が断る（売伝票に後払いは無く、ここで支払方法を
  // 書き換えると「後払いの約束」が黙って消える）。押せるのに必ず 409 になるボタンは出さない。
  return row.paymentMethod === null || row.paymentMethod === 'CASH';
}

/** 押せない理由。ボタンを黙って消すと「なぜ自分だけ出ないのか」が分からない */
export function misfiledBlockedReason(
  row: Pick<LedgerMisfiledRow, 'paymentMethod'>,
  role: string | null | undefined
): TranslationKey | null {
  // ⚠️ 文案ではなく **i18n のキー**を返す。画面が t() を通す。
  // 2026-09-17 まで日本語の文そのものを返しており、中文・English の画面でも
  // そのまま tooltip に出ていた（大王の裁定「中英日页面要一定分开」）。
  if (role !== 'ADMIN') return 'ledger.fix.blocked.adminOnly';
  if (row.paymentMethod === 'MONTHLY' || row.paymentMethod === 'TRANSFER') {
    return 'ledger.fix.blocked.paymentFirst';
  }
  return null;
}

/**
 * 確認ダイアログの本文。<b>取り消せない操作</b>なので、何が動くかを全部書く。
 *
 * <p>最後の 2 行が一番間違えられやすい:</p>
 * <ul>
 *   <li>金額は 1 円も変わらない（区分訂正は「仕入に数えるかどうか」だけを動かす）</li>
 *   <li>売鉄記録の数字も動かない —— 売鉄記録の述語は判定境界
 *       （`app.sales-record.judgment-epoch` = 2026-09-01）より前の伝票を
 *       「相手が売り先なら売り」と数えるので、<b>これらは既に売上として計上されている</b>。
 *       つまり今は同じ金額が<b>売上にも仕入にも立っている</b>状態で、この訂正は
 *       その二重計上を解消する。ここを書かないと「押したのに何も変わらない」と見える。</li>
 * </ul>
 */
export function describeMisfiledRepair(row: LedgerMisfiledRow, t: LedgerTranslate): string {
  const who = row.customerName || t('ledgerFix.unknownPartner');
  const yen = formatYen(row.amount);
  const lines = [
    t('ledgerFix.misfiled.head', { slipNo: row.slipNo, date: row.entryDate, who, amount: yen }),
    '',
    t('ledgerFix.misfiled.removeFromLedger', { date: row.entryDate, amount: yen }),
    t('ledgerFix.misfiled.undoInbound'),
    t('ledgerFix.misfiled.undoPayable'),
    t('ledgerFix.misfiled.toSale'),
    t('ledgerFix.misfiled.toReceivable'),
  ];
  if (row.customerSalesPartner) {
    lines.push(t('ledgerFix.misfiled.salesRecordAligned'));
  }
  lines.push('', t('ledgerFix.irreversible'));
  return lines.join('\n');
}
