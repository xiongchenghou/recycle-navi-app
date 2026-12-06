import { decode } from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import {
  canvas,
  drawCard,
  fillRect,
  fullBedPage,
  INK,
  PHOTO,
  speckle,
  toJpeg,
  type Canvas,
} from './__fixtures__/cardFixtures';
import {
  CARD_ASPECT,
  cropCardFromJpeg,
  cropRgba,
  decideRotation,
  detectCardBox,
  detectCardPresence,
  expandBox,
  judgeBox,
  pixelsPerMm,
  rotateRgba,
} from './cardCrop';

/** 純関数は RGBA のまま試す（JPEG を挟むと不合格の理由が滲む）。 */
function rgba(c: Canvas) {
  return { width: c.width, height: c.height, data: c.data };
}

/** 塊の左右どちらに寄っているか。回転の向きを出力そのもので確かめるため。 */
function saturatedHalves(img: { width: number; height: number; data: Uint8Array }) {
  let left = 0;
  let right = 0;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      const r = img.data[i] ?? 0;
      const g = img.data[i + 1] ?? 0;
      const b = img.data[i + 2] ?? 0;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (max > 60 && (max - min) / max > 0.25) {
        if (x * 2 < img.width) left++;
        else right++;
      }
    }
  }
  return { left, right };
}

describe('detectCardBox（暗画素の密度）', () => {
  it('ゴミが散っていても札の枠だけを掴む', () => {
    const { page, card } = fullBedPage();
    const box = detectCardBox(rgba(page));
    expect(box).toEqual(card);
  });

  // これが密度プロファイルを使う理由そのもの。素朴な「暗い画素の外接矩形」は
  // 1px のゴミに引っ張られて紙面のほぼ全部を返す。
  it('素朴な外接矩形なら台のほぼ全面になる置き方で試している', () => {
    const { page } = fullBedPage();
    let minX = page.width;
    let maxX = 0;
    for (let y = 0; y < page.height; y++) {
      for (let x = 0; x < page.width; x++) {
        const i = (y * page.width + x) * 4;
        const luma = 0.299 * (page.data[i] ?? 0) + 0.587 * (page.data[i + 1] ?? 0) + 0.114 * (page.data[i + 2] ?? 0);
        if (luma < 200) {
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
        }
      }
    }
    expect(maxX - minX + 1).toBeGreaterThan(page.width * 0.9);
  });

  it('白紙は「見つからない」', () => {
    expect(detectCardBox(rgba(canvas(200, 260)))).toBeUndefined();
  });

  it('ゴミしか無い紙も「見つからない」', () => {
    const page = canvas(200, 260);
    speckle(page, [
      [5, 5],
      [190, 250],
      [100, 130],
    ]);
    expect(detectCardBox(rgba(page))).toBeUndefined();
  });
});

describe('judgeBox（安全弁）', () => {
  it('ID-1 比率の箱は通る', () => {
    expect(judgeBox({ x: 60, y: 90, w: 180, h: 285 }, 400, 520)).toBeUndefined();
  });

  it('横長でも縦長でも同じ比率として見る', () => {
    expect(judgeBox({ x: 0, y: 0, w: 285, h: 180 }, 400, 520)).toBeUndefined();
  });

  it('比率が 1.585±25% を外れたら止める', () => {
    // 正方形に近い（1.05）
    expect(judgeBox({ x: 0, y: 0, w: 200, h: 210 }, 400, 520)).toBe('aspect_out_of_range');
    // 細長すぎる（2.5）
    expect(judgeBox({ x: 0, y: 0, w: 100, h: 250 }, 400, 520)).toBe('aspect_out_of_range');
  });

  it('紙面の 90% 以上を覆ったら止める（＝何も見つかっていない）', () => {
    // 比率は範囲内（1.5）なのに面積が 93% — 比率だけでは掴めない形。
    const bad = judgeBox({ x: 0, y: 0, w: 396, h: 594 }, 400, 600);
    expect(bad).toBe('box_covers_page');
  });

  it('紙面の 1% 未満なら止める（＝ゴミだけ拾った）', () => {
    expect(judgeBox({ x: 0, y: 0, w: 19, h: 30 }, 400, 520)).toBe('box_too_small');
  });

  it('潰れた箱は「見つからない」扱い', () => {
    expect(judgeBox({ x: 0, y: 0, w: 0, h: 10 }, 400, 520)).toBe('card_not_found');
  });
});

