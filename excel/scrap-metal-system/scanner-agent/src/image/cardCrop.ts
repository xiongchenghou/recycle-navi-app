import { decode, encode } from 'jpeg-js';

/**
 * 原稿台の全面が返ってきたときに、免許証だけを切り出して横向きに立てる。
 *
 * **なぜ要るか**: Brother MFC-J5630CDW は `pwg:ScanRegion` を**完全に無視**する。
 * 100x70mm を頼んでも、100dpi でも 300dpi でも、`pwg:MustHonor` を付けても、
 * 常に 1680x2193（ほぼ台の全面）を返す。従来はこれを `region_not_honored` で
 * 落としていたので、この機種では機能そのものが動かなかった。
 *
 * OCR にも効く: 全面を長辺 1568px へ縮めると札は 480x307px しか残らないが、
 * 切り出せば 700x456px が全部札になる。
 *
 * **判断は全部この中の純関数**（`detectCardBox` / `judgeBox` / `decideRotation`）に置く。
 * スキャナ無しで試験できるのはそのため。jpeg-js に触るのは `cropCardFromJpeg` の
 * 入口と出口だけで、しかも例外は**投げずに** `{ok:false}` で返す
 * （切り出せないときに job ごと落とすかは呼び出し側の判断であって、ここの判断ではない）。
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 8bit RGBA が横一列ずつ詰まったもの（jpeg-js の decode 出力そのまま）。 */
export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array;
}

export type Rotation = 'none' | 'cw' | 'ccw';

export type CropRejection =
  | 'card_not_found'
  | 'aspect_out_of_range'
  | 'box_covers_page'
  | 'box_too_small'
  | 'decode_failed'
  | 'encode_failed';

export type CardCropOutcome =
  | {
      ok: true;
      data: Buffer;
      width: number;
      height: number;
      /** 実際に切り出した矩形（余白込み）。 */
      box: Box;
      /** 余白を足す前の、暗画素から見つけた矩形。 */
      detected: Box;
      rotation: Rotation;
      pxPerMm: number;
    }
  | { ok: false; reason: CropRejection; detail: string };

export interface CardCropOptions {
  /**
   * 原稿台の幅(mm)。eSCL の能力（`MaxWidth`）から来る。
   * 機器ごとの校正が要らないのはこれのおかげ: `画像の幅px / 台の幅mm` が px/mm になる。
   * 無い機器（WIA）では検出した札の長辺を 85.6mm と見て逆算する。
   */
  platenWidthMm?: number;
  marginMm?: number;
  quality?: number;
}

/** ID-1（運転免許証・クレジットカード）は 85.6 x 54.0mm。 */
export const CARD_LONG_EDGE_MM = 85.6;
export const CARD_SHORT_EDGE_MM = 54.0;
export const CARD_ASPECT = CARD_LONG_EDGE_MM / CARD_SHORT_EDGE_MM;

/** 比率の許容。実機では 1.600 が出た（真値 1.585 に対し 0.9% 差）。 */
export const ASPECT_TOLERANCE = 0.25;
/** これ以上を覆っていたら「何も見つかっていない」（紙面全体が暗い）。 */
export const MAX_AREA_RATIO = 0.9;
/** これ未満なら「ゴミだけ拾った」。 */
export const MIN_AREA_RATIO = 0.01;

/** 8bit 輝度がこれ未満なら「暗い画素」。 */
export const DARK_LUMA_MAX = 200;
/**
 * 列（行）が「札の一部」と認められる暗画素の割合。
 * 🔴 **素朴な外接矩形にしないのはここが理由。** スキャナのガラスに乗った 1〜2px の
 * ゴミを 1 個拾うだけで、外接矩形は紙面のほぼ全部に膨らむ（実機で実際にそうなった）。
 */
export const PROFILE_RATIO = 0.02;

export const DEFAULT_MARGIN_MM = 3;
export const DEFAULT_QUALITY = 90;

/** 彩度の判定。顔写真（肌色 + 青い下地）は札の上で唯一の大きな有彩色。 */
const SATURATION_MIN_MAX = 60;
const SATURATION_MIN_RATIO = 0.25;
/** 上下どちらに顔写真があるかを数える格子。全画素を見る必要はない。 */
export const SATURATION_GRID = 60;

