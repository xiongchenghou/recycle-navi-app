/**
 * 仕入記録 — CSV 書き出し。
 *
 * <p>Excel「仕入統計」シートを置き換えた画面なので、<b>Excel へ戻せることが前提</b>。
 * 大王が見開いて自分で加工する人間向けの形式で、単位別数量マトリクス・金額マトリクス・
 * 品目の計・支払方法内訳を「見出し行＋空行」で1本に連ねる
 * （{@link ./cashLedgerStatsCsv} と同じ流儀。各表で列数が違うので機械での再解析は想定しない）。</p>
 *
 * <p>⚠️ <b>後端の `util/CsvUtil.java` は使わない</b> —— あちらは税理士提出CSV専用で
 * BOM + LF + 引用符なし、ゴールデンサンプルがバイト単位で固定されている。
 * 前端の流儀は BOM + CRLF + RFC4180 引用（`cashLedgerCsv.ts` / `cashLedgerStatsCsv.ts`）。</p>
 *
 * <p>⚠️ <b>見出しの文言は `t()` を通さない。</b> 画面が何語でも CSV は常に同じ日本語
 * （`cashLedgerStatsCsv.ts` の `CSV_DELTA_LABELS` と同じ理由 —— 対外の取り決めは
 * 画面の言語設定で変わってはいけない）。</p>
 */

import type { PurchaseMatrixResponse, PurchaseMatrixBreakdownRow } from '../types';
import { validQuantityBreakdown } from './quantityBreakdown';

const cell = (v: string | number | null | undefined): string => {
  if (v == null) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const row = (...cells: (string | number | null | undefined)[]): string => cells.map(cell).join(',');

type QuantityOwner = { quantityBreakdown?: PurchaseMatrixResponse['grand']['quantityBreakdown'] };

function quantityForUnit(value: QuantityOwner | undefined, unit: string): number | '' {
  if (!validQuantityBreakdown(value?.quantityBreakdown)) return '';
  return value.quantityBreakdown.quantities.find(quantity => quantity.unit === unit)?.quantity ?? '';
}

function quantitySummary(value: QuantityOwner | undefined): string {
  if (!validQuantityBreakdown(value?.quantityBreakdown)) return '単位確認不可';
  const parts = value.quantityBreakdown.quantities.map(quantity => `${quantity.quantity} ${quantity.unit}`);
  if (value.quantityBreakdown.missingDetailSlips > 0) parts.push(`明細欠損 ${value.quantityBreakdown.missingDetailSlips}件`);
  return parts.length ? parts.join(' · ') : '0';
}

/** 支払方法の表示名。CSV 用の固定日本語（画面の i18n とは別に持つ） */
const PAYMENT_LABELS: Record<string, string> = {
  CASH: '現金',
  MONTHLY: '月結',
  TRANSFER: '振込',
};

export interface PurchaseMatrixCsvInput {
  /** 見出しに出す期間（例: '2026-08-20 〜 2026-09-02'） */
  periodLabel: string;
  /** 粒度の呼び名（日/週/月/年）。CSV 用の固定日本語を呼び出し側が渡す */
  granularityLabel: string;
  data: PurchaseMatrixResponse;
  breakdown: readonly PurchaseMatrixBreakdownRow[];
}

/**
 * 単位別数量と金額を<b>両方</b>出す。画面は片方ずつしか出せない（升目が読めなくなるため）が、
 * CSV は「持ち帰って自分で加工する」ためのものなので、切替を強いる理由が無い。
 */
export function buildPurchaseMatrixCsv(input: PurchaseMatrixCsvInput): string {
  const { periodLabel, granularityLabel, data, breakdown } = input;
  const products = data.products;
  const lines: string[] = [];

  lines.push(row('仕入記録'));
  lines.push(row('期間', periodLabel));
  lines.push(row('粒度', granularityLabel));
  lines.push('');

  // ── 数量マトリクス ──
  // kg と 本を同じ升目で足さない。記録時単位が確認できる単位ごとに独立した表を出す。
  const units = validQuantityBreakdown(data.grand.quantityBreakdown)
    ? data.grand.quantityBreakdown.quantities.map(quantity => quantity.unit)
    : [];
  if (units.length === 0) {
    lines.push(row('数量'));
    lines.push(row('単位別数量を確認できません'));
    lines.push('');
  } else {
    for (const unit of units) {
      lines.push(row(`数量（${unit}）`));
      lines.push(row('期間', ...products, '合計'));
      for (const r of data.rows) {
        lines.push(row(
          r.bucketLabel,
          ...products.map((p) => quantityForUnit(r.cells[p], unit)),
          quantityForUnit(r, unit)
        ));
      }
      lines.push(row('品目の計', ...products.map((p) =>
        quantityForUnit(data.productTotals.find((t) => t.productName === p), unit)
      ), quantityForUnit(data.grand, unit)));
      lines.push('');
    }
  }
  if (validQuantityBreakdown(data.grand.quantityBreakdown)
      && data.grand.quantityBreakdown.missingDetailSlips > 0) {
    lines.push(row('数量の確認状況', quantitySummary(data.grand)));
    lines.push('');
  }

  // ── 金額マトリクス ──
  lines.push(row('金額（円）'));
  lines.push(row('期間', ...products, '合計'));
  for (const r of data.rows) {
    lines.push(row(
      r.bucketLabel,
      ...products.map((p) => r.cells[p]?.amount ?? ''),
      r.totalAmount
    ));
  }
  lines.push(row('品目の計', ...products.map((p) =>
    data.productTotals.find((t) => t.productName === p)?.totalAmount ?? ''
  ), data.grand.totalAmount));
  lines.push('');

  // ── 件数マトリクス ──
  lines.push(row('件数'));
  lines.push(row('期間', ...products, '合計'));
  for (const r of data.rows) {
    lines.push(row(
      r.bucketLabel,
      ...products.map((p) => r.cells[p]?.count ?? ''),
      r.totalCount
    ));
  }
  lines.push('');

  // ── 品目の計（単価と前期比はここだけ。升目には持たせない＝設計 §B-2 の密度設計）──
  lines.push(row('品目別の合計'));
  lines.push(row('品目', '数量内訳', '金額', '平均単価', '前期比（金額％）'));
  for (const p of products) {
    const total = data.productTotals.find((t) => t.productName === p);
    lines.push(row(
      p,
      quantitySummary(total),
      total?.totalAmount ?? '',
      // null は「単価を出せない」（重量0 / 単位が kg でない）。0 と区別するため空欄
      total?.avgUnitPrice ?? '',
      total?.prevPeriodDeltaPct ?? ''
    ));
  }
  lines.push(row(
    '全体', quantitySummary(data.grand), data.grand.totalAmount, '',
    data.grand.prevPeriodDeltaPct ?? ''
  ));
  lines.push('');

  // ── 支払方法内訳 ──
  if (breakdown.length > 0) {
    lines.push(row('支払方法内訳'));
    lines.push(row('支払方法', '数量内訳', '金額'));
    for (const b of breakdown) {
      lines.push(row(PAYMENT_LABELS[b.paymentMethod] ?? b.paymentMethod, quantitySummary(b), b.totalAmount));
    }
    lines.push('');
  }

  // BOM + CRLF。Excel が UTF-8 と気付かず文字化けするのを防ぐ（cashLedgerCsv.ts と同じ規則）
  return '﻿' + lines.join('\r\n') + '\r\n';
}

export function purchaseMatrixCsvFileName(dateFrom: string, dateTo: string): string {
  return `仕入記録_${dateFrom}_${dateTo}.csv`;
}