describe('pixelsPerMm', () => {
  it('原稿台の幅（eSCL の能力）から出す — 機器ごとの校正が要らない', () => {
    // 実機: 1680px / 216mm = 7.78 px/mm
    expect(pixelsPerMm(1680, { x: 0, y: 0, w: 410, h: 656 }, 216)).toBeCloseTo(7.78, 2);
  });

  it('原稿台の幅が分からない機器（WIA）では検出した札の長辺 85.6mm から逆算する', () => {
    // 実測値 7.66 px/mm と一致する
    expect(pixelsPerMm(1680, { x: 0, y: 0, w: 410, h: 656 }, undefined)).toBeCloseTo(7.66, 2);
  });

  it('0 や負の値は申告されなかったものとして扱う', () => {
    expect(pixelsPerMm(1680, { x: 0, y: 0, w: 410, h: 656 }, 0)).toBeCloseTo(7.66, 2);
  });
});

describe('expandBox（余白 3mm）', () => {
  it('四辺へ広げる', () => {
    expect(expandBox({ x: 50, y: 50, w: 100, h: 60 }, 10, 400, 400)).toEqual({
      x: 40,
      y: 40,
      w: 120,
      h: 80,
    });
  });

  it('紙面の外へは出さない', () => {
    expect(expandBox({ x: 2, y: 1, w: 100, h: 60 }, 10, 105, 65)).toEqual({
      x: 0,
      y: 0,
      w: 105,
      h: 65,
    });
  });
});

describe('decideRotation', () => {
  it('横長のまま（既に立っている）なら回さない', () => {
    const page = canvas(400, 300);
    drawCard(page, { x: 20, y: 20, w: 285, h: 180, photo: 'right' });
    expect(decideRotation(rgba(page), { x: 20, y: 20, w: 285, h: 180 })).toBe('none');
  });

  it('顔写真が上半分なら時計回り（上が右になる）', () => {
    const { page, card } = fullBedPage({ photo: 'upper' });
    expect(decideRotation(rgba(page), card)).toBe('cw');
  });

  it('顔写真が下半分なら反時計回り', () => {
    const { page, card } = fullBedPage({ photo: 'lower' });
    expect(decideRotation(rgba(page), card)).toBe('ccw');
  });

  it('色の手掛かりが無い（白黒）ときは時計回りへ倒す', () => {
    const { page, card } = fullBedPage({ photo: 'none' });
    expect(decideRotation(rgba(page), card)).toBe('cw');
  });
});

describe('rotateRgba', () => {
  it('時計回りは左上を右上へ運ぶ', () => {
    const c = canvas(2, 3);
    fillRect(c, 0, 0, 1, 1, [10, 20, 30]);
    const out = rotateRgba(rgba(c), 'cw');
    expect({ w: out.width, h: out.height }).toEqual({ w: 3, h: 2 });
    const i = (0 * out.width + (out.width - 1)) * 4;
    expect([out.data[i], out.data[i + 1], out.data[i + 2]]).toEqual([10, 20, 30]);
  });

  it('反時計回りは左上を左下へ運ぶ', () => {
    const c = canvas(2, 3);
    fillRect(c, 0, 0, 1, 1, [10, 20, 30]);
    const out = rotateRgba(rgba(c), 'ccw');
    const i = ((out.height - 1) * out.width + 0) * 4;
    expect([out.data[i], out.data[i + 1], out.data[i + 2]]).toEqual([10, 20, 30]);
  });

  it('none はそのまま', () => {
    const c = canvas(2, 3);
    const out = rotateRgba(rgba(c), 'none');
    expect({ w: out.width, h: out.height }).toEqual({ w: 2, h: 3 });
  });
});

describe('cropRgba', () => {
  it('指定した矩形だけを写す', () => {
    const c = canvas(10, 10);
    fillRect(c, 4, 4, 2, 2, PHOTO);
    const out = cropRgba(rgba(c), { x: 4, y: 4, w: 2, h: 2 });
    expect({ w: out.width, h: out.height }).toEqual({ w: 2, h: 2 });
    expect([out.data[0], out.data[1], out.data[2]]).toEqual([PHOTO[0], PHOTO[1], PHOTO[2]]);
  });
});

