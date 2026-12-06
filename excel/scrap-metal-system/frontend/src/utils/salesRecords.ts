import type { PriceTaxMode } from '../types';
import { priceTaxMode } from './salePriceTax';
import type { SalesRecordRow } from '../api/salesRecords';
import { buildHistoryUrl } from './historyLinks';

/** 会計年度は9月起算（Excel の売鉄記録が毎年8月末で締めていたのに合わせる） */
export const FISCAL_START_MONTH = 9;

export function fiscalYearOf(d: Date): number {
  return d.getMonth() + 1 >= FISCAL_START_MONTH ? d.getFullYear() : d.getFullYear() - 1;
}

/** 「FY2026（2026年9月〜2027年8月）」のような表示 */
export function fiscalYearLabel(fy: number): string {
  return `${fy}年9月 〜 ${fy + 1}年8月`;
}

/** 年度内 index(0-11) → 実際の年月 */
export function fiscalMonthOf(fy: number, index: number): { year: number; month: number } {
  const m0 = FISCAL_START_MONTH - 1 + index;
  return { year: fy + Math.floor(m0 / 12), month: (m0 % 12) + 1 };
}

/**
 * 税率の表示。null は V25 以前の内税伝票を意味する。
 * <b>÷1.1 の逆算はしない</b> — 記録済みの金額が唯一の真実で、率から作り直すと
 * 過去の伝票の金額が動く。
 */
export function taxRateLabel(taxRate: number | null): string {
  return taxRate == null ? '10%（内税・旧）' : `${Number(taxRate)}%`;
}

/** その行の単価が税込か（旧内税伝票の明細単価は税込で入っている） */
export function isInclusiveUnitPrice(taxRate: number | null, mode?: PriceTaxMode | null): boolean {
  return taxRate == null || priceTaxMode(mode) === 'INCL';
}

/**
 * 税込単価。外税伝票のときだけ算出できる。
 * 旧内税伝票（taxRate=null）は単価がすでに税込なので、そのまま返す。
 */
export function unitPriceInclTax(unitPrice: number | null, taxRate: number | null, mode?: PriceTaxMode | null): number | null {
  if (unitPrice == null) return null;
  if (isInclusiveUnitPrice(taxRate, mode)) return unitPrice;            // すでに税込
  return unitPrice * (1 + Number(taxRate) / 100);
}

/**
 * 税抜単価。旧内税伝票では<b>算出しない</b>（null を返す）。
 * ここで ÷1.1 すると、Excel 時代に記録された金額と食い違う数字を作ってしまう。
 */
export function unitPriceExclTax(unitPrice: number | null, taxRate: number | null, mode?: PriceTaxMode | null): number | null {
  if (unitPrice == null) return null;
  return taxRate == null ? null : priceTaxMode(mode) === 'INCL' ? unitPrice / (1 + Number(taxRate) / 100) : unitPrice;
}

/** 重量 = 総重量 − 空車重量（Excel の E列と同じ式） */
export function grossMinusEmpty(gross: number | null, empty: number | null): number | null {
  if (gross == null) return null;
  return Number(gross) - Number(empty ?? 0);
}

// ================================================================
// CSV 出力（Excel の売鉄記録シートの既存11列 + 記録時単位）
// ================================================================

/**
 * Excel「売鉄記録」の既存列。大王の目と既存加工を守るため位置は動かさず、
 * 混合単位を誤認しないための「単位」だけを末尾へ追加する。
 *
 * <b>ここは全角統一の対象外</b> — 画面に出す日本語ではなく、Excel の見出しと
 * 逐字一致させる対外の取り決めだから。半角括弧のまま固定する
 * （`salesRecords.test.ts` が「逐字一致」を断言している）。
 */
export const SALES_CSV_HEADER = [
  '日付', '品名', '空車重量', '総重量', '重量', 'ダスト引き', '正味重量',
  '単価(税抜き)', '単価(税込み)', '金額計', '買主', '単位',
] as const;

function csvCell(v: string | number | null | undefined): string {
  if (v == null) return '';
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function ymd(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  // Excel と同じく 0 埋めしない（2026年6月1日 のような表記に近い数値形式）
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

function numCell(v: number | null | undefined, digits = 1): string {
  if (v == null) return '';
  return Number(v).toFixed(digits);
}

/**
 * 明細行を Excel と同じ既存列 + 末尾の記録時単位で CSV 化する。
 *
 * <p>税理士へ出す売上記録CSV（{@code TaxReportCsvGenerator}）とは<b>別物</b>。
 * あちらは出荷ベースでバイト単位に固定されていて触ってはいけない。
 * こちらは伝票ベースの照合用なので、ファイル名でも区別する。</p>
 */
export function salesRowsToCsv(rows: SalesRecordRow[]): string {
  const lines = [SALES_CSV_HEADER.join(',')];
  for (const r of rows) {
    lines.push([
      csvCell(ymd(r.transactionDate)),
      csvCell(r.productName),
      csvCell(numCell(r.emptyWeight)),
      csvCell(numCell(r.grossWeight)),
      csvCell(numCell(grossMinusEmpty(r.grossWeight, r.emptyWeight))),
      csvCell(numCell(r.dustDeduction)),
      csvCell(numCell(r.netWeight)),
      csvCell(numCell(unitPriceExclTax(r.unitPrice, r.taxRate, r.priceTaxMode), 2)),
      csvCell(numCell(unitPriceInclTax(r.unitPrice, r.taxRate, r.priceTaxMode), 2)),
      csvCell(numCell(r.amount, 0)),
      csvCell(r.customerName),
      // 既存11列の位置を変えず末尾に追加する。空欄だと kg と誤認されるため明示する。
      csvCell(r.recordedUnit?.trim() || 'kg'),
    ].join(','));
  }
  // BOM 付き UTF-8 + CRLF（Excel で文字化けせずに開ける）
  return '﻿' + lines.join('\r\n') + '\r\n';
}

export function salesCsvFileName(fy: number, month?: number | null): string {
  return month ? `売鉄記録_${fy}年${month}月.csv` : `売鉄記録_FY${fy}.csv`;
}

/**
 * 売鉄記録から取引履歴の当該伝票へ飛ぶリンク。
 * ⚠️ TransactionHistory が実際に読むクエリは `q` だけ（`slipNo` は誰も読まない —
 * 2026-09-01 の全流程実測で「リンクが今日の一覧に落ちる」断線として発覚）。
 * `q` 経由なら履歴側が自動で全期間に切り替えて伝票番号で検索する。
 */
export function salesSlipHref(slipNo: number): string {
  return buildHistoryUrl({ slipNo });
}
