import { describe, it, expect } from 'vitest';
import layoutSrc from '../components/Layout.tsx?raw';
import priceCenterSrc from '../pages/ProductPriceCenterPage.tsx?raw';
import { codeOnly, sliceAround, sourceMaterialProblems } from './testing/sourceGuards';

/**
 * 「官网价格中心が手机では保存できない」の再発防止。
 *
 * <p><b>2026-08-31 大王の指摘</b>:「pc模式下可以保存确认，但是手机模式却不行,
 * 看不到确认按钮，怎么保存同步呢」。実測した原因:</p>
 * <ul>
 *   <li>保存バーは <code>fixed bottom-0 z-30</code></li>
 *   <li>手机の下部ナビ（{@link Layout} の <code>TOUCH_NAV_ONLY</code>）は
 *       <b>同じ最下段</b>の <code>fixed bottom-0 z-50</code>・高さ 64px</li>
 *   <li>層が上のナビが保存バーを<b>丸ごと覆う</b>。しかもナビが消える条件は
 *       「幅≥768px <b>かつ</b> pointer:fine」なので、手机は横屏でも
 *       デスクトップ表示要求でも条件を満たさず、<b>保存する手段が一つも無かった</b></li>
 * </ul>
 *
 * <p>直し方は保存バーをナビの上へ持ち上げること。ただし持ち上げ量と
 * 「PC で最下段に戻す条件」を<b>両方の画面に別々に書くと必ず漂流する</b>
 * （ナビの高さは 56→64px に一度動いている）。そこでこの守衛は、
 * <b>Layout 側の字面から高さと条件を抜き出し、それが価格中心にも
 * 使われていること</b>を突き合わせる。ナビを変えて価格中心を放置すると赤くなる。</p>
 *
 * <p>jsdom はメディアクエリも fixed の重なりも評価しないので、描画テストでは
 * この不具合を捕まえられない。字面で固定するしかない。</p>
 */

const LAYOUT = codeOnly(layoutSrc);
const PRICE_CENTER = codeOnly(priceCenterSrc);

/** marker を含む 1 行を返す */
function lineWith(src: string, marker: string): string {
  const line = src.split('\n').find(candidate => candidate.includes(marker));
  expect(line, `目印を含む行が無い: ${marker}`).toBeTruthy();
  return line!;
}

describe('官网价格中心の保存バーは手机の下部ナビに隠れない', () => {
  it('材料とコメント除去が壊れていない（空文字への否定断言は必ず通ってしまう）', () => {
    expect(sourceMaterialProblems('Layout.tsx', layoutSrc)).toEqual([]);
    expect(sourceMaterialProblems('ProductPriceCenterPage.tsx', priceCenterSrc)).toEqual([]);
  });

  it('下部ナビは今も最下段を占有していて、保存バーと素直には共存できない', () => {
    const nav = lineWith(LAYOUT, 'TOUCH_NAV_ONLY =');
    expect(nav).toContain('fixed');
    expect(nav).toContain('bottom-0');
    // 層が上（z-50）だからこそ、z を上げるだけでは解決しない＝位置をずらす必要がある
    expect(nav).toContain('z-50');
  });

  it('保存バーの持ち上げ量が、下部ナビの高さ（Layout の本文余白）と一致している', () => {
    // 例: pb-[calc(64px+env(safe-area-inset-bottom,0px))] → 64px+env(safe-area-inset-bottom,0px)
    const navHeight = /pb-\[calc\((.+?)\)\]/.exec(LAYOUT)?.[1];
    expect(navHeight, 'Layout から下部ナビの高さを読み取れない').toBeTruthy();

    expect(PRICE_CENTER).toContain(`bottom-[calc(${navHeight})]`);
  });

  it('PC で最下段へ戻す条件が、ナビが消える条件とまったく同じ式である', () => {
    // 幅だけで判定すると手机の横屏でナビが残ったまま保存バーが降りてしまう
    const condition = /\[@media(.+?)\]:hidden/.exec(lineWith(LAYOUT, 'TOUCH_NAV_ONLY ='))?.[1];
    expect(condition, 'Layout からナビ非表示の条件を読み取れない').toBeTruthy();

    expect(PRICE_CENTER).toContain(`[@media${condition}]:bottom-0`);
  });

  it('保存バーが裸の bottom-0 に戻っていない（戻すと手机で再び隠れる）', () => {
    const bar = sliceAround(PRICE_CENTER, 'data-testid="price-center-save-bar"', 0, 400);
    expect(bar).toContain('fixed');
    // 「 bottom-0"」「 bottom-0 」の形で現れたら、それは条件なしの最下段固定
    expect(/\sbottom-0[\s"]/.test(bar)).toBe(false);
  });
});