describe('cropCardFromJpeg（端から端まで）', () => {
  it('全面から札を切り出して横向きに立てる', () => {
    const { page, card } = fullBedPage({ photo: 'upper' });
    const out = cropCardFromJpeg(toJpeg(page), { platenWidthMm: 216 });
    if (!out.ok) throw new Error(`切り出せなかった: ${out.reason}`);

    expect(out.rotation).toBe('cw');
    // 縦置き 180x285 + 余白 → 回すと 横 > 縦
    expect(out.width).toBeGreaterThan(out.height);
    const margin = Math.round(3 * (page.width / 216));
    expect(out.width).toBeGreaterThanOrEqual(card.h);
    expect(out.width).toBeLessThanOrEqual(card.h + 2 * margin + 6);
    expect(out.height).toBeGreaterThanOrEqual(card.w);
    expect(out.height).toBeLessThanOrEqual(card.w + 2 * margin + 6);
  });

  it('切り出した画像では顔写真が右側にある', () => {
    const { page } = fullBedPage({ photo: 'upper' });
    const out = cropCardFromJpeg(toJpeg(page), { platenWidthMm: 216 });
    if (!out.ok) throw new Error(`切り出せなかった: ${out.reason}`);
    const decoded = decode(out.data, { useTArray: true });
    const halves = saturatedHalves({ width: decoded.width, height: decoded.height, data: decoded.data });
    expect(halves.right).toBeGreaterThan(halves.left * 3);
  });

  it('下半分に顔写真がある置き方は反対へ回す', () => {
    const { page } = fullBedPage({ photo: 'lower' });
    const out = cropCardFromJpeg(toJpeg(page), { platenWidthMm: 216 });
    if (!out.ok) throw new Error(`切り出せなかった: ${out.reason}`);
    expect(out.rotation).toBe('ccw');
    const decoded = decode(out.data, { useTArray: true });
    const halves = saturatedHalves({ width: decoded.width, height: decoded.height, data: decoded.data });
    expect(halves.right).toBeGreaterThan(halves.left * 3);
  });

  it('既に横向きなら回さずに切り出すだけ', () => {
    const page = canvas(400, 300);
    drawCard(page, { x: 40, y: 40, w: 285, h: 180, photo: 'right' });
    const out = cropCardFromJpeg(toJpeg(page), { platenWidthMm: 216 });
    if (!out.ok) throw new Error(`切り出せなかった: ${out.reason}`);
    expect(out.rotation).toBe('none');
    expect(out.width).toBeGreaterThan(out.height);
  });

  it('切り出した分だけ確実に小さくなる', () => {
    const { page } = fullBedPage();
    const src = toJpeg(page);
    const out = cropCardFromJpeg(src, { platenWidthMm: 216 });
    if (!out.ok) throw new Error('切り出せなかった');
    expect(out.data.length).toBeLessThan(src.length);
  });

  // ── 安全弁 4 つ。落ちるのではなく「切り出さない」と申告する ──────────────
  it('札が見つからなければ理由つきで断る', () => {
    const out = cropCardFromJpeg(toJpeg(canvas(300, 400)));
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toBe('card_not_found');
  });

  it('比率が違うものは断る', () => {
    const page = canvas(400, 520);
    // 正方形に近い黒枠（免許証ではない何か）
    drawCard(page, { x: 60, y: 90, w: 200, h: 210, photo: 'none' });
    const out = cropCardFromJpeg(toJpeg(page));
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toBe('aspect_out_of_range');
  });

  it('紙面のほぼ全部が暗いときは断る', () => {
    // 比率 1.5 の巨大な枠 = 面積 93%。比率検査は通ってしまうので面積検査が要る。
    const page = canvas(400, 600);
    drawCard(page, { x: 2, y: 3, w: 396, h: 594, border: 8, photo: 'none' });
    const out = cropCardFromJpeg(toJpeg(page));
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toBe('box_covers_page');
  });

  it('ゴミだけを拾ったような小さすぎる箱は断る', () => {
    // 比率は正しいが面積 0.4%
    const page = canvas(600, 800);
    drawCard(page, { x: 10, y: 10, w: 38, h: 60, border: 9, photo: 'none' });
    const out = cropCardFromJpeg(toJpeg(page));
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toBe('box_too_small');
  });

  it('JPEG として読めないものは例外を投げずに断る', () => {
    const out = cropCardFromJpeg(Buffer.from('not a jpeg at all', 'ascii'));
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toBe('decode_failed');
  });

  it('原稿台の幅が分からなくても切り出せる（余白は札の長辺から逆算）', () => {
    const { page } = fullBedPage();
    const out = cropCardFromJpeg(toJpeg(page));
    expect(out.ok).toBe(true);
  });

  it('ID-1 の比率は 85.6/54', () => {
    expect(CARD_ASPECT).toBeCloseTo(1.585, 3);
  });
});