/**
 * 巨大な画像を掴まされても事務所 PC ごと落ちないための上限（実機の全面は 3.7MP）。
 * 64MP は 600dpi のリーガル判より広い。超えたら `decode_failed` で**落ちる** —
 * 切り出せないまま全面を保管するよりは、その場で人に気づかせるほうがよい。
 */
const MAX_DECODE_MB = 512;
const MAX_DECODE_MP = 64;

// ── 検出 ───────────────────────────────────────────────────────────────────

function lumaAt(img: RgbaImage, index: number): number {
  const r = img.data[index] ?? 0;
  const g = img.data[index + 1] ?? 0;
  const b = img.data[index + 2] ?? 0;
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/**
 * 暗画素の密度プロファイルから札の矩形を出す。
 * 列ごと・行ごとに暗画素を数え、**紙面の 2% を超えた列と行だけ**を札の一部と見なす。
 */
export function detectCardBox(img: RgbaImage): Box | undefined {
  const { width, height } = img;
  if (width <= 0 || height <= 0) return undefined;

  const cols = new Uint32Array(width);
  const rows = new Uint32Array(height);
  for (let y = 0; y < height; y++) {
    const base = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (lumaAt(img, base + x * 4) < DARK_LUMA_MAX) {
        cols[x] = (cols[x] ?? 0) + 1;
        rows[y] = (rows[y] ?? 0) + 1;
      }
    }
  }

  const xs = span(cols, height * PROFILE_RATIO);
  const ys = span(rows, width * PROFILE_RATIO);
  if (!xs || !ys) return undefined;
  return { x: xs.min, y: ys.min, w: xs.max - xs.min + 1, h: ys.max - ys.min + 1 };
}

function span(counts: Uint32Array, threshold: number): { min: number; max: number } | undefined {
  let min = -1;
  let max = -1;
  for (let i = 0; i < counts.length; i++) {
    if ((counts[i] ?? 0) > threshold) {
      if (min < 0) min = i;
      max = i;
    }
  }
  return min < 0 ? undefined : { min, max };
}

// ── 安全弁 ─────────────────────────────────────────────────────────────────

/**
 * 切り出してよい矩形か。**駄目な理由を返す**（undefined なら合格）。
 *
 * 大きすぎる画像を保管するのは「あとで気づける不便」だが、
 * 免許証の半分を切り落とした画像を誰も気づかないまま保管するのは事故になる。
 * だから迷ったら切り出さない。
 */
export function judgeBox(box: Box, imageWidth: number, imageHeight: number): CropRejection | undefined {
  const long = Math.max(box.w, box.h);
  const short = Math.min(box.w, box.h);
  if (short <= 0 || imageWidth <= 0 || imageHeight <= 0) return 'card_not_found';

  const ratio = long / short;
  if (ratio < CARD_ASPECT * (1 - ASPECT_TOLERANCE) || ratio > CARD_ASPECT * (1 + ASPECT_TOLERANCE)) {
    return 'aspect_out_of_range';
  }

  // ⚠️ 比率だけでは全面を掴めない。A4 全面は 1.41 で、この窓の**内側**に入る。
  const area = (box.w * box.h) / (imageWidth * imageHeight);
  if (area >= MAX_AREA_RATIO) return 'box_covers_page';
  if (area < MIN_AREA_RATIO) return 'box_too_small';
  return undefined;
}

/** 画像 1px が何 mm か。`platenWidthMm` が無ければ検出した札の長辺から逆算する。 */
export function pixelsPerMm(imageWidth: number, box: Box, platenWidthMm?: number): number {
  if (platenWidthMm !== undefined && platenWidthMm > 0) return imageWidth / platenWidthMm;
  return Math.max(box.w, box.h) / CARD_LONG_EDGE_MM;
}

