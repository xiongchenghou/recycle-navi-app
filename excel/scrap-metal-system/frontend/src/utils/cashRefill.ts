/**
 * 開単頁タブバーの「現金補充」クイック入力（大王 2026-10-06・草稿 v24）。
 *
 * <p>現場の頭の中は「1万円札を 1 束、100円玉を 1 本 足した」なので、入力は<b>束／本の数</b>＋端数の枚。
 * 保存は従来どおり<b>枚数</b>（cash_deposits の yen_* 列・{@code POST /cash/deposits} の
 * {@code denominations}）。日次精算頁の「入金」と<b>同じ表・同じ API</b>に入るので、
 * 精算の「繰越＋補充−現金伝票」に自動で乗る。第二の実装を作らない。</p>
 *
 * <p>「本日の累計」は当日の ADDITIONAL 入金を金種ごとに足した表示専用の値。保存は 1 回 1 行
 * （取り消しは行の削除）で、累計を上書きする行は作らない —— 監査と精算頁の一覧が壊れないため。</p>
 */
import type { CancelledReplenishRow } from '../types/cashDaily';
import type { CashDeposit } from '../types';
import {
  DENOMINATIONS, type Denomination, type DenominationKey, type SheetInput, parseSheets,
} from './denominations';

/** 金種ごとの「束／本」と「枚（端数）」の入力。文字列のまま持つ（空欄は 0） */
export type RefillInput = Record<DenominationKey, { bundles: string; loose: string }>;

export function emptyRefillInput(): RefillInput {
  return Object.fromEntries(
    DENOMINATIONS.map((d) => [d.key, { bundles: '', loose: '' }]),
  ) as RefillInput;
}

/** 1 金種の枚数（束×束の枚数＋端数）。負数・ゴミは 0 */
export function refillSheetsOf(d: Denomination, input: RefillInput): number {
  const cell = input[d.key];
  return parseSheets(cell?.bundles) * d.bundleSize + parseSheets(cell?.loose);
}

/** 束／本と枚の入力を、既存の枚数入力（{@link SheetInput}）へ直す。送る形は精算頁と同一 */
export function toSheetInput(input: RefillInput): SheetInput {
  return Object.fromEntries(
    DENOMINATIONS.map((d) => {
      const n = refillSheetsOf(d, input);
      return [d.key, n > 0 ? String(n) : ''];
    }),
  ) as SheetInput;
}

/** 今回の補充額 */
export function refillTotal(input: RefillInput): number {
  return DENOMINATIONS.reduce((sum, d) => sum + refillSheetsOf(d, input) * d.value, 0);
}

/** ± ボタン。0 未満を作らない。0 は空文字（placeholder の薄い 0 に戻す） */
export function stepRefill(raw: string | undefined, delta: number): string {
  const next = parseSheets(raw) + delta;
  return next > 0 ? String(next) : '';
}

/** 「本日の累計」。金種ごとの枚数と合計額・回数 */
export interface RefillSummary {
  sheets: Record<DenominationKey, number>;
  total: number;
  count: number;
  /** 新しい順。取り消しの対象に使う */
  rows: CashDeposit[];
}

/**
 * 当日の入金一覧から累計を出す。<b>ADDITIONAL だけ</b>を数える:
 * OPENING は開始残高（足した現金ではない）、EXPENSE_FUND は小口現金の財布で、
 * どちらも「今日 抽屉に足した分」ではない。
 */
export function summarizeRefills(deposits: readonly CashDeposit[]): RefillSummary {
  const rows = deposits.filter((d) => d.depositType === 'ADDITIONAL');
  const sheets = Object.fromEntries(DENOMINATIONS.map((d) => [d.key, 0])) as Record<DenominationKey, number>;
  let total = 0;
  for (const row of rows) {
    total += Number(row.amount) || 0;
    for (const d of DENOMINATIONS) {
      const n = row[d.key];
      if (typeof n === 'number' && n !== 0) sheets[d.key] += n;   // 符号つき（訂正で減った行もそのまま足す）
    }
  }
  const ordered = [...rows].sort((a, b) => (b.depositTime ?? '').localeCompare(a.depositTime ?? ''));
  return { sheets, total, count: rows.length, rows: ordered };
}

