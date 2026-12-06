/**
 * 売掛金の純関数層（回収予定表・状態判定）。
 *
 * 行型は構造的に受ける（{@link ReceivableRowLike}）— 旧 `/shipments/search` の
 * UnpaidShipment と新 `/payments/receivable-shipments` の ReceivableShipmentRow の
 * 両方が通る。ここに UI を持ち込まない（テストが Node だけで回る前提を守る）。
 */

/** 一覧の1行に最低限要る形 */
export interface ReceivableRowLike {
  shipmentNo: string;
  shipmentDate: string | null;
  customerId: number | null;
  customerName: string | null;
  totalInclTax: number;
  paidAmount: number | null;
  /** 後端が計算済みの残額（新 API の行のみ。無ければ前端で計算する） */
  remaining?: number | null;
  paymentDueDate: string | null;
}

/** 未収の残額。後端計算値を優先し、無ければ 税込合計 − 消込済み */
export function remainingOf(s: ReceivableRowLike): number {
  if (s.remaining != null) return Number(s.remaining);
  return Number(s.totalInclTax ?? 0) - Number(s.paidAmount ?? 0);
}

/** まだ回収が残っているか（残額 0 以下は一覧に出さない） */
export function isOpen(s: ReceivableRowLike): boolean {
  return remainingOf(s) > 0;
}

/** 期日超過か。期日が無い行は「判定できない」ので超過扱いにしない */
export function isOverdue(s: ReceivableRowLike, today = new Date()): boolean {
  if (!s.paymentDueDate) return false;
  const due = new Date(s.paymentDueDate);
  if (Number.isNaN(due.getTime())) return false;
  return due < startOfDay(today);
}

/** 期日までの日数。マイナス = 超過日数。期日不明は null */
export function daysUntilDue(s: ReceivableRowLike, today = new Date()): number | null {
  if (!s.paymentDueDate) return null;
  const due = new Date(s.paymentDueDate);
  if (Number.isNaN(due.getTime())) return null;
  const ms = startOfDay(due).getTime() - startOfDay(today).getTime();
  return Math.round(ms / 86400000);
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** 督促の強さ。超過日数で段階を付ける（画面の色分けに使う） */
export type OverdueSeverity = 'none' | 'due-today' | 'warn' | 'alert' | 'severe';

/** 後端 reminder_notified_severity と同じ段階名。UPCOMING は通知だけが使う。 */
export type ReceivableReminderStage = 'UPCOMING' | 'DUE_TODAY' | 'WARN' | 'ALERT' | 'SEVERE';

export function reminderStage(
  s: ReceivableRowLike,
  today = new Date(),
  daysBefore = 3,
): ReceivableReminderStage | null {
  const d = daysUntilDue(s, today);
  if (d == null || d > daysBefore) return null;
  if (d > 0) return 'UPCOMING';
  if (d === 0) return 'DUE_TODAY';
  if (d >= -7) return 'WARN';
  if (d >= -30) return 'ALERT';
  return 'SEVERE';
}

export function overdueSeverity(s: ReceivableRowLike, today = new Date()): OverdueSeverity {
  const stage = reminderStage(s, today);
  if (stage === 'DUE_TODAY') return 'due-today';
  if (stage === 'WARN') return 'warn';
  if (stage === 'ALERT') return 'alert';
  if (stage === 'SEVERE') return 'severe';
  return 'none';
}

export const SEVERITY_LABEL: Record<OverdueSeverity, string> = {
  none: '',
  'due-today': '本日期日',
  warn: '超過',
  alert: '要督促',
  severe: '長期未収',
};

/** 期日 → 買主 の2段グループ（回収予定表）。買掛の支払予定表と同じ作り */
export interface ScheduleGroup<T extends ReceivableRowLike = ReceivableRowLike> {
  dueDate: string | null;
  customers: {
    customerId: number | null;
    customerName: string | null;
    shipments: T[];
    total: number;
  }[];
  total: number;
}

export function buildSchedule<T extends ReceivableRowLike>(rows: T[]): ScheduleGroup<T>[] {
  const open = rows.filter(isOpen);
  const byDue = new Map<string, T[]>();
  for (const s of open) {
    const key = s.paymentDueDate ?? '';
    const arr = byDue.get(key);
    if (arr) arr.push(s);
    else byDue.set(key, [s]);
  }

  const groups: ScheduleGroup<T>[] = [];
  for (const [dueKey, list] of byDue) {
    const byCustomer = new Map<string, T[]>();
    for (const s of list) {
      const ck = String(s.customerId ?? `name:${s.customerName ?? ''}`);
      const arr = byCustomer.get(ck);
      if (arr) arr.push(s);
      else byCustomer.set(ck, [s]);
    }
    const customers = [...byCustomer.values()].map((ships) => ({
      customerId: ships[0].customerId,
      customerName: ships[0].customerName,
      shipments: ships,
      total: ships.reduce((n, x) => n + remainingOf(x), 0),
    })).sort((a, b) => b.total - a.total);   // 残額の大きい順

    groups.push({
      dueDate: dueKey || null,
      customers,
      total: customers.reduce((n, c) => n + c.total, 0),
    });
  }

  // 期日の古い順。期日不明は最後
  return groups.sort((a, b) => {
    if (a.dueDate == null) return 1;
    if (b.dueDate == null) return -1;
    return a.dueDate.localeCompare(b.dueDate);
  });
}

export function scheduleTotal(groups: ScheduleGroup[]): number {
  return groups.reduce((n, g) => n + g.total, 0);
}

/** 回収予定表の CSV（BOM 付き UTF-8 + CRLF） */
export function scheduleToCsv(groups: ScheduleGroup[]): string {
  const cell = (v: string | number | null | undefined) => {
    if (v == null) return '';
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = ['入金予定日,買主,出荷番号,出荷日,税込金額,入金済み,残額'];
  for (const g of groups) {
    for (const c of g.customers) {
      for (const s of c.shipments) {
        lines.push([
          cell(g.dueDate ?? '期日未設定'),
          cell(c.customerName),
          cell(s.shipmentNo),
          cell((s.shipmentDate ?? '').slice(0, 10)),
          cell(Number(s.totalInclTax ?? 0)),
          cell(Number(s.paidAmount ?? 0)),
          cell(remainingOf(s)),
        ].join(','));
      }
    }
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}