/** 四辺へ広げる。紙面の外へは出さない。 */
export function expandBox(box: Box, margin: number, imageWidth: number, imageHeight: number): Box {
  const x = Math.max(0, Math.floor(box.x - margin));
  const y = Math.max(0, Math.floor(box.y - margin));
  const right = Math.min(imageWidth, Math.ceil(box.x + box.w + margin));
  const bottom = Math.min(imageHeight, Math.ceil(box.y + box.h + margin));
  return { x, y, w: Math.max(1, right - x), h: Math.max(1, bottom - y) };
}

// ── 向き ───────────────────────────────────────────────────────────────────

function isSaturated(img: RgbaImage, x: number, y: number): boolean {
  const i = (y * img.width + x) * 4;
  const r = img.data[i] ?? 0;
  const g = img.data[i + 1] ?? 0;
  const b = img.data[i + 2] ?? 0;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return max > SATURATION_MIN_MAX && (max - min) / max > SATURATION_MIN_RATIO;
}

/**
 * 縦置きの札をどちら向きに回すか。
 * 手掛かりは顔写真 — 札の上で唯一の大きな有彩色（肌色と青い下地）で、
 * 正しい横向きでは**右側**に来る。だから上半分に在れば時計回り（上が右になる）。
 *
 * 引き分け（白黒スキャンで色の手掛かりが 1 点も無い等）は時計回りへ倒す。
 * どちらでも上下逆さまにはならず、人が見て 180 度回すだけで済む。
 */
export function decideRotation(img: RgbaImage, box: Box): Rotation {
  if (box.h <= box.w) return 'none';
  let upper = 0;
  let lower = 0;
  for (let gy = 0; gy < SATURATION_GRID; gy++) {
    const y = box.y + Math.min(box.h - 1, Math.floor(((gy + 0.5) * box.h) / SATURATION_GRID));
    for (let gx = 0; gx < SATURATION_GRID; gx++) {
      const x = box.x + Math.min(box.w - 1, Math.floor(((gx + 0.5) * box.w) / SATURATION_GRID));
      if (!isSaturated(img, x, y)) continue;
      if (gy * 2 < SATURATION_GRID) upper++;
      else lower++;
    }
  }
  return lower > upper ? 'ccw' : 'cw';
}

// ── 画素を動かす ───────────────────────────────────────────────────────────

export function cropRgba(img: RgbaImage, box: Box): RgbaImage {
  const out = new Uint8Array(box.w * box.h * 4);
  const stride = box.w * 4;
  for (let y = 0; y < box.h; y++) {
    const from = ((box.y + y) * img.width + box.x) * 4;
    out.set(img.data.subarray(from, from + stride), y * stride);
  }
  return { width: box.w, height: box.h, data: out };
}

export function rotateRgba(img: RgbaImage, rotation: Rotation): RgbaImage {
  if (rotation === 'none') return img;
  const { width: w, height: h, data } = img;
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // 時計回り: (x,y) → (h-1-y, x) ／ 反時計回り: (x,y) → (y, w-1-x)
      const dx = rotation === 'cw' ? h - 1 - y : y;
      const dy = rotation === 'cw' ? x : w - 1 - x;
      const from = (y * w + x) * 4;
      const to = (dy * h + dx) * 4;
      out[to] = data[from] ?? 0;
      out[to + 1] = data[from + 1] ?? 0;
      out[to + 2] = data[from + 2] ?? 0;
      out[to + 3] = data[from + 3] ?? 255;
    }
  }
  return { width: h, height: w, data: out };
}

// ── 入口 ───────────────────────────────────────────────────────────────────

function reject(reason: CropRejection, detail: string): CardCropOutcome {
  return { ok: false, reason, detail };
}

/** 例外の中身はログにもサーバにも出さない（Windows の文言にはパスや利用者名が混ざる）。 */
function nameOf(e: unknown): string {
  return e instanceof Error ? e.name : 'unknown';
}

/**
 * JPEG を受け取り、札を切り出して立てた JPEG を返す。**例外は投げない。**
 * 切り出せない理由が付いて `{ok:false}` が返るので、落とすかどうかは呼び出し側が決める。
 */
