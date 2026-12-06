import { describe, expect, it } from 'vitest';
import faces from './CounterFaces.tsx?raw';
import page from '../../pages/CounterTabletPage.tsx?raw';
import nextActionCss from '../../styles/counter-next-action.css?raw';

/** G6（/evolve OCR 受付 v2）: 主釦 72px・角は 卡 20／釦 16・字は 20/24/30/36/48/60 の 6 段だけ。
 *  明細の区（裁定 172・153 の守り）は対象外なので源から切り落として数える。 */
const DETAILS_FROM = 'function SkeletonBar(';
const DETAILS_TO = 'function prepareSignCanvas(';

function withoutDetails(src: string): string {
  const a = src.indexOf(DETAILS_FROM);
  const b = src.indexOf(DETAILS_TO);
  expect(a).toBeGreaterThan(0);
  expect(b).toBeGreaterThan(a);
  return src.slice(0, a) + src.slice(b);
}

/** 注釈の中の「text-lg(18px) だった」は描画されないので数えない */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const OFF_RADIUS = /\brounded-(?:3xl|xl|lg|md|sm)\b/g;
const OFF_TEXT = /\btext-(?:xs|sm|base|lg|7xl|8xl|9xl|\[\d+px?\])(?![\w-])/g;

describe('G6 iPad の寸法の段', () => {
  it('母数: 2 つの源を読めて、明細の区だけを切り落とせている', () => {
    expect(faces.length).toBeGreaterThan(100_000);
    expect(page.length).toBeGreaterThan(100_000);
    expect(withoutDetails(faces).length).toBeLessThan(faces.length - 10_000);
  });

  it('主釦の高さは 72px（既定値の書き戻しも含めて 64 を残さない）', () => {
    expect(faces).toContain("'--counter-primary-h': '72px'");
    for (const src of [faces, page, nextActionCss]) expect(src).not.toContain('--counter-primary-h, 64px');
  });

  it('角は 卡 rounded-[20px]／釦 rounded-2xl だけ（明細の区を除く）', () => {
    for (const src of [code(withoutDetails(faces)), code(page)]) expect(src.match(OFF_RADIUS) ?? []).toEqual([]);
  });

  it('字は 6 段だけ（明細の区を除く）', () => {
    for (const src of [code(withoutDetails(faces)), code(page)]) expect(src.match(OFF_TEXT) ?? []).toEqual([]);
  });
});
