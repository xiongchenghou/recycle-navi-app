/**
 * 生年月日を「年 → 月 → 日」で選ぶための判断（草稿 F・大王 2026-09-26 19:3x 問答卡）。
 *
 * <p>🔴 iPad の日付ホイールは<b>今日から</b>始まる。1970 年生まれの客は 56 年ぶん回す必要があり、
 * 実質使えなかった。年を先に大きな釦で選ばせる。大字は和暦（証件に刷ってあるのが和暦）、小字は西暦。</p>
 *
 * <p>保存の形は従来どおり <code>YYYY-MM-DD</code> —— PC・台帳・後端は変えない。</p>
 */

export type BirthEraKey = 'showa' | 'heisei';

export interface BirthEra {
  key: BirthEraKey;
  /** 元年の西暦 */
  start: number;
  /** 並べる最初と最後の年（和暦の数字） */
  from: number;
  to: number;
}

/** 客は 18 歳以上（運転して来る・取引の相手方）。それより若い年は並べない */
const MIN_AGE = 18;

const ERA_TABLE: readonly { key: BirthEraKey; start: number; lastYear: number }[] = [
  // 昭和 64 年は 1989-01-01〜07 の 7 日だけ。証件に「昭和64年」と刷ってある客が探せるよう並べる（A の査読 #345）
  { key: 'showa', start: 1926, lastYear: 1989 },
  { key: 'heisei', start: 1989, lastYear: 2018 },
];

/**
 * 和暦の全表（元年の西暦・最終年・証件に刷られる字）。日付欄の和暦入力（`utils/dateInput.ts`）と年盤の小字がここを読む。
 * 令和は終わっていないので最終年を持たない。
 */
export const WAREKI_ERAS: readonly { kanji: string; letter: string; start: number; lastYear: number | null }[] = [
  { kanji: '明治', letter: 'M', start: 1868, lastYear: 1912 },
  { kanji: '大正', letter: 'T', start: 1912, lastYear: 1926 },
  { kanji: '昭和', letter: 'S', start: 1926, lastYear: 1989 },
  { kanji: '平成', letter: 'H', start: 1989, lastYear: 2019 },
  { kanji: '令和', letter: 'R', start: 2019, lastYear: null },
];

/** 西暦の年 → 「昭和50」の形（改元の年は新しい年号の元年。1868 より前は空） */
export function warekiYearLabel(year: number): string {
  for (let i = WAREKI_ERAS.length - 1; i >= 0; i--) {
    const e = WAREKI_ERAS[i]!;
    if (year >= e.start) {
      const n = year - e.start + 1;
      return `${e.kanji}${n === 1 ? '元' : n}`;
    }
  }
  return '';
}

/** 並べる年号（昭和・平成）。上限は「今年 18 歳になる年」—— 固定の数字を持たない */
export function birthEras(today: Date): BirthEra[] {
  const maxYear = today.getFullYear() - MIN_AGE;
  return ERA_TABLE
    .filter((e) => e.start <= maxYear)
    .map((e) => ({ key: e.key, start: e.start, from: 1, to: Math.min(e.lastYear, maxYear) - e.start + 1 }));
}

/** 西暦 → 和暦の数字（元年は「元」） */
export function warekiNumber(year: number): { key: BirthEraKey; n: string } | null {
  for (let i = ERA_TABLE.length - 1; i >= 0; i--) {
    const e = ERA_TABLE[i]!;
    if (year >= e.start) {
      const n = year - e.start + 1;
      return { key: e.key, n: n === 1 ? '元' : String(n) };
    }
  }
  return null;
}

/**
 * 日付まで判っているときの和暦。<b>1989-01-01〜07 は昭和 64 年</b>（平成は 1 月 8 日から）。
 * 月日が未定なら年だけで決める（{@link warekiNumber}）。
 */
export function warekiOfDate(year: number, month: number | null, day: number | null): { key: BirthEraKey; n: string } | null {
  if (year === 1989 && month === 1 && day != null && day <= 7) return { key: 'showa', n: '64' };
  return warekiNumber(year);
}

/** 開いたときに見せる年号。値の年を含む年号（1989 は平成）、無ければ昭和（来店客の多くがこの年代） */
export function eraIndexOf(year: number | null): number {
  if (year == null) return 0;
  for (let i = ERA_TABLE.length - 1; i >= 0; i--) {
    const e = ERA_TABLE[i]!;
    if (year >= e.start && year <= e.lastYear) return i;
  }
  return 0;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function formatBirthDate(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** `YYYY-MM-DD` を読む。在り得ない日付（2 月 30 日など）は null */
export function parseBirthDate(value: string | null | undefined): { y: number; m: number; d: number } | null {
  const hit = /^(\d{4})-(\d{2})-(\d{2})$/.exec((value ?? '').trim());
  if (!hit) return null;
  const y = Number(hit[1]); const m = Number(hit[2]); const d = Number(hit[3]);
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d };
}
