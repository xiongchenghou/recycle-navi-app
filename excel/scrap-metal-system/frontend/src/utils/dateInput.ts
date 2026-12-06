import { WAREKI_ERAS, daysInMonth, warekiYearLabel } from './birthDatePicker';

/**
 * 通用の日付欄（`components/ui/DateField`）の判断（草稿 Q5H12HDiUehjaxayZPRVqz・大王問答卡）。
 *
 * <p>原生の `type=date` は外観も言語も浏览器任せで、系統の中文・EN に切り替えても日歴が変わらない。
 * ここは「打った字を読む」「枠から出ていないか見る」「日歴の 1 マスがどう見えるか」だけを持つ。
 * 値の形は原生と同じ `YYYY-MM-DD` / `YYYY-MM` / `HH:mm`（呼び出し側と後端を変えないため）。</p>
 */

export interface RangeValue {
  from: string;
  to: string;
}

const MIN_YEAR = 1868;
const MAX_YEAR = 2199;

const pad2 = (n: number): string => String(n).padStart(2, '0');

export const isoDay = (y: number, m: number, d: number): string => `${y}-${pad2(m)}-${pad2(d)}`;
export const formatDay = (iso: string): string => iso.replace(/-/g, '/');
export const formatMonth = (ym: string): string => ym.replace('-', '/');

/** 全角・半角の違いを消す（`Ｓ５０．３．１２` も `S50.3.12` も同じに読む） */
export const normalizeDateText = (raw: string | null | undefined): string => (raw ?? '').normalize('NFKC').trim();

function validDay(y: number, m: number, d: number): string | null {
  if (y < MIN_YEAR || y > MAX_YEAR || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return isoDay(y, m, d);
}

function eraOf(token: string) {
  const upper = token.toUpperCase();
  return WAREKI_ERAS.find(e => e.kanji === token || e.letter === upper) ?? null;
}

const ERA_DAY = /^(明治|大正|昭和|平成|令和|[MTSHRmtshr])\s*(元|\d{1,2})\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})\s*日?$/;
const YMD_DAY = /^(\d{4})\s*[/\-.年]\s*(\d{1,2})\s*[/\-.月]\s*(\d{1,2})\s*日?$/;
const MD_DAY = /^(\d{1,2})\s*[/\-.月]\s*(\d{1,2})\s*日?$/;

/**
 * 打った字を `YYYY-MM-DD` へ。読めなければ null（推測しない）。
 * 読む形: `2026/11/5`・`20261105`・`11/5`・`1105`（今年）・`S50.3.12`・`昭和50年3月12日`・`R元.5.1`。
 * 年号の数字がその年号の最終年を超えるもの（`S70`）は打ち間違いとして読まない。
 */
export function parseDayText(raw: string | null | undefined, today: string): string | null {
  const s = normalizeDateText(raw);
  if (!s) return null;
  let m = ERA_DAY.exec(s);
  if (m) {
    const era = eraOf(m[1]!);
    if (!era) return null;
    const n = m[2] === '元' ? 1 : Number(m[2]);
    if (n < 1) return null;
    const year = era.start + n - 1;
    if (era.lastYear != null && year > era.lastYear) return null;
    return validDay(year, Number(m[3]), Number(m[4]));
  }
  m = YMD_DAY.exec(s);
  if (m) return validDay(Number(m[1]), Number(m[2]), Number(m[3]));
  if (/^\d{8}$/.test(s)) return validDay(Number(s.slice(0, 4)), Number(s.slice(4, 6)), Number(s.slice(6)));
  const thisYear = Number(today.slice(0, 4));
  m = MD_DAY.exec(s);
  if (m) return validDay(thisYear, Number(m[1]), Number(m[2]));
  if (/^\d{4}$/.test(s)) return validDay(thisYear, Number(s.slice(0, 2)), Number(s.slice(2)));
  return null;
}

/** `2026/11`・`202611`・`2026年11月` → `2026-11` */
export function parseMonthText(raw: string | null | undefined): string | null {
  const s = normalizeDateText(raw);
  const m = /^(\d{4})\s*[/\-.年]\s*(\d{1,2})\s*月?$/.exec(s) ?? (/^\d{6}$/.test(s) ? [s, s.slice(0, 4), s.slice(4)] : null);
  if (!m) return null;
  const month = Number(m[2]);
  const year = Number(m[1]);
  if (month < 1 || month > 12 || year < MIN_YEAR || year > MAX_YEAR) return null;
  return `${year}-${pad2(month)}`;
}

