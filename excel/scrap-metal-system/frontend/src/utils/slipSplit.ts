import type { SlipFormItem } from '../types';
import type { PaymentMethod } from './payables';
import { calcDustDeduction, calcDustRateFromDeduction, calculateLine } from './calculation';
import { isSubmittableItem } from './slipTabState';
import { isManualAmountItem } from './slipItemManual';
import { ROWS_PER_SLIP } from './slipContinuation';
import { isReprintStatus } from './slipActionOptions';
import { isCashPayment, requiresRevenueStamp } from './slipNoteRow';

/**
 * 称重後の拆単「伝票を分ける」—— 分け方の計算はここだけ。
 * 2026-10-26 初版（D 草稿 EP2A9）→ 10-30 分け台（D 草稿 Tjm2goYCC2oBR9JSr2QB2d v1・大王「照这版做」・正本 split-slip-spec-20261027 第三節）。
 *
 * <p>開単頁の表（{@code base}＝分ける前の行）はそのまま持ち、分け方（{@link SlipSplitPlan}）から各枚の行を<b>派生</b>する。
 * 「元に戻す」は base に戻すだけで元どおりになる。</p>
 *
 * <ul>
 *   <li>🔴 店員が打つのは<b>正味 kg</b>（紙で金額を出す重さ・第 13 条）。総重量とダスト引は逆算し、
 *       枚の総重量の和＝元の総重量（尾数は元の 1 枚目に残る）。ダスト率は各枚が同じ率で各自に扣く（四捨五入 2 位は今までと同じ）</li>
 *   <li>🔴 固定の重量引（kg）は<b>整笔</b>で既定は元の 1 枚目（第 15 条）。{@code wdAt} で別の枚へ移せる。
 *       付く枚に何も残らない行は、その行を持つ最初の枚へ付く</li>
 *   <li>🔴 金額は枚ごとに今までの規則（floor(正味×単価)・買取は 5 円切り捨て）。合計が元と数円違っても補わない（大王 10-26「照实写」）</li>
 *   <li>重さの無い行（金額だけの調整行など）は動かせず、1 枚目に残る</li>
 *   <li>1 枚は 7 行まで（{@link ROWS_PER_SLIP}）。どの枚も 1 行以上（第 21 条）。破れば {@link SplitIssue} で知らせ、確定・保存させない</li>
 * </ul>
 */

/** 各枚の名義。0 番目（元の伝票）は常に SAME */
export type SplitParty = 'SAME' | 'OTHER_PERSONAL' | 'OTHER_CORPORATE';

export interface SlipSplitPlan {
  /** 各枚の名義（長さ＝枚数・2 以上） */
  parties: SplitParty[];
  /** moves[行][k−1] = 行（base の位置）から k 枚目へ移す<b>正味</b> kg。足りない要素は 0 */
  moves: number[][];
  /** whole[行] = k（≥1）: その行を丸ごと k 枚目へ（moves より優先・「全部」）。無ければ moves を見る */
  whole?: (number | null)[];
  /** wdAt[行] = 固定の重量引を付ける枚（既定 0＝元の 1 枚目） */
  wdAt?: number[];
  /**
   * moves の単位。'net'＝正味 kg（10-30 分け台から）。無いのは 10-26 初版の計画（ダスト前の kg）で、
   * 下書き・タブの保存から戻ってくることがある —— 読む前に {@link upgradeTabSplit} で正味へ直す
   */
  unit?: 'net';
  /**
   * payments[k] = 別の方／会社の k 枚目のお支払方法。null・無い＝元の伝票と同じ。
   * 🔴 同じお客様の枚は元の伝票と同じ 1 つだけ（1 回の取引・大王 10-31 問答卡「同一客人只能一种」）—— ここに書いても使わない
   */
  payments?: (PaymentMethod | null)[];
  /** ゴミ代（伝票の外）が付く枚。既定 0（元の伝票）。移せるのは別の方／会社の枚だけ（同じお客様は 1 回の取引でまとめて引く） */
  gomiAt?: number;
}

export interface SplitPartRow {
  /** base の何行目から来たか */
  source: number;
  item: SlipFormItem;
}

export interface SplitPart {
  party: SplitParty;
  rows: SplitPartRow[];
  /** 正味の合計（kg・小数 2 位で丸め） */
  net: number;
  /** 税込金額の合計 */
  amount: number;
}

export type SplitIssue =
  | { kind: 'OVER'; row: number }
  | { kind: 'ROW_CAP'; part: number; rows: number }
  | { kind: 'EMPTY'; part: number };

const round2 = (n: number) => Math.round(Number((n * 100).toPrecision(12))) / 100;
const num = (s: string | undefined) => parseFloat(s ?? '') || 0;
const text = (n: number) => String(round2(n));
const EPS = 0.005;

/** 動かせる行の元の重さ（総重量−皮重）。動かせない行は 0 */
export function splitBaseWeight(it: SlipFormItem): number {
  if (!isSubmittableItem(it)) return 0;
  const base = round2(num(it.grossWeight) - num(it.emptyWeight));
  return base > 0 ? base : 0;
}

