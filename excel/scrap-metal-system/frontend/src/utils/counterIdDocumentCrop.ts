/**
 * 受付で撮った身分証を<b>絵から見つけて切り抜き、正立させる</b>（2026-09-18）。
 *
 * <h2>なぜモデルの四隅を使わないか</h2>
 * <p>🔴 モデルに四隅を聞く実装を 5 回直して 5 回とも失敗した末、四隅を実画像へ焼いて
 * 確かめたところ、<b>矩形がどこにあるかすら合っていなかった</b>（TL が券面の右下の外、
 * TR が画面の左下）。±0.02 の誤差ではない。あの座標の上で幾何をどう直しても当たらない。</p>
 *
 * <p>台は黒・券面は明るいので、絵からなら確実に出る。実測 3840×2160 で
 * <b>四隅の検出 14.4ms・切り抜き 10.4ms</b>（10 回平均）—— OCR の 7〜12 秒に対して誤差。
 * 「切り抜きが遅いから並行にする」という前提は成り立たない。</p>
 *
 * <h2>なぜ正立が必須か</h2>
 * <p>実測（CZUR + 本物の免許証）: <b>倒置のまま読ませるとモデルは姓名と住所を捏造する</b>。
 * Opus は「安倍 直哉／神奈川県横浜市鶴見区北寺尾町」、Sonnet は「羽田 空子／東京都首都区本町」
 * （そんな地名は無い）。切り抜いて正立させてから読ませると<b>両者とも一字違わず正解</b>。
 * しかも<b>番号と有効期限は倒置でも全経路一致する</b> —— つまり「読めているか」を見ても
 * 気づけない。出てくるのは筋の通った別人。</p>
 *
 * <p>ここは幾何だけを持ち、canvas に触る所と分けてある（{@link cornersFromLuminance} 以下は
 * 全て純関数）。理由は、この判断が今まで<b>一行も試験されていなかった</b>ため。</p>
 */

/** 画像座標（0〜1）。 */
export interface Corner { x: number; y: number }

/** 券面の四隅。時計回り。 */
export interface Corners {
  topLeft: Corner;
  topRight: Corner;
  bottomRight: Corner;
  bottomLeft: Corner;
}

/** ID-1（85.6 × 54mm）。免許証・在留カード・個人番号カードは全てこれ。 */
export const ID1_ASPECT = 85.6 / 54;

/** 走査用に縮める一辺。小さすぎると角が鈍り、大きすぎても精度は上がらない。 */
const SCAN_EDGE = 480;

/** 出力に残す台の縁。券面の丸みを切り落とさないための余白（出力比）。 */
const PAD = 0.012;

/** 地と券面の明度差がこれ未満なら「何も写っていない」。 */
const MIN_CONTRAST = 12;

/** 明るい側と判定する閾値の位置（地の平均と最大の間）。 */
const THRESHOLD_AT = 0.25;

/** これ未満の画素数しか無い塊は券面ではない。 */
const MIN_BLOB_PX = 200;

// ════════════════════════════════════════════════════════════════
// 純関数（canvas に触らない）
// ════════════════════════════════════════════════════════════════

/**
 * 明るい画素の<b>最大の塊だけ</b>を残す（8 近傍）。
 *
 * <p>🔴 これが無いと、台に手・紙・照り返しがあるとき外接矩形が<b>一番遠い点に
 * 引っ張られて</b>券面から外れる。実測で確認済み（大王の手が写り込んだ回がある）。</p>
 *
 * @returns 最大の塊に属する画素だけ 1 が立った配列。塊が小さすぎれば null
 */
