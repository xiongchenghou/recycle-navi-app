/**
 * 買主別ワークベンチの純関数層（誰が・いくら・いつから欠けているか）。
 *
 * UI を持ち込まない — vitest（Node のみ、jsdom 無し）で全関数を回すため。
 * 行型は receivableSchedule の {@link ReceivableRowLike} を構造的に受ける。
 */
import type { CollectionLog, Payment } from '../api/payments';
import {
  daysUntilDue,
  isOpen,
  isOverdue,
  remainingOf,
  type OverdueSeverity,
  type ReceivableRowLike,
} from './receivableSchedule';
import { overdueSeverity } from './receivableSchedule';

/** severity の重さ（買主の並び順に使う。severe が最重） */
export const SEVERITY_RANK: Record<OverdueSeverity, number> = {
  severe: 4,
  alert: 3,
  warn: 2,
  'due-today': 1,
  none: 0,
};

// ========== 買主別集計 ==========

export interface CustomerReceivable<T extends ReceivableRowLike = ReceivableRowLike> {
  customerId: number | null;
  customerName: string;
  /** 期日の古い順（期日不明は最後） */
  shipments: T[];
  total: number;
  count: number;
  earliestDue: string | null;
  worstSeverity: OverdueSeverity;
  /** 最長超過日数。超過なしは 0 */
  maxOverdueDays: number;
}

/**
 * 未収行を買主単位に畳む。
 *
 * <p>グループキーは <b>customerId</b>（customer_name は出荷時点のスナップショット
 * 文字列なので、名前で分けると改名・名寄せで同一買主が複数行に裂ける）。
 * customerId が無い行だけ名前で救済する。</p>
 *
 * <p>並び: 督促の緊急度（worstSeverity）降順 → 同格は残額降順。
 * 首屏の1行目 = いま一番電話すべき相手、を守る。</p>
 */
export function buildCustomerSummary<T extends ReceivableRowLike>(
  rows: T[],
  today = new Date()
): CustomerReceivable<T>[] {
  const open = rows.filter(isOpen);
  const byCustomer = new Map<string, T[]>();
  for (const s of open) {
    const key = s.customerId != null ? `id:${s.customerId}` : `name:${s.customerName ?? ''}`;
    const arr = byCustomer.get(key);
    if (arr) arr.push(s);
    else byCustomer.set(key, [s]);
  }

  const out: CustomerReceivable<T>[] = [];
  for (const ships of byCustomer.values()) {
    const sorted = [...ships].sort((a, b) => {
      if (a.paymentDueDate == null && b.paymentDueDate == null) return 0;
      if (a.paymentDueDate == null) return 1;
      if (b.paymentDueDate == null) return -1;
      return a.paymentDueDate.localeCompare(b.paymentDueDate);
    });

    let worst: OverdueSeverity = 'none';
    let maxOver = 0;
    for (const s of sorted) {
      const sev = overdueSeverity(s, today);
      if (SEVERITY_RANK[sev] > SEVERITY_RANK[worst]) worst = sev;
      const d = daysUntilDue(s, today);
      if (d != null && d < 0) maxOver = Math.max(maxOver, -d);
    }
    const firstWithDue = sorted.find((s) => s.paymentDueDate != null);

    out.push({
      customerId: sorted[0].customerId ?? null,
      customerName: sorted[0].customerName || '（名称なし）',
      shipments: sorted,
      total: sorted.reduce((n, s) => n + remainingOf(s), 0),
      count: sorted.length,
      earliestDue: firstWithDue?.paymentDueDate ?? null,
      worstSeverity: worst,
      maxOverdueDays: maxOver,
    });
  }

  return out.sort(
    (a, b) =>
      SEVERITY_RANK[b.worstSeverity] - SEVERITY_RANK[a.worstSeverity] || b.total - a.total
  );
}

// ========== KPI（4枚のカードは全部この1母数から） ==========

