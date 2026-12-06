// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import css from '../styles/index.css?raw';
import { grabFrame } from './counterIdDocumentCapture';
import { blurAfterTap } from './counterTapFocus';

/**
 * 🔴 読み取り 1 回で作る canvas は<b>全部</b>返す前に手放す（2026-10-17・Q）。
 * iOS Safari は canvas の画素の総量に上限があり、捨てただけの canvas は GC まで枠を握る。
 * 営業中に読み続けると getContext が null になり、札が正しく置かれていても
 * 「もう一度置いてください」が出続ける（頁を読み直すまで直らない）。
 */

interface FakeCanvas { width: number; height: number; getContext: () => unknown; toDataURL: () => string }

/** 黒い台の真ん中に白い札が 1 枚ある絵を返す 2D 文脈 */
function fakeContext(cv: FakeCanvas) {
  return {
    imageSmoothingQuality: 'low',
    drawImage: () => {},
    save: () => {}, restore: () => {}, translate: () => {}, rotate: () => {}, transform: () => {},
    getImageData: (_x: number, _y: number, w: number, h: number) => {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const inCard = x > w * 0.2 && x < w * 0.8 && y > h * 0.2 && y < h * 0.75;
        const i = (y * w + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = inCard ? 230 : 10;
        data[i + 3] = 255;
      }
      return { data };
    },
    canvas: cv,
  };
}

function installFakeCanvases(opts: { contextFails?: boolean } = {}) {
  const made: FakeCanvas[] = [];
  const real = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    if (tag !== 'canvas') return real(tag);
    const cv: FakeCanvas = {
      width: 0, height: 0,
      getContext: () => (opts.contextFails ? null : fakeContext(cv)),
      toDataURL: () => 'data:image/jpeg;base64,AAAA',
    };
    made.push(cv);
    return cv as unknown as HTMLCanvasElement;
  }) as typeof document.createElement);
  return made;
}

const video = { videoWidth: 3840, videoHeight: 2160 } as HTMLVideoElement;

afterEach(() => { vi.restoreAllMocks(); });

describe('grabFrame —— 作った canvas を全部その場で手放す（iOS の canvas 枠切れ）', () => {
  it('切り抜けた便: 4K の 1 枚・走査用・切り抜き用の 3 枚とも幅高 0 で返る', () => {
    const made = installFakeCanvases();
    const frame = grabFrame(video);
    expect(frame?.cropped).toBe(true);
    expect(made).toHaveLength(3);
    for (const cv of made) expect([cv.width, cv.height]).toEqual([0, 0]);
  });

  it('getContext が null の便（枠が尽きた等）でも作った分は手放す', () => {
    const made = installFakeCanvases({ contextFails: true });
    expect(grabFrame(video)).toBeNull();
    expect(made.length).toBeGreaterThan(0);
    for (const cv of made) expect([cv.width, cv.height]).toEqual([0, 0]);
  });
});

describe('受付平板の釦に押した後の青い焦点枠を残さない（大王 10-17 実機截図）—— キーボードの焦点は残す', () => {
  const setup = () => {
    document.body.innerHTML = '<div id="shell"><button id="in">証明書がない</button></div><button id="out">外</button>';
    return { shell: document.getElementById('shell')!, inBtn: document.getElementById('in') as HTMLButtonElement, outBtn: document.getElementById('out') as HTMLButtonElement };
  };
  it('指で押した（detail>0）平板の釦は焦点を外す', () => {
    const { shell, inBtn } = setup();
    inBtn.focus();
    blurAfterTap({ detail: 1, target: inBtn }, shell);
    expect(document.activeElement).not.toBe(inBtn);
  });
  it('キーボードの Enter／空白（detail=0）は焦点を残す・平板の外の釦は触らない', () => {
    const { shell, inBtn, outBtn } = setup();
    inBtn.focus();
    blurAfterTap({ detail: 0, target: inBtn }, shell);
    expect(document.activeElement).toBe(inBtn);
    outBtn.focus();
    blurAfterTap({ detail: 1, target: outBtn }, shell);
    expect(document.activeElement).toBe(outBtn);
  });
  it('CSS は :focus-visible を消さない（指の焦点だけ outline を消す）', () => {
    expect(css).toMatch(/\.counter-shell button:focus:not\(:focus-visible\)\s*\{\s*outline:\s*none;\s*\}/);
    expect(css).not.toMatch(/\.counter-shell button:focus\s*\{/);
  });
});