export function largestBrightBlob(on: Uint8Array, w: number, h: number): Uint8Array | null {
  const n = w * h;
  if (on.length !== n || n === 0) return null;
  const label = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n);
  let bestId = -1;
  let bestSize = 0;
  let id = 0;
  for (let seed = 0; seed < n; seed++) {
    if (!on[seed] || label[seed]! >= 0) continue;
    let sp = 0;
    let size = 0;
    stack[sp++] = seed;
    label[seed] = id;
    while (sp > 0) {
      const q = stack[--sp]!;
      size++;
      const qx = q % w;
      const qy = (q / w) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = qx + dx;
          const ny = qy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const m = ny * w + nx;
          if (on[m] && label[m]! < 0) { label[m] = id; stack[sp++] = m; }
        }
      }
    }
    if (size > bestSize) { bestSize = size; bestId = id; }
    id++;
  }
  if (bestId < 0 || bestSize < MIN_BLOB_PX) return null;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (label[i] === bestId) out[i] = 1;
  return out;
}

/** 凸包（Andrew's monotone chain）。返りは反時計回り、始点は最左下。 */
export function convexHull(pts: readonly Corner[]): Corner[] {
  if (pts.length < 3) return [...pts];
  const p = [...pts].sort((a, b) => (a.x - b.x) || (a.y - b.y));
  const cross = (o: Corner, a: Corner, b: Corner) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (src: Corner[]) => {
    const st: Corner[] = [];
    for (const q of src) {
      while (st.length >= 2 && cross(st[st.length - 2]!, st[st.length - 1]!, q) <= 0) st.pop();
      st.push(q);
    }
    st.pop();
    return st;
  };
  return [...half(p), ...half([...p].reverse())];
}

/**
 * 最小面積の外接矩形（回転カリパス）。
 *
 * <p>矩形の 1 辺は必ず凸包のどれかの辺に重なる —— という性質を使い、
 * 全ての辺を基準に回して面積が最小のものを採る。</p>
 *
 * @returns 四隅（画素座標・時計回り）。決まらなければ null
 */
export function minAreaRect(hull: readonly Corner[]): Corner[] | null {
  if (hull.length < 3) return null;
  let best: { area: number; ang: number; x0: number; x1: number; y0: number; y1: number } | null = null;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]!;
    const b = hull[(i + 1) % hull.length]!;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const c = Math.cos(-ang);
    const s = Math.sin(-ang);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const q of hull) {
      const rx = q.x * c - q.y * s;
      const ry = q.x * s + q.y * c;
      if (rx < x0) x0 = rx;
      if (rx > x1) x1 = rx;
      if (ry < y0) y0 = ry;
      if (ry > y1) y1 = ry;
    }
    const area = (x1 - x0) * (y1 - y0);
    if (area > 16 && (!best || area < best.area)) best = { area, ang, x0, x1, y0, y1 };
  }
  if (!best) return null;
  const { ang, x0, x1, y0, y1 } = best;
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const back = (rx: number, ry: number): Corner => ({ x: rx * c - ry * s, y: rx * s + ry * c });
  return [back(x0, y0), back(x1, y0), back(x1, y1), back(x0, y1)];
}

/**
 * 四隅を<b>長辺が横</b>になるよう並べ直す。
 *
 * <p>ID-1 は横長と決まっているので、これで 90°・270° の場合分けが消え、
 * 残る不定は<b>0° か 180° かの 1 ビットだけ</b>になる。
 * そのビットは券面の絵柄からは決まらないので、モデルに選ばせる
 * （両向きを 1 回の要求で送り、正立している方を読ませる）。</p>
 */
export function orientLongSideHorizontal(rect: readonly Corner[]): Corners | null {
  if (rect.length !== 4 || rect.some((p) => !p || !Number.isFinite(p.x) || !Number.isFinite(p.y))) return null;
  const d = (a: Corner, b: Corner) => Math.hypot(b.x - a.x, b.y - a.y);
  const [p0, p1, p2, p3] = rect as [Corner, Corner, Corner, Corner];
  // 辺 p0→p1 が長辺でなければ 1 つずらす
  const rotated = d(p0, p1) >= d(p1, p2) ? [p0, p1, p2, p3] : [p1, p2, p3, p0];
  const [a, b, c, e] = rotated as [Corner, Corner, Corner, Corner];
  return { topLeft: a, topRight: b, bottomRight: c, bottomLeft: e };
}