/** 行のダスト率（kg で手打ちした行は率へ直す・各枚へ同じ率で掛ける） */
function rowRate(it: SlipFormItem): number {
  if (num(it.dustRate) > 0) return num(it.dustRate);
  return calcDustRateFromDeduction(splitBaseWeight(it), num(it.dustDeduction));
}

/** 元の行の正味（分ける前・この行を丸ごと動かしたときの重さ） */
export function splitRowNet(it: SlipFormItem): number {
  const b = splitBaseWeight(it);
  if (b === 0) return 0;
  return Math.max(0, round2(b - calcDustDeduction(b, rowRate(it), 0) - num(it.weightDeduction)));
}

/**
 * 正味 {@code target}（＋その枚に付く重量引）になる元の重さを逆算する。
 * b − round2(b×率/100) は 0.01 kg 刻みで単調に増え、1 歩で 0 か 0.01 しか増えないので、どの 0.01 も必ず届く。
 */
export function splitBackBase(target: number, rate: number): number {
  if (!(target > 0)) return 0;
  if (!(rate > 0)) return round2(target);
  const f = (b: number) => round2(b - calcDustDeduction(b, rate, 0));
  let b = round2(target / (1 - Math.min(rate, 99.99) / 100));
  for (let n = 0; n < 100000 && f(b) < target - EPS; n++) b = round2(b + 0.01);
  for (let n = 0; n < 100000 && b > 0.01 && f(round2(b - 0.01)) >= target - EPS; n++) b = round2(b - 0.01);
  return b;
}

export function movesOf(plan: SlipSplitPlan, row: number): number[] {
  const out: number[] = [];
  for (let k = 1; k < plan.parties.length; k++) out.push(Math.max(0, plan.moves[row]?.[k - 1] ?? 0));
  return out;
}

/** 丸ごと動かした先（1 以上）。無ければ null */
export function wholeOf(plan: SlipSplitPlan, row: number): number | null {
  const k = plan.whole?.[row];
  return k != null && k >= 1 && k < plan.parties.length ? k : null;
}

/** 固定の重量引が付く枚（その枚にこの行が無ければ元の 1 枚目） */
export function wdPartOf(plan: SlipSplitPlan, row: number): number {
  const whole = wholeOf(plan, row);
  if (whole != null) return whole;
  const at = plan.wdAt?.[row] ?? 0;
  return at >= 1 && (movesOf(plan, row)[at - 1] ?? 0) > 0 ? at : 0;
}

interface RowPlan {
  /** 各枚の元の重さ（総重量−皮重の分）。[0] は 1 枚目に残る分（負なら移し過ぎ） */
  bases: number[];
  /** 1 枚目に残る正味（負なら移し過ぎ） */
  net0: number;
  wdAt: number;
}

function planRow(it: SlipFormItem, plan: SlipSplitPlan, row: number): RowPlan {
  const n = plan.parties.length;
  const bases = new Array<number>(n).fill(0);
  const B = splitBaseWeight(it);
  const wd = num(it.weightDeduction);
  const whole = wholeOf(plan, row);
  if (whole != null) {
    bases[whole] = B;
    return { bases, net0: 0, wdAt: whole };
  }
  const rate = rowRate(it);
  const wdAt = wdPartOf(plan, row);
  const moves = movesOf(plan, row);
  let moved = 0;
  moves.forEach((t, idx) => {
    const k = idx + 1;
    if (t > 0) {
      bases[k] = splitBackBase(round2(t + (k === wdAt ? wd : 0)), rate);
      moved += bases[k];
    }
  });
  bases[0] = round2(B - moved);
  const net0 = round2(bases[0] - calcDustDeduction(Math.max(0, bases[0]), rate, 0) - (wdAt === 0 ? wd : 0));
  return { bases, net0, wdAt };
}

/** 1 枚目に残る正味（移し過ぎは負・{@link splitIssues} が OVER を出す） */
export function splitRemainder(base: SlipFormItem[], plan: SlipSplitPlan, row: number): number {
  const it = base[row];
  if (!it || splitBaseWeight(it) === 0) return 0;
  return planRow(it, plan, row).net0;
}

function line(it: SlipFormItem, applyFiveYenRounding: boolean): SlipFormItem {
  const gross = num(it.grossWeight);
  const price = num(it.unitPrice);
  const calc = calculateLine(gross, num(it.emptyWeight), num(it.dustRate), num(it.weightDeduction), price, applyFiveYenRounding);
  return {
    ...it,
    dustDeduction: calc.dustDeduction > 0 ? String(calc.dustDeduction) : '',
    netWeight: String(calc.netWeight),
    amount: price !== 0 ? String(calc.amount) : '',
  };
}

/** ダストを kg で手打ちした行（率が空）は率へ直す —— line() は率から計算し直すので、そのままだとダスト引が消える */
function withRateText(it: SlipFormItem): SlipFormItem {
  if (num(it.dustRate) > 0) return it;
  const rate = rowRate(it);
  return { ...it, dustRate: rate > 0 ? String(rate) : '' };
}

