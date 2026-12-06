// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScanFace } from './CounterFaces';
import { CARD_GUIDE_RATIO } from '../../utils/counterIdDocumentCapture';

/**
 * 🔴 「破線は動かない」を釘で留める（大王裁定 2026-09-18）。
 *
 * <p>2026-09-17 の自動標定は、実機で「破线框时大时小、有的时候比证件本身还小」という
 * 形で壊れた。原因は 1 つの state が<b>2 つの座標系</b>の値を持っていたこと ——
 * 初期化は換算を通さず、更新は通す。標本が 3 枚たまる前後と再読込をまたぐたびに
 * 67.3% / 75.6% / 84.8% を行き来していた。</p>
 *
 * <p>ここで見るのは「同じ値か」ではなく<b>「何をしても同じ値か」</b>。</p>
 */

beforeEach(() => {
  // jsdom は寸法を持たない。枠は実寸から大きさを決める（`scanFrameSize`）ので、
  // 測れないと枠ごと描かれない —— 破線を見るために箱の実寸を与える
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 900, height: 500, top: 0, left: 0, right: 900, bottom: 500, x: 0, y: 0,
    toJSON: () => ({}),
  } as DOMRect);
  const mem = new Map<string, string>();
  // ⚠️ vitest4 + jsdom30 に localStorage は無い。旧い標本を再現するために自前で立てる
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v); },
    removeItem: (k: string) => { mem.delete(k); },
    clear: () => { mem.clear(); },
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const base = {
  phase: 'IDLE' as const,
  camera: 'READY' as const,
  testMode: false,
  onRead: () => {},
  onSkip: () => {},
};

const guideWidth = () => screen.getByTestId('counter-card-guide').style.width;
const btn = (id: string) => screen.getByTestId(id) as HTMLButtonElement;

describe('証明書を置く破線の大きさ', () => {
  it('実測して決めた割合そのもの', () => {
    render(<ScanFace {...base} />);
    expect(guideWidth()).toBe(`${CARD_GUIDE_RATIO * 100}%`);
  });

  it('🔴 localStorage に旧い標本が残っていても影響されない（退役した自動標定の名残）', () => {
    localStorage.setItem('counter_card_ratio_samples', JSON.stringify([0.673, 0.671, 0.675]));
    render(<ScanFace {...base} />);
    expect(guideWidth()).toBe(`${CARD_GUIDE_RATIO * 100}%`);
  });

  it('🔴 段が変わっても描き直しても同じ —— 旧実装はここで 3 段跳んだ', () => {
    const { rerender } = render(<ScanFace {...base} />);
    const first = guideWidth();
    rerender(<ScanFace {...base} phase="RETRY" />);
    expect(guideWidth()).toBe(first);
    rerender(<ScanFace {...base} phase="IDLE" />);
    expect(guideWidth()).toBe(first);
  });

  it('カメラが動いていない便では破線そのものを出さない（器だけが残らない）', () => {
    render(<ScanFace {...base} camera="UNAVAILABLE" />);
    expect(screen.queryByTestId('counter-card-guide')).toBeNull();
  });
});

/**
 * 🔴 縦向きの流（{@code judgeStream} が見分ける）。撮っても破線と噛み合わないので
 * 撮る釦は塞ぐが、<b>出口は塞がない</b>（`guard-must-offer-an-exit`）。
 */
describe('流が縦向きだったとき', () => {
  it('撮る釦は押せない', () => {
    render(<ScanFace {...base} streamVerdict="PORTRAIT" />);
    expect(btn('counter-scan-read').disabled).toBe(true);
  });

  it('🔴 客の側に出口の釦は<b>無い</b>（裁定 2026-09-18・控制権は操作員）', () => {
    // ここには以前「証明書をお持ちでない方」が在り、<b>客が自分で</b>押して
    // 申告の頁へ進めた ——「今日は身分証を出さない」を客が決められる形だった。
    // 大王の裁定「这个控制权在操作员，不要客户自己」で撤去。
    // 🔴 出口が消えたのではない: 道は 4 つとも PC の受付条から操作員が開く
    //    （`utils/counterIdExit.ts` / `IdExitDialog`）。押す手が変わっただけ。
    const { container } = render(<ScanFace {...base} streamVerdict="PORTRAIT" />);
    expect(container.querySelector('[data-testid="counter-scan-skip"]')).toBeNull();
    // 陽性対照: 同じ面の別の釦は在る（＝探し方が壊れているのではない）
    expect(container.querySelector('[data-testid="counter-scan-read"]')).not.toBeNull();
  });

  it('解像度が低いだけなら撮らせる（下限は崖ではない）', () => {
    render(<ScanFace {...base} streamVerdict="LOW_RESOLUTION" />);
    expect(btn('counter-scan-read').disabled).toBe(false);
  });
});