export function cropCardFromJpeg(jpegData: Buffer, opts: CardCropOptions = {}): CardCropOutcome {
  let img: RgbaImage;
  try {
    const decoded = decode(jpegData, {
      useTArray: true,
      maxMemoryUsageInMB: MAX_DECODE_MB,
      maxResolutionInMP: MAX_DECODE_MP,
    });
    img = { width: decoded.width, height: decoded.height, data: decoded.data };
  } catch (e) {
    return reject('decode_failed', nameOf(e));
  }

  const detected = detectCardBox(img);
  if (!detected) {
    return reject('card_not_found', `no row or column reached ${PROFILE_RATIO * 100}% dark pixels`);
  }
  const size = `box ${detected.w}x${detected.h} in ${img.width}x${img.height}`;
  const bad = judgeBox(detected, img.width, img.height);
  if (bad) return reject(bad, size);

  const pxPerMm = pixelsPerMm(img.width, detected, opts.platenWidthMm);
  const margin = Math.round((opts.marginMm ?? DEFAULT_MARGIN_MM) * pxPerMm);
  const box = expandBox(detected, margin, img.width, img.height);
  const rotation = decideRotation(img, box);
  const out = rotateRgba(cropRgba(img, box), rotation);

  try {
    const encoded = encode(
      { width: out.width, height: out.height, data: out.data },
      opts.quality ?? DEFAULT_QUALITY
    );
    return {
      ok: true,
      data: encoded.data,
      width: out.width,
      height: out.height,
      box,
      detected,
      rotation,
      pxPerMm,
    };
  } catch (e) {
    return reject('encode_failed', nameOf(e));
  }
}

// ── 台の上に何か在るか ─────────────────────────────────────────────────────

export type CardPresence =
  | {
      present: true;
      box: Box;
      imageWidth: number;
      imageHeight: number;
      /** 見つけた矩形が紙面に占める割合。ログ用（判定には使わない）。 */
      areaRatio: number;
    }
  | { present: false; reason: 'card_not_found' | 'decode_failed'; detail: string };

/**
 * 🔴 **「原稿台に何も載っていない」を掴むためだけの判定。**
 *
 * <p>これが無いと、機器が走査領域を守った場合に**白紙がそのまま素通しで保管され、
 * 顧客が「写し済み ✓」になる**。OCR は空振りするが、画面には「登録は終わっています」
 * と出るので成功に見える —— 法定記録が白紙のまま緑になる。
 * `cropCardFromJpeg` は領域が守られなかったときしか走らないので、
 * **守る機種（事務所の EPSON）ではこの穴が開いたままだった**。</p>
 *
 * <p>⚠️ <b>比率（aspect）は見ない。</b>ここが走るのは「頼んだ領域がそのまま返ってきた」
 * 経路で、枠そのものが領域なので、札が少し傾いた・端が切れたといった実運用の揺れで
 * 簡単に ±25% を外れる。それで弾くと**本物の客の証件を突き返す**ことになり、
 * 白紙を通すのと引き換えに現場を止めてしまう。答えるのは
 * 「台の上に何か在るか」だけ。形の妥当性は切り出し経路（`judgeBox`）の仕事。</p>
 *
 * <p>⚠️ <b>`box_covers_page` も見ない。</b>走査領域は `SCAN_REGION_MM` で変えられるので、
 * 札とほぼ同じ大きさに設定されていれば本物の札が枠を埋め尽くす。占有率で弾くと
 * その設定で全部失敗する。</p>
 *
 * <p>⚠️ <b>前提: 蓋を閉めて使う</b>（オーナー裁定 2026-09-04）。判定は
 * 「白い蓋板が地・札が暗い」に依存する。蓋を開けたまま運用すると地が黒くなり、
 * 全画素が暗い側へ倒れて<b>この判定は空の台を「何か在る」と答える</b>。
 * 運用が変わったら作り直しが要る。</p>
 */