const NEW_ROW = { itemId: undefined, clientItemKey: undefined, autoWeightDeduction: undefined, weightDeductionEdited: undefined };

/**
 * 分け方から各枚の行を作る。
 *
 * @param base 分ける前の表の行（保存されない空行を含んでよい・枚へは保存される行だけが入る）
 * @param applyFiveYenRounding 買取の 5 円切り捨て（開単頁の計算と同じ値を渡す）
 */
export function deriveSplitParts(base: SlipFormItem[], plan: SlipSplitPlan, applyFiveYenRounding = true): SplitPart[] {
  const parts: SplitPart[] = plan.parties.map(party => ({ party, rows: [], net: 0, amount: 0 }));
  base.forEach((it, i) => {
    if (!isSubmittableItem(it)) return;
    if (splitBaseWeight(it) === 0) {
      parts[0].rows.push({ source: i, item: it });
      return;
    }
    const rateText = withRateText(it).dustRate;
    const whole = wholeOf(plan, i);
    if (whole != null) {
      // 丸ごと: 数字は元の行のまま（皮重・重量引も）。別の伝票なので行の身元は持たない
      parts[whole].rows.push({ source: i, item: line({ ...it, dustRate: rateText, ...NEW_ROW }, applyFiveYenRounding) });
      return;
    }
    const { bases, wdAt } = planRow(it, plan, i);
    bases.forEach((b, k) => {
      if (!(b > EPS)) return;
      const keepsIdentity = k === 0;
      const piece: SlipFormItem = {
        ...it,
        dustRate: rateText,
        // 1 枚目は元の行（皮重もそのまま）。移した分は新しい行（皮重なし）
        grossWeight: keepsIdentity ? text(b + num(it.emptyWeight)) : text(b),
        emptyWeight: keepsIdentity ? it.emptyWeight : '',
        weightDeduction: k === wdAt ? it.weightDeduction : '',
        ...(keepsIdentity ? {} : NEW_ROW),
      };
      parts[k].rows.push({ source: i, item: line(piece, applyFiveYenRounding) });
    });
  });
  for (const p of parts) {
    p.net = round2(p.rows.reduce((a, r) => a + num(r.item.netWeight), 0));
    p.amount = p.rows.reduce((a, r) => a + num(r.item.amount), 0);
  }
  return parts;
}

/** 分け方の誤り（移し過ぎ・7 行超え・空の枚）。空なら確定・保存できる */
export function splitIssues(base: SlipFormItem[], plan: SlipSplitPlan, parts = deriveSplitParts(base, plan)): SplitIssue[] {
  const out: SplitIssue[] = [];
  base.forEach((it, i) => {
    if (splitBaseWeight(it) > 0 && wholeOf(plan, i) == null) {
      const r = planRow(it, plan, i);
      if (r.bases[0] < -EPS || r.net0 < -EPS) out.push({ kind: 'OVER', row: i });
    }
  });
  parts.forEach((p, k) => {
    if (p.rows.length > ROWS_PER_SLIP) out.push({ kind: 'ROW_CAP', part: k, rows: p.rows.length });
    if (p.rows.length === 0) out.push({ kind: 'EMPTY', part: k });
  });
  return out;
}

/** 分けた金額の合計 − 分ける前の金額（端数を枚ごとに切るため数円違うことがある・補わない） */
export function splitAmountDiff(base: SlipFormItem[], parts: SplitPart[], applyFiveYenRounding = true): number {
  const whole = base.filter(isSubmittableItem).reduce((a, it) => a + num(line(withRateText(it), applyFiveYenRounding).amount), 0);
  return parts.reduce((a, p) => a + p.amount, 0) - whole;
}

/** 新しい分け方（2 枚・同じお客様・何も移していない） */
export function newSplitPlan(base: SlipFormItem[]): SlipSplitPlan {
  return { parties: ['SAME', 'SAME'], moves: base.map(() => [0]), whole: base.map(() => null), wdAt: base.map(() => 0), unit: 'net' };
}

/**
 * 10-26 初版の計画（moves＝ダスト前の kg・重量引は全部 1 枚目）を正味 kg の計画へ直す。
 * 初版で合法だった分け方（例: 1000 kg・5% の行から 960 kg）は、直した後も同じ重さの配分のまま合法。
 * 既に正味の計画はそのまま返す。
 */
export function upgradeTabSplit(split: TabSplit): TabSplit {
  if (split.plan.unit === 'net') return split;
  const moves = split.base.map((it, i) => (split.plan.moves[i] ?? []).map(t => {
    if (!(t > 0) || !it) return 0;
    return Math.max(0, round2(t - calcDustDeduction(t, rowRate(it), 0)));
  }));
  return { base: split.base, plan: { ...split.plan, moves, unit: 'net' } };
}

function withRowWhole(plan: SlipSplitPlan, row: number, k: number | null): SlipSplitPlan {
  const whole = [...(plan.whole ?? [])];
  while (whole.length <= row) whole.push(null);
  whole[row] = k;
  return { ...plan, whole };
}

