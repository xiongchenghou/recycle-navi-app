import { describe, it, expect } from 'vitest';

/**
 * <b>取引区分ボタンが手機の幅に収まることの守衛</b>。
 *
 * <p>手機では取引区分を<b>右上に絶対配置</b>しており（`order-entry.css` の
 * `.entry-form__customer-heading { position: absolute; right: 12px }`）、
 * 絶対配置は場所を取らないので<b>中身が太るとそのまま車号欄の上へ覆いかぶさる</b>。
 * 車号欄が空けている予算は `width: calc(100% - 174px)` の 174px ただ一つ。</p>
 *
 * <p>🔴 2026-09-17、これを<b>本番で踏んだ</b>。「買取」を「收购（買取）」へ訳した便で
 * 幅が 153 → 193px になり、車号の × ボタンが隠れた（大王のスクリーンショットで発覚）。
 * 実測 375px: 全称 193px（19px 超過）／短い呼び名 153px／元の日本語 153px。</p>
 *
 * <p>だから<b>手機は短い呼び名・PC は括弧つきの全称</b>に分けてある。
 * 読み上げと長押しには全称を残す（title / aria-label）ので、日本語の対照は失われない。</p>
 */

const SLIP_FORM = Object.values(
  import.meta.glob('./SlipForm.tsx', { query: '?raw', import: 'default', eager: true }),
)[0] as string | undefined;

const CSS = Object.values(
  import.meta.glob('../styles/order-entry.css', { query: '?raw', import: 'default', eager: true }),
)[0] as string | undefined;

/** 取引区分ボタンの JSX（属性から閉じタグまで） */
function switchButtonSource(): string {
  const start = SLIP_FORM!.indexOf('data-slip-type={type}');
  expect(start, 'data-slip-type={type} のボタンが見つからない').toBeGreaterThan(-1);
  return SLIP_FORM!.slice(start, start + 700);
}

describe('取引区分ボタンは手機の幅に収まる', () => {
  it('材料が空でない（検出器が空振りしていないことを先に確かめる）', () => {
    expect(SLIP_FORM, 'SlipForm.tsx を読めていない').toBeTruthy();
    expect(CSS, 'order-entry.css を読めていない').toBeTruthy();
    // 陽性対照: 実在すると分かっている語で引けること
    expect(SLIP_FORM).toContain('entry-type-switch');
    expect(CSS).toContain('.entry-type-switch');
  });

  it('手機では短い呼び名を出す（全称は 174px の予算を 19px 超える）', () => {
    const src = switchButtonSource();
    expect(src).toContain('isMobile');
    expect(src).toMatch(/isMobile[\s\S]*slipType\.saleShort/);
    expect(src).toMatch(/isMobile[\s\S]*slipType\.purchaseShort/);
  });

  it('PC では括弧つきの全称を出す（場所に余裕がある）', () => {
    const src = switchButtonSource();
    expect(src).toMatch(/slipType\.sale'/);
    expect(src).toMatch(/slipType\.purchase'/);
  });

  it('短い呼び名にしても日本語の対照は失わない（title / aria-label に全称）', () => {
    const src = switchButtonSource();
    expect(src).toMatch(/title=\{t\(type === 'SALE' \? 'slipType\.sale' : 'slipType\.purchase'\)\}/);
    expect(src).toMatch(/aria-label=\{t\(type === 'SALE' \? 'slipType\.sale' : 'slipType\.purchase'\)\}/);
  });

  it('車号欄の予算（174px）がまだ在る — 消すと重なりが再発する', () => {
    expect(CSS).toMatch(/entry-form__plate\s*\{\s*width:\s*calc\(100%\s*-\s*174px\)/);
  });
});
