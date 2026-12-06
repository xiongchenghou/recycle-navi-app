import { CASH_COUNT_MAX, CASH_DAILY_DENOMS, countsToDenoms, countsTotal, denomsToCounts } from '../utils/cashDaily';
import type { CashDailyApi } from './cashDaily';
import type {
  CashCountRequest, CashClosed, CashDailyErrorCode, CashDaySummary, CashOpening, CashStampOut, CashOpeningRequest, CashReconcile, CashSpentRows, ReplenishRequest,
  CashDenomKey, CashDenoms, CashExpenseAmend, DayChangeItem, LedgerChange, ReplenishChange, ReplenishKind, ReplenishLine, ReplenishRow, ReplenishToday, SettlementDraft,
} from '../types/cashDaily';

const DENOM_KEY_LIST: CashDenomKey[] = ['yen10000', 'yen5000', 'yen1000', 'yen500', 'yen100', 'yen50', 'yen10', 'yen5', 'yen1'];
/** 符号つきのまま（denomsToCounts は負を 0 にする） */
const signedCountsOf = (d: CashDenoms | null | undefined) => DENOM_KEY_LIST.map(k => Math.trunc(d?.[k] ?? 0));

/**
 * 現金日結（新）の後端契約 v1 を<b>忠実に真似る</b>メモリ上の実装（後端が未実装の間の開発用・試験用）。
 * 契約どおりの挙動だけを持つ: 面額から合計を決める／補充は「総枚数を target にする」差分の流水・同じ idempotencyKey は最初の結果・
 * baseVersion が古ければ REPLENISH_STALE・累計が負になれば REPLENISH_NEGATIVE／下書きは baseUpdatedAt が違えば DRAFT_CONFLICT・16KB 超は 400。
 * 🔴 本物ではない。本物が落ちたら cashDailyApi に差し替える（画面は CashDailyApi だけを知る）。
 */
type CashReconcileRowLike = import('../types/cashDaily').CashReconcileRow;

export class MockApiError extends Error {
  readonly response: { status: number; data: { status: number; error: string; code?: CashDailyErrorCode; message: string } & Record<string, unknown> };
  constructor(status: number, message: string, code?: CashDailyErrorCode, extra: Record<string, unknown> = {}) {
    super(message);
    this.response = { status, data: { status, error: message, code, message, ...extra } };
  }
}

const DRAFT_MAX_BYTES = 16 * 1024;
const SAMPLE_OPERATOR = '見本';

export interface MockSeed {
  /** ③ と突合の見本（無ければ空） */
  spent?: CashSpentRows;
  reconcile?: CashReconcile;
  /** 補充の累計の初期値（全日に当てる見本）。無ければ 0 */
  replenish?: { counts: number[] };
  /** 初期資金の見本（手填済みの扱い・全日）。無ければ手填なし（EMPTY） */
  opening?: { counts: number[] };
  /** 数えた枚数の草稿の見本（全日）。無ければ草稿なし */
  draftCounted?: number[];
  /** 未決算の日の式の版。既定 3（伝票合計を引き、印紙代は決算時に取り出す）。2＝実付額を引く旧い日を真似る */
  formulaVersion?: 2 | 3;
}

