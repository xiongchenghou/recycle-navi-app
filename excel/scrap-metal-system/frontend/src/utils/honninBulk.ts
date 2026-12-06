/**
 * 本人確認書をまとめて落とす（大王 2026-11-18 問答卡・D 稿 N82XUTBLjpxxB569FLz9KW）の<b>判断</b>。
 *
 * <p>画面（`components/legalLedger/HonninBulkSection.tsx`）は描くだけにして、
 * 「どの日を次に落とすか」「主釦は押せるか・何と書くか」「進み具合を何と言うか」はここで決める
 * （判断を JSX に埋めると誰も守れない —— `.claude/rules/frontend.md`）。</p>
 *
 * <p>契約の正本は後端 `HonninKakuninBulkService`。Jackson の non_null で null の欄は消えるので、
 * 0 件の日の `slipNoFrom/To` は<b>欄ごと無い</b>。</p>
 */

export type BulkFormat = 'PDF' | 'ZIP';

export interface BulkDay {
  /** YYYY-MM-DD */
  date: string;
  count: number;
  slipNoFrom?: number;
  slipNoTo?: number;
}

export interface BulkExcluded {
  voided: number;
  sale: number;
  unprinted: number;
  deleted: number;
  /** 印刷済の買取なのに台帳にまだ行が無い伝票（紙を作れない） */
  notInLedger: number;
}

export interface BulkPlan {
  from: string;
  to: string;
  total: number;
  files: number;
  days: BulkDay[];
  excluded: BulkExcluded;
}

export interface BulkHistoryRow {
  batchId: string;
  /** YYYY-MM-DDTHH:mm:ss（JST・後端が書いた時刻） */
  startedAt: string;
  operatorName?: string;
  /** 期間でまとめて（PERIOD）の期間。探して選ぶ（SELECT）の回には無い */
  from?: string;
  to?: string;
  format: string;
  slips: number;
  filesDone: number;
  files: number;
  lastDay?: string;
  /** PERIOD（期間でまとめて）か SELECT（探して選ぶ）。古い後端は返さない＝PERIOD */
  kind?: 'PERIOD' | 'SELECT';
}

/** 記録の 1 行が「探して選ぶ」の回か */
export function isSelectBatch(row: Pick<BulkHistoryRow, 'kind'>): boolean {
  return row.kind === 'SELECT';
}

/** 後端 `HonninKakuninBulkService.MAX_SPAN_DAYS` と同じ */
export const BULK_MAX_SPAN_DAYS = 366;

// ───────── 期間 ─────────

export type RangeProblem = 'empty' | 'order' | 'tooLong';

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 手元の暦で読む（`new Date('2026-10-01')` は UTC になり、日付がずれる） */
function parseYmd(s: string | null | undefined): Date | null {
  const m = YMD.exec(s ?? '');
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getMonth() === Number(m[2]) - 1 ? d : null;
}

/** 件数を聞きに行ってよい期間か。null = よい */
export function rangeProblem(from: string | null | undefined, to: string | null | undefined): RangeProblem | null {
  const a = parseYmd(from);
  const b = parseYmd(to);
  if (!a || !b) return 'empty';
  if (b < a) return 'order';
  const days = Math.round((b.getTime() - a.getTime()) / 86_400_000) + 1;
  return days > BULK_MAX_SPAN_DAYS ? 'tooLong' : null;
}

/** 先月・今月（手元の暦）。今月は今日まで */
export function bulkQuickRange(kind: 'lastMonth' | 'thisMonth', today: Date): { from: string; to: string } {
  const y = today.getFullYear();
  const m = today.getMonth();
  return kind === 'lastMonth'
    ? { from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)) }
    : { from: ymd(new Date(y, m, 1)), to: ymd(today) };
}

function ymd(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ───────── 表示の形 ─────────

/** `10/01` と曜日（0=日）。読めなければ元の字のまま・曜日なし */
export function dayLabel(date: string): { md: string; weekday: number | null } {
  const d = parseYmd(date);
  if (!d) return { md: date, weekday: null };
  return { md: date.slice(5).replace('-', '/'), weekday: d.getDay() };
}

/** `2026-11-02T17:40:12` → `11/02 17:40` */
export function historyTime(startedAt: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})[T ](\d{2}:\d{2})/.exec(startedAt ?? '');
  return m ? `${m[1]}/${m[2]} ${m[3]}` : startedAt ?? '';
}

/** `10/16〜10/31`。今年でない期間は年も付ける（去年の 10 月を今年と読ませない） */
export function historyPeriod(from: string, to: string, today: Date): string {
  const year = String(today.getFullYear());
  const one = (s: string, withYear: boolean) => (withYear ? s.replace(/-/g, '/') : s.slice(5).replace('-', '/'));
  const withYear = from.slice(0, 4) !== year || to.slice(0, 4) !== year;
  return `${one(from, withYear)}〜${one(to, withYear)}`;
}

/** 記録の「期間」欄: 期間でまとめた回は期間、探して選んだ回は null（画面は「選んで」と書く） */
export function historyScope(row: Pick<BulkHistoryRow, 'kind' | 'from' | 'to'>, today: Date): string | null {
  if (isSelectBatch(row) || !row.from || !row.to) return null;
  return historyPeriod(row.from, row.to, today);
}