/**
 * 明度の配列から券面の四隅を出す（<b>純関数</b>・単位は 0〜1 の画像座標）。
 *
 * @param lum 長さ w*h の明度（0〜255）
 */
export function cornersFromLuminance(lum: Float32Array | number[], w: number, h: number): Corners | null {
  const n = w * h;
  if (!n || lum.length !== n) return null;
  let sum = 0;
  let max = 0;
  for (let i = 0; i < n; i++) { const v = lum[i]!; sum += v; if (v > max) max = v; }
  const mean = sum / n;
  if (max - mean < MIN_CONTRAST) return null;          // 地と券面の差が無い
  const thr = mean + (max - mean) * THRESHOLD_AT;

  const on = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (lum[i]! > thr) on[i] = 1;
  const blob = largestBrightBlob(on, w, h);
  if (!blob) return null;

  const pts: Corner[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) if (blob[y * w + x]) pts.push({ x, y });
  }
  if (pts.length < MIN_BLOB_PX) return null;

  const rect = minAreaRect(convexHull(pts));
  if (!rect) return null;
  const oriented = orientLongSideHorizontal(rect);
  if (!oriented) return null;
  const norm = (p: Corner): Corner => ({ x: p.x / w, y: p.y / h });
  return {
    topLeft: norm(oriented.topLeft),
    topRight: norm(oriented.topRight),
    bottomRight: norm(oriented.bottomRight),
    bottomLeft: norm(oriented.bottomLeft),
  };
}

// ════════════════════════════════════════════════════════════════
// canvas に触る所
// ════════════════════════════════════════════════════════════════

/**
 * 使い終えた canvas の画素を<b>その場で</b>手放す（2026-10-17・Q）。
 *
 * <p>🔴 iOS Safari は canvas の画素の総量に上限があり（端末により 384MB 前後）、
 * 参照を捨てただけの canvas は GC が来るまで枠を握ったまま。読み取り 1 回で
 * 3840×2160（約 33MB）を含む 3 枚を作るので、営業中に読み続けると枠が尽き、
 * {@code getContext('2d')} が null を返す → 切り抜けない → 札が正しく置かれていても
 * 「もう一度置いてください」が出続ける（頁を読み直すまで直らない）。
 * 幅と高さを 0 にすれば WebKit はその場で画素を返す。</p>
 */
export function releaseCanvas(cv: HTMLCanvasElement): void {
  cv.width = 0;
  cv.height = 0;
}

/** 撮った絵から券面の四隅を見つける。見つからなければ null（切り抜きを諦める）。 */
export function findCardCorners(
  src: CanvasImageSource, srcW: number, srcH: number,
): Corners | null {
  if (!(srcW > 0) || !(srcH > 0)) return null;
  const sc = Math.min(SCAN_EDGE / srcW, SCAN_EDGE / srcH);
  const w = Math.max(32, Math.round(srcW * sc));
  const h = Math.max(32, Math.round(srcH * sc));
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  if (!ctx) { releaseCanvas(cv); return null; }
  ctx.drawImage(src, 0, 0, w, h);
  let d: Uint8ClampedArray;
  try { d = ctx.getImageData(0, 0, w, h).data; } catch { return null; } finally { releaseCanvas(cv); }
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    lum[i] = 0.299 * d[i * 4]! + 0.587 * d[i * 4 + 1]! + 0.114 * d[i * 4 + 2]!;
  }
  return cornersFromLuminance(lum, w, h);
}