export interface ReceivableKpi {
  openTotal: number;
  openCount: number;
  overdueAmount: number;
  overdueCount: number;
  /** 今月（今日の属する暦月）に期日が来る行の残額。超過済みでも今月期日なら含む */
  monthDueAmount: number;
  monthDueCount: number;
}

export function buildKpi(rows: ReceivableRowLike[], today = new Date()): ReceivableKpi {
  const kpi: ReceivableKpi = {
    openTotal: 0, openCount: 0,
    overdueAmount: 0, overdueCount: 0,
    monthDueAmount: 0, monthDueCount: 0,
  };
  const ym = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  for (const s of rows) {
    if (!isOpen(s)) continue;
    const r = remainingOf(s);
    kpi.openTotal += r;
    kpi.openCount++;
    if (isOverdue(s, today)) {
      kpi.overdueAmount += r;
      kpi.overdueCount++;
    }
    if (s.paymentDueDate?.startsWith(ym)) {
      kpi.monthDueAmount += r;
      kpi.monthDueCount++;
    }
  }
  return kpi;
}

/** 未充当（前受）入金の合計。VOIDED は除く */
export function unallocatedTotal(payments: Payment[]): { amount: number; count: number } {
  let amount = 0;
  let count = 0;
  for (const p of payments) {
    if (p.status === 'VOIDED') continue;
    const u = Number(p.unallocatedAmount ?? 0);
    if (u > 0) {
      amount += u;
      count++;
    }
  }
  return { amount, count };
}

// ========== 入金額チェック（買掛の checkFullPayment の売掛版） ==========

/**
 * 売掛側は「相手が振込手数料を引いて振り込む」のが<b>正常運用</b>なので、
 * 不足は買掛のような確認チェックを課さない（情報として差額＝手数料候補を見せるだけ）。
 * 超過だけは打ち間違いの疑いが濃いので確認を要求する（差額は未充当に残る）。
 */
export type ReceiptAmountCheck =
  | { kind: 'none' }
  | { kind: 'short'; diff: number; needsConfirm: false }
  | { kind: 'over'; diff: number; needsConfirm: true };

export function checkReceiptAmount(
  amount: number,
  customerRemaining: number,
  presetAmount?: number
): ReceiptAmountCheck {
  if (!(amount > 0) || !(customerRemaining > 0)) return { kind: 'none' };
  if (amount === customerRemaining) return { kind: 'none' };
  // 予定の1件ぶんちょうどは通常運用
  if (presetAmount != null && amount === presetAmount) return { kind: 'none' };
  if (amount > customerRemaining) {
    return { kind: 'over', diff: amount - customerRemaining, needsConfirm: true };
  }
  return { kind: 'short', diff: customerRemaining - amount, needsConfirm: false };
}

// ========== 督促（要フォロー判定） ==========

/** 次回対応テキストから日付（yyyy-MM-dd）を拾う。自由記述でも先頭の日付があれば判定に使う */
export function parseNextActionDate(nextAction: string | null | undefined): string | null {
  if (!nextAction) return null;
  const m = nextAction.match(/\d{4}-\d{2}-\d{2}/);
  return m ? m[0] : null;
}

export interface FollowUpState {
  /** 次回対応日。日付が読めなければ null */
  date: string | null;
  /** 次回対応日が今日以前 = 要フォロー */
  due: boolean;
  latest: CollectionLog | null;
}