/** 記録の「済 N/M」は全部済んでいれば ok（緑）、途中なら ng（赤） */
export function historyFilesTone(row: Pick<BulkHistoryRow, 'filesDone' | 'files'>): 'ok' | 'ng' {
  return row.filesDone >= row.files ? 'ok' : 'ng';
}

/** 出さなかった行の内訳のうち 1 件以上ある物（画面に出す順） */
export const EXCLUDED_ORDER = ['voided', 'sale', 'unprinted', 'deleted', 'notInLedger'] as const;
export type ExcludedKind = typeof EXCLUDED_ORDER[number];

export function excludedParts(excluded: BulkExcluded | null | undefined): { kind: ExcludedKind; count: number }[] {
  if (!excluded) return [];
  return EXCLUDED_ORDER.map(kind => ({ kind, count: excluded[kind] ?? 0 })).filter(p => p.count > 0);
}

// ───────── 行の状態 ─────────

export type RowStatus = 'wait' | 'run' | 'done' | 'fail';

export interface RowState {
  status: RowStatus;
  /** 済: 実際に入った枚数（後端の X-Honnin-Count） */
  count?: number;
  /** 済: 紙を作れず入らなかった伝票の番号 */
  skipped?: number[];
  /** 失敗: 画面に出す理由 */
  error?: string;
}

export type RowStates = Record<string, RowState | undefined>;

export function rowStatus(rows: RowStates, date: string): RowStatus {
  return rows[date]?.status ?? 'wait';
}

/** ファイルになる日（1 件以上ある日）だけ、日付順 */
export function fileDays(plan: BulkPlan | null | undefined): BulkDay[] {
  return plan ? plan.days.filter(d => d.count > 0) : [];
}

/**
 * 主釦「まとめて落とす」が落とす日。<b>まだ済んでいない日</b>（待ち・失敗）だけ ——
 * 途中で止まった・1 日失敗したあとに押し直して、済んだ日をもう一度落とさせない。
 * 全部済んでいるときは全部（もう一度ひと通り落とす＝新しい回）。
 */
export function mainTargets(plan: BulkPlan | null | undefined, rows: RowStates): string[] {
  const files = fileDays(plan).map(d => d.date);
  const left = files.filter(date => rowStatus(rows, date) !== 'done');
  return left.length > 0 ? left : files;
}

/** 全部済んだあとの主釦は新しい回（行を待ちへ戻し、batchId も振り直す） */
export function isFreshRun(plan: BulkPlan | null | undefined, rows: RowStates): boolean {
  const files = fileDays(plan);
  return files.length > 0 && files.every(d => rowStatus(rows, d.date) === 'done');
}

export interface Tally {
  files: number;
  done: number;
  failed: string[];
}

export function tally(plan: BulkPlan | null | undefined, rows: RowStates): Tally {
  const files = fileDays(plan);
  return {
    files: files.length,
    done: files.filter(d => rowStatus(rows, d.date) === 'done').length,
    failed: files.filter(d => rowStatus(rows, d.date) === 'fail').map(d => d.date),
  };
}

// ───────── 主釦・理由・進み具合 ─────────

/** undefined = まだ期間が無い（聞いていない）／'loading'／'failed' = 件数を読めなかった */
export type PlanState = BulkPlan | 'loading' | 'failed' | undefined;

export interface MainButton {
  disabled: boolean;
  /** again = 全部済んだあと（押すと、もう一度ひと通り落とす） */
  label: 'idle' | 'count' | 'again' | 'running';
  /** label=count・again: 落とすファイル数 ／ running: 済んだ数 */
  n: number;
  total: number;
  /** 押せない理由（無ければ空の枠のまま） */
  why: 'pickRange' | 'order' | 'tooLong' | 'loading' | 'failed' | 'nothing' | null;
}

export function mainButton(args: {
  problem: RangeProblem | null;
  plan: PlanState;
  rows: RowStates;
  running: boolean;
}): MainButton {
  const { problem, plan, rows, running } = args;
  if (problem) {
    return { disabled: true, label: 'idle', n: 0, total: 0, why: problem === 'empty' ? 'pickRange' : problem };
  }
  if (plan === undefined || plan === 'loading') return { disabled: true, label: 'idle', n: 0, total: 0, why: 'loading' };
  if (plan === 'failed') return { disabled: true, label: 'idle', n: 0, total: 0, why: 'failed' };
  const t = tally(plan, rows);
  if (running) return { disabled: true, label: 'running', n: t.done, total: t.files, why: null };
  if (t.files === 0) return { disabled: true, label: 'count', n: 0, total: 0, why: 'nothing' };
  return {
    disabled: false, label: isFreshRun(plan, rows) ? 'again' : 'count',
    n: mainTargets(plan, rows).length, total: t.files, why: null,
  };
}