/** `14:30`・`1430`・`930`・`14時30分`・`9` → `HH:mm` */
export function parseTimeText(raw: string | null | undefined): string | null {
  const s = normalizeDateText(raw);
  const m = /^(\d{1,2})\s*[:時]\s*(\d{1,2})\s*分?$/.exec(s)
    ?? (/^\d{3,4}$/.test(s) ? [s, s.slice(0, s.length - 2), s.slice(-2)] : null)
    ?? (/^\d{1,2}$/.test(s) ? [s, s, '0'] : null);
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return `${pad2(h)}:${pad2(mi)}`;
}

/** 打っている途中に確定してよい形か（`11/3` はまだ `11/30` になり得るので確定しない・離れるか回車で読む） */
export function isCompleteDayText(raw: string): boolean {
  const s = normalizeDateText(raw);
  return /^\d{8}$/.test(s)
    || /^\d{4}[/\-.年]\d{1,2}[/\-.月]\d{2}日?$/.test(s)
    || /^(明治|大正|昭和|平成|令和|[MTSHRmtshr])(元|\d{1,2})[年./-]\d{1,2}[月./-]\d{2}日?$/.test(s);
}
export function isCompleteMonthText(raw: string): boolean {
  const s = normalizeDateText(raw);
  return /^\d{6}$/.test(s) || /^\d{4}[/\-.年]\d{2}月?$/.test(s);
}
export function isCompleteTimeText(raw: string): boolean {
  const s = normalizeDateText(raw);
  return /^\d{4}$/.test(s) || /^\d{1,2}:\d{2}$/.test(s);
}

export interface BoundViolation {
  kind: 'max' | 'min';
  limit: string;
}

/** 範囲の外か。min/max は日付全体でも月で渡されても、値の長さに揃えて比べる */
export function boundViolation(value: string, min?: string, max?: string): BoundViolation | null {
  const cut = (b: string) => b.slice(0, value.length);
  if (max && value > cut(max)) return { kind: 'max', limit: cut(max) };
  if (min && value < cut(min)) return { kind: 'min', limit: cut(min) };
  return null;
}

export interface StepResult {
  value: string;
  selection: [number, number];
}

/** ↑↓ で光標のいる年・月・日を増減する。読めない字のときは今日から始める（変えない） */
export function stepDayText(text: string, caret: number, dir: 1 | -1, today: string): StepResult {
  const parsed = parseDayText(text, today);
  const [y0, m0, d0] = (parsed ?? today).split('-').map(Number) as [number, number, number];
  let y = y0; let m = m0; let d = d0;
  if (parsed) {
    if (caret <= 4) y += dir;
    else if (caret <= 7) m = ((m - 1 + dir + 12) % 12) + 1;
    else d = ((d - 1 + dir + daysInMonth(y, m)) % daysInMonth(y, m)) + 1;
    d = Math.min(d, daysInMonth(y, m));
  }
  const selection: [number, number] = caret <= 4 ? [0, 4] : caret <= 7 ? [5, 7] : [8, 10];
  return { value: isoDay(y, m, d), selection };
}

export function stepMonthText(text: string, caret: number, dir: 1 | -1, today: string): StepResult {
  const parsed = parseMonthText(text);
  const [y0, m0] = (parsed ?? today.slice(0, 7)).split('-').map(Number) as [number, number];
  let y = y0; let m = m0;
  if (parsed) {
    if (caret <= 4) y += dir;
    else m = ((m - 1 + dir + 12) % 12) + 1;
  }
  return { value: `${y}-${pad2(m)}`, selection: caret <= 4 ? [0, 4] : [5, 7] };
}

export function stepTimeText(text: string, caret: number, dir: 1 | -1, nowTime: string): StepResult {
  const parsed = parseTimeText(text);
  const [h0, m0] = (parsed ?? nowTime).split(':').map(Number) as [number, number];
  let h = h0; let m = m0;
  if (parsed) {
    if (caret <= 2) h = (h + dir + 24) % 24;
    else m = (m + dir + 60) % 60;
  }
  return { value: `${pad2(h)}:${pad2(m)}`, selection: caret <= 2 ? [0, 2] : [3, 5] };
}

/** 打って端を変えた: 逆転しそうなら<b>もう片方を同じ日へ押す</b>（交換しない・打ち直しの途中で 2 つの値が入れ替わらないように） */
export function rangeAfterTyped(range: RangeValue, edge: 'from' | 'to', value: string): RangeValue {
  const next = { ...range, [edge]: value };
  if (!value) return next;
  if (edge === 'from' && next.to && next.to < value) next.to = value;
  if (edge === 'to' && next.from && next.from > value) next.from = value;
  return next;
}

export interface RangePick {
  range: RangeValue;
  /** 次に選ぶ端。null なら選び終わり */
  next: 'from' | 'to' | null;
}