/**
 * k 枚目へ移す正味 kg を書く（k ≥ 1）。負・非数は 0。
 * 元の行の正味の全部（以上）を打ったら「丸ごと」に変える（1 枚目に 0.0x kg の切れ端を残さない）。
 */
export function setSplitMove(base: SlipFormItem[], plan: SlipSplitPlan, row: number, part: number, kg: number): SlipSplitPlan {
  if (part < 1 || part >= plan.parties.length) return plan;
  const moves = plan.moves.map(m => [...m]);
  while (moves.length <= row) moves.push([]);
  const r = moves[row];
  while (r.length < plan.parties.length - 1) r.push(0);
  const value = Number.isFinite(kg) && kg > 0 ? round2(kg) : 0;
  const others = r.reduce((a, v, idx) => (idx === part - 1 ? a : a + v), 0);
  const it = base[row];
  if (it && value > 0 && others === 0 && value >= splitRowNet(it) - EPS) {
    r.fill(0);
    return withRowWhole({ ...plan, moves }, row, part);
  }
  r[part - 1] = value;
  return withRowWhole({ ...plan, moves }, row, null);
}

/** 行を丸ごと k 枚目へ（0 なら全部 1 枚目へ戻す） */
export function moveWholeRow(plan: SlipSplitPlan, row: number, part: number): SlipSplitPlan {
  const moves = plan.moves.map((m, i) => (i === row ? m.map(() => 0) : [...m]));
  return withRowWhole({ ...plan, moves }, row, part >= 1 && part < plan.parties.length ? part : null);
}

/** 固定の重量引を k 枚目へ（第 15 条「ここへ移す」）。その枚にこの行が無ければ 1 枚目に付いたまま */
export function setSplitWdAt(plan: SlipSplitPlan, row: number, part: number): SlipSplitPlan {
  const wdAt = [...(plan.wdAt ?? [])];
  while (wdAt.length <= row) wdAt.push(0);
  wdAt[row] = part >= 0 && part < plan.parties.length ? part : 0;
  return { ...plan, wdAt };
}

/** 枚を足す（同じお客様） */
export function addSplitPart(plan: SlipSplitPlan): SlipSplitPlan {
  return { ...plan, parties: [...plan.parties, 'SAME'], moves: plan.moves.map(m => [...m, 0]) };
}

/** k 枚目の名義を変える（1 枚目は変えない）。同じお客様へ戻した枚からは支払・ゴミ代を外す */
export function setSplitParty(plan: SlipSplitPlan, part: number, party: SplitParty): SlipSplitPlan {
  if (part < 1 || part >= plan.parties.length) return plan;
  const next: SlipSplitPlan = { ...plan, parties: plan.parties.map((p, k) => (k === part ? party : p)) };
  if (party !== 'SAME') return next;
  return {
    ...next,
    payments: plan.payments?.map((m, k) => (k === part ? null : m)),
    gomiAt: plan.gomiAt === part ? 0 : plan.gomiAt,
  };
}

/** 別の方／会社の k 枚目のお支払方法（同じお客様の枚・1 枚目は変えない） */
export function setSplitPayment(plan: SlipSplitPlan, part: number, method: PaymentMethod | null): SlipSplitPlan {
  if (part < 1 || part >= plan.parties.length || plan.parties[part] === 'SAME') return plan;
  const payments = [...(plan.payments ?? [])];
  while (payments.length < plan.parties.length) payments.push(null);
  payments[part] = method;
  return { ...plan, payments };
}

/** k 枚目のお支払方法（別の方／会社で選んであればそれ・他は元の伝票と同じ） */
export function splitPaymentOf(plan: SlipSplitPlan, part: number, original: PaymentMethod): PaymentMethod {
  return part >= 1 && plan.parties[part] !== 'SAME' ? (plan.payments?.[part] ?? original) : original;
}

/** ゴミ代を付ける枚（0＝元の伝票。同じお客様の枚へは移さない） */
export function setSplitGomiAt(plan: SlipSplitPlan, part: number): SlipSplitPlan {
  if (part !== 0 && (part < 1 || part >= plan.parties.length || plan.parties[part] === 'SAME')) return plan;
  return { ...plan, gomiAt: part };
}

/** ゴミ代が付いている枚（指した枚が無い・同じお客様なら 0） */
export function splitGomiAt(plan: SlipSplitPlan): number {
  const at = plan.gomiAt ?? 0;
  return at >= 1 && at < plan.parties.length && plan.parties[at] !== 'SAME' ? at : 0;
}

/** 印紙・台帳の 1 まとまり（同じ名義の枚）。同じお客様の枚は全部で 1 つ、別の方／会社は 1 枚ずつ（第二節 4 条） */
export interface SplitHolderGroup {
  parts: number[];
  party: SplitParty;
  total: number;
  stamp: boolean;
  /** 現金払いの名義か。現金でなければ画面は印紙に触れない（裁定 167） */
  cash: boolean;
}

