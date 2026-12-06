/**
 * 売鉄記録 v7（裁定 261〔仮番〕）の一覧の判断。仕切書 1 枚（日 × 買主）＝ 1 行。
 *
 * <p>直し方・保存・確認の判断は {@link ./saleInspection}（裁定 258）がそのまま持つ。ここが持つのは
 * 「1 行に何を出すか」—— 当社 kg・買主 kg・差・合計・状態の札・絞り込み —— だけで、画面は並べて呼ぶだけ。</p>
 */
import type { InspectionPayment, InspectionSlip } from '../api/salesRecords';
import { groupOriginalCount } from './saleLedgerOriginals';
import {
  baselineLines, baselineNet, checkable, computeLine, computeSlipTotals, slipState, statementMatch,
  type DraftLine, type SlipGroup, type SlipState, type StatementMatch,
} from './saleInspection';
import type { DueBasis } from '../api/salesRecords';

/**
 * 行の状態の札（固定の幅で出す・111）。
 * old＝起点（11-01）より前で、まだ仕切書と照合していない組。どの数にも入れないが、開けば直せる・確定できる。
 */
export type LedgerState = 'wait' | 'diff' | 'done' | 'locked' | 'unposted' | 'legacy' | 'old';
/**
 * 上の絞り。fixed＝直した（当社の計量の写しがある＝一度でも明細を直した）。
 * payWait＝確定した組で、まだ残がある（起点より前で入金の記録が無いものは入れない）／paid＝払い終えた
 */
export type LedgerFilter = 'all' | 'wait' | 'diff' | 'done' | 'payWait' | 'paid' | 'fixed' | 'unposted' | 'noOriginal';
export const LEDGER_FILTERS: readonly LedgerFilter[] = ['all', 'wait', 'diff', 'done', 'payWait', 'paid', 'fixed', 'unposted', 'noOriginal'];

/**
 * 入金の状態。none＝売掛金が立っていない／wait＝1 円も入っていない（起点から）／part＝一部／paid＝払い終えた／
 * norecord＝起点より前で入金の記録が無い（その頃は入金をこの系統で付けていなかった。「未収」と言わない）
 */
export type PayState = 'none' | 'wait' | 'part' | 'paid' | 'norecord';
/** 札の種類（状態の札＋確定した組は入金で言い換える） */
export type LedgerPillKind = LedgerState | 'payWait' | 'part' | 'paid' | 'overdue' | 'overdueProvisional';

/** 起点と今日（yyyy-MM-dd）。起点が空なら（旧い後端）全部を数える */
export interface LedgerContext {
  ledgerStart?: string | null; today?: string;
  /** 伝票ごとの生きている仕切書の原本。null・無し＝分からない（旧い後端）。「原本なし」と数えない */
  originalsBySlip?: ReadonlyMap<number, readonly number[]> | null;
}

/** 入金 1 回（組の中の伝票へ充てた分を足したもの） */
export interface LedgerPayment extends InspectionPayment { slipIds: number[] }

