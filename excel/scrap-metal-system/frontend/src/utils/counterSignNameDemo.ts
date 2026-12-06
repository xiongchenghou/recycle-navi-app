/**
 * 署名の見本で「佐藤 金属」を一画ずつ書いて見せる（D 草稿 5T2UXFzWBYiw6eSKhe4dWc・大王 2026-10-26 問答卡）。
 *
 * <p>名前は架空の「佐藤 金属」だけ（客の資料は読まない・3 言語とも同じ）。正しい筆順で 45 画
 * （佐 7・藤 18・金 8・属 12）。一画ごとに「遅い → 速い → 遅い」、画と画・字と字・姓と名の間で止まる。</p>
 *
 * <p>筆画の道はこの窓で手で描いた（各字 100×100 の枠・M/L/Q だけ）。外部の字形データは使っていない。</p>
 *
 * <p>🔴 見本は署名枠の上の小窓（counterSignMiniDemo・pointer-events: none）にだけ描く。署名の画像には入らない（裁定 3）。</p>
 */

type Pt = readonly [number, number];

/** 字ごとの筆画（100×100 の枠の座標・筆順どおり） */
export const SIGN_NAME_STROKES: readonly (readonly string[])[] = [
  // 佐（7）: ノ・丨・一・ノ・工
  [
    'M34 15 Q30 38 11 59',
    'M25 43 L26 97',
    'M41 39 Q65 36 89 34',
    'M64 14 Q58 58 35 82',
    'M55 61 L86 59',
    'M69 63 L70 89',
    'M45 92 Q70 89 95 89',
  ],
  // 藤（18）: 艹 3・月 4・𥫗の上 2 点・二・ノ・乀・亅・水の左右 4
  [
    'M18 22 Q52 18 87 18',
    'M35 11 L39 28',
    'M65 9 L61 25',
    'M19 40 Q21 75 11 96',
    'M21 41 L35 38 L35 92 L29 89',
    'M21 56 L34 54',
    'M21 71 L34 69',
    'M48 35 L54 42',
    'M78 31 L72 41',
    'M48 49 L80 46',
    'M41 59 Q66 57 91 56',
    'M64 32 Q60 62 42 75',
    'M67 51 Q80 66 94 72',
    'M63 66 L64 94 L59 91',
    'M49 76 L55 81',
    'M45 93 L58 86',
    'M78 71 L71 79',
    'M71 85 L86 96',
  ],
  // 金（8）: ノ・乀・一・一・丨・点・点・一
  [
    'M52 12 Q38 42 14 58',
    'M52 18 Q76 42 95 54',
    'M34 47 L70 45',
    'M30 65 L75 62',
    'M51 49 L52 93',
    'M31 75 L40 87',
    'M73 72 L63 86',
    'M18 95 Q54 92 89 92',
  ],
  // 属（12）: 尸 3・ノ・口 3・冂 2・丨・ム 2
  [
    'M26 17 L80 13 L79 25',
    'M31 31 L80 27',
    'M29 18 Q30 62 14 88',
    'M70 30 L42 40',
    'M39 46 L43 61',
    'M40 46 L78 43 L77 54',
    'M44 58 L79 55',
    'M33 67 L37 97',
    'M35 69 L90 64 Q88 85 84 93 L81 90',
    'M58 38 L60 81',
    'M48 85 L72 76',
    'M69 72 L77 83',
  ],
];

/** 姓（佐藤）が終わる字の番号。ここと次の字の間は長く止まる */
const FAMILY_NAME_CHARS = 2;

/** 見本を置く論理の面（署名の canvas と同じ 700×240） */
export const SIGN_NAME_W = 700;
export const SIGN_NAME_H = 240;
/** 字の置き場（左上と倍率）。後ろの字ほど少し小さい */
const CHAR_PLACE: readonly { x: number; y: number; s: number }[] = [
  { x: 28, y: 30, s: 1.40 }, { x: 180, y: 34, s: 1.33 }, { x: 378, y: 34, s: 1.36 }, { x: 530, y: 40, s: 1.27 },
];
/** 右への傾き（上ほど右へ） */
const SKEW = 0.13;
const SKEW_PIVOT_Y = 120;
/** 一画ごとのごく小さいずれ（±1.5） */
const JITTER = 3;

/** M / L / Q だけの道を点列へ（約 1 単位おき） */
export function sampleStrokePath(d: string): Pt[] {
  const tokens = d.match(/[MLQ]|-?\d+(?:\.\d+)?/g) ?? [];
  const pts: Pt[] = [];
  let cur: Pt = [0, 0];
  let i = 0;
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === 'M') {
      cur = [num(), num()];
      pts.push(cur);
    } else if (cmd === 'L') {
      const to: Pt = [num(), num()];
      const n = Math.max(1, Math.ceil(Math.hypot(to[0] - cur[0], to[1] - cur[1])));
      for (let j = 1; j <= n; j++) pts.push([cur[0] + (to[0] - cur[0]) * j / n, cur[1] + (to[1] - cur[1]) * j / n]);
      cur = to;
    } else if (cmd === 'Q') {
      const c: Pt = [num(), num()];
      const to: Pt = [num(), num()];
      const approx = Math.hypot(c[0] - cur[0], c[1] - cur[1]) + Math.hypot(to[0] - c[0], to[1] - c[1]);
      const n = Math.max(2, Math.ceil(approx));
      for (let j = 1; j <= n; j++) {
        const t = j / n, u = 1 - t;
        pts.push([u * u * cur[0] + 2 * u * t * c[0] + t * t * to[0], u * u * cur[1] + 2 * u * t * c[1] + t * t * to[1]]);
      }
      cur = to;
    } else {
      throw new Error(`unsupported path command: ${cmd}`);
    }
  }
  return pts;
}

