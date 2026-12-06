/**
 * 現金日結（/cash）の日付ナビの純関数。
 *
 * <p>設計: scratchpad/DATENAV.md「日付選択の完全仕様」。判断を JSX に埋めると
 * 誰も守れないので（CLAUDE.md「並行窓口の作法」⑦）、日付にまつわる判断は
 * すべてここに閉じ込め vitest で固定する。</p>
 *
 * <p><b>暦の計算に Date を使わない</b>: 月末の繰り上がりを
 * <code>new Date(y, m - 1, d + 1)</code> の正規化任せにすると、実装を読んだだけでは
 * 12/31→1/1 や 2/28→2/29 が正しいか判断できない。閏年規則と月の日数を自前で持ち、
 * すべて整数演算で閉じる。曜日も <code>toLocaleDateString('ja-JP', {weekday:'short'})</code>
 * を使わない —— Node の ICU 版によって「金」「金曜日」「Fri」に揺れるため
 * （DATENAV.md の指定どおり自前配列）。</p>
 *
 * <p>ただし <b>URL 文字列の解釈</b>だけは {@link parseLedgerRange} を通す。
 * 「実在しない日を弾く」口径を出納帳と二重に持たないため（SPEC.md §表・settlementDay.ts の欄）。</p>
 */
import { parseLedgerRange } from './ledgerRange';

/**
 * 曜日1文字。<b>自前配列</b>（ICU 非依存）。index は 0=日 … 6=土。
 */
export const WEEKDAY_LABELS = ['日', '月', '火', '水', '木', '金', '土'] as const;

const PLAIN_DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

/** グレゴリオ暦の閏年 */
function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** その月の日数。月が範囲外なら 0（＝呼び出し側のループが空になる安全側） */
export function daysInMonth(year: number, month: number): number {
  if (!Number.isInteger(year) || !Number.isInteger(month)) return 0;
  if (month < 1 || month > 12) return 0;
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return PLAIN_DAYS_IN_MONTH[month - 1];
}

interface Ymd {
  y: number;
  m: number;
  d: number;
}

/** `YYYY-MM-DD` を厳密に読む。実在しない日（2026-02-30）・書式違い（2026-2-03）は null */
function readYmd(raw: string | null | undefined): Ymd | null {
  if (!raw) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const last = daysInMonth(y, mo);
  if (last === 0) return null;
  if (d < 1 || d > last) return null;
  return { y, m: mo, d };
}