export interface LedgerRow {
  key: string;
  date: string;
  customerId: number | null;
  customerName: string;
  slipIds: number[];
  /** 車番（同じ番号は 1 つ・0 と空は「—」） */
  plates: string[];
  /** いちばん上の品名と、それ以外の品名の数 */
  firstName: string;
  moreNames: number;
  /** 当社の計量の正味（直す前の写し・写しが無ければ今の明細＝まだ直していない） */
  ourKg: number;
  /** 買主の正味。仕切書を打った・直した・確定したときだけ（それまでは分からないので null） */
  buyerKg: number | null;
  /** 買主 − 当社。分からなければ null */
  diffKg: number | null;
  /** 今の明細で計算した税込の合計 */
  total: number;
  statement: number | null;
  match: StatementMatch;
  state: LedgerState;
  /** 一度でも明細を直した伝票がある */
  changed: boolean;
  /** いま確定できる伝票 */
  checkableIds: number[];
  unpostedCount: number;
  pay: PayState;
  /** 売掛金の合計・入金済み（売掛金が無ければ 0） */
  receivableTotal: number;
  paid: number;
  /** 残。wait・part・paid のときだけ（none・norecord は分からないので null） */
  rest: number | null;
  /** 残っている伝票のいちばん早い入金予定日 */
  dueDate: string | null;
  /** その入金予定日の出どころ（分からなければ null） */
  dueBasis: DueBasis | null;
  /** 系統が仮に置いた期日（買主の条件も人の変更も無い）。期日超過は同じに数え、言い方だけ変える */
  dueProvisional: boolean;
  overdue: boolean;
  payments: LedgerPayment[];
  /** 残っている伝票（伝票番号順）。入金を充てる順 */
  openSlipIds: number[];
  openSlips: { slipId: number; rest: number }[];
  /** 生きている仕切書の原本の枚数。分からなければ null */
  originals: number | null;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const num = (v: number | null | undefined) => (v == null || !Number.isFinite(Number(v)) ? 0 : Number(v));

/** 当社の正味（写しがあれば写し・無ければ DB の今の明細） */
export function ourNetOf(s: InspectionSlip): number {
  const base = baselineNet(s.baselineJson);
  if (base != null) return base;
  return r2(s.items.reduce((a, it) => a + num(it.netWeight), 0));
}

/**
 * 組の状態。上から順に当てる:
 * 旧い仕入名義だけ → legacy ／ 売上に入っていない伝票がある → unposted ／
 * 全部が錠（請求書・入金・記帳）→ locked ／ 全部が確定か錠 → done ／
 * 仕切書を打って合っていない → diff ／ それ以外 → wait
 */
export function ledgerState(states: SlipState[], match: StatementMatch, beforeStart = false): LedgerState {
  const live = states.filter(s => s !== 'legacy');
  if (live.length === 0) return 'legacy';
  if (live.includes('unposted')) return 'unposted';
  if (live.every(s => s === 'locked')) return 'locked';
  if (live.every(s => s === 'checked' || s === 'locked')) return 'done';
  if (beforeStart) return 'old';
  if (match === 'ng' || match === 'frac') return 'diff';
  return 'wait';
}

export function ledgerRow(
  g: SlipGroup, linesOf: (slipId: number) => DraftLine[] | undefined, statement: number | null, ctx: LedgerContext = {},
): LedgerRow {
  const states: SlipState[] = [];
  let ourKg = 0; let curKg = 0; let total = 0; let changed = false; let unpostedCount = 0;
  const checkableIds: number[] = [];
  const plates: string[] = [];
  const names: string[] = [];
  for (const s of g.slips) {
    const lines = linesOf(s.slipId) ?? [];
    const st = slipState(s, lines);
    states.push(st);
    if (checkable(st)) checkableIds.push(s.slipId);
    if (st === 'unposted') unpostedCount += 1;
    if (s.baselineJson) changed = true;
    ourKg += ourNetOf(s);
    const totals = computeSlipTotals(lines, s.taxRate);
    curKg += totals.net;
    total += totals.total;
    const plate = (s.plateNo ?? '').trim();
    const shown = plate === '' || plate === '0' ? '—' : plate;
    if (!plates.includes(shown)) plates.push(shown);
    for (const l of lines) { const nm = l.name.trim(); if (nm && !names.includes(nm)) names.push(nm); }
  }
  const match = statementMatch(statement, total);
  const beforeStart = !!ctx.ledgerStart && g.date < ctx.ledgerStart;
  const state = ledgerState(states, match, beforeStart);
  const known = changed || statement != null || state === 'done' || state === 'locked';
  const buyerKg = known ? r2(curKg) : null;
  return {
    key: g.key, date: g.date, customerId: g.customerId, customerName: g.customerName, slipIds: g.slips.map(s => s.slipId),
    plates, firstName: names[0] ?? '', moreNames: Math.max(0, names.length - 1),
    ourKg: r2(ourKg), buyerKg, diffKg: buyerKg == null ? null : r2(buyerKg - ourKg),
    total, statement, match, state, changed, checkableIds, unpostedCount,
    ...payOf(g.slips, beforeStart, ctx.today ?? ''),
    originals: groupOriginalCount(g.slips.map(s => s.slipId), ctx.originalsBySlip),
  };
}

function payOf(slips: InspectionSlip[], beforeStart: boolean, today: string) {
  let receivableTotal = 0; let paid = 0; let any = false;
  let dueDate: string | null = null;
  let dueBasis: DueBasis | null = null;
  const openSlips: { slipId: number; rest: number }[] = [];
  const merged = new Map<number, LedgerPayment>();
  for (const s of slips) {
    const r = s.receivable;
    if (!r) continue;
    any = true;
    receivableTotal += num(r.total);
    paid += num(r.paid);
    if (num(r.paid) < num(r.total)) {
      openSlips.push({ slipId: s.slipId, rest: num(r.total) - num(r.paid) });
      if (r.dueDate && (dueDate == null || r.dueDate < dueDate)) { dueDate = r.dueDate; dueBasis = r.dueBasis ?? null; }
    }
    for (const p of r.payments ?? []) {
      const m = merged.get(p.paymentId);
      // 振込手数料として締めた分（261③）は通帳の額（allocated）と分けて足す
      if (m) { m.allocated += num(p.allocated); m.fee = num(m.fee) + num(p.fee); m.slipIds.push(s.slipId); }
      else merged.set(p.paymentId, { ...p, allocated: num(p.allocated), fee: num(p.fee), slipIds: [s.slipId] });
    }
  }
  let pay: PayState;
  if (!any || receivableTotal <= 0) pay = 'none';
  else if (paid >= receivableTotal) pay = 'paid';
  else if (paid > 0) pay = 'part';
  else pay = beforeStart ? 'norecord' : 'wait';
  const rest = pay === 'wait' || pay === 'part' || pay === 'paid' ? Math.max(0, receivableTotal - paid) : null;
  const overdue = (pay === 'wait' || pay === 'part') && dueDate != null && today !== '' && dueDate < today;
  const payments = [...merged.values()].sort((a, b) => (a.paymentDate < b.paymentDate ? -1 : a.paymentDate > b.paymentDate ? 1 : a.paymentId - b.paymentId));
  // 記録なし（起点より前・入金の記録が無い）の組に入金予定日を言わない —— 「その日に入る」は入金待ちと言うのと同じ（裁定 263「旧い組を『入金待ち』と書かない」）
  if (pay === 'norecord') { dueDate = null; dueBasis = null; }
  return { pay, receivableTotal, paid, rest, dueDate, dueBasis, dueProvisional: isProvisionalDue(dueBasis), overdue, payments, openSlips, openSlipIds: openSlips.map(o => o.slipId) };
}

const isSettledState = (row: LedgerRow) => row.state === 'done' || row.state === 'locked';

/**
 * 札。確定した組は入金で言い換える（期日超過＞払い終えた＞一部＞入金待ち）。記録なし・売掛金なしは状態の札のまま。
 * 過ぎたのが仮の期日（買主の条件が未設定）なら overdueProvisional —— 字と一言だけが違い、数え方・色・幅は overdue と同じ
 */
export function ledgerPill(row: LedgerRow): LedgerPillKind {
  if (!isSettledState(row)) return row.state;
  if (row.overdue) return row.dueProvisional ? 'overdueProvisional' : 'overdue';
  if (row.pay === 'paid') return 'paid';
  if (row.pay === 'part') return 'part';
  if (row.pay === 'wait') return 'payWait';
  return row.state;
}

/** 入金待ちの残の合計（絞りの釦に出す） */
export function ledgerRestSum(rows: LedgerRow[]): number {
  return rows.reduce((a, r) => a + (ledgerFilterHit(r, 'payWait') ? num(r.rest) : 0), 0);
}

/** 入金待ちで絞ったときだけ並べ替える: 入金予定日の早い順（期日超過は今日より前なので自然に上・同じなら元の順）。他は元の配列のまま */
export function sortLedgerRows(rows: LedgerRow[], filter: LedgerFilter): LedgerRow[] {
  if (filter !== 'payWait') return rows;
  return rows.map((r, i) => ({ r, i })).sort((a, b) => {
    const da = a.r.dueDate ?? '9999'; const db = b.r.dueDate ?? '9999';
    if (da !== db) return da < db ? -1 : 1;
    return a.i - b.i;
  }).map(x => x.r);
}

/** 当社の計量（直す前の写し）から何を直したか。品名ごとに比べる */
export type LedgerChange =
  | { kind: 'removed' | 'added' | 'split'; name: string; kg: number }
  | { kind: 'kg' | 'price'; name: string; from: number; to: number };

export function describeChanges(baselineJson: string | null, lines: DraftLine[]): LedgerChange[] {
  if (!baselineJson) return [];
  const before = new Map<string, { kg: number; price: number | null }>();
  for (const b of baselineLines(baselineJson)) {
    const name = b.productName.trim();
    const m = before.get(name);
    if (m) m.kg = r2(m.kg + b.net); else before.set(name, { kg: r2(b.net), price: b.unitPrice });
  }
  const after = new Map<string, { kg: number; price: number | null }>();
  const splits: LedgerChange[] = [];
  for (const l of lines) {
    const name = l.name.trim();
    const kg = computeLine(lines, l).net;
    if (l.splitOf && !before.has(name)) { splits.push({ kind: 'split', name, kg: r2(kg) }); continue; }
    const m = after.get(name);
    if (m) m.kg = r2(m.kg + kg); else after.set(name, { kg: r2(kg), price: l.price });
  }
  const out: LedgerChange[] = [];
  for (const [name, b] of before) {
    const a = after.get(name);
    if (!a) { out.push({ kind: 'removed', name, kg: b.kg }); continue; }
    if (a.kg !== b.kg) out.push({ kind: 'kg', name, from: b.kg, to: a.kg });
    if (a.price != null && b.price != null && Number(a.price) !== Number(b.price)) out.push({ kind: 'price', name, from: Number(b.price), to: Number(a.price) });
  }
  for (const [name, a] of after) if (!before.has(name)) out.push({ kind: 'added', name, kg: a.kg });
  return [...out, ...splits];
}

export function ledgerFilterHit(row: LedgerRow, filter: LedgerFilter): boolean {
  switch (filter) {
    case 'all': return true;
    case 'fixed': return row.changed;
    case 'done': return isSettledState(row);
    case 'payWait': return isSettledState(row) && (row.pay === 'wait' || row.pay === 'part');
    case 'paid': return row.pay === 'paid';
    // 確定したのに原本が 1 枚も無い仕切（確定は原本なしでも止めない。後で付ける分をここで拾う）。枚数が分からなければ当てない
    case 'noOriginal': return isSettledState(row) && row.originals === 0;
    default: return row.state === filter;
  }
}

/** 札ごとの数（絞りの釦に出す） */
export function ledgerCounts(rows: LedgerRow[]): Record<LedgerFilter, number> {
  const out = Object.fromEntries(LEDGER_FILTERS.map(f => [f, 0])) as Record<LedgerFilter, number>;
  for (const r of rows) for (const f of LEDGER_FILTERS) if (ledgerFilterHit(r, f)) out[f] += 1;
  return out;
}

/** 次に手を付ける組（仕切待ち・差額あり）。今の組の次から一周して探す */
export function nextOpenKey(rows: LedgerRow[], currentKey: string | null): string | null {
  const start = currentKey == null ? 0 : rows.findIndex(r => r.key === currentKey) + 1;
  const order = [...rows.slice(start), ...rows.slice(0, start)];
  return order.find(r => r.key !== currentKey && (r.state === 'wait' || r.state === 'diff'))?.key ?? null;
}

/** 監査の操作名を文の鍵へ（知らない操作は null＝生の名前をそのまま出す） */
const AUDIT_KEYS: Record<string, string> = {
  CREATE: 'saleLedger.audit.create',
  UPDATE: 'saleLedger.audit.update',
  PRINT: 'saleLedger.audit.print',
  CANCEL_PRINT: 'saleLedger.audit.cancelPrint',
  VOID: 'saleLedger.audit.void',
  RESTORE: 'saleLedger.audit.restore',
  CORRECT_SLIP_TYPE: 'saleLedger.audit.correctType',
  SALE_CONFIRM: 'saleLedger.audit.saleConfirm',
  CANCEL_SALE_CONFIRM: 'saleLedger.audit.cancelSaleConfirm',
  SALE_CORRECT: 'saleLedger.audit.correct',
  SALE_CHECK: 'saleLedger.audit.check',
  SALE_UNCHECK: 'saleLedger.audit.uncheck',
  SALE_PAYMENT_VOID: 'saleLedger.audit.paymentVoid',
  SALE_PAYMENT_FEE: 'saleLedger.audit.paymentFee',
  SALE_PAYMENT_REALLOC: 'saleLedger.audit.paymentRealloc',
  LEDGER_CONFIRM: 'saleLedger.audit.ledger',
  CANCEL_LEDGER: 'saleLedger.audit.cancelLedger',
  VBA_UPDATE: 'saleLedger.audit.vba',
  SALE_TAX_ACK: 'saleLedger.audit.taxAck',
};
export function auditSentenceKey(action: string): string | null {
  return AUDIT_KEYS[action] ?? null;
}

export interface PaymentSpread {
  /** この入金を充てている組（表に在る分だけ・日付の古い順） */
  groups: { key: string; date: string; customerName: string; allocated: number }[];
  /** 表に無い組へ充てている分（期間の外の組など）。どこにも充てていない分は入れない */
  unseen: number;
  /** どの組にも充てていない分（線主 11-11 (b): 「ほかの組」と分けて言う） */
  unapplied: number;
}

/**
 * 入金 1 本が、どの組へいくら充たっているか。取り消すとこの全部から外れるので、押す前に並べて見せる
 * （線主 11-11: 取消はまるごと・連帯する組と額を先に言う）。
 */
export function paymentSpread(rows: LedgerRow[], paymentId: number): PaymentSpread {
  const groups: PaymentSpread['groups'] = [];
  let amount = 0;
  let unapplied = 0;
  for (const r of rows) {
    const p = r.payments.find(x => x.paymentId === paymentId);
    if (!p) continue;
    amount = p.amount;
    unapplied = Math.max(0, num(p.unapplied));
    groups.push({ key: r.key, date: r.date, customerName: r.customerName, allocated: p.allocated });
  }
  groups.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const seen = groups.reduce((sum, g) => sum + g.allocated, 0);
  return { groups, unseen: Math.max(0, amount - seen - unapplied), unapplied };
}

/** 取り消すと外れる組の数（表に在る組＋表に無い組をまとめて 1）。どこにも充てていない分は組ではないので数えない */
export const spreadGroupCount = (sp: PaymentSpread): number => sp.groups.length + (sp.unseen > 0 ? 1 : 0);

/** 系統が仮に置いた期日か（買主の条件も人の変更も無く、翌月末／伝票日＋30 日のまま） */
export function isProvisionalDue(basis: DueBasis | null | undefined): boolean {
  return basis === 'NEXT_MONTH_END' || basis === 'PLUS_30';
}

export type TermsUnsetKey = 'saleLedger.pay.termsUnset' | 'saleLedger.pay.termsUnsetMonthEnd' | 'saleLedger.pay.termsUnsetPlus30' | 'saleLedger.pay.termsUnsetMixed';
/**
 * 締め・支払日が未設定のときの一文（線主 11-11: 仮に置いている日を、実際に通った枝で言う・字を決め打ちしない）。
 * <b>残っている</b>売掛金の出どころだけを見る（払い終えた組は数えない）: 翌月末だけ／伝票日＋30 日だけ／両方／仮は無い（人が変えた・請求ルール）。
 * 組が在って全部払い終えていれば、仮の期日はもう無いので「未設定」とだけ言う（線主 11-12・払い終えた組の入金予定日は「—」）。
 * 記録なし（旧い組）も残っている組に数えない —— 仮の期日を言うと「入金待ち」と言うのと同じになる（裁定 263 の適用・線主 11-12）。
 * 売掛金がまだ無ければ、これから立つ分の既定（買主が分かれば翌月末・分からなければ伝票日＋30 日）。
 */
export function termsUnsetKey(rows: readonly Pick<LedgerRow, 'pay' | 'dueBasis'>[], hasCustomer: boolean): TermsUnsetKey {
  const open = rows.filter(r => r.pay !== 'paid' && r.pay !== 'norecord');
  if (rows.length > 0 && open.length === 0) return 'saleLedger.pay.termsUnset';
  const known = open.map(r => r.dueBasis).filter((b): b is DueBasis => b != null);
  const monthEnd = known.includes('NEXT_MONTH_END');
  const plus30 = known.includes('PLUS_30');
  if (monthEnd && plus30) return 'saleLedger.pay.termsUnsetMixed';
  if (monthEnd) return 'saleLedger.pay.termsUnsetMonthEnd';
  if (plus30) return 'saleLedger.pay.termsUnsetPlus30';
  if (known.length > 0) return 'saleLedger.pay.termsUnset';
  return hasCustomer ? 'saleLedger.pay.termsUnsetMonthEnd' : 'saleLedger.pay.termsUnsetPlus30';
}

/** 期日超過の言い方。仮の期日なら「仮の期日を過ぎています」（数え方は同じ）。超過でなければ null */
export function overdueWordsKey(row: Pick<LedgerRow, 'overdue' | 'dueProvisional'>): 'saleLedger.pay.overdueMark' | 'saleLedger.pay.overdueProvisional' | null {
  if (!row.overdue) return null;
  return row.dueProvisional ? 'saleLedger.pay.overdueProvisional' : 'saleLedger.pay.overdueMark';
}

/** 一覧の残にかざしたときの一言（入金予定日。仮ならそう言う）。期日が無ければ null */
export function dueTitleKey(row: Pick<LedgerRow, 'dueDate' | 'dueProvisional'>): 'saleLedger.pay.dueTitle' | 'saleLedger.pay.dueTitleProvisional' | null {
  if (!row.dueDate) return null;
  return row.dueProvisional ? 'saleLedger.pay.dueTitleProvisional' : 'saleLedger.pay.dueTitle';
}

/** 買主ごとの入金の錠: 送っている・残を読み直している（syncing）／読み直せなかった（stale） */
export type PaySync = 'syncing' | 'stale';
export interface PayButtonFace {
  /** 押すと何が起きるか: 入金を送る／何も（読み直し中）／残を読み直す */
  mode: 'send' | 'syncing' | 'resync';
  disabled: boolean;
  labelKey: 'saleLedger.pay.record' | 'saleLedger.pay.syncing' | 'saleLedger.pay.resync';
  /** 琥珀色（読み直せなかった）。それ以外は青 */
  warn: boolean;
  /** かざしたときの一言: 読み直せなかった理由／送れない理由（文は呼ぶ側の場面で決める）／無し */
  title: 'stale' | 'notReady' | null;
}
/**
 * 「入金を記録」の釦の 3 つの顔（買主カードと抽屉で同じ判断・A #1547/#1549）。
 * 錠が先: 読み直し中は押せない・読み直せなかったら「残を読み直す」（いつでも押せる）・錠が無ければ送れるかどうか。
 */
export function payButtonFace(sync: PaySync | null | undefined, ready: boolean): PayButtonFace {
  if (sync === 'syncing') return { mode: 'syncing', disabled: true, labelKey: 'saleLedger.pay.syncing', warn: false, title: null };
  if (sync === 'stale') return { mode: 'resync', disabled: false, labelKey: 'saleLedger.pay.resync', warn: true, title: 'stale' };
  return { mode: 'send', disabled: !ready, labelKey: 'saleLedger.pay.record', warn: false, title: ready ? null : 'notReady' };
}

/** 入金を記録してよい組（確定した・または起点より前の組で、まだ残がある） */
export const canRecordPayment = (row: LedgerRow) => row.openSlips.length > 0 && (isSettledState(row) || row.state === 'old');

export interface BuyerSummary {
  customerId: number;
  customerName: string;
  /** 確定した組の金額の和 */
  confirmed: number;
  paid: number;
  /** 入金待ちの残（起点より前の記録なしは入れない） */
  rest: number;
  /** 仕切待ち・差額ありの組の数 */
  waiting: number;
  overdue: boolean;
  /** 期日を過ぎた組が全部「仮の期日」（約束した日を過ぎた組が 1 つでもあれば false） */
  overdueProvisional: boolean;
  rows: LedgerRow[];
}

/** 買主ごとの合計（一覧に出ている順） */
export function buyerSummaries(rows: LedgerRow[]): BuyerSummary[] {
  const map = new Map<number, BuyerSummary>();
  for (const r of rows) {
    if (r.customerId == null) continue;
    let b = map.get(r.customerId);
    if (!b) { b = { customerId: r.customerId, customerName: r.customerName, confirmed: 0, paid: 0, rest: 0, waiting: 0, overdue: false, overdueProvisional: false, rows: [] }; map.set(r.customerId, b); }
    b.rows.push(r);
    if (isSettledState(r)) b.confirmed += r.total;
    b.paid += r.paid;
    if (ledgerFilterHit(r, 'payWait')) b.rest += num(r.rest);
    if (r.state === 'wait' || r.state === 'diff') b.waiting += 1;
    if (r.overdue) {
      b.overdueProvisional = r.dueProvisional && (b.overdueProvisional || !b.overdue);
      b.overdue = true;
    }
  }
  return [...map.values()];
}

/** 買主の入金を充てられる組（古い日から）。preset＝最初から選んでおく（起点からの入金待ち） */
export function payableRows(rows: LedgerRow[], customerId: number): { row: LedgerRow; preset: boolean }[] {
  return rows.filter(r => r.customerId === customerId && canRecordPayment(r))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map(row => ({ row, preset: ledgerFilterHit(row, 'payWait') }));
}

/** 入金を渡した順に充てた見通し（後端の充て方と同じ）。over＝残を超えた分（後端は止める） */
export function allocationPreview(amount: number, slips: { slipId: number; rest: number }[]) {
  let left = Math.max(0, Math.floor(num(amount)));
  const open = slips.reduce((a, s) => a + Math.max(0, s.rest), 0);
  const plan: { slipId: number; amount: number }[] = [];
  for (const s of slips) {
    if (left <= 0) break;
    const take = Math.min(left, Math.max(0, s.rest));
    if (take > 0) { plan.push({ slipId: s.slipId, amount: take }); left -= take; }
  }
  return { plan, open, over: left };
}

/** 売掛金の読み直しは後端が一度に 500 枚まで（{@code SalesInspectionService.receivablesOf}）。年度で見ると 1 人の買主で超える */
export const RECEIVABLES_BATCH = 500;

/** 並びを崩さず size 個ずつに分ける（size は 1 以上） */
export function chunksOf<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * 入金の送信が失敗したとき、後端で入金が<b>立ったかどうか分からない</b>か（Codex P1 #1550）。
 * 返事が無い（通信切れ・時間切れ）・5xx（代理の 502/504 は後端が commit した後でも返る）は「分からない」:
 * 同じ請求の鍵を残して押し直しを 1 本に畳ませ、錠は外さず残を読み直す。4xx は後端が断った（取引は巻き戻った）。
 */
export function paymentOutcomeUncertain(error: unknown): boolean {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  return typeof status !== 'number' || status >= 500;
}
