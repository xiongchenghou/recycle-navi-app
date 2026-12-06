/**
 * P03 開場動画の出口 ③「台に証明書が置かれた」の見立て（大王 10-26 06:48・D 開場動画 v3 の ⑤）。
 *
 * 動画の間も CZUR の取景は止めずに裏で読み、64×48 の明るさだけにして、頁に入ったときの空の台（基準）と比べる。
 * 「静止した長方形の差が約 0.5 秒続いた」ときだけ置いたと見る —— 手が動いている間・影が一瞬よぎっただけでは数えない。
 * 誤って当たっても早めに読み取りの画面へ移るだけ（そこに「読み取る」がある）。
 * 判断はここ、時計と canvas は `useCardPlacementWatch`（.claude/rules/frontend.md）。
 */

/** 縮めた大きさ。iPad を熱くしないために小さく（1 回 3,072 画素）。 */
export const CARD_DETECT_W = 64;
export const CARD_DETECT_H = 48;
/** 読む間隔。毎秒 5 回まで。 */
export const CARD_DETECT_INTERVAL_MS = 200;
/** この時間ずっと「置いた形」なら置いたと見る。 */
export const CARD_DETECT_STABLE_MS = 500;

/** 1 画素を「変わった」と数える明るさの差（0〜255）。カメラの粒の揺れより上。 */
const PIXEL_DIFF = 28;
/** 行・列に変わった画素がこれ未満なら、散った粒として外枠に入れない。 */
const LINE_MIN = 2;

/** RGBA（canvas の getImageData）を明るさ 1 面へ。 */
export function lumaOf(rgba: ArrayLike<number>): Uint8Array {
  const n = Math.floor(rgba.length / 4);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    out[i] = (rgba[o] * 77 + rgba[o + 1] * 150 + rgba[o + 2] * 29) >> 8;
  }
  return out;
}

export interface FrameDiffStats {
  /** 基準と比べて変わった画素の割合（0〜1） */
  changed: number;
  /** 変わった所の外枠のうち、実際に変わった画素の割合（長方形なら 1 に近い） */
  fill: number;
  /** 外枠の長辺÷短辺（1 以上。変わった所が無ければ 0） */
  aspect: number;
  /** 直前の 1 枚と比べて変わった画素の割合（手が動いていると大きい） */
  motion: number;
}

/** 2 枚の差の中央値（露出の自動調整で画面全体が明るく／暗くなった分を差し引くため）。 */
function medianShift(a: Uint8Array, b: Uint8Array): number {
  const hist = new Uint32Array(511);
  for (let i = 0; i < a.length; i++) hist[b[i] - a[i] + 255]++;
  const half = a.length / 2;
  let acc = 0;
  for (let d = 0; d < hist.length; d++) {
    acc += hist[d];
    if (acc >= half) return d - 255;
  }
  return 0;
}

function changedMask(a: Uint8Array, b: Uint8Array): Uint8Array {
  const shift = medianShift(a, b);
  const mask = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) mask[i] = Math.abs(b[i] - a[i] - shift) >= PIXEL_DIFF ? 1 : 0;
  return mask;
}

/** 基準（空の台）・今・直前の 3 枚から差の形を数える。大きさが合わなければ「何も変わっていない」。 */
export function frameDiffStats(
  base: Uint8Array, cur: Uint8Array, prev: Uint8Array | null, w = CARD_DETECT_W, h = CARD_DETECT_H,
): FrameDiffStats {
  const none: FrameDiffStats = { changed: 0, fill: 0, aspect: 0, motion: 0 };
  if (base.length !== w * h || cur.length !== w * h) return none;
  const mask = changedMask(base, cur);
  const rows = new Uint16Array(h);
  const cols = new Uint16Array(w);
  let count = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x]) { rows[y]++; cols[x]++; count++; }
    }
  }
  let motion = 0;
  if (prev && prev.length === w * h) {
    const m = changedMask(prev, cur);
    let moved = 0;
    for (let i = 0; i < m.length; i++) moved += m[i];
    motion = moved / m.length;
  }
  const y0 = rows.findIndex(c => c >= LINE_MIN);
  const x0 = cols.findIndex(c => c >= LINE_MIN);
  if (y0 < 0 || x0 < 0) return { ...none, changed: count / mask.length, motion };
  let y1 = h - 1; while (rows[y1] < LINE_MIN) y1--;
  let x1 = w - 1; while (cols[x1] < LINE_MIN) x1--;
  let inBox = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) inBox += mask[y * w + x];
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  return {
    changed: count / mask.length,
    fill: inBox / (bw * bh),
    aspect: Math.max(bw, bh) / Math.min(bw, bh),
    motion,
  };
}

/**
 * 1 枚の形が「台に置いた証明書」か。
 * 面積は取景の 4%〜50%（小さすぎは粒。半分を超えると露出の差し引き＝中央値が崩れ、影や照明と見分けられない）、外枠の 6 割以上が埋まる（手や腕は細長く隙間だらけ）、
 * 縦横比 2.6 以内（証明書 85.6:54 ≒ 1.6。斜めに置いても収まる）、直前からほぼ動いていない（3% 以内）。
 */
export function looksLikePlacedCard(s: FrameDiffStats): boolean {
  return s.changed >= 0.04 && s.changed <= 0.5 && s.fill >= 0.6 && s.aspect >= 1 && s.aspect <= 2.6 && s.motion <= 0.03;
}

export interface CardWatchState {
  /** 置いた形が続き始めた時刻（続いていなければ null） */
  since: number | null;
  placed: boolean;
}

export const CARD_WATCH_IDLE: CardWatchState = { since: null, placed: false };

/** 1 枚ごとに進める。形が崩れたら数え直し、{@link CARD_DETECT_STABLE_MS} 続けば placed（一度立てば戻さない）。 */
export function cardWatchStep(state: CardWatchState, stats: FrameDiffStats, now: number): CardWatchState {
  if (state.placed) return state;
  if (!looksLikePlacedCard(stats)) return CARD_WATCH_IDLE;
  const since = state.since ?? now;
  return { since, placed: now - since >= CARD_DETECT_STABLE_MS };
}

/** 検知したら中央に「✓ 証明書を検知しました」を出す時間、その後に動画を淡く消す時間（草稿 ⑤）。 */
export const CARD_DETECTED_BADGE_MS = 500;
export const CARD_DETECTED_FADE_MS = 250;
