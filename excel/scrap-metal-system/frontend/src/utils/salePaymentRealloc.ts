import type { ReallocShare } from '../api/salesRecords';
import { allocationPreview, canRecordPayment, type LedgerRow } from './saleLedger';
import { shortfallOf } from './salePayment';

/**
 * 「配分を直す」（線主 11-16・大王 11-16 問答卡）の判断。同じ買主の、挂け違えた組へ入金 1 本の充て先を移す。
 * 入金の日・額・方法は動かさない。判断はここだけ（窓の JSX は並べるだけ・並行窓口の作法 ⑦）。
 *
 * 後端（SalesInspectionService.reallocatePayment）と同じ数え方: この入金が今入れている額（入金＋手数料）を
 * 「無かったこと」にして残を数え、選んだ伝票へ並べた順に充てる。
 */

const n = (v: unknown) => (v == null || !Number.isFinite(Number(v)) ? 0 : Number(v));

/** 移せる組 1 つ */
export interface ReallocGroup {
  key: string;
  date: string;
  firstName: string;
  moreNames: number;
  /** 移す前提の残（今の残＋この入金の分）がある伝票（並べた順に充てる） */
  slips: { slipId: number; rest: number }[];
  /** この入金が今この組へ入れている額（入金の分）・手数料の分 */
  mine: number;
  feeNow: number;
  /** この入金が今入れている入金の分（伝票ごと・0 は入れない）。同じ充て方かを比べる */
  now: { slipId: number; amount: number }[];
}

/**
 * 移せる組: その買主の組のうち、確定して残がある組と、この入金が今入れている組（残 0 でも）。日付の古い順。
 * outside＝一覧に無い（期間の外の）充て先。在れば前と後を言い切れないので、窓は期間を広げさせる。
 */
export function reallocGroups(rows: LedgerRow[], customerId: number, current: ReallocShare[]): { groups: ReallocGroup[]; outside: ReallocShare[] } {
  const amountOf = new Map<number, number>();
  const feeOf = new Map<number, number>();
  for (const s of current) {
    if (s.slipId == null) continue;
    amountOf.set(s.slipId, (amountOf.get(s.slipId) ?? 0) + n(s.amount));
    feeOf.set(s.slipId, (feeOf.get(s.slipId) ?? 0) + n(s.fee));
  }
  const listed = new Set<number>();
  const groups: ReallocGroup[] = [];
  const mineRows = rows.filter(r => r.customerId === customerId)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (const r of mineRows) {
    r.slipIds.forEach(id => listed.add(id));
    const holds = r.slipIds.some(id => amountOf.has(id) || feeOf.has(id));
    if (!holds && !canRecordPayment(r)) continue;
    const open = new Map(r.openSlips.map(o => [o.slipId, o.rest]));
    const slips = r.slipIds
      .map(id => ({ slipId: id, rest: n(open.get(id)) + n(amountOf.get(id)) + n(feeOf.get(id)) }))
      .filter(s => s.rest > 0);
    if (slips.length === 0) continue;
    groups.push({
      key: r.key, date: r.date, firstName: r.firstName, moreNames: r.moreNames, slips,
      mine: r.slipIds.reduce((a, id) => a + n(amountOf.get(id)), 0),
      feeNow: r.slipIds.reduce((a, id) => a + n(feeOf.get(id)), 0),
      now: r.slipIds.filter(id => n(amountOf.get(id)) > 0).map(id => ({ slipId: id, amount: n(amountOf.get(id)) })),
    });
  }
  const outside = current.filter(s => s.slipId == null || !listed.has(s.slipId));
  return { groups, outside };
}

/** 選んだ組へ並べた順に充てた見通し。over＝入りきらない分（組を足させる）・shortfall＝少なく入った差（手数料か未収かを人が選ぶ） */
export function reallocChoice(amount: number, picked: ReallocGroup[]) {
  const slips = picked.flatMap(g => g.slips);
  const preview = allocationPreview(amount, slips);
  return {
    plan: preview.plan,
    open: preview.open,
    over: preview.over,
    shortfall: preview.over > 0 ? 0 : shortfallOf(amount, preview.open),
    /** 手数料で締めるのは 1 組ずつ（後端も 2 日以上を断る） */
    feeAllowed: picked.length === 1,
    slipIds: slips.map(s => s.slipId),
    slips,
  };
}
export type ReallocChoice = ReturnType<typeof reallocChoice>;

export interface ReallocSide { key: string; date: string; amount: number; fee: number }

/**
 * 前と後を組ごとに並べる。手数料は後端（feesAfter）と同じく、充て終わって残った伝票へ乗る＝選んだ 1 組に乗る。
 * same＝今と同じ充て方（押しても何も変わらない）。
 */
export function reallocSides(groups: ReallocGroup[], outside: ReallocShare[], choice: ReallocChoice, fee: number) {
  const before: ReallocSide[] = groups.filter(g => g.mine > 0 || g.feeNow > 0).map(g => ({ key: g.key, date: g.date, amount: g.mine, fee: g.feeNow }));
  const planOf = new Map(choice.plan.map(p => [p.slipId, p.amount]));
  const pickedIds = new Set(choice.slipIds);
  const after: ReallocSide[] = [];
  for (const g of groups) {
    if (!g.slips.some(s => pickedIds.has(s.slipId))) continue;
    const amount = g.slips.reduce((a, s) => a + (planOf.get(s.slipId) ?? 0), 0);
    const f = fee > 0 && choice.feeAllowed ? fee : 0;
    if (amount > 0 || f > 0) after.push({ key: g.key, date: g.date, amount, fee: f });
  }
  // 一覧の外の充て先がある時は同じかどうか言えない（その時は窓が先に止める）
  const feeAfter = fee > 0 && choice.feeAllowed ? fee : 0;
  const feeBefore = groups.reduce((x, g) => x + g.feeNow, 0);
  const now = new Map(groups.flatMap(g => g.now).map(x => [x.slipId, x.amount]));
  const sameAlloc = now.size === choice.plan.length && choice.plan.every(p => now.get(p.slipId) === p.amount);
  const sameFee = feeBefore === feeAfter && (feeAfter === 0 || (before.length === 1 && after.length === 1 && before[0].key === after[0].key));
  return { before, after, same: outside.length === 0 && sameAlloc && sameFee };
}

export type ReallocBlock = 'loading' | 'sending' | 'backend' | 'outside' | 'pick' | 'over' | 'short' | 'same';

/** 「直す」を押せない理由を 1 つだけ（釦の disabled と送る入口が同じ答えを使う）。押せれば null */
export function reallocBlockKey(s: { loaded: boolean; sending: boolean; blocked: string | null; outside: number; picked: number; over: number; shortUnchosen: boolean; same: boolean }): ReallocBlock | null {
  if (!s.loaded) return 'loading';
  if (s.sending) return 'sending';
  if (s.blocked) return 'backend';
  if (s.outside > 0) return 'outside';
  if (s.picked === 0) return 'pick';
  if (s.over > 0) return 'over';
  if (s.shortUnchosen) return 'short';
  if (s.same) return 'same';
  return null;
}
