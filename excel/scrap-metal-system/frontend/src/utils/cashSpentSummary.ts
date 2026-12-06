import type { CashSpentRow } from '../types/cashDaily';

/** ③ のカードに載せる「算账の数」（D 草稿 v2・2026-10-20 大王裁定）。明細は下の整頁幅の表が持つ */
export interface CashSpentSummary {
  count: number;
  customers: number;
  /** 伝票合計（出納帳の記入額の和）。v3 の式はこれを引く */
  gross: number;
  stampCount: number;
  stampTotal: number;
  /** 実付額の合計（伝票合計 − 印紙代） */
  net: number;
  byOperator: { name: string; count: number; gross: number }[];
  /** 疑似同一取引の客（客ごとに 1 件）。bundles＝その日の全束数・total＝全束の合計（本伝票を含む）・stampTimes＝印紙を引いた回数 */
  suspects: { customerName: string; bundles: number; total: number; stampTimes: number }[];
}

/**
 * 客の見分け方。サーバは疑似同一取引を (日, 顧客 id) で付けるので、こちらも id を先に見る（同名の別人を 1 人にしない）。
 * id が無い行（旧サーバ・顧客の無い伝票）だけ名前で見分ける。
 */
function customerKey(r: CashSpentRow): string {
  return r.customerId != null ? `id:${r.customerId}` : `name:${r.customerName}`;
}

/** 判定はしない（疑似の印・印紙の額はサーバの値をそのまま数える） */
export function summarizeSpent(rows: readonly CashSpentRow[]): CashSpentSummary {
  const ops = new Map<string, { name: string; count: number; gross: number }>();
  const sus = new Map<string, { customerName: string; bundles: number; total: number; stampTimes: number }>();
  const customers = new Set<string>();
  let gross = 0, stampCount = 0, stampTotal = 0, net = 0;
  for (const r of rows) {
    gross += r.ledgerAmount;
    net += r.amount;
    if (r.stampDeduction > 0) { stampCount += 1; stampTotal += r.stampDeduction; }
    const who = customerKey(r);
    customers.add(who);
    const name = r.operatorName || '—';
    const op = ops.get(name) ?? { name, count: 0, gross: 0 };
    op.count += 1; op.gross += r.ledgerAmount;
    ops.set(name, op);
    if (r.suspectedSameTransaction) {
      const s = sus.get(who) ?? { customerName: r.customerName, bundles: r.suspectedSameTransaction.bundles, total: r.suspectedSameTransaction.total, stampTimes: 0 };
      if (r.stampDeduction > 0) s.stampTimes += 1;
      sus.set(who, s);
    }
  }
  return { count: rows.length, customers: customers.size, gross, stampCount, stampTotal, net, byOperator: [...ops.values()], suspects: [...sus.values()] };
}