/**
 * 名義ごとの合計と印紙（同じ人 4 万＋4 万＝印紙 1 回・別の人 4 万と 4 万＝どちらも無し）。行の無い枚は数えない。
 * 印紙は現金払いの名義だけ（大王 10-31「只有现金才提」）。`paymentOf` は枚の支払方法（`splitPaymentOf`）・省略は現金
 */
export function splitHolderGroups(parts: SplitPart[], paymentOf: (part: number) => PaymentMethod | null = () => null): SplitHolderGroup[] {
  const same: SplitHolderGroup = { parts: [], party: 'SAME', total: 0, stamp: false, cash: true };
  const others: SplitHolderGroup[] = [];
  parts.forEach((p, k) => {
    if (p.rows.length === 0) return;
    if (k === 0 || p.party === 'SAME') { same.parts.push(k); same.total += p.amount; return; }
    others.push({ parts: [k], party: p.party, total: p.amount, stamp: false, cash: true });
  });
  return [same, ...others]
    .filter(g => g.parts.length > 0)
    .map(g => {
      const cash = isCashPayment(paymentOf(g.parts[0] ?? 0));
      return { ...g, cash, stamp: requiresRevenueStamp(g.total) && cash };
    });
}

/** 別の方／会社へ出す 1 枚（確定で新しいタブになる） */
export interface DetachedSplitPart {
  part: number;
  party: Exclude<SplitParty, 'SAME'>;
  /** 行（新しい伝票の行・明細 id なし） */
  items: SlipFormItem[];
  paymentMethod: PaymentMethod;
  /** ゴミ代をこの枚へ移す */
  gomi: boolean;
}

/**
 * 確定のとき、別の方／会社の枚を元のタブから切り離す（第三節 5・6 条: 別の人は自分の証件・自分の署名・印紙も別）。
 *
 * <ul>
 *   <li>元のタブに残るのは同じお客様の枚だけ。1 枚なら分けていない普通の表、2 枚以上なら「行を丸ごと各枚へ」の分け方
 *       （分けた行はそのまま・「元に戻す」は同じお客様の枚だけをまとめる）</li>
 *   <li>別の方／会社が 1 枚も無ければ null（今までどおり元のタブの分け方として当てる）</li>
 * </ul>
 */
export function detachSplitHolders(split: TabSplit, original: PaymentMethod, applyFiveYenRounding = true):
  { keep: { items: SlipFormItem[]; split?: TabSplit }; detached: DetachedSplitPart[]; gomiStays: boolean } | null {
  const { base, plan } = upgradeTabSplit(split);
  const parts = deriveSplitParts(base, plan, applyFiveYenRounding);
  const gomiAt = splitGomiAt(plan);
  const detached: DetachedSplitPart[] = [];
  const keepParts: SplitPart[] = [];
  parts.forEach((p, k) => {
    if (p.rows.length === 0) return;
    if (k === 0 || p.party === 'SAME') { keepParts.push(p); return; }
    detached.push({
      part: k, party: p.party as Exclude<SplitParty, 'SAME'>, items: p.rows.map(r => r.item),
      paymentMethod: splitPaymentOf(plan, k, original), gomi: gomiAt === k,
    });
  });
  if (detached.length === 0) return null;
  const items = keepParts.flatMap(p => p.rows.map(r => r.item));
  const gomiStays = gomiAt === 0;
  if (keepParts.length <= 1) return { keep: { items }, detached, gomiStays };
  const n = keepParts.length;
  const whole: (number | null)[] = [];
  keepParts.forEach((p, k) => p.rows.forEach(() => whole.push(k === 0 ? null : k)));
  const keepPlan: SlipSplitPlan = {
    parties: keepParts.map(() => 'SAME' as const),
    moves: items.map(() => new Array<number>(n - 1).fill(0)),
    whole,
    wdAt: items.map(() => 0),
    unit: 'net',
  };
  return { keep: { items, split: { base: items, plan: keepPlan } }, detached, gomiStays };
}

/** 固定の重量引を持つ行と、いま付いている枚（分け台の「重量引」行に出す） */
export function splitWdRows(base: SlipFormItem[], plan: SlipSplitPlan): { row: number; kg: number; at: number }[] {
  const out: { row: number; kg: number; at: number }[] = [];
  base.forEach((it, i) => {
    const kg = num(it.weightDeduction);
    if (splitBaseWeight(it) > 0 && kg > 0) out.push({ row: i, kg, at: wdPartOf(plan, i) });
  });
  return out;
}

/** 開単のタブが持つ分け方（{@code SlipTabState.split}）。{@code base} は分ける前の表（「やめる」で戻す先） */
export interface TabSplit {
  base: SlipFormItem[];
  plan: SlipSplitPlan;
}

/**
 * 分け方をタブの表へ当てる形。表には各枚の行を<b>枚の順に</b>並べ、{@code sizes} を続き伝票の切り方として渡す ——
 * 保存（1 枚目＋続き）・印刷の順・iPad の束表示・印紙の束合計は続き伝票の経路をそのまま使う
 * （同じお客様の分けた伝票は 1 回の取引・印紙 1 回・大王 10-07 と同じ意味）。
 *
 * <p>何も載らない枚は数えない（空の伝票は作らない）。</p>
 */