export function nextFollowUp(
  latest: CollectionLog | null | undefined,
  today = new Date()
): FollowUpState {
  if (!latest) return { date: null, due: false, latest: null };
  const date = parseNextActionDate(latest.nextAction);
  if (!date) return { date: null, due: false, latest };
  const t = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(
    today.getDate()
  ).padStart(2, '0')}`;
  return { date, due: date <= t, latest };
}

// ========== 表示ラベル ==========

/** 入金方法の表示名。未知の値は原文のまま（勝手に「その他」へ丸めない） */
export const RECEIVABLE_METHOD_LABELS: Record<string, string> = {
  BANK_TRANSFER: '振込',
  CASH: '現金',
  CHECK: '小切手',
  OFFSET: '相殺',
};

export function receivableMethodLabel(method: string | null | undefined): string {
  if (!method) return '—';
  return RECEIVABLE_METHOD_LABELS[method] ?? method;
}

/** 督促方法（collection_logs.method）の表示名 */
export const COLLECTION_METHOD_LABELS: Record<string, string> = {
  PHONE: '電話',
  EMAIL: 'メール',
  VISIT: '訪問',
  LETTER: '書面',
  FAX: 'FAX',
};

export function collectionMethodLabel(method: string | null | undefined): string {
  if (!method) return '—';
  return COLLECTION_METHOD_LABELS[method] ?? method;
}

// ========== CSV ==========

const cell = (v: string | number | null | undefined): string => {
  if (v == null) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** 買主別ビューの CSV（BOM 付き UTF-8 + CRLF。行 = 出荷、買主でまとまる） */
export function customerSummaryToCsv(list: CustomerReceivable[], today = new Date()): string {
  const lines = ['買主,出荷番号,出荷日,入金予定日,税込金額,入金済み,残額,超過日数'];
  for (const c of list) {
    for (const s of c.shipments) {
      const d = daysUntilDue(s, today);
      lines.push(
        [
          cell(c.customerName),
          cell(s.shipmentNo),
          cell((s.shipmentDate ?? '').slice(0, 10)),
          cell(s.paymentDueDate ?? '期日未設定'),
          cell(Number(s.totalInclTax ?? 0)),
          cell(Number(s.paidAmount ?? 0)),
          cell(remainingOf(s)),
          cell(d != null && d < 0 ? -d : 0),
        ].join(',')
      );
    }
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}

/** 入金履歴の CSV。買主名は後端の customerName を優先し、無ければ解決関数で兜底 */
export function paymentsToCsv(
  payments: Payment[],
  nameOf: (customerId: number) => string
): string {
  const lines = ['入金日,買主,金額,消込済み,未充当,方法,担当,状態,備考'];
  for (const p of payments) {
    lines.push(
      [
        cell(p.paymentDate),
        cell(p.customerName || nameOf(p.customerId)),
        cell(Number(p.amount ?? 0)),
        cell(Number(p.allocatedTotal ?? 0)),
        cell(Number(p.unallocatedAmount ?? 0)),
        cell(receivableMethodLabel(p.paymentMethod)),
        cell(p.operatorName ?? ''),
        cell(p.status === 'VOIDED' ? '取消済' : ''),
        cell(p.notes ?? ''),
      ].join(',')
    );
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}

// ========== 期間フィルタ（入金履歴） ==========

export type HistoryPeriod = 'thisMonth' | 'lastMonth' | 'all' | 'custom';

/** 入金履歴の期間フィルタ。from/to は yyyy-MM-dd（含む）。日付欠損行は落とさない */
export function filterPaymentsByRange(
  payments: Payment[],
  from: string | null,
  to: string | null
): Payment[] {
  if (!from && !to) return payments;
  return payments.filter((p) => {
    const d = (p.paymentDate ?? '').slice(0, 10);
    if (!d) return true;
    if (from && d < from) return false;
    if (to && d > to) return false;
    return true;
  });
}

/** プリセット期間 → from/to。custom はそのまま */
export function periodRange(
  period: HistoryPeriod,
  today = new Date()
): { from: string | null; to: string | null } {
  const y = today.getFullYear();
  const m = today.getMonth();
  const iso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (period === 'thisMonth') {
    return { from: iso(new Date(y, m, 1)), to: iso(new Date(y, m + 1, 0)) };
  }
  if (period === 'lastMonth') {
    return { from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0)) };
  }
  return { from: null, to: null };
}