export function createCashDailyMock(seed: MockSeed = {}, now: () => Date = () => new Date()): CashDailyApi {
  const openings = new Map<string, CashOpening>();
  const replenish = new Map<string, MockDay>();
  const drafts = new Map<string, SettlementDraft>();
  const closedDays = new Map<string, CashClosed>();
  const seededDraftsSeen = new Set<string>();
  /** v3 ④ STEP 1「印紙代を取り出した」（日付ごと・押した時の額） */
  const stampOuts = new Map<string, { amount: number; count: number; takenBy: string; takenAt: string }>();
  let seq = 1;
  // 出納帳の見本行への操作（契約 F・A）。本物はサーバが分類し直す。ここでは「直した行・消した行」を重ねて返す
  const cancelledLedger = new Set<number>();
  const checkedOverlay = new Map<number, { at: string; by: string } | null>();
  /** 補記した伝票 → 見本の出納帳 id */
  const addedLedger = new Map<number, number>();
  /** 今日の変更（見本）: この見本の上で行った取消・補記だけを積む */
  const changes: DayChangeItem[] = [];
  const change = (kind: 'LEDGER_CANCEL' | 'LEDGER_ADD' | 'LEDGER_MOVE_OUT' | 'EXPENSE_MOVE_OUT', reason: string | null): DayChangeItem => ({
    at: stamp(), by: SAMPLE_OPERATOR, area: kind === 'EXPENSE_MOVE_OUT' ? 'EXPENSE' : 'LEDGER', kind, removal: kind === 'LEDGER_CANCEL', before: null, after: null,
    amount: null, difference: null, expectedDelta: null, slipNo: null, label: null, reason, afterClose: false, otherDate: null,
  });
  /** 見本の経費への操作: 直した金額と履歴・取り消した id */
  const expenseAmends = new Map<number, { amount: number; history: CashExpenseAmend[] }>();
  const cancelledExpenses = new Set<number>();

  const stamp = () => {
    const d = now();
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`;
  };
  const hhmm = () => stamp().slice(11, 16);

  /** ② の 1 日（草稿 v3）: 見本の初期枚数 base（行の無い分）＋記録。記録の行は消しても配列に残る（line の番号は変わらない） */
  type MockRec = { id: number; time: string; operator: string; kind: ReplenishKind; notes: string | null; lines: ReplenishLine[]; history: ReplenishRow['history'] };
  type MockDay = { version: number; base: number[]; recs: MockRec[]; deleted: Map<number, { at: string; by: string }>; changes: ReplenishChange[]; keys: Map<string, ReplenishToday> };
  const dayState = (date: string): MockDay => {
    let s = replenish.get(date);
    if (!s) {
      s = { version: 0, base: seed.replenish?.counts.slice() ?? new Array<number>(9).fill(0), recs: [], deleted: new Map(), changes: [], keys: new Map() };
      replenish.set(date, s);
    }
    return s;
  };
  const netOf = (lines: readonly ReplenishLine[]) => DENOM_KEY_LIST.map(k => lines.filter(l => !l.deleted && l.denomination === k).reduce((n, l) => n + (l.direction === 'IN' ? l.count : -l.count), 0));
  const amountOfCounts = (c: readonly number[]) => c.reduce((sum, n, i) => sum + n * CASH_DAILY_DENOMS[i], 0);
  const linesOf = (inC: readonly number[], outC: readonly number[]): ReplenishLine[] => {
    const lines: ReplenishLine[] = [];
    inC.forEach((n, i) => { if (n > 0) lines.push({ line: lines.length, denomination: DENOM_KEY_LIST[i], direction: 'IN', count: n, deleted: false, deletedAt: null, deletedBy: null }); });
    outC.forEach((n, i) => { if (n > 0) lines.push({ line: lines.length, denomination: DENOM_KEY_LIST[i], direction: 'OUT', count: n, deleted: false, deletedAt: null, deletedBy: null }); });
    return lines;
  };
  const kindOfDelta = (delta: readonly number[]): ReplenishKind => {
    const pos = delta.some(n => n > 0); const neg = delta.some(n => n < 0);
    return pos && neg ? 'EXCHANGE' : neg ? 'OUT' : 'IN';
  };
  const totalsOf = (s: MockDay) => {
    const t = s.base.slice();
    for (const r of s.recs) if (!s.deleted.has(r.id)) netOf(r.lines).forEach((n, i) => { t[i] += n; });
    return t;
  };
  /** 取り消すを出すか: 今の状態がその変更の直後のままか（後端 changesOf と同じ考え） */
  const undoableNow = (s: MockDay, c: ReplenishChange): boolean => {
    if (c.undone || c.undoOf !== null) return false;
    const rec = s.recs.find(r => r.id === c.depositId);
    if (!rec) return false;
    const line = c.line === null ? undefined : rec.lines[c.line];
    switch (c.type) {
      case 'ADD': return !s.deleted.has(rec.id);
      case 'DELETE': return s.deleted.has(rec.id);
      case 'LINE_DELETE': return !s.deleted.has(rec.id) && !!line?.deleted;
      case 'LINE_EDIT': return !s.deleted.has(rec.id) && !!line && !line.deleted;
      default: return false;
    }
  };
  const view = (date: string): ReplenishToday => {
    const s = dayState(date);
    const totals = totalsOf(s);
    const inT = s.base.map(n => Math.max(0, n)); const outT = new Array<number>(9).fill(0);
    for (const r of s.recs) if (!s.deleted.has(r.id)) for (const l of r.lines) {
      if (l.deleted) continue;
      const i = DENOM_KEY_LIST.indexOf(l.denomination);
      if (l.direction === 'IN') inT[i] += l.count; else outT[i] += l.count;
    }
    const rowOf = (r: MockRec): ReplenishRow => {
      const net = netOf(r.lines);
      return { id: r.id, time: r.time, operator: r.operator, delta: countsToDenoms(net), amount: amountOfCounts(net), notes: r.notes, history: r.history, kind: r.kind, lines: r.lines.map(l => ({ ...l })) };
    };
    return {
      date, version: s.version, totals: countsToDenoms(totals), totalAmount: amountOfCounts(totals),
      rows: s.recs.filter(r => !s.deleted.has(r.id)).map(rowOf).reverse(),
      cancelled: s.recs.filter(r => s.deleted.has(r.id)).map(r => {
        const row = rowOf(r); const d = s.deleted.get(r.id)!;
        return { id: r.id, time: r.time, operator: r.operator, delta: row.delta, amount: row.amount, cancelledAt: d.at, cancelledBy: d.by, reason: null, restorable: true };
      }).reverse(),
      inTotals: countsToDenoms(inT), outTotals: countsToDenoms(outT),
      negative: DENOM_KEY_LIST.filter((_, i) => totals[i] < 0),
      changes: s.changes.map(c => ({ ...c, undoable: undoableNow(s, c) })),
    };
  };
  /** ② を書いた後: 世代を進めて応答を返す（冪等キーがあれば控える） */
  const wrote = (date: string, key?: string) => {
    const s = dayState(date);
    s.version += 1;
    const out = view(date);
    if (key) s.keys.set(key, out);
    return out;
  };
  const logChange = (s: MockDay, c: Omit<ReplenishChange, 'id' | 'at' | 'by' | 'undone' | 'undoable' | 'undoOf'> & { undoOf?: number | null }) => {
    s.changes.unshift({ id: seq++, at: stamp(), by: SAMPLE_OPERATOR, undone: false, undoable: false, ...c, undoOf: c.undoOf ?? null });
    if (c.undoOf != null) { const o = s.changes.find(x => x.id === c.undoOf); if (o) o.undone = true; }
  };
  const findRec = (id: number | string) => {
    for (const [date, s] of replenish) {
      const rec = s.recs.find(r => r.id === Number(id));
      if (rec) return { date, s, rec };
    }
    throw new MockApiError(404, 'この補充は見つかりません', 'REPLENISH_NOT_FOUND');
  };
  const addRec = (date: string, kind: ReplenishKind, lines: ReplenishLine[], notes: string | null) => {
    const s = dayState(date);
    const rec: MockRec = { id: seq++, time: hhmm(), operator: SAMPLE_OPERATOR, kind, notes, lines, history: [] };
    s.recs.push(rec);
    logChange(s, { type: 'ADD', depositId: rec.id, amount: amountOfCounts(netOf(lines)), line: null, from: null, to: null, reason: notes });
  };
  const deleteRec = (id: number | string, undoOf: number | null) => {
    const { date, s, rec } = findRec(id);
    if (s.deleted.has(rec.id)) return view(date);
    s.deleted.set(rec.id, { at: stamp(), by: SAMPLE_OPERATOR });
    logChange(s, { type: 'DELETE', depositId: rec.id, amount: amountOfCounts(netOf(rec.lines)), line: null, from: null, to: null, reason: null, undoOf });
    return wrote(date);
  };
  const restoreRec = (id: number | string, undoOf: number | null) => {
    const { date, s, rec } = findRec(id);
    if (!s.deleted.has(rec.id)) return view(date);
    s.deleted.delete(rec.id);
    // 手で戻したら、その記録を消した変更は取り消し済み
    for (const c of s.changes) if (c.type === 'DELETE' && c.depositId === rec.id && !c.undone) c.undone = true;
    logChange(s, { type: 'RESTORE', depositId: rec.id, amount: amountOfCounts(netOf(rec.lines)), line: null, from: null, to: null, reason: null, undoOf });
    return wrote(date);
  };
  const lineOp = (id: number | string, line: number, op: 'EDIT' | 'DELETE' | 'RESTORE', count: number | null, undoOf: number | null) => {
    const { date, s, rec } = findRec(id);
    if (s.deleted.has(rec.id)) throw new MockApiError(404, 'この補充は見つかりません', 'REPLENISH_NOT_FOUND');
    const l = rec.lines[line];
    if (!l) throw new MockApiError(404, 'この行は見つかりません', 'REPLENISH_LINE_NOT_FOUND');
    if (op === 'EDIT') {
      if (l.deleted) throw new MockApiError(409, '消した行は直せません', 'REPLENISH_LINE_DELETED');
      if (count === null || !Number.isInteger(count) || count < 1 || count > CASH_COUNT_MAX) throw new MockApiError(400, '枚数が正しくありません');
      if (l.count === count) return view(date);
      const from = l.count; l.count = count;
      logChange(s, { type: 'LINE_EDIT', depositId: rec.id, amount: amountOfCounts(netOf(rec.lines)), line, from, to: count, reason: null, undoOf });
    } else if (op === 'DELETE') {
      if (l.deleted) return view(date);
      l.deleted = true; l.deletedAt = stamp(); l.deletedBy = SAMPLE_OPERATOR;
      logChange(s, { type: 'LINE_DELETE', depositId: rec.id, amount: amountOfCounts(netOf(rec.lines)), line, from: l.count, to: l.count, reason: null, undoOf });
    } else {
      if (!l.deleted) return view(date);
      l.deleted = false; l.deletedAt = null; l.deletedBy = null;
      for (const c of s.changes) if (c.type === 'LINE_DELETE' && c.depositId === rec.id && c.line === line && !c.undone) c.undone = true;
      logChange(s, { type: 'LINE_RESTORE', depositId: rec.id, amount: amountOfCounts(netOf(rec.lines)), line, from: l.count, to: l.count, reason: null, undoOf });
    }
    return wrote(date);
  };
  /** 金種キーと値の検査。yen2000 は 422、整数でない・上限超は 400。負の整数は呼び出し側が決める（補充は 409・他は 400） */
  const rejectBadDenoms = (denoms: Record<string, number> | undefined, negative: 'bad-request' | 'allow') => {
    for (const [k, v] of Object.entries(denoms ?? {})) {
      if (k === 'yen2000') throw new MockApiError(422, '2000 円札は扱えません');
      if (!Number.isInteger(v) || v > CASH_COUNT_MAX || (v < 0 && negative === 'bad-request')) {
        throw new MockApiError(400, '枚数が正しくありません');
      }
    }
  };

  const seededOpening = (): CashOpening | null => seed.opening
    ? { amount: countsTotal(seed.opening.counts), source: 'MANUAL', hasDenominations: true, denominations: countsToDenoms(seed.opening.counts), setBy: SAMPLE_OPERATOR, setAt: stamp() }
    : null;
  const summary = (date: string): CashDaySummary => {
    const base = openings.get(date) ?? seededOpening() ?? { amount: 0, source: 'EMPTY' as const, hasDenominations: false };
    // 前回の結算（この日より前で最も近い結算）。後端の opening.referenceCarried* と同じ（読み取りだけ・式には入れない）
    const prevDate = [...closedDays.keys()].filter(d => d < date).sort().pop();
    const prev = prevDate ? closedDays.get(prevDate) : undefined;
    const opening: CashOpening = prev
      ? { ...base, referenceCarried: prev.countedTotal, referenceCarriedDate: prevDate,
          ...(prev.denominations && countsTotal(denomsToCounts(prev.denominations)) === prev.countedTotal && prev.countedTotal > 0
            ? { referenceCarriedDenominations: prev.denominations } : {}) }
      : base;
    const midDeposits = countsTotal(totalsOf(dayState(date)));
    const closed = closedDays.get(date);
    const formulaVersion = closed?.formulaVersion ?? seed.formulaVersion ?? 3;
    const { total: stampTotal, count: stampCount } = stampOf();
    // v3: 伝票合計を引く（印紙代は決算時に箱から取り出す）／v2: 実付額（印紙を引いた後）を引く
    const net = seed.spent?.total ?? 0;
    const purchaseSpent = formulaVersion >= 3 ? net + stampTotal : net;
    const out = stampOuts.get(date);
    const stampOut: CashStampOut | undefined = out ? { ...out, current: out.amount === stampTotal } : undefined;
    return {
      opening, midDeposits, purchaseSpent, expectedRemaining: opening.amount + midDeposits - purchaseSpent,
      formulaVersion, stampDeductionTotal: stampTotal, stampCount, ...(stampOut ? { stampOut } : {}),
      capabilities: { ledgerAmend: true }, ...(closed ? { closed } : {}),
    };
  };
  /** 見本の印紙代: ③ の行の印紙の合計と、印紙が付いた行の数（本物はサーバが束の合計で判定する） */
  const stampOf = () => {
    const rows = seed.spent?.rows ?? [];
    return { total: seed.spent?.stampDeductionTotal ?? 0, count: rows.filter(r => r.stampDeduction > 0).length };
  };

  return {
    async getDaySummary(date) { return summary(date); },
    async putOpening(req: CashOpeningRequest) {
      rejectBadDenoms(req.denominations as Record<string, number> | undefined, 'bad-request');
      const counts = denomsToCounts(req.denominations);
      const hasDenominations = req.denominations !== undefined;
      // 後端と同じく、決めた時の「前回の結算の残り」を控える（「この金額にする」の材料）
      const prevDate = [...closedDays.keys()].filter(d => d < req.date).sort().pop();
      const opening: CashOpening = {
        amount: hasDenominations ? countsTotal(counts) : Math.max(0, req.amount ?? 0),   // 面額があれば合計はサーバが決める
        source: 'MANUAL', hasDenominations,
        ...(hasDenominations ? { denominations: countsToDenoms(counts) } : {}),
        ...(req.notes ? { notes: req.notes.slice(0, 200) } : {}),
        setBy: SAMPLE_OPERATOR, setAt: stamp(),
        carriedAtSet: prevDate ? closedDays.get(prevDate)!.countedTotal : null, carriedFromAtSet: prevDate ?? null,
      };
      openings.set(req.date, opening);
      return opening;
    },
    async deleteOpening(date) { openings.set(date, { amount: 0, source: 'EMPTY', hasDenominations: false }); },

    async getReplenishToday(date) { return view(date); },
    async postReplenish(req: ReplenishRequest) {
      if (!req.idempotencyKey) throw new MockApiError(400, 'idempotencyKey が必要です');
      if ('kind' in req) {
        if (!['IN', 'OUT', 'EXCHANGE'].includes(req.kind)) throw new MockApiError(400, '種類が正しくありません');
        rejectBadDenoms(req.in as Record<string, number> | undefined, 'bad-request');
        rejectBadDenoms(req.out as Record<string, number> | undefined, 'bad-request');
        const replay = dayState(req.date).keys.get(req.idempotencyKey);
        if (replay) return replay;
        const inC = req.kind === 'OUT' ? new Array<number>(9).fill(0) : denomsToCounts(req.in);
        const outC = req.kind === 'IN' ? new Array<number>(9).fill(0) : denomsToCounts(req.out);
        const lines = linesOf(inC, outC);
        if (lines.length === 0) throw new MockApiError(400, '枚数を入れてください');
        if (req.kind === 'EXCHANGE' && (!inC.some(n => n > 0) || !outC.some(n => n > 0))) {
          throw new MockApiError(400, '両替は入れる・取り出すの両方に枚数を入れてください');
        }
        const reason = req.reason?.trim() || null;
        if (reason && reason.length > 100) throw new MockApiError(400, '理由は 100 字までです');
        addRec(req.date, req.kind, lines, reason);
        return wrote(req.date, req.idempotencyKey);
      }
      if ('add' in req) {
        rejectBadDenoms(req.add as Record<string, number>, 'bad-request');
        const replay = dayState(req.date).keys.get(req.idempotencyKey);
        if (replay) return replay;
        const delta = denomsToCounts(req.add);
        if (amountOfCounts(delta) <= 0) throw new MockApiError(400, '補充する枚数を入れてください');
        addRec(req.date, 'IN', linesOf(delta, new Array<number>(9).fill(0)), req.notes || '現金補充');
        return wrote(req.date, req.idempotencyKey);
      }
      rejectBadDenoms(req.target as Record<string, number>, 'allow');
      // 負の target は 409 REPLENISH_NEGATIVE（入力の負数・契約 C）。負の整数以外の不正は上で 400/422
      if (Object.values(req.target).some(v => (v ?? 0) < 0)) throw new MockApiError(409, '累計が負になります', 'REPLENISH_NEGATIVE');
      const s = dayState(req.date);
      const replay = s.keys.get(req.idempotencyKey);
      if (replay) return replay;                                                 // 同じ key の再送は最初の結果（二重増分にしない）
      if (req.baseVersion !== undefined && req.baseVersion !== s.version) {
        throw new MockApiError(409, '別の端末で更新されています', 'REPLENISH_STALE', { current: view(req.date) });
      }
      const target = denomsToCounts(req.target);
      const now0 = totalsOf(s);
      const delta = target.map((n, i) => n - now0[i]);
      if (delta.every(d => d === 0)) { const same = view(req.date); s.keys.set(req.idempotencyKey, same); return same; }   // 差が全 0 なら何も書かない
      addRec(req.date, kindOfDelta(delta), linesOf(delta.map(d => Math.max(0, d)), delta.map(d => Math.max(0, -d))), '現金補充の累計更新');
      return wrote(req.date, req.idempotencyKey);
    },

    async editReplenish({ id, counts }) {
      const { date, s, rec } = findRec(id);
      if (s.deleted.has(rec.id)) throw new MockApiError(404, 'この補充は見つかりません', 'REPLENISH_NOT_FOUND');
      const before = netOf(rec.lines);
      const after = signedCountsOf(counts);
      rec.history = [...(rec.history ?? []), { at: stamp(), by: SAMPLE_OPERATOR, amount: amountOfCounts(after), beforeAmount: amountOfCounts(before), before: countsToDenoms(before), after: countsToDenoms(after), reason: null }];
      rec.lines = linesOf(after.map(d => Math.max(0, d)), after.map(d => Math.max(0, -d)));
      logChange(s, { type: 'EDIT', depositId: rec.id, amount: amountOfCounts(after), line: null, from: null, to: null, reason: null });
      return wrote(date);
    },
    async deleteReplenish({ id }) { return deleteRec(id, null); },
    async restoreReplenish({ id }) { return restoreRec(id, null); },
    async editReplenishLine({ id, line, count }) { return lineOp(id, line, 'EDIT', count, null); },
    async deleteReplenishLine({ id, line }) { return lineOp(id, line, 'DELETE', null, null); },
    async restoreReplenishLine({ id, line }) { return lineOp(id, line, 'RESTORE', null, null); },
    async undoReplenishChange(changeId) {
      for (const [, s] of replenish) {
        const c = s.changes.find(x => x.id === changeId);
        if (!c) continue;
        if (!undoableNow(s, c) || c.depositId === null) throw new MockApiError(409, 'この変更は取り消せません', 'REPLENISH_UNDO_UNAVAILABLE');
        switch (c.type) {
          case 'ADD': return deleteRec(c.depositId, c.id);
          case 'DELETE': return restoreRec(c.depositId, c.id);
          case 'LINE_DELETE': return lineOp(c.depositId, c.line!, 'RESTORE', null, c.id);
          default: return lineOp(c.depositId, c.line!, 'EDIT', c.from, c.id);
        }
      }
      throw new MockApiError(409, 'この変更は取り消せません', 'REPLENISH_UNDO_UNAVAILABLE');
    },

    async getDraft(date) {
      const own = drafts.get(date);
      if (own || !seed.draftCounted || seededDraftsSeen.has(date)) return own ?? null;
      seededDraftsSeen.add(date);
      const seeded: SettlementDraft = { date, payload: { counted: seed.draftCounted, notes: '' }, updatedAt: stamp(), updatedBy: SAMPLE_OPERATOR };
      drafts.set(date, seeded);
      return seeded;
    },
    async putDraft({ date, payload, baseUpdatedAt }) {
      if (new TextEncoder().encode(JSON.stringify(payload)).length > DRAFT_MAX_BYTES) {
        throw new MockApiError(400, '下書きが大きすぎます（16KB まで）');
      }
      const current = drafts.get(date);
      if (current && baseUpdatedAt !== undefined && baseUpdatedAt !== current.updatedAt) {
        // 契約 v1.1: 409 の最新本体は current にまとめる（平らには置かない）
        throw new MockApiError(409, '別の方が更新しました', 'DRAFT_CONFLICT',
          { current: { updatedBy: current.updatedBy, updatedAt: current.updatedAt, payload: current.payload } });
      }
      const saved = { date, payload, updatedAt: stamp(), updatedBy: SAMPLE_OPERATOR };
      seededDraftsSeen.add(date);
      drafts.set(date, saved);
      return { updatedAt: saved.updatedAt, updatedBy: saved.updatedBy };
    },
    async deleteDraft(date) { seededDraftsSeen.add(date); drafts.delete(date); },

    async postCount(req: CashCountRequest) {
      rejectBadDenoms(req.denominations as Record<string, number> | undefined, 'bad-request');
      const notes = (req.notes ?? '').trim();
      if (notes.length > 200) throw new MockApiError(400, '備考は 200 字までです', 'NOTES_TOO_LONG');
      // 契約 E: サーバが権威的に再計算する。画面が見ていた理論残高と違えば 409 EXPECTED_CHANGED、差額があって備考が空なら 400
      const authoritative = summary(req.countDate).expectedRemaining;
      if (req.expectedTotalSeen !== undefined && req.expectedTotalSeen !== authoritative) {
        throw new MockApiError(409, '理論残高が変わりました', 'EXPECTED_CHANGED', { expectedTotal: authoritative });
      }
      if (req.countedTotal !== authoritative && notes === '') {
        throw new MockApiError(400, '差額があるときは備考が必要です', 'NOTES_REQUIRED');
      }
      seededDraftsSeen.add(req.countDate);                                       // 消した後に見本の草稿が蘇らない
      drafts.delete(req.countDate);                                              // 結算成功でその日の下書きは消える
      const base = summary(req.countDate);
      const formulaVersion = base.formulaVersion;
      const out = base.stampOut?.current ? base.stampOut : undefined;
      closedDays.set(req.countDate, {
        closedAt: stamp(), closedBy: SAMPLE_OPERATOR, countedTotal: req.countedTotal, denominations: req.denominations,
        ...(notes ? { notes } : {}), formulaVersion,
        components: {
          opening: base.opening.amount, midDeposits: base.midDeposits, purchaseSpent: base.purchaseSpent,
          expected: base.expectedRemaining, difference: req.countedTotal - base.expectedRemaining,
        },
        ...(formulaVersion >= 3 ? { stamp: {
          total: base.stampDeductionTotal ?? 0, count: base.stampCount ?? 0, takenBy: out?.takenBy ?? null, takenAt: out?.takenAt ?? null,
        } } : {}),
      });
      return { countDate: req.countDate, countedTotal: req.countedTotal, formulaVersion };
    },
    async markStampOut(date) {
      const { total, count } = stampOf();
      const row = { amount: total, count, takenBy: SAMPLE_OPERATOR, takenAt: stamp() };
      stampOuts.set(date, row);
      return { ...row, current: true };
    },
    async clearStampOut(date) {
      stampOuts.delete(date);
    },
    async getSpentRows(date) { return seed.spent ? { ...seed.spent, date } : { date, total: 0, stampDeductionTotal: 0, rows: [] }; },
    async getReconcile(date) {
      const base = seed.reconcile ? { ...seed.reconcile, date } : {
        date, ledgerSide: { count: 0, amount: 0, cashAmount: 0 }, slipSide: { count: 0, amount: 0 },
        missing: [], extra: [], mismatch: [], edited: [], crossDay: [], slipRows: [], ledgerRows: [],
      };
      const added = base.slipRows.filter(r => addedLedger.has(r.slipId) && !cancelledLedger.has(addedLedger.get(r.slipId) as number)).map(r => ({
        ledgerId: addedLedger.get(r.slipId) as number, slipId: r.slipId, slipNo: r.slipNo, customerName: r.customerName, amount: r.slipAmount,
        stampDeduction: r.stampDeduction, entryDate: date, paymentMethod: r.paymentMethod ?? 'CASH', edited: false, version: 0,
        confirmedAt: stamp(), operatorName: SAMPLE_OPERATOR, items: r.items, customerKana: r.customerKana, slipAmount: r.slipAmount,
      }));
      const ledgerRows = [...base.ledgerRows, ...added].filter(r => !cancelledLedger.has(r.ledgerId)).map(r => {
        const c = checkedOverlay.has(r.ledgerId) ? checkedOverlay.get(r.ledgerId) : undefined;
        return c === undefined ? r : { ...r, checked: c !== null, checkedAt: c?.at ?? null, checkedBy: c?.by ?? null };
      });
      const slipOf = new Map([
        ...base.slipRows.filter(r => r.ledgerId != null).map(r => [r.ledgerId as number, r] as const),
        ...base.slipRows.filter(r => addedLedger.has(r.slipId)).map(r => [addedLedger.get(r.slipId) as number, r] as const),
      ]);
      // 金額不符: 伝票合計と出納帳の記入が違う行（サーバが決める分類の見本）。印紙の差は説明であって不符ではない
      const mismatch = ledgerRows.flatMap(r => {
        const s = slipOf.get(r.ledgerId);
        return s && s.slipAmount !== r.amount ? [{ ...s, ledgerAmount: r.amount }] : [];
      });
      const cancelledSlips = base.slipRows.filter(r => r.ledgerId != null && cancelledLedger.has(r.ledgerId));
      const missing = [...base.missing.filter(r => !added.some(a => a.slipId === r.slipId)),
        ...cancelledSlips.map(r => ({ ...r, ledgerId: undefined, ledgerAmount: undefined, note: '出納帳に無い' }))];
      const sum = ledgerRows.reduce((a, r) => a + r.amount, 0);
      const outsideRows = base.outsideRows?.filter(o => o.kind !== 'EXPENSE' || !cancelledExpenses.has(o.expenseId ?? -1)).map(o => {
        const a = o.kind === 'EXPENSE' ? expenseAmends.get(o.expenseId ?? -1) : undefined;
        return a ? { ...o, amount: a.amount, history: [...(o.history ?? []), ...a.history] } : o;
      });
      return {
        ...base, ledgerRows, mismatch, missing, outsideRows,
        extra: base.extra.filter(r => r.ledgerId == null || !cancelledLedger.has(r.ledgerId)),
        edited: ledgerRows.filter(r => r.edited).map(r => ({ ...(slipOf.get(r.ledgerId) as CashReconcileRowLike), ledgerAmount: r.amount })).filter(r => r.slipId != null),
        ledgerSide: { count: ledgerRows.length, amount: sum, cashAmount: sum },
      };
    },
    async setLedgerChecked({ ledgerId, checked }) {
      checkedOverlay.set(ledgerId, checked ? { at: stamp(), by: SAMPLE_OPERATOR } : null);
      return { ledgerId, checked };
    },
    async addLedgerEntry(slipId) {
      const s = seed.reconcile?.slipRows.find(r => r.slipId === slipId);
      if (!s) throw new MockApiError(404, '伝票がありません');
      addedLedger.set(slipId, 90000 + slipId);
      cancelledLedger.delete(90000 + slipId);
      changes.push({ ...change('LEDGER_ADD', null), slipNo: String(s.slipNo), amount: s.slipAmount });
      return { warning: null };
    },
    async getLedgerChanges() { return [] as LedgerChange[]; },
    async cancelLedgerEntry({ ledgerId, reason }) {
      if (reason.trim() === '' || reason.trim().length > 200) throw new MockApiError(400, '取消の理由は 1〜200 字で書いてください');
      cancelledLedger.add(ledgerId);                                              // 二度押しも 200
      changes.push(change('LEDGER_CANCEL', reason.trim()));
      return { warning: null };
    },
    async getDayChanges() {
      return { closedAt: null, afterCloseCount: 0, items: [...changes] };
    },
    async amendExpense({ expenseId, amount, reason }) {
      const o = seed.reconcile?.outsideRows?.find(r => r.kind === 'EXPENSE' && r.expenseId === expenseId);
      if (!o || cancelledExpenses.has(expenseId)) throw new MockApiError(404, 'この経費は見つかりません');
      if (o.locked) throw new MockApiError(409, '現金支払済み費用の金額は変更できません');
      if (reason.trim() === '' || reason.trim().length > 200) throw new MockApiError(400, '理由を入力してください');
      if (!Number.isInteger(amount) || amount <= 0) throw new MockApiError(400, '金額は 1 円以上の整数で入力してください');
      const cur = expenseAmends.get(expenseId);
      const before = cur?.amount ?? o.amount;
      if (before === amount) return {};
      expenseAmends.set(expenseId, { amount, history: [...(cur?.history ?? []), { at: stamp(), by: SAMPLE_OPERATOR, beforeAmount: before, amount, reason: reason.trim() }] });
      return {};
    },
    async cancelExpense({ expenseId, reason }) {
      const o = seed.reconcile?.outsideRows?.find(r => r.kind === 'EXPENSE' && r.expenseId === expenseId);
      if (!o || cancelledExpenses.has(expenseId)) throw new MockApiError(404, 'この経費は見つかりません');
      if (o.locked) throw new MockApiError(409, '現金支払済み費用は取り消せません');
      if (reason.trim() === '') throw new MockApiError(400, '理由を入力してください');
      cancelledExpenses.add(expenseId);
    },
    // 別の日へ移す（見本）: この日の表から消え、今日の変更に 1 行。束をまとめる・移した先の日に出すのは本物のサーバだけ
    async moveLedgerEntry({ ledgerId, toDate, reason }) {
      if (reason.trim() === '') throw new MockApiError(400, '理由を入力してください');
      if (cancelledLedger.has(ledgerId)) throw new MockApiError(404, 'この記入は見つかりません');
      cancelledLedger.add(ledgerId);
      changes.push({ ...change('LEDGER_MOVE_OUT', reason.trim()), otherDate: toDate });
      return {};
    },
    async moveExpense({ expenseId, toDate, reason }) {
      const o = seed.reconcile?.outsideRows?.find(r => r.kind === 'EXPENSE' && r.expenseId === expenseId);
      if (!o || cancelledExpenses.has(expenseId)) throw new MockApiError(404, 'この経費は見つかりません');
      if (o.locked) throw new MockApiError(409, '現金支払済み費用は別の日へ移せません');
      if (reason.trim() === '') throw new MockApiError(400, '理由を入力してください');
      cancelledExpenses.add(expenseId);
      changes.push({ ...change('EXPENSE_MOVE_OUT', reason.trim()), otherDate: toDate, amount: o.amount, before: o.amount });
      return {};
    },
  };
}