/** 日歴で 1 マス押した: 開始を選ぶと終了は空に戻す。終了が開始より前なら<b>交換</b>する */
export function rangeAfterPick(range: RangeValue, pick: 'from' | 'to', day: string): RangePick {
  if (pick === 'from') return { range: { from: day, to: '' }, next: 'to' };
  if (range.from && day < range.from) return { range: { from: day, to: range.from }, next: null };
  return { range: { from: range.from || day, to: day }, next: null };
}

export interface MonthLayout {
  leading: number;
  days: number;
  /** 常に 6 段で並べる（月をめくっても日歴の高さが変わらない・裁定 111） */
  trailing: number;
}

export function monthLayout(y: number, m: number): MonthLayout {
  const leading = new Date(y, m - 1, 1).getDay();
  const days = daysInMonth(y, m);
  return { leading, days, trailing: 42 - leading - days };
}

export const shiftMonth = (y: number, m: number, delta: number): { y: number; m: number } => {
  const c = y * 12 + (m - 1) + delta;
  return { y: Math.floor(c / 12), m: (c % 12) + 1 };
};

export interface DayCellContext {
  today: string;
  min?: string;
  max?: string;
  /** 単日の選択 */
  selected?: string;
  /** 期間の選択 */
  range?: RangeValue;
  /** 開始だけ選んだ状態で鼠标が乗っている日（予告の帯） */
  hover?: string;
}

export interface DayCellState {
  disabled: boolean;
  selected: boolean;
  inRange: boolean;
  edgeStart: boolean;
  edgeEnd: boolean;
  today: boolean;
}

export function dayCellState(day: string, c: DayCellContext): DayCellState {
  const base = {
    disabled: (!!c.max && day > c.max) || (!!c.min && day < c.min),
    today: day === c.today,
  };
  if (!c.range) {
    return { ...base, selected: day === c.selected, inRange: false, edgeStart: false, edgeEnd: false };
  }
  const { from, to } = c.range;
  const previewing = !!from && !to && !!c.hover;
  const a = previewing ? (from < c.hover! ? from : c.hover!) : from;
  const b = previewing ? (from < c.hover! ? c.hover! : from) : to;
  const both = !!a && !!b && a !== b;
  return {
    ...base,
    selected: day === from || day === to,
    inRange: both && day > a && day < b,
    edgeStart: both && day === a,
    edgeEnd: both && day === b,
  };
}

export const yearPageStart = (year: number): number => Math.floor(year / 12) * 12;

/** 生年月日の欄が空で開いたときの年盤（今年の 50 年前を含む 12 年）。来店客の多い年代を先に見せる */
export const birthYearPage = (today: string): number => yearPageStart(Number(today.slice(0, 4)) - 50);

/** 年盤の小字。英語の画面には出さない */
export const yearSubLabel = (year: number, locale: string): string => (locale.startsWith('en') ? '' : warekiYearLabel(year));

/** 日歴を開いたときに見せる月。選択が無い期間は今月が右に来るよう先月から（狭い幅は今月から） */
export function initialPanelMonth(opts: {
  selected: string;
  isRange: boolean;
  narrow: boolean;
  today: string;
  min?: string;
  max?: string;
}): { y: number; m: number } {
  let s = opts.selected || opts.today;
  if (s.length === 7) s += '-01';
  if (opts.max && s > opts.max) s = opts.max;
  if (opts.min && s < opts.min) s = opts.min;
  const [y, m] = s.split('-').map(Number) as [number, number];
  if (opts.isRange && !opts.selected && !opts.narrow) return shiftMonth(y, m, -1);
  return { y, m };
}

export interface FloatPlacement {
  left: number;
  top: number;
  maxHeight?: number;
}

/** 浮き層の置き場所。下に入らず上の方が広ければ上へ開く。左右は画面の中へ押し戻す */
export function placeFloating(
  anchor: { left: number; top: number; bottom: number },
  size: { width: number; height: number },
  viewport: { width: number; height: number },
): FloatPlacement {
  const below = viewport.height - anchor.bottom - 12;
  const above = anchor.top - 12;
  let left = anchor.left;
  if (left + size.width > viewport.width - 8) left = viewport.width - 8 - size.width;
  if (left < 8) left = 8;
  if (size.height <= below || below >= above) {
    return size.height > below
      ? { left, top: anchor.bottom + 4, maxHeight: Math.max(120, below) }
      : { left, top: anchor.bottom + 4 };
  }
  const height = Math.min(size.height, above);
  const top = Math.max(8, anchor.top - 4 - height);
  return size.height > above ? { left, top, maxHeight: above } : { left, top };
}