/** 「2束35枚」「1本」「7枚」。0 は「0枚」（累計一覧で空欄にしない） */
export function describeRefill(d: Denomination, sheets: number): string {
  if (!sheets || sheets <= 0) return '0枚';
  const bundles = Math.floor(sheets / d.bundleSize);
  const loose = sheets % d.bundleSize;
  return [
    bundles > 0 ? `${bundles}${d.bundleUnit}` : '',
    loose > 0 ? `${loose}枚` : '',
  ].filter(Boolean).join('');
}

/** 表示で既定で畳む金種（大王が挙げていない・ほぼ足さない）。1 枚でも累計があれば出す */
export const RARE_KEYS: readonly DenominationKey[] = ['yen1'];

/** 1 件の補充で動いた金種（大王 2026-10-12「每一笔放了哪些面额、几张要能追溯」）。sheets は負もある（数え直しで減らした行） */
export interface RefillPart { key: DenominationKey; sheets: number; label: string }

/** 金種ごとの枚数から「1万円札 +100枚（1束）」「千円札 −5枚」の並び。0 の金種は出さない */
export function refillParts(counts: Partial<Record<string, number | null | undefined>>): RefillPart[] {
  const out: RefillPart[] = [];
  for (const d of DENOMINATIONS) {
    const n = counts[d.key];
    if (typeof n !== 'number' || !Number.isFinite(n) || n === 0) continue;
    const abs = Math.abs(n);
    const bundles = Math.floor(abs / d.bundleSize);
    const note = bundles > 0 && abs % d.bundleSize === 0 ? `（${bundles}${d.bundleUnit}）` : '';
    out.push({ key: d.key, sheets: n, label: `${d.label} ${n > 0 ? '+' : '−'}${abs}枚${note}` });
  }
  return out;
}

/** 取り消した補充は #756 の GET /cash/replenish/today の `cancelled`（現金日結と同じ源）。delta が null＝面額を書く前の旧い記録 */
export type DeletedRefill = CancelledReplenishRow;

/** 補充の履歴 1 行（今ある補充と取り消した補充を時刻の新しい順に混ぜる） */
export interface RefillLogItem {
  key: string; id: number | string; time: string; amount: number; operator: string | null; parts: RefillPart[];
  /** 取り消した行だけ。誰が・何時に */
  cancelled: { by: string | null; at: string } | null;
  deposit: CashDeposit | null;
}

export function refillLog(rows: readonly CashDeposit[], deleted: readonly DeletedRefill[]): RefillLogItem[] {
  const hhmm = (v: string | null | undefined) => (v ?? '').slice(11, 16);
  const live: RefillLogItem[] = rows.map((r) => ({
    key: `d${r.id}`, id: r.id, time: r.depositTime ?? '', amount: Number(r.amount) || 0, operator: r.operatorName ?? null,
    parts: refillParts(r as unknown as Record<string, number>), cancelled: null, deposit: r,
  }));
  const gone: RefillLogItem[] = deleted.map((d) => ({
    key: `x${d.id}`, id: d.id, time: d.time ?? '', amount: Number(d.amount) || 0, operator: d.operator,
    parts: refillParts(d.delta ?? {}), cancelled: { by: d.cancelledBy, at: hhmm(d.cancelledAt) }, deposit: null,
  }));
  return [...live, ...gone].sort((a, b) => b.time.localeCompare(a.time));
}

/** YYYY-MM-DD を 1 日ずらす（JST の暦日。時刻は持たない） */
export function shiftDay(day: string, delta: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + delta));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}