export function splitLayout(split: TabSplit, applyFiveYenRounding = true): { items: SlipFormItem[]; sizes: number[]; parts: SplitPart[] } {
  const { base, plan } = upgradeTabSplit(split);
  const parts = deriveSplitParts(base, plan, applyFiveYenRounding);
  const filled = parts.filter(p => p.rows.length > 0);
  return { items: filled.flatMap(p => p.rows.map(r => r.item)), sizes: filled.map(p => p.rows.length), parts };
}

/** 「✂ 伝票を分ける」を押せない理由（押せるなら null）。灰色の釦の title に出す */
export type SplitBlockReason = 'printed' | 'sale' | 'noRows' | 'field';

export function splitBlockReason(tab: {
  slipType?: string; slipStatus?: string | null; items: SlipFormItem[]; split?: TabSplit; fieldWork?: unknown;
  continuationSlips?: { status: string }[];
}): SplitBlockReason | null {
  // 印刷した後は分けられない（大王 10-26）。続きの 1 枚でも刷っていれば同じ
  if (isReprintStatus(tab.slipStatus) || (tab.continuationSlips ?? []).some(c => isReprintStatus(c.status))) return 'printed';
  if (tab.slipType === 'SALE') return 'sale';
  if (tab.fieldWork) return 'field';
  const rows = tab.split ? tab.split.base : tab.items;
  if (!rows.some(it => splitBaseWeight(it) > 0)) return 'noRows';
  return null;
}

/** 分けている間の続き伝票の切り方（各枚の行数）。分けていなければ null（従来どおり 7 行で切る） */
export function tabSplitSizes(tab: { split?: TabSplit; slipType?: string } | undefined): number[] | null {
  return tab?.split ? splitLayout(tab.split, tab.slipType !== 'SALE').sizes : null;
}

/** 分けている間に保存を止める誤り（移し過ぎ・7 行超え）。分けていなければ空。空の枚は作らないだけなので止めない */
export function tabSplitIssues(tab: { split?: TabSplit; slipType?: string } | undefined): SplitIssue[] {
  if (!tab?.split) return [];
  const { base, plan } = upgradeTabSplit(tab.split);
  return splitIssues(base, plan, deriveSplitParts(base, plan, tab.slipType !== 'SALE'))
    .filter(i => i.kind !== 'EMPTY');
}

/**
 * 分け台の 1 つの格（row 行 × part 枚目・part ≥ 1）が受け付ける上限と状態。
 * {@code max} はいまの値＋1 枚目に残っている正味（移し過ぎを入力の段で止める）。丸ごと動かした行はその枚で元の正味。
 * {@code full} はその枚が 7 行に達していて、この行がまだ載っていない（新しく載せると 8 行目になる）。
 * {@code lockedBy} は行を丸ごと別の枚へ動かしている（その枚で「0 に戻す」まで打てない）。
 */
export function splitCellState(base: SlipFormItem[], plan: SlipSplitPlan, parts: SplitPart[], row: number, part: number): { max: number; full: boolean; lockedBy: number | null } {
  const it = base[row];
  const whole = wholeOf(plan, row);
  const p = parts[part];
  const full = !!p && p.rows.length >= ROWS_PER_SLIP && !p.rows.some(r => r.source === row);
  if (!it) return { max: 0, full, lockedBy: null };
  if (whole != null) return { max: whole === part ? splitRowNet(it) : 0, full, lockedBy: whole === part ? null : whole };
  const current = movesOf(plan, row)[part - 1] ?? 0;
  const max = round2(Math.max(0, splitRemainder(base, plan, row)) + current);
  return { max, full, lockedBy: null };
}

/**
 * 分け台の数字盤・PC の鍵盤の 1 押し（大王 10-30「照这版做」＋追加 ①: 画面の数字盤と PC の数字・Enter・Esc を両方）。
 * 返すのは新しい打ちかけの字。小数は 2 位まで・先頭の 0 は 1 つ・8 桁まで。
 */
export function splitPadInput(buffer: string, key: string): string {
  if (key === 'Backspace') return buffer.slice(0, -1);
  if (key === '.') return buffer.includes('.') ? buffer : (buffer === '' ? '0.' : buffer + '.');
  if (!/^[0-9]$/.test(key)) return buffer;
  const dot = buffer.indexOf('.');
  if (dot >= 0 && buffer.length - dot > 2) return buffer;
  if (buffer.replace('.', '').length >= 8) return buffer;
  if (buffer === '0') return key;
  return buffer + key;
}

/** 分け台で分けられる枚数の上限（D 草稿 v1 の「＋ もう 1 枚分ける」は 3 枚まで） */
export const MAX_SPLIT_PARTS = 3;