function polylineLength(pts: readonly Pt[]): number {
  let len = 0;
  for (let j = 1; j < pts.length; j++) len += Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]);
  return len;
}

/** 決まった乱数（毎回同じ形） */
function seeded(i: number): number {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

export interface SignNameStroke {
  /** 何字目か（0〜3） */
  char: number;
  /** 700×240 の面の点列 */
  pts: Pt[];
  len: number;
}

/** 45 画を 700×240 の面へ置く（左右の余白は等しく） */
export function buildSignNameGeometry(): SignNameStroke[] {
  const out: SignNameStroke[] = [];
  let k = 0;
  SIGN_NAME_STROKES.forEach((strokes, char) => {
    const place = CHAR_PLACE[char];
    for (const d of strokes) {
      const jx = (seeded(k) - 0.5) * JITTER, jy = (seeded(k + 99) - 0.5) * JITTER;
      const pts = sampleStrokePath(d).map(([x, y]): Pt => {
        const Y = place.y + y * place.s + jy;
        return [place.x + x * place.s + jx + (SKEW_PIVOT_Y - Y) * SKEW, Y];
      });
      out.push({ char, pts, len: 0 });
      k++;
    }
  });
  let minX = Infinity, maxX = -Infinity;
  for (const s of out) for (const [x] of s.pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); }
  const dx = (SIGN_NAME_W - (maxX - minX)) / 2 - minX;
  for (const s of out) {
    s.pts = s.pts.map(([x, y]): Pt => [x + dx, y]);
    s.len = polylineLength(s.pts);
  }
  return out;
}

export type SignNameDemoKind = 'finger' | 'pen';

export interface SignNameWriteTiming {
  /** 書く時間（最初の画の頭から最後の画の終わりまで） */
  writeMs: number;
  /** 間: [画と画, 字と字, 姓と名] */
  gapMs: readonly [number, number, number];
  /** 一画の最短（短い点でも見える長さ） */
  strokeBaseMs: number;
}

export interface SignNameScheduleItem { startMs: number; durMs: number }

/** 画ごとの開始と長さ。長い画ほど時間を使い、最後の画がちょうど writeMs で終わる */
export function signNameSchedule(strokes: readonly { char: number; len: number }[], timing: SignNameWriteTiming): SignNameScheduleItem[] {
  const gaps = strokes.map((s, i) => {
    if (i === 0) return 0;
    const prev = strokes[i - 1].char;
    if (s.char === prev) return timing.gapMs[0];
    return prev === FAMILY_NAME_CHARS - 1 ? timing.gapMs[2] : timing.gapMs[1];
  });
  const gapTotal = gaps.reduce((a, b) => a + b, 0);
  const lenTotal = strokes.reduce((a, s) => a + s.len, 0);
  const perLen = (timing.writeMs - gapTotal - timing.strokeBaseMs * strokes.length) / lenTotal;
  let t = 0;
  return strokes.map((s, i) => {
    t += gaps[i];
    const item = { startMs: t, durMs: timing.strokeBaseMs + s.len * perLen };
    t += item.durMs;
    return item;
  });
}

/** 一画の中の速さ「遅い → 速い → 遅い」（0〜1 → 0〜1） */
export function signNameEase(f: number): number {
  const x = Math.min(1, Math.max(0, f));
  return x - Math.sin(2 * Math.PI * x) / (2 * Math.PI);
}

/** 線の太さの倍率（画の中の位置 0〜1）。指はほぼ一定・ペンは起筆で太り収筆の 2 割で細る */
export function signNameWidthAt(kind: SignNameDemoKind, s: number): number {
  if (kind === 'finger') return 0.92 + 0.08 * Math.sin(Math.PI * s);
  const attack = Math.min(1, s / 0.08);
  const tail = s > 0.8 ? 1 - ((s - 0.8) / 0.2) * 0.75 : 1;
  return (0.35 + 0.65 * attack) * tail;
}

export interface SignNameFrame {
  /** 画ごとに、何点目まで書けたか（-1 = まだ） */
  reached: number[];
  /** 手／ペンの位置と、浮いているか（画の間）。書き終えたら null */
  cursor: { x: number; y: number; lifted: boolean } | null;
}

/** 時刻 t（ms・1 遍の頭から）の絵 */
export function signNameFrameAt(
  strokes: readonly SignNameStroke[], schedule: readonly SignNameScheduleItem[], t: number,
): SignNameFrame {
  const reached = strokes.map(() => -1);
  let cursor: SignNameFrame['cursor'] = null;
  for (let i = 0; i < strokes.length; i++) {
    const { startMs, durMs } = schedule[i];
    const n = strokes[i].pts.length - 1;
    if (t < startMs) {
      if (i > 0 && cursor === null) {
        const from = strokes[i - 1].pts[strokes[i - 1].pts.length - 1];
        const to = strokes[i].pts[0];
        const prevEnd = schedule[i - 1].startMs + schedule[i - 1].durMs;
        const r = Math.min(1, Math.max(0, (t - prevEnd) / Math.max(1, startMs - prevEnd)));
        cursor = { x: from[0] + (to[0] - from[0]) * r, y: from[1] + (to[1] - from[1]) * r, lifted: true };
      }
      break;
    }
    const u = Math.min(1, (t - startMs) / durMs);
    const idx = Math.max(0, Math.min(n, Math.floor(signNameEase(u) * n)));
    reached[i] = idx;
    if (u < 1) {
      cursor = { x: strokes[i].pts[idx][0], y: strokes[i].pts[idx][1], lifted: false };
      break;
    }
  }
  return { reached, cursor };
}
