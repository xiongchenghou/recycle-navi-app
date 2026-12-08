/**
 * 「このお客様の最近」（大王 11-19 A 版・秤が読めないとき右の列の空いた所に出す・表示だけ・押せない）。
 * 数え方は後端の履歴集計と同じ: 下書き（SAVED）と状態なしは取引になっていないので出さない、作廃は後端で除いてある。
 * 失敗を「0 件」と言わない（交易履歴 11-04 の教訓）: 読めないときは読めないと書く。
 */
import type { HistorySlip } from './api';

export interface RecentRow { date: string; products: string; weight: string; amount: string; sale: boolean }
export type RecentView =
  | { kind: 'noCustomer'; note: string }
  | { kind: 'loading'; note: string }
  | { kind: 'error'; note: string; rows: RecentRow[] }
  | { kind: 'empty'; note: string }
  | { kind: 'rows'; note: ''; rows: RecentRow[] };

const settled = (s?: string | null) => { const v = s ?? 'SAVED'; return v !== 'SAVED' && v !== 'VOID'; };
const num = (n: number) => Math.round(n).toLocaleString('ja-JP');

export function recentRows(slips: HistorySlip[], max = 5): RecentRow[] {
  return slips.filter((s) => settled(s.status)).slice(0, max).map((s) => {
    const d = s.transactionDate ? new Date(s.transactionDate) : null;
    const names = [...new Set((s.items ?? []).map((i) => (i.productName ?? '').trim()).filter(Boolean))];
    return {
      date: d && !Number.isNaN(d.getTime()) ? `${d.getMonth() + 1}/${d.getDate()}` : '—',
      products: names.length === 0 ? '—' : names.length <= 2 ? names.join('・') : `${names.slice(0, 2).join('・')} ほか${names.length - 2}`,
      weight: s.totalNetWeight == null ? '' : `${num(Number(s.totalNetWeight))}kg`,
      amount: s.totalAmount == null ? '—' : `¥${num(Number(s.totalAmount))}`,
      sale: s.slipType === 'SALE',
    };
  });
}

export function recentView(st: { customerId?: number; loading: boolean; error: boolean; slips: HistorySlip[] | null }): RecentView {
  if (st.customerId == null) return { kind: 'noCustomer', note: '登録済みのお客様を選ぶと、最近の記録が出ます' };
  const rows = st.slips ? recentRows(st.slips) : [];
  if (st.error) return { kind: 'error', note: rows.length ? '最新を読めませんでした（前に読んだ分を表示）' : '最近の記録を読めませんでした（ネット）。記録が無いという意味ではありません', rows };
  if (st.loading && !st.slips) return { kind: 'loading', note: '読み込み中…' };
  if (rows.length === 0) return { kind: 'empty', note: 'このお客様の記録はまだありません' };
  return { kind: 'rows', note: '', rows };
}