/** 同じ行へ戻してよいか（品名・単価・ダスト率・税区分が同じ）。違えば別の行のまま戻す */
function sameSplitLine(a: SlipFormItem, b: SlipFormItem): boolean {
  return (a.productId ?? null) === (b.productId ?? null) && a.productName === b.productName
    && num(a.unitPrice) === num(b.unitPrice) && num(withRateText(a).dustRate) === num(withRateText(b).dustRate)
    && (a.priceTaxMode ?? 'EXCL') === (b.priceTaxMode ?? 'EXCL');
}

/** 重さから金額を計算し直せる行（足し合わせてよい行） */
function weighedLine(it: SlipFormItem): boolean {
  return splitBaseWeight(it) > 0 && !isManualAmountItem(it);
}

/**
 * 切り離した枚を元の表へ戻す（拆単 B2・第三節 12 条）。
 * 同じ行なら重さを足す（分けたときの総重量の和＝元の総重量なので、ダストも金額も元の行と同じに計算し直される）。
 * 無ければ空いている行へ、無ければ末尾へ。手で足した行もここを通るので失わない。
 * 🔴 金額のみの調整行（運賃など）と重さの無い行は足さない：重さからは金額を作り直せないので、足すと金額が消える（A 審 F4）。
 */
export function mergeSplitBack(target: SlipFormItem[], moved: SlipFormItem[], applyFiveYenRounding = true): SlipFormItem[] {
  const rows = [...target];
  for (const m of moved) {
    if (!isSubmittableItem(m)) continue;
    const at = !weighedLine(m) ? -1 : rows.findIndex(r => weighedLine(r) && sameSplitLine(r, m));
    if (at >= 0) {
      const r = rows[at];
      const add = (x: string | undefined, y: string | undefined) => (num(x) || num(y) ? text(num(x) + num(y)) : '');
      rows[at] = line({
        ...withRateText(r),
        grossWeight: add(r.grossWeight, m.grossWeight),
        emptyWeight: add(r.emptyWeight, m.emptyWeight),
        weightDeduction: add(r.weightDeduction, m.weightDeduction),
      }, applyFiveYenRounding);
      continue;
    }
    const blank = rows.findIndex(r => !isSubmittableItem(r));
    // 🔴 別の枚の行は別の伝票の行 id を持っている。元の伝票へそのまま送ると保存が他の伝票の行を指す
    const fresh = { ...m, itemId: undefined };
    if (blank >= 0) rows[blank] = fresh;
    else rows.push(fresh);
  }
  return rows;
}

/** 切り離したタブのまとまり（{@code splitOrigin} から組み立てる純関数・タブは再読込でも id が変わらない）。 */
export interface SplitGroupTab {
  id: string;
  slipStatus?: string | null;
  savedSlipId?: number | null;
  continuationSlips?: { status: string }[];
  split?: TabSplit;
  slipType?: string;
  splitOrigin?: { tabId: string; part: number; gen?: string };
  /** 元のタブがいま何回目の分け方か。消す・新規で無くなり、前の客の枚はまとまりから外れる（A 審 F1） */
  splitGen?: string;
}
export interface SplitGroupMember { tabId: string; no: number }
export interface SplitGroup {
  originId: string;
  /** 元のタブが先頭・あとは枚の順。no は伝票の番号（1 始まり・店員が分け台で見た番号） */
  members: SplitGroupMember[];
  /** 伝票の枚数（元のタブが同じお客様で分けていればその枚も数える） */
  slips: number;
}

/** このタブは、いまの元のタブから切り離した枚か（同じタブ id でも、消した後の次の客とは結ばない） */
export function isSplitChildOf(child: SplitGroupTab, origin: SplitGroupTab): boolean {
  return child.splitOrigin?.tabId === origin.id && child.splitOrigin.gen === origin.splitGen;
}

/** そのタブが属するまとまり。元のタブが閉じられた・切り離した枚が無いなら null（普通のタブ） */
export function splitGroupOf(tabs: readonly SplitGroupTab[], tabId: string): SplitGroup | null {
  const self = tabs.find(t => t.id === tabId);
  if (!self) return null;
  const originId = self.splitOrigin?.tabId ?? self.id;
  const origin = tabs.find(t => t.id === originId);
  if (!origin) return null;
  const children = tabs.filter(t => isSplitChildOf(t, origin))
    .sort((a, b) => (a.splitOrigin?.part ?? 0) - (b.splitOrigin?.part ?? 0));
  // 前の客の枚は、もう普通のタブ（元のタブが新規になった後で自分から元へ戻さない）
  if (children.length === 0 || (self.splitOrigin && !isSplitChildOf(self, origin))) return null;
  const members = [{ tabId: originId, no: 1 }, ...children.map(c => ({ tabId: c.id, no: (c.splitOrigin?.part ?? 0) + 1 }))];
  const originSlips = tabSplitSizes({ split: origin.split, slipType: origin.slipType })?.length ?? 1;
  return { originId, members, slips: originSlips + children.length };
}

export type SplitReturnBlock = 'printed' | 'originSaved' | 'saved';

