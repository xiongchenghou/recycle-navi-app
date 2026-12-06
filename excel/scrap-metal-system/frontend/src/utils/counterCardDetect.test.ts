import { describe, expect, it } from 'vitest';
import {
  CARD_DETECT_H, CARD_DETECT_INTERVAL_MS, CARD_DETECT_W, CARD_WATCH_IDLE,
  cardWatchStep, frameDiffStats, looksLikePlacedCard, lumaOf, type CardWatchState,
} from './counterCardDetect';

const W = CARD_DETECT_W;
const H = CARD_DETECT_H;

/** 決まった乱数（毎回同じ粒）で、灰色の空の台。 */
function emptyStand(seed = 1, level = 120): Uint8Array {
  const f = new Uint8Array(W * H);
  let s = seed;
  for (let i = 0; i < f.length; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    f[i] = level + ((s >> 16) % 11) - 5; // ±5 のカメラの粒
  }
  return f;
}

function paintRect(f: Uint8Array, x: number, y: number, w: number, h: number, v: number): Uint8Array {
  const out = f.slice();
  for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) out[yy * W + xx] = v;
  return out;
}

/** 台の右端から入ってくる斜めの腕（細長く、外枠の大半は空く）。 */
function paintArm(f: Uint8Array, reach: number, v = 60): Uint8Array {
  const out = f.slice();
  for (let i = 0; i < reach; i++) {
    const x = W - 1 - i;
    const y = Math.round(H - 1 - i * 0.6);
    for (let t = -2; t <= 2; t++) {
      const yy = y + t;
      if (yy >= 0 && yy < H && x >= 0) out[yy * W + x] = v;
    }
  }
  return out;
}

/** 0.2 秒ごとに 1 枚ずつ流して、最後の状態と「置いた」と立った時刻を返す。 */
function run(base: Uint8Array, frames: Uint8Array[]): { state: CardWatchState; placedAt: number | null } {
  let state = CARD_WATCH_IDLE;
  let prev: Uint8Array | null = null;
  let placedAt: number | null = null;
  frames.forEach((cur, i) => {
    const now = i * CARD_DETECT_INTERVAL_MS;
    state = cardWatchStep(state, frameDiffStats(base, cur, prev), now);
    if (state.placed && placedAt === null) placedAt = now;
    prev = cur;
  });
  return { state, placedAt };
}