export function detectCardPresence(jpegData: Buffer): CardPresence {
  let img: RgbaImage;
  try {
    const decoded = decode(jpegData, {
      useTArray: true,
      maxMemoryUsageInMB: MAX_DECODE_MB,
      maxResolutionInMP: MAX_DECODE_MP,
    });
    img = { width: decoded.width, height: decoded.height, data: decoded.data };
  } catch (e) {
    return { present: false, reason: 'decode_failed', detail: nameOf(e) };
  }

  const box = detectCardBox(img);
  if (!box) {
    return {
      present: false,
      reason: 'card_not_found',
      detail: `no row or column reached ${PROFILE_RATIO * 100}% dark pixels in ${img.width}x${img.height}`,
    };
  }

  const areaRatio = (box.w * box.h) / (img.width * img.height);
  if (areaRatio < MIN_AREA_RATIO) {
    // 埃や折り目だけ。札が乗っていればこの何十倍も暗い画素が出る。
    return {
      present: false,
      reason: 'card_not_found',
      detail: `box ${box.w}x${box.h} covers only ${(areaRatio * 100).toFixed(2)}% of ${img.width}x${img.height}`,
    };
  }

  // 🔴 **「暗い塊が在る」だけでは足りない。「明るい地の上に」在ることまで見る。**
  //
  // 面積の下限しか見ていなかった版は、**明るい白紙しか弾けなかった**（監査が実測）:
  // 一様な暗色（luma 199 以下）は矩形が紙面全体になって areaRatio=1.000 で通り、
  // 白地に幅 2px の暗い枠があるだけでも同じく通った。現実の入口は 3 つ ——
  // 蓋が半開き／走査領域を台の縁まで広げた構成／ランプ不点灯で暗いフレームが返った回。
  //
  // 直し方（オーナー裁定 2026-09-04「要求“既有亮底、又有暗块”」）:
  // 蓋を閉めて札を置いた絵は **明るい地 + 暗い塊** の両方を必ず持つ。
  // 片方しか無い絵（全部暗い＝開いた蓋 / 全部明るい＝白紙）はどちらも弾く。
  //
  // ⚠️ **占有率の上限（box_covers_page）では代用できない。** 走査領域は
  // `SCAN_REGION_MM` で変えられるので、札とほぼ同大に設定すれば本物の札が枠を
  // 埋め尽くす。だから「箱の大きさ」ではなく**画素の明るさの分布**で見る。
  // 🔴 **紙面を埋め尽くす「塊」は札ではない。** 台の縁・走査領域の外側・半開きの蓋は、
  //    四辺に届く暗い帯を作り、`detectCardBox` はそれを紙面全体の矩形として返す。
  //    実測: 白地に幅 2px の暗い枠があるだけで areaRatio=1.000 になる。
  //
  //    ⚠️ 「箱の中がどれだけ暗いか」では分けられない（実測で確かめた）——
  //    細い枠だけの札（写真なし・枠 2px）は箱の中が 1.8% しか暗くならず、
  //    幅 20px の偽の枠（8.1%）より**薄い**。真偽を分ける線が引けない。
  //
  //    ⚠️ **この検査は走査領域に条件を課す: 札の周りに余白が残る設定であること。**
  //    既定の `SCAN_REGION_MM=0,0,100,70` に ID-1 の札(85.6x54mm)を置くと占有率は
  //    約 0.66 で余裕がある。領域を札とほぼ同大まで狭めるとこの門に当たる ——
  //    それは「明るい地が無い」ということなので、オーナーの裁定（亮底 + 暗块）どおり
  //    確かめようが無い。狭めたい場合は先にこの前提を作り直すこと。
  //    ⚠️ **「明るい画素の割合」を別途数える門は置かない。** 一度書いたが、変異試験で
  //    **外しても 1 件も赤くならなかった** —— 蓋が開いた台は地が真っ黒になるので、
  //    `detectCardBox` は必ず紙面全体を返し、この面積の門が先に捕まえる。
  //    落ちない門は飾りであり、しかも「二重に守っている」という誤った安心を作る。
  if (areaRatio >= MAX_AREA_RATIO) {
    return {
      present: false,
      reason: 'card_not_found',
      detail: `the dark area fills ${(areaRatio * 100).toFixed(1)}% of the frame `
        + `— that is the platen edge or an open lid, not a card`,
    };
  }

  return { present: true, box, imageWidth: img.width, imageHeight: img.height, areaRatio };
}