/** `YYYY-MM` を厳密に読む */
function readYm(raw: string | null | undefined): { y: number; m: number } | null {
  if (!raw) return null;
  const m = /^(\d{4})-(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  return { y, m: mo };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function ymdText(y: number, m: number, d: number): string {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

/**
 * 曜日番号（0=日 … 6=土）。Sakamoto の方法 —— 整数演算だけで閉じる。
 */
function weekdayOf(y: number, m: number, d: number): number {
  const shift = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
  const yy = m < 3 ? y - 1 : y;
  return (
    (yy + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400) + shift[m - 1] + d) % 7
  );
}

/**
 * URL などから来た文字列を「開いてよい1日」に丸める。
 *
 * <p>丸める先はすべて today:</p>
 * <ul>
 *   <li>実在しない日（2026-02-30）</li>
 *   <li>書式違い（2026-2-03・20260203）</li>
 *   <li>日付でない文字列・null・空</li>
 *   <li><b>未来日</b>（未来の日結は存在し得ない。DATENAV.md の四重の防波堤の④）</li>
 * </ul>
 *
 * <p>閏日（2028-02-29）は当然通る。</p>
 *
 * @param today `YYYY-MM-DD`。呼び出し側の「今日」
 */
export function parseSettlementDay(raw: string | null | undefined, today: string): string {
  const range = parseLedgerRange({ date: raw }, today);
  if (range.mode !== 'day') return today;
  // YYYY-MM-DD は辞書順＝暦順なので文字列比較でよい
  return range.dateFrom > today ? today : range.dateFrom;
}

/**
 * 前日／翌日。
 *
 * <p>未来方向の制限は {@link canShiftSettlementDay} の役目で、ここは境界を越えても計算する
 * （`ledgerRange.shiftLedgerRange` と同じ分担）。読めない日付はそのまま返す。</p>
 */
export function shiftSettlementDay(date: string, delta: -1 | 1): string {
  const p = readYmd(date);
  if (!p) return date;
  let { y, m } = p;
  let d = p.d + delta;
  if (d < 1) {
    m -= 1;
    if (m < 1) {
      m = 12;
      y -= 1;
    }
    d = daysInMonth(y, m);
  } else if (d > daysInMonth(y, m)) {
    d = 1;
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return ymdText(y, m, d);
}

/**
 * 繰越元と表示日との間で、最初に締め直す日。
 *
 * 繰越元の翌日が表示日そのものなら欠落日は無い。日付が壊れている場合も
 * 誘導を出さず、後端の警告文だけを残す。
 */
export function firstMissingSettlementDay(
  openingBalanceDate: string | null | undefined,
  selectedDate: string,
): string | null {
  if (!readYmd(openingBalanceDate) || !readYmd(selectedDate)) return null;
  const next = shiftSettlementDay(openingBalanceDate!, 1);
  return next < selectedDate ? next : null;
}

/** その方向へ送ってよいか。今日から +1 は false（未来日は開けない） */
export function canShiftSettlementDay(date: string, delta: -1 | 1, today: string): boolean {
  if (delta !== 1) return true;
  return shiftSettlementDay(date, 1) <= today;
}

/** 見ている日が今日か */
export function isTodaySettlementDay(date: string, today: string): boolean {
  return !!date && date === today;
}

/** {@link isTodaySettlementDay} の短い別名（同一実装。呼び分けの意味は無い） */
export const isToday = isTodaySettlementDay;

/** その日が属する月 `YYYY-MM`。`YYYY-MM` を渡してもそのまま正規化して返す。読めなければ空文字 */
export function monthOf(date: string): string {
  const p = readYmd(date);
  if (p) return `${p.y}-${pad2(p.m)}`;
  const q = readYm(date);
  return q ? `${q.y}-${pad2(q.m)}` : '';
}

/** その日が属する月の日数。`YYYY-MM` でも `YYYY-MM-DD` でも受ける。読めなければ 0 */
export function daysInMonthOf(date: string): number {
  const p = readYmd(date);
  if (p) return daysInMonth(p.y, p.m);
  const q = readYm(date);
  return q ? daysInMonth(q.y, q.m) : 0;
}

/** 日タブ1枚ぶんの素材。色や class は持たない（描画側の仕事） */
export interface SettlementDayTab {
  /** `YYYY-MM-DD` */
  date: string;
  /** 1〜31 */
  day: number;
  /** 0=日 … 6=土 */
  weekday: number;
  /** 曜日1文字 */
  weekdayLabel: string;
  isToday: boolean;
  /** 未来日。タブは disabled にする */
  isFuture: boolean;
  /** その日に現金の動きがあったか（印を出すためだけの1段階。締め状態ではない） */
  hasActivity: boolean;
}

function toDateSet(
  activityDates: ReadonlySet<string> | readonly string[] | null | undefined
): ReadonlySet<string> {
  if (!activityDates) return new Set<string>();
  return activityDates instanceof Set ? activityDates : new Set<string>(activityDates);
}

/**
 * 日タブ帯の中身。その月の1日〜末日を並べる。
 *
 * <p>末日は自前の暦から出す（2月・大の月・小の月・閏年）。
 * 動きの印は取れなくても印が出ないだけ（fail-soft）。</p>
 *
 * @param ym `YYYY-MM`。読めなければ空配列
 * @param today `YYYY-MM-DD`
 * @param activityDates 現金の動きがあった日の集合（`YYYY-MM-DD`）
 */
export function monthTabDays(
  ym: string,
  today: string,
  activityDates?: ReadonlySet<string> | readonly string[] | null
): SettlementDayTab[] {
  const q = readYm(ym);
  if (!q) return [];
  const active = toDateSet(activityDates);
  const last = daysInMonth(q.y, q.m);
  const tabs: SettlementDayTab[] = [];
  for (let d = 1; d <= last; d++) {
    const date = ymdText(q.y, q.m, d);
    const weekday = weekdayOf(q.y, q.m, d);
    tabs.push({
      date,
      day: d,
      weekday,
      weekdayLabel: WEEKDAY_LABELS[weekday],
      isToday: date === today,
      isFuture: date > today,
      hasActivity: active.has(date),
    });
  }
  return tabs;
}

/**
 * 月を切り替えたときに選ばれる日。
 *
 * <p><b>当月なら today、他の月ならその月の末日</b>（`ledgerRange.toLedgerDay` と同じ思想。
 * 読みかけの月が1日に飛ばない）。未来月を渡された場合だけ today にクランプする。</p>
 */
export function pickDayForMonth(ym: string, today: string): string {
  const q = readYm(ym);
  if (!q) return today;
  const t = readYmd(today);
  if (t && t.y === q.y && t.m === q.m) return today;
  const last = ymdText(q.y, q.m, daysInMonth(q.y, q.m));
  return last > today ? today : last;
}

/** 日付の部品。文言の組み立て方を画面側で選べるように、整形前の形でも出す */
export interface SettlementDayParts {
  year: number;
  month: number;
  day: number;
  /** 0=日 … 6=土 */
  weekday: number;
  weekdayLabel: string;
}

export function settlementDayParts(date: string): SettlementDayParts | null {
  const p = readYmd(date);
  if (!p) return null;
  const weekday = weekdayOf(p.y, p.m, p.d);
  return {
    year: p.y,
    month: p.m,
    day: p.d,
    weekday,
    weekdayLabel: WEEKDAY_LABELS[weekday],
  };
}

/**
 * 帳面カードの表紙行に出す日付。例: `2026年8月6日（金）`。
 *
 * <p>読めない文字列はそのまま返す（画面に `Invalid Date` を出さない）。
 * 曜日の語を差し替えたい場合は {@link settlementDayParts} を使って画面側で組み立てる。</p>
 */
export function formatSettlementDayLabel(date: string): string {
  const p = settlementDayParts(date);
  if (!p) return date;
  return `${p.year}年${p.month}月${p.day}日（${p.weekdayLabel}）`;
}

/** 曜日1文字。読めなければ空文字 */
export function weekday1(date: string): string {
  const p = settlementDayParts(date);
  return p ? p.weekdayLabel : '';
}