describe('detectCardPresence — 台の上に何か在るか（2026-09-04 の監査で 2 つの抜けが実測された）', () => {
  const W = 1181;
  const H = 827; // SCAN_REGION_MM 既定 100x70mm @300dpi

  const solid = (luma: number) => toJpeg(canvas(W, H, [luma, luma, luma]));

  function whiteWithDarkEdge(px: number): Buffer {
    const c = canvas(W, H);
    fillRect(c, 0, 0, W, px, INK);
    fillRect(c, 0, H - px, W, px, INK);
    fillRect(c, 0, 0, px, H, INK);
    fillRect(c, W - px, 0, px, H, INK);
    return toJpeg(c);
  }

  function realCard(opts: { border?: number; photo?: 'left' | 'none' } = {}): Buffer {
    const c = canvas(W, H);
    drawCard(c, { x: 40, y: 60, w: 1011, h: 638, photo: opts.photo ?? 'left', ...(opts.border ? { border: opts.border } : {}) });
    return toJpeg(c);
  }

  it('蓋を閉めて置いた札は通る', () => {
    const r = detectCardPresence(realCard());
    expect(r.present).toBe(true);
  });

  it('細い枠・写真なしの地味な札も通る（箱の中の暗さでは判定しない理由）', () => {
    // 実測: この札は箱の中が 1.8% しか暗くない —— 幅 20px の偽の枠(8.1%)より薄い。
    // 「箱の中がどれだけ暗いか」を条件にすると、この本物が偽物より先に落ちる。
    expect(detectCardPresence(realCard({ border: 2, photo: 'none' })).present).toBe(true);
  });

  it('明るい白紙は弾く（暗い塊がそもそも無い）', () => {
    const r = detectCardPresence(solid(250));
    expect(r.present).toBe(false);
    if (!r.present) expect(r.reason).toBe('card_not_found');
  });

  it.each([0, 90, 150, 199])('一様に暗いフレーム(luma %i)を弾く — 蓋が開いている・ランプ不点灯', (luma) => {
    const r = detectCardPresence(solid(luma));
    expect(r.present).toBe(false);
  });

  it.each([2, 20, 60])('白地に幅 %ipx の暗い枠があるだけの絵を弾く（台の縁・領域の外側）', (px) => {
    const r = detectCardPresence(whiteWithDarkEdge(px));
    expect(r.present).toBe(false);
    if (!r.present) expect(r.detail).toContain('fills');
  });

  it('⚠️ 札が枠を埋め尽くす設定は通さない — 明るい地が無いと確かめようが無い', () => {
    // SCAN_REGION_MM を札とほぼ同大まで狭めた構成。これは「亮底が無い」状態なので、
    // 領域の設定を直すのが正しい（既定 100x70mm なら占有率 0.66 で余裕がある）。
    const c = canvas(1011, 638);
    drawCard(c, { x: 4, y: 4, w: 1003, h: 630, photo: 'left' });
    expect(detectCardPresence(toJpeg(c)).present).toBe(false);
  });

  it('decode できない入力は「判定できない」であって「無い」ではない', () => {
    const r = detectCardPresence(Buffer.from([0xff, 0xd8, 0x00, 0x01]));
    expect(r.present).toBe(false);
    if (!r.present) expect(r.reason).toBe('decode_failed');
  });
});
