/**
 * まだ出納帳に届いていない・届いたら {@code cashLedgerMisfiled.ts}
 * （`SALES_PARTNER_AS_PURCHASE`）と同じ形の事故になる伝票の判断（2026-08-22）。
 *
 * <p>大王が本番の「印刷済み・日をまたいで未記入」帯で実際に見つけた実例:
 * 北村金属・富山繫・西田金属（V19 で売り先フラグ付き）の伝票が印刷済みのまま
 * 84〜115 日も未記入で残っていた。この伝票は<b>今は</b> PURCHASE のまま見えているが、
 * それは創建後 Excel から一度も再送されていないからそう見えているだけで、
 * もし今後 1 回でも VBA がこの行を再送すれば、客先が売り先フラグ付きのため
 * 自動で SALE へ判定し直される（記帳済みの凍結はここには効かない —— まだ記帳前）。
 * つまり誰かが「確認入帳」を押した瞬間に、また同じ形の事故を作れる状態のまま
 * 転がっている。数えて人へ返す窓の判断をここに置く。</p>
 *
 * <p>既存の {@code cashLedgerMisfiled.ts} とは別ファイル ―― データ形も直し方も違う
 * （出納帳から外す手順が無く、区分訂正だけでよい）ので共有しない。
 * 判断を JSX に書かない（並行窓口の作法 ⑦）。画面は並べるだけ。</p>
 */

import type { LedgerUnconfirmedSalesPartnerRow } from '../types';
import type { TranslateParams, TranslationKey } from '../i18n';
import { formatYen } from './money';

/** 画面から渡す訳し手（util は文案を持たない — 大王の裁定 2026-09-17） */
type LedgerTranslate = (key: TranslationKey, params?: TranslateParams) => string;

export interface UnconfirmedSalesPartnerSummary {
  count: number;
  totalAmount: number;
}

export function summarizeUnconfirmedSalesPartner(
  rows: readonly LedgerUnconfirmedSalesPartnerRow[]
): UnconfirmedSalesPartnerSummary {
  let totalAmount = 0;
  for (const r of rows) totalAmount += r.amount ?? 0;
  return { count: rows.length, totalAmount };
}

/**
 * 区分を訂正できるのは ADMIN だけ。支払方法の制約は後端 correctSlipType と同じ理由で
 * 前端でも見る ―― 押せるのに必ず 409 になるボタンは出さない。
 */
export function canCorrectUnconfirmedSalesPartner(
  row: Pick<LedgerUnconfirmedSalesPartnerRow, 'paymentMethod'>,
  role: string | null | undefined
): boolean {
  if (role !== 'ADMIN') return false;
  return row.paymentMethod === null || row.paymentMethod === 'CASH';
}

/** 押せない理由。ボタンを黙って消すと「なぜ自分だけ出ないのか」が分からない */
export function unconfirmedSalesPartnerBlockedReason(
  row: Pick<LedgerUnconfirmedSalesPartnerRow, 'paymentMethod'>,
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
 * 確認ダイアログの本文。
 *
 * <p>既存の misfiled 用（{@code describeMisfiledRepair}）とは<b>書く内容が違う</b> ――
 * この伝票はまだ出納帳にも在庫にも買掛金にも触れていないので、「外す」「取り消す」の
 * 文言を書くと嘘になる。区分を訂正するだけで、まだ売上には計上しないことを書く。金額は税の口径が内税→外税へ変わるぶん動く（大王の裁定 2026-09-02）。</p>
 */
export function describeUnconfirmedSalesPartnerCorrection(
  row: LedgerUnconfirmedSalesPartnerRow,
  t: LedgerTranslate
): string {
  const who = row.customerName || t('ledgerFix.unknownPartner');
  const yen = formatYen(row.amount);
  const lines = [
    t('ledgerFix.unconfirmed.head', { slipNo: row.slipNo, who, amount: yen }),
    '',
    t('ledgerFix.unconfirmed.recalcTax'),
    t('ledgerFix.unconfirmed.notYetSales'),
    t('ledgerFix.unconfirmed.preventLedgerEntry'),
    '',
    t('ledgerFix.irreversible'),
  ];
  return lines.join('\n');
}
