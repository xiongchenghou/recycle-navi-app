/**
 * 現金日結（新）の画面まわりの判断（日付の移動・読み書きの門・決算の前提・決算済みの表示）。
 * 旧日結の「残すべき機能」一覧（CASH-LEGACY-PAGE-KEEP-LIST-20261007）の ①②③⑥⑫⑬⑭ を新画面へ移すための純粋関数。
 * JSX に条件を書かない（画面の描画テストが無い所で条件が腐らないように）。
 */
import { denomsToCounts, emptyCounts, miscountHints, type CashCounts, type CashDailyFigures, type MiscountHint } from './cashDaily';
import type { CashClosed, CashDaySummary } from '../types/cashDaily';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function parseIso(date: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function toIso(dt: Date): string {
  return dt.toISOString().slice(0, 10);
}

/** 正しい YYYY-MM-DD か（実在しない日付も弾く） */
export function isIsoDate(text: string | null | undefined): text is string {
  return !!text && ISO_DATE.test(text) && toIso(parseIso(text)) === text;
}

/** 画面に出す日: URL の ?date= が正しく、今日より先でなければそれ。他は今日 */
export function resolveCashDate(requested: string | null | undefined, today: string): string {
  return isIsoDate(requested) && requested <= today ? requested : today;
}

/** n 日ずらす（月・年をまたぐ） */
export function shiftDate(date: string, days: number): string {
  const dt = parseIso(date);
  dt.setUTCDate(dt.getUTCDate() + days);
  return toIso(dt);
}

export interface CashDayNav {
  prev: string;
  /** 明日が今日を超えるなら null（未来日へは行かない） */
  next: string | null;
  isToday: boolean;
  isPast: boolean;
}

/** 前日・翌日・今日かどうか（旧日結 ③: 月をまたいで移れる・今日より先へは行けない・今日なら「今日へ」を隠す） */
export function cashDayNav(date: string, today: string): CashDayNav {
  const next = shiftDate(date, 1);
  return { prev: shiftDate(date, -1), next: next <= today ? next : null, isToday: date === today, isPast: date < today };
}

export interface CashStripDay { date: string; day: number; weekday: number; future: boolean; today: boolean; selected: boolean }

/** 日付条（旧日結 ②）: 選んだ日の月の全日。未来日は押せない・今日に印・選んだ日を強調。weekday は 0=日曜 */
export function cashMonthStrip(date: string, today: string): CashStripDay[] {
  const first = parseIso(`${date.slice(0, 7)}-01`);
  const days: CashStripDay[] = [];
  for (const dt = new Date(first); dt.getUTCMonth() === first.getUTCMonth(); dt.setUTCDate(dt.getUTCDate() + 1)) {
    const iso = toIso(dt);
    days.push({ date: iso, day: dt.getUTCDate(), weekday: dt.getUTCDay(), future: iso > today, today: iso === today, selected: iso === date });
  }
  return days;
}

/** 月の選択（input type=month の値 YYYY-MM）→ その月で開く日。今月なら今日、過去の月なら末日、未来の月は今日 */
export function dateForMonth(month: string, today: string): string {
  if (!/^\d{4}-\d{2}$/.test(month) || month >= today.slice(0, 7)) return today;
  const first = parseIso(`${month}-01`);
  first.setUTCMonth(first.getUTCMonth() + 1);
  first.setUTCDate(0);
  return toIso(first);
}

/** HTTP の状態番号（axios の形・モックの MockApiError の形のどちらでも）。取れなければ null */
export function httpStatusOf(error: unknown): number | null {
  const e = error as { response?: { status?: unknown }; status?: unknown } | null | undefined;
  const s = e?.response?.status ?? e?.status;
  return typeof s === 'number' ? s : null;
}

/**
 * 読み込みの失敗の種類（旧日結 ①⑭）。409 は「盲点検の実施中で金額を見せられない」＝失敗ではなく警告、
 * それ以外は失敗（再読込の釦）。
 */
export function cashLoadFailure(error: unknown): 'read-blocked' | 'error' {
  return httpStatusOf(error) === 409 ? 'read-blocked' : 'error';
}

/** 書き込みが 410 ＝ 旧来の現金記録の書き込みが退役した（以後この画面の入力を全部止める・旧日結 ⑭） */
export function isWriteRetired(error: unknown): boolean {
  return httpStatusOf(error) === 410;
}

/** 決算を押す前に止める理由（旧日結 ⑫: 数えた合計が 0 以下なら決算させない）。無ければ null */
export function settlePrecheck(countedTotal: number): 'counted-empty' | null {
  return countedTotal <= 0 ? 'counted-empty' : null;
}

/**
 * ④ の下の「数え違い」の目安。判定は ④ に<b>いま見えている枚数の合計</b>で止める：
 * ④ が空のうち（差額が「−あるはずの全額」になるだけ）と、枚数の無い旧い結算を開いたとき（表は空なのに保存合計の差額が残る）は出さない。
 */
export function countedMiscountHints(shownCountedTotal: number, difference: number): MiscountHint[] {
  return settlePrecheck(shownCountedTotal) ? [] : miscountHints(difference);
}

/**
 * ④ に何を見せるか（旧日結 ⑬）。決算済みで「入れ直し」中でなければ、保存された日結の枚数（読むだけ）。
 * それ以外は手元の入力（草稿）。決算済みなのに草稿の空の枚数を見せると、差額が「−全額」に化ける。
 */
export function countedForView(closed: CashClosed | null, reentering: boolean, draft: CashCounts): CashCounts {
  if (!closed || reentering) return draft;
  return closed.denominations ? denomsToCounts(closed.denominations) : emptyCounts();
}

/**
 * ① 初期資金へ前回の結算の残り（④ の枚数）を写すか（大王 2026-10-16「頭天晚上剩下的钱＝第二天初始资金、随时可改」）。
 * 写すのは: まだ決算していない日・初期資金が手で入れられていない（source=EMPTY）・前回の結算の枚数がサーバから来た とき。
 * 間に結算の無い日があっても、サーバが最も近い結算を返す。一度も結算が無ければ写さない（空のまま）。
 * 写した値は保存しない（手で直すと保存・決算するときに保存）。だから前の日を入れ直すと、まだ手で直していない日は追従する。
 */
export function carryOverOpening(summary: Pick<CashDaySummary, 'opening' | 'closed'> | null): { counts: CashCounts; fromDate: string } | null {
  if (!summary || summary.closed) return null;
  const o = summary.opening;
  if (o.source !== 'EMPTY' || !o.referenceCarriedDate || !o.referenceCarriedDenominations) return null;
  const counts = denomsToCounts(o.referenceCarriedDenominations);
  return counts.some(n => n > 0) ? { counts, fromDate: o.referenceCarriedDate } : null;
}

/**
 * 手で決めた ① の後で、前回の結算の残りが変わったか（v3 草稿 ケース B「この金額にする」・大王 2026-10-16）。
 * 出すのは: 初期資金が手で決めてある（MANUAL）・前回の結算の枚数がサーバから来た・決めた時の控え（carriedAtSet／carriedFromAtSet）が
 * 今の前回の結算と違う（前の日を入れ直した／間の日が決算された）・いまの ① の合計が前回の残りと違う とき。
 * 🔴 保存した ① は勝手に変えない —— 釦を押したときだけ写す（写したら ① の合計が同じになるので消える）。
 * 控えの無い行（null・古い保存）は「決めた時に前回の結算が無かった」と同じに扱う。
 */
export function openingFollowUp(
  summary: Pick<CashDaySummary, 'opening'> | null, currentTotal: number,
): { counts: CashCounts; amount: number; fromDate: string } | null {
  if (!summary) return null;
  const o = summary.opening;
  if (o.source !== 'MANUAL' || o.referenceCarried == null || !o.referenceCarriedDate || !o.referenceCarriedDenominations) return null;
  const changed = (o.carriedAtSet ?? null) !== o.referenceCarried || (o.carriedFromAtSet ?? null) !== o.referenceCarriedDate;
  if (!changed || currentTotal === o.referenceCarried) return null;
  const counts = denomsToCounts(o.referenceCarriedDenominations);
  return counts.some(n => n > 0) ? { counts, amount: o.referenceCarried, fromDate: o.referenceCarriedDate } : null;
}

/**
 * 計算条（と決算で送る expected）に出す数字。各塊（①②③④）の合計は今の値のまま（#875 Codex P2: 塊の明細と食い違わせない）。
 * - 決算済み・決算の後に修正なし（postCloseChanges.count が 0）: 決算した時に保存した組成項（#867 Codex P1）。
 *   旧式（formulaVersion 1）の行は保存の無い項が null で来るので、その項だけ今の値を使う。
 * - 🔴 決算済み・決算の後に ①②・出納帳が直された（v3 大王 2026-10-16）: <b>今の数字</b>で計算し直す（差額が自動で変わる）。
 *   ④ は保存された実測のまま。旧式で決算した日はサーバが旧式で組んだ expectedRemaining を使う（新式で読むと別の数字になる）。
 *   決算の記録そのものは動かさない（橙の箱で「決算したときの差額 → いまの差額」を並べる）。
 * - 旧式で決算した日の入れ直し: 本来あるはずの額はサーバが旧式で出した summary.expectedRemaining（後端の再決算も旧式で組む）。
 * - それ以外（未決算・新式の日の入れ直し）: 今の値。
 */
export function calcBarFigures(
  closed: CashClosed | null, reentering: boolean, live: CashDailyFigures,
  summary: (Pick<CashDaySummary, 'formulaVersion' | 'expectedRemaining'> & Partial<Pick<CashDaySummary, 'postCloseChanges'>>) | null,
): CashDailyFigures {
  const withDiff = (f: Omit<CashDailyFigures, 'difference' | 'status'>, difference = f.countedTotal - f.expected): CashDailyFigures =>
    ({ ...f, difference, status: difference === 0 ? 'balanced' : difference < 0 ? 'short' : 'over' });
  if (!closed) return live;
  if (reentering) {
    return isLegacyReenter(closed, reentering, summary) ? withDiff({ ...live, expected: summary!.expectedRemaining }) : live;
  }
  const c = (closed.components ?? {}) as Partial<Record<keyof CashClosed['components'], number | null>>;
  const pick = (v: number | null | undefined, fallback: number) => (typeof v === 'number' ? v : fallback);
  const countedTotal = pick(closed.countedTotal, live.countedTotal);
  if ((summary?.postCloseChanges?.count ?? 0) > 0) {
    const legacy = closed.formulaVersion === 1 && summary?.formulaVersion === 1;
    return withDiff({ ...live, countedTotal, expected: legacy ? summary!.expectedRemaining : live.expected });
  }
  const expected = pick(c.expected, live.expected);
  return withDiff({
    initTotal: pick(c.opening, live.initTotal),
    topTotal: pick(c.midDeposits, live.topTotal),
    spent: pick(c.purchaseSpent, live.spent),
    expected, countedTotal,
  }, pick(c.difference, countedTotal - expected));
}

/** 旧式（formulaVersion 1）で決算した日を入れ直している最中か（サーバもその日を旧式で読んでいるときだけ） */
export function isLegacyReenter(
  closed: CashClosed | null, reentering: boolean, summary: Pick<CashDaySummary, 'formulaVersion'> | null,
): boolean {
  return !!closed && reentering && closed.formulaVersion === 1 && summary?.formulaVersion === 1;
}

/**
 * 本物の接口で「決算する」を止めるか。新式（formulaVersion 2 以上）が動いていない日は止める（旧口径で誤った日結を残さない）。
 * ただし旧式で決算した日の入れ直しは通す: 後端の saveCashCount はその日を旧式のまま組み直す（歴史日は旧式）。
 */
export function liveSettleBlocked(
  live: boolean, summary: Pick<CashDaySummary, 'formulaVersion'> | null, closed: CashClosed | null, reentering: boolean,
): boolean {
  return live && (summary?.formulaVersion ?? 1) < 2 && !isLegacyReenter(closed, reentering, summary);
}

/** 入力を止めるか。決算済みの日は ④ だけ止める（「入れ直し」中は開ける）。①② は決算後も直せる（v3） */
export function cashInputsLocked(closed: CashClosed | null, reentering: boolean, writeRetired: boolean): { opening: boolean; counted: boolean } {
  if (writeRetired) return { opening: true, counted: true };
  // v3: ①② は決算後も直せる（差額は自動で計算し直し、「決算後に修正あり」で知らせる）。④ は「入れ直す」の中だけ
  return { opening: false, counted: closed !== null && !reentering };
}

/**
 * 時刻の表示（HH:mm）。契約は "HH:mm" だが、本番の後端は補充の流水・③ の行に日時（2026-10-09T18:13:53.475805）を返す。
 * どちらが来ても HH:mm に揃える。読めなければ空。
 */
export function clockTime(text: string | null | undefined): string {
  if (!text) return '';
  const m = /(?:^|T|\s)(\d{2}:\d{2})/.exec(text);
  return m ? m[1] : '';
}

/**
 * v3（大王 2026-10-18）④ STEP 1「印紙代を取り出す」の状態。判断はここだけ（JSX に条件を埋めない）。
 * - off: 旧い計算（formulaVersion 2 以下）の日。STEP も印紙代の行も出さない
 * - none: 印紙代の無い日（「今日は印紙代なし」）
 * - todo: まだ取り出していない、または取り出した後に印紙代の合計が変わった（新しい額でもう一度）
 * - done: 今の額で取り出した（決算前・入れ直し中は取り消せる）
 * - settled: 決算済みの日。決算した時の印紙代を見せるだけ（取り消し・押し直しは出さない）
 * 額と件数はサーバの値（5 万円超の判定・束の合計は画面で決めない）。
 */
export type StampStep =
  | { kind: 'off' }
  | { kind: 'none' }
  | { kind: 'todo' | 'done' | 'settled'; total: number; count: number };

export function stampStep(
  summary: Pick<CashDaySummary, 'formulaVersion' | 'stampDeductionTotal' | 'stampCount' | 'stampOut'> | null,
  closed: CashClosed | null, reentering: boolean,
): StampStep {
  if ((summary?.formulaVersion ?? 1) < 3) return { kind: 'off' };
  if (closed && !reentering) {
    const s = closed.stamp;
    return s && s.total > 0 ? { kind: 'settled', total: s.total, count: s.count } : { kind: 'none' };
  }
  const total = summary?.stampDeductionTotal ?? 0;
  const count = summary?.stampCount ?? 0;
  if (total <= 0) return { kind: 'none' };
  return { kind: summary?.stampOut?.current ? 'done' : 'todo', total, count };
}