export type Progress =
  | { kind: 'none' }
  | { kind: 'running'; done: number; files: number; current: string | null; avgSeconds: number | null; stopping: boolean }
  | { kind: 'failed'; done: number; files: number; failed: string[] }
  | { kind: 'allDone'; files: number }
  | { kind: 'partial'; done: number; files: number };

/**
 * 進み具合の一行。走っている間は「いま何日を作っているか」、止まったあとは
 * 失敗が在ればそれを先に言う（どの行を押せば足りるか）。1 つも触っていなければ何も言わない。
 *
 * @param durationsMs この画面で実際に掛かった 1 日ぶんの時間。平均を「約 N 秒」で出す（決め打ちの数字を出さない）
 */
export function progress(args: {
  plan: PlanState;
  rows: RowStates;
  running: boolean;
  current: string | null;
  stopping: boolean;
  durationsMs: readonly number[];
}): Progress {
  const { plan, rows, running, current, stopping, durationsMs } = args;
  if (!plan || plan === 'loading' || plan === 'failed') return { kind: 'none' };
  const t = tally(plan, rows);
  if (running) {
    const avg = durationsMs.length === 0 ? null
      : Math.max(1, Math.round(durationsMs.reduce((a, b) => a + b, 0) / durationsMs.length / 1000));
    return { kind: 'running', done: t.done, files: t.files, current, avgSeconds: avg, stopping };
  }
  if (t.failed.length > 0) return { kind: 'failed', done: t.done, files: t.files, failed: t.failed };
  if (t.files > 0 && t.done === t.files) return { kind: 'allDone', files: t.files };
  if (t.done > 0) return { kind: 'partial', done: t.done, files: t.files };
  return { kind: 'none' };
}

/** 進みの棒（0〜100）。済んだファイル ÷ ファイル数 */
export function progressPercent(plan: PlanState, rows: RowStates): number {
  if (!plan || plan === 'loading' || plan === 'failed') return 0;
  const t = tally(plan, rows);
  return t.files === 0 ? 0 : Math.round((t.done / t.files) * 100);
}

// ───────── 行の釦 ─────────

export interface RowAction {
  /** この日だけ／作成中／もう一度／やり直す */
  label: 'only' | 'running' | 'again' | 'retry';
  disabled: boolean;
  danger: boolean;
}

/** 0 件の日は釦なし（null）。走っている間は他の行を押させない（同時に 2 本は後端が断る） */
export function rowAction(day: BulkDay, rows: RowStates, running: boolean): RowAction | null {
  if (day.count <= 0) return null;
  const s = rowStatus(rows, day.date);
  if (s === 'run') return { label: 'running', disabled: true, danger: false };
  if (s === 'done') return { label: 'again', disabled: running, danger: false };
  if (s === 'fail') return { label: 'retry', disabled: running, danger: true };
  return { label: 'only', disabled: running, danger: false };
}

// ───────── 前回 ─────────

export type Previous =
  | { kind: 'loading' }
  | { kind: 'unreadable' }
  | { kind: 'never' }
  | { kind: 'last'; until: string; at: string; by: string };

/**
 * 「前回は 10/31 まで落としました（11/02 担当）」。記録の先頭 1 行から作る。
 * 記録が読めなかったときは「まだ一度も」と言わない（0 件と読めなかったは別）。
 */
export function previous(history: readonly BulkHistoryRow[] | null | undefined): Previous {
  if (history === undefined) return { kind: 'loading' };
  if (history === null) return { kind: 'unreadable' };
  // 「前回」は期間でまとめて落とした回だけ（探して選んだ回には期間が無い）
  const last = history.find(h => !isSelectBatch(h) && h.lastDay);
  if (!last || !last.lastDay) return { kind: 'never' };
  return {
    kind: 'last',
    until: last.lastDay.slice(5).replace('-', '/'),
    at: historyTime(last.startedAt).slice(0, 5),
    by: last.operatorName ?? '',
  };
}

// ───────── 応答 ─────────

/** `X-Honnin-Skipped: 90802,90810` → 番号の列。壊れた欠片は捨てる */
export function parseSkipped(header: unknown): number[] {
  if (typeof header !== 'string' || header.trim() === '') return [];
  return header.split(',').map(s => Number(s.trim())).filter(n => Number.isInteger(n) && n > 0);
}

/** `X-Honnin-Count` が読めなければ計画の件数（ヘッダを落とす中継が挟まっても行は「済」にできる） */
export function parseCount(header: unknown, planned: number): number {
  const n = typeof header === 'string' ? Number(header) : NaN;
  return Number.isInteger(n) && n >= 0 ? n : planned;
}

/** 後端が名前を言ってこなかったときの名前（後端と同じ形） */
export function fallbackFileName(date: string, count: number, format: BulkFormat): string {
  return `本人確認書_${date}_${count}件.${format === 'PDF' ? 'pdf' : 'zip'}`;
}

export function mimeOf(format: BulkFormat): string {
  return format === 'PDF' ? 'application/pdf' : 'application/zip';
}

/** 1 回のまとめ落としの識別。後端は UUID の形だけ受ける */
export function newBatchId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // 古い環境（http の検証機など）向け。識別に使うだけで、秘密ではない
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;
}