/**
 * 元へ戻せない理由。印刷した伝票は戻せない（10-26・第 19 条）。保存した別の枚は伝票が残るので、作廃してから戻す
 * （作廃した枚は戻せる＝出口）。
 * 🔴 元のタブが保存済みなら戻さない（窓の判断・A 審 F5）：署名が伝票に結ばれると受付の一覧に出ず、PC から失効を判定できない。
 * 戻すと変わった明細に 1 人目の署名が残る（194 ❌）。出口は別々の伝票のまま進める（印刷は止めない）。
 */
/**
 * 同じ方でした（第 20 条）: 枚を 1 つのタブへ併せる。行は足し合わせない —— 紙は 2 枚のまま、各枚の金額も
 * 併せる前と 1 円も変えない（行を足すと 5 円切り捨てが変わる）。印紙・台帳はまとまりで合算（同じお客様の分け方）。
 */
export function splitWithSameChild(split: TabSplit | undefined, items: SlipFormItem[], moved: SlipFormItem[]): TabSplit {
  const cur = split ? upgradeTabSplit(split) : { base: items.filter(isSubmittableItem), plan: null };
  const plan = cur.plan ? addSplitPart(cur.plan) : newSplitPlan(cur.base);
  const k = plan.parties.length - 1;
  const rows = moved.filter(isSubmittableItem).map(r => ({ ...r, itemId: undefined }));
  const width = plan.parties.length - 1;
  const whole = cur.base.map((_, i) => plan.whole?.[i] ?? null);
  const wdAt = cur.base.map((_, i) => plan.wdAt?.[i] ?? 0);
  return {
    base: [...cur.base, ...rows],
    plan: {
      ...plan,
      moves: [...cur.base.map((_, i) => plan.moves[i] ?? Array<number>(width).fill(0)), ...rows.map(() => Array<number>(width).fill(0))],
      whole: [...whole, ...rows.map(() => k)],
      wdAt: [...wdAt, ...rows.map(() => k)],
    },
  };
}

export function splitReturnBlock(child: SplitGroupTab, origin: SplitGroupTab): SplitReturnBlock | null {
  const printed = (t: SplitGroupTab) => isReprintStatus(t.slipStatus) || (t.continuationSlips ?? []).some(c => isReprintStatus(c.status));
  // 枚の側の作廃は「紙が出た」ではない（戻す途中で作廃した枚は押し直せる）
  const spent = (s?: string | null) => s !== 'VOID' && isReprintStatus(s);
  if (printed(origin) || spent(child.slipStatus) || (child.continuationSlips ?? []).some(c => spent(c.status))) return 'printed';
  // 保存しただけなら買取は戻せる（裁定 194・札で番号を見せて枚を作廃）。販売は開き直しが無いので今まで通り
  if (origin.slipType === 'SALE') {
    if (origin.savedSlipId != null) return 'originSaved';
    if (child.savedSlipId != null && child.slipStatus !== 'VOID') return 'saved';
  }
  return null;
}

/** 元へ戻すと作廃する枚の番号（札に出す）。もう作廃した枚は数えない */
export function splitReturnVoidNos(child: {
  savedSlipId?: number | null; savedSlipNo?: number | string | null; slipStatus?: string | null;
  continuationSlips?: { slipNo: number; status: string }[];
}): string[] {
  const first = child.savedSlipId != null && child.slipStatus !== 'VOID' && child.savedSlipNo != null ? [String(child.savedSlipNo)] : [];
  return [...first, ...(child.continuationSlips ?? []).filter(c => c.status !== 'VOID').map(c => String(c.slipNo))];
}

export interface SplitReturnRow { name: string; from: number; to: number; yen?: boolean }

/** 札の 1 行（「銅A 30 → 45」「運賃 ¥-1,000 → ¥-1,500」） */
export function splitReturnRowText(r: SplitReturnRow): string {
  const f = (n: number) => (r.yen ? `¥${n.toLocaleString('ja-JP')}` : String(n));
  return `${r.name} ${f(r.from)} → ${f(r.to)}`;
}

/** 元へ戻すと変わる行（総重量。重さの無い行は金額）。元に無かった行は from 0 */
export function splitReturnRows(before: readonly SlipFormItem[], after: readonly SlipFormItem[]): SplitReturnRow[] {
  const sum = (rows: readonly SlipFormItem[], pick: (r: SlipFormItem) => number) => {
    const m = new Map<string, number>();
    for (const r of rows.filter(isSubmittableItem)) m.set(r.productName, (m.get(r.productName) ?? 0) + pick(r));
    return m;
  };
  const diff = (pick: (r: SlipFormItem) => number) => {
    const was = sum(before, pick);
    return [...sum(after, pick)].filter(([name, to]) => (was.get(name) ?? 0) !== to).map(([name, to]) => ({ name, from: was.get(name) ?? 0, to }));
  };
  return [
    ...diff(r => num(r.grossWeight)),
    ...diff(r => (splitBaseWeight(r) > 0 ? 0 : num(r.amount))).map(r => ({ ...r, yen: true })),
  ];
}