/**
 * 四隅から<b>1 回のアフィン変換で</b>券面を切り出す。
 *
 * <p>平置き・レンズは真上なので射影歪みは小さく、3 点で決まるアフィンで足りる。
 * 「元画像の四角形 → 出力の矩形」を直接与えるので、回転・傾き・拡縮・せん断が
 * <b>同時に</b>解ける（段階的に直すと、回した後の黒い三角を券面の縁と誤認して発散する）。</p>
 *
 * @param rotate180 長辺は既に横になっている。天地が逆なら true
 */
export function cropUpright(
  src: CanvasImageSource,
  srcW: number, srcH: number,
  c: Corners,
  rotate180: boolean,
  outWidth = 1568,
  quality = 0.92,
): string | null {
  if (!(srcW > 0) || !(srcH > 0)) return null;
  const px = (p: Corner): Corner => ({ x: p.x * srcW, y: p.y * srcH });
  const tl = px(c.topLeft);
  const tr = px(c.topRight);
  const bl = px(c.bottomLeft);
  const br = px(c.bottomRight);
  const d = (a: Corner, b: Corner) => Math.hypot(b.x - a.x, b.y - a.y);
  if ((d(tl, tr) + d(bl, br)) / 2 < 16 || (d(tl, bl) + d(tr, br)) / 2 < 16) return null;

  const outW = Math.round(outWidth);
  const outH = Math.round(outWidth / ID1_ASPECT);
  const cv = document.createElement('canvas');
  cv.width = outW;
  cv.height = outH;
  const ctx = cv.getContext('2d');
  if (!ctx) { releaseCanvas(cv); return null; }
  ctx.imageSmoothingQuality = 'high';

  // 券面をわずかに小さく描き、まわりに台を一周入れる（丸い角を切り落とさない）
  const x0 = outW * PAD, y0 = outH * PAD, x1 = outW * (1 - PAD), y1 = outH * (1 - PAD);
  const ux = tr.x - tl.x, uy = tr.y - tl.y;
  const vx = bl.x - tl.x, vy = bl.y - tl.y;
  const det = ux * vy - uy * vx;
  if (Math.abs(det) < 1e-6) { releaseCanvas(cv); return null; }
  const sw = x1 - x0, sh = y1 - y0;
  const a = (sw * vy) / det;
  const cc = (-sw * vx) / det;
  const b = (-sh * uy) / det;
  const dd = (sh * ux) / det;
  const e = x0 - (a * tl.x + cc * tl.y);
  const f = y0 - (b * tl.x + dd * tl.y);

  ctx.save();
  if (rotate180) {
    ctx.translate(outW / 2, outH / 2);
    ctx.rotate(Math.PI);
    ctx.translate(-outW / 2, -outH / 2);
  }
  ctx.transform(a, b, cc, dd, e, f);
  ctx.drawImage(src, 0, 0, srcW, srcH);
  ctx.restore();
  try { return cv.toDataURL('image/jpeg', quality); } finally { releaseCanvas(cv); }
}

/**
 * 天地の 2 通りを両方作る。
 *
 * <p>券面の絵柄から天地は決まらないので、<b>1 回の要求に両方入れてモデルに選ばせる</b>
 * （大王裁定 2026-09-18）。方向を聞いてから読み直す 2 往復（約 14 秒）が 1 往復（約 7〜9 秒）
 * になる。⚠️ <b>片方だけ送って「たぶん正立」で読ませてはいけない</b> ——
 * 外れたときに返るのは空欄ではなく、筋の通った別人の氏名と住所。</p>
 *
 * @returns [そのまま, 180度回した] の 2 枚。切り抜けなければ null
 */
export function cropBothOrientations(
  src: CanvasImageSource,
  srcW: number, srcH: number,
  c: Corners,
  outWidth = 1568,
  quality = 0.92,
): [string, string] | null {
  const asIs = cropUpright(src, srcW, srcH, c, false, outWidth, quality);
  const flipped = cropUpright(src, srcW, srcH, c, true, outWidth, quality);
  return asIs && flipped ? [asIs, flipped] : null;
}