/**
 * 🔴 <b>読み取り中の下敷きが客の証件を消さない</b>（大王の指摘 2026-09-18:「背景太白了」）。
 *
 * <p>2026-09-17 に「字が白すぎる」と言われ、字を濃くして<b>常に `bg-white/95`</b> を敷いた。
 * 字は読めるようになったが、<b>95% の白は映像を潰す</b> —— 客が枠に置いた証件が、
 * 読み取り中はまったく見えない。<b>片方を直してもう片方を壊した</b>形。</p>
 *
 * <p>見るのは「何色か」ではなく<b>「背景に応じて変わるか」</b>:
 * 映像が在るときは暗い下敷き＋白字、映像が無いときは白い下敷き＋濃い字。
 * どちらかに固定し直すと、ここが赤くなる。</p>
 */
describe('読み取り中の下敷き', () => {
  const plate = () => screen.getByTestId('counter-scan-message');

  it('🔴 映像が在るときは暗い下敷き＋白字（証明書が透けて見える）', () => {
    render(<ScanFace {...base} phase="READING" camera="READY" />);
    const c = plate().className;
    expect(c).toMatch(/bg-black\//);      // 暗い下敷き
    expect(c).toMatch(/text-white/);      // 白字
    expect(c).not.toMatch(/bg-white/);    // 95% の白へ戻していない
  });

  /**
   * ⚠️ カメラが使えない便の文言は tone='warn'（「係員がご案内します」）。
   * 最初この試験を `text-neutral-900` で書いて落ちた —— <b>試験の期待値が間違っていた</b>。
   * 見るべきは「濃い字かどうか」ではなく<b>下敷きが明るいこと</b>と、
   * 明るい下敷きの上で<b>白系の字にしていないこと</b>。
   */
  it('🔴 映像が無いときは白い下敷き（2026-09-17 の直しを壊さない）', () => {
    // 精修 v2 ⑥（11-03）: カメラが使えない便は枠いっぱいの案内カードへ替わった（下の別の it）。
    // 白い下敷きは「映像がまだ無い・カメラの故障でもない」便（開いている途中）で見る
    render(<ScanFace {...base} phase="IDLE" camera="OPENING" />);
    const c = plate().className;
    expect(c).toMatch(/bg-white\//);
    expect(c).not.toMatch(/bg-black\//);
    // 明るい下敷きの上に白系の字を置かない（読めなくなる）
    expect(c).not.toMatch(/text-white\b/);
    expect(c).not.toMatch(/text-amber-200/);
  });

  it('🔴 カメラが使えない便は、同じ枠いっぱいの明るい案内カード（白系の字にしない・押せる物を足さない）', () => {
    render(<ScanFace {...base} phase="READING" camera="DENIED" />);
    const card = screen.getByTestId('counter-scan-camera-card');
    expect(screen.getByTestId('counter-scan-frame').contains(card)).toBe(true);
    expect(card.className).toMatch(/bg-\[#fff7ed\]/);
    expect(card.className).toMatch(/inset-0/);
    expect(plate().className).not.toMatch(/text-white\b/);
    expect(card.querySelectorAll('button')).toHaveLength(0);
  });

  it('🔴 映像が在れば、警告の字も暗い下敷きに合わせて明るくする', () => {
    render(<ScanFace {...base} phase="WAITING_STAFF" camera="READY" />);
    const c = plate().className;
    expect(c).toMatch(/bg-black\//);
    expect(c).toMatch(/text-amber-200/);
  });
});