describe('counterCardDetect — 台に証明書が置かれたかの見立て（10-26 ⑤）', () => {
  const base = emptyStand();
  // 証明書 ≒ 取景の 1/4×1/4（85.6:54 に近い 18×11）。白っぽい札が灰色の台に載る
  const card = paintRect(emptyStand(2), 22, 18, 18, 11, 225);

  it('空の台のまま（粒だけ揺れる）は置いたと見ない', () => {
    const frames = Array.from({ length: 15 }, (_, i) => emptyStand(i + 10));
    expect(run(base, frames).state.placed).toBe(false);
  });

  it('置いて静止したら約 0.5 秒後に「置いた」', () => {
    const frames = Array.from({ length: 8 }, () => card);
    const r = run(base, frames);
    expect(r.state.placed).toBe(true);
    expect(r.placedAt).toBe(600); // 0・200・400 では足りず、0.2 秒刻みで 500 を超える最初の枚
  });

  it('静止した札の形は looksLikePlacedCard を満たす（埋まり・縦横比・動きなし）', () => {
    const s = frameDiffStats(base, card, card);
    expect(s.fill).toBeGreaterThan(0.9);
    expect(s.aspect).toBeGreaterThan(1.4);
    expect(s.aspect).toBeLessThan(1.8);
    expect(s.motion).toBe(0);
    expect(looksLikePlacedCard(s)).toBe(true);
  });

  it('0.4 秒だけ置いて持ち上げたら数えない（続いた時間で決める）', () => {
    const frames = [card, card, card, base, base, base];
    expect(run(base, frames).state.placed).toBe(false);
  });

  it('手が台の上で動いている間は置いたと見ない', () => {
    const frames = Array.from({ length: 15 }, (_, i) => paintArm(base, 10 + (i % 5) * 8));
    expect(run(base, frames).state.placed).toBe(false);
  });

  it('腕を伸ばしたまま止めても細長く隙間だらけなので置いたと見ない', () => {
    const arm = paintArm(base, 40);
    const s = frameDiffStats(base, arm, arm);
    expect(s.motion).toBe(0);
    expect(looksLikePlacedCard(s)).toBe(false);
    expect(run(base, Array.from({ length: 10 }, () => arm)).state.placed).toBe(false);
  });

  it('手で札を置いて（手が動く）→手を引いて静止、で初めて数え始める', () => {
    const withHand = paintArm(card, 30);
    const frames = [withHand, paintArm(card, 20), paintArm(card, 10), card, card, card, card];
    // 手が映る 0〜0.4 秒は数えない。手が抜けた 0.6 秒から数え始め、0.5 秒続いた 1.2 秒で立つ
    expect(run(base, frames.slice(0, 6)).state.placed).toBe(false);
    expect(run(base, frames).placedAt).toBe(1200);
  });

  it('影が一瞬よぎる（大きな暗い面が 1 枚だけ）は数えない', () => {
    const shadow = paintRect(base, 0, 0, 30, 30, 70);
    const frames = [base, base, shadow, base, base, base, base, base];
    expect(run(base, frames).state.placed).toBe(false);
  });

  it('画面全体が明るく／暗くなる（露出の自動調整）は差として数えない', () => {
    const brighter = emptyStand(1, 160);
    const s = frameDiffStats(base, brighter, brighter);
    expect(s.changed).toBe(0);
    expect(run(base, Array.from({ length: 10 }, () => brighter)).state.placed).toBe(false);
  });

  it('取景の半分を超える差は、静止していても置いたと見ない', () => {
    const big = paintRect(base, 0, 0, 44, 40, 225);
    // 半分を超えると中央値が札の側へ寄り、残りの台のほうが「変わった」に見える（L 字で埋まらない）
    expect(run(base, Array.from({ length: 10 }, () => big)).state.placed).toBe(false);
  });

  it('小さすぎる差（取景の 4% 未満・ごみ粒）は置いたと見ない', () => {
    const speck = paintRect(base, 30, 20, 5, 4, 225);
    expect(run(base, Array.from({ length: 10 }, () => speck)).state.placed).toBe(false);
  });

  it('細長い物（ペン・定規）を置いて静止しても置いたと見ない（縦横比 2.6 超）', () => {
    const pen = paintRect(base, 10, 22, 40, 5, 30);
    const s = frameDiffStats(base, pen, pen);
    expect(s.fill).toBe(1);
    expect(s.aspect).toBe(8);
    expect(run(base, Array.from({ length: 10 }, () => pen)).state.placed).toBe(false);
  });

  it.each([
    ['ちょうど札', { changed: 0.07, fill: 0.95, aspect: 1.6, motion: 0 }, true],
    ['面積の上限 50%', { changed: 0.5, fill: 0.95, aspect: 1.6, motion: 0 }, true],
    ['面積 50% 超', { changed: 0.51, fill: 0.95, aspect: 1.6, motion: 0 }, false],
    ['面積の下限 4%', { changed: 0.04, fill: 0.95, aspect: 1.6, motion: 0 }, true],
    ['縦横比の上限 2.6', { changed: 0.07, fill: 0.95, aspect: 2.6, motion: 0 }, true],
    ['縦横比 2.6 超', { changed: 0.07, fill: 0.95, aspect: 2.61, motion: 0 }, false],
    ['埋まり 6 割', { changed: 0.07, fill: 0.6, aspect: 1.6, motion: 0 }, true],
    ['埋まり 6 割未満', { changed: 0.07, fill: 0.59, aspect: 1.6, motion: 0 }, false],
    ['動き 3%', { changed: 0.07, fill: 0.95, aspect: 1.6, motion: 0.03 }, true],
    ['動き 3% 超', { changed: 0.07, fill: 0.95, aspect: 1.6, motion: 0.031 }, false],
  ])('looksLikePlacedCard の境目: %s', (_label, s, want) => {
    expect(looksLikePlacedCard(s)).toBe(want);
  });

  it('入った時にもう札が台に在った（基準に札が入る）なら、何も起きず止まりもしない', () => {
    const frames = Array.from({ length: 10 }, () => card);
    expect(run(card, frames).state.placed).toBe(false);
  });

  it('一度「置いた」が立てば、後で札が動いても戻さない', () => {
    let st = CARD_WATCH_IDLE;
    for (let t = 0; t <= 600; t += 200) st = cardWatchStep(st, frameDiffStats(base, card, card), t);
    expect(st.placed).toBe(true);
    st = cardWatchStep(st, frameDiffStats(base, base, card), 800);
    expect(st.placed).toBe(true);
  });

  it('大きさの合わない枚（canvas の失敗）は「何も変わっていない」扱い', () => {
    const s = frameDiffStats(base, new Uint8Array(10), null);
    expect(s).toEqual({ changed: 0, fill: 0, aspect: 0, motion: 0 });
    expect(looksLikePlacedCard(s)).toBe(false);
  });

  it('lumaOf は RGBA を明るさ 1 面へ（白 255・黒 0・緑が最も重い）', () => {
    const l = lumaOf([255, 255, 255, 255, 0, 0, 0, 255, 0, 255, 0, 255, 255, 0, 0, 255]);
    expect(Array.from(l)).toEqual([255, 0, 149, 76]);
  });
});
