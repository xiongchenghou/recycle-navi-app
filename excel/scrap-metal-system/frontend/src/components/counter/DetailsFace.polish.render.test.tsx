// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { DetailsFace } from './CounterFaces';
import { useLayoutStore } from '../../stores/useLayoutStore';

/**
 * 明細の見た目・D 稿の磨き（11-24・#1851 の後の小便）と A 審の指摘。
 * jsdom は寸法を持たないので、箱（柱・表の器）の実寸を 984×h に偽る。行数で段（card / m）が決まる。
 */
const noop = () => {};
const row = (i: number) => ({ productName: `検証用銅${i}`, grossWeight: '120.0kg', emptyWeight: '20.0kg', netWeight: '100.0kg', unitPrice: '¥580', amount: '¥58,000' });

function boxOf(height: number) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, top: 0, left: 0, right: 984, bottom: height, width: 984, height, toJSON: () => ({}),
  } as DOMRect);
}

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('明細の見た目・磨き', () => {
  it('🔴 ② 大きい段（1 行＝カード）は点線を品名の席と正味の席の 2 つに引く（数字の手前 12px で止める）', () => {
    boxOf(373);
    render(<DetailsFace total="¥58,000" onConfirm={noop} onBack={noop} items={[row(1)]} />);
    expect(screen.getByTestId('counter-details-leader')).toBeTruthy();
    const net = screen.getByTestId('counter-details-leader-net');
    expect(net.className).toContain('mr-3');
    /* 2 つの席の点線は同じ高さ（同じ px で持ち上げる） */
    expect(net.style.transform).toBe(screen.getByTestId('counter-details-leader').style.transform);
    expect(net.style.transform).toMatch(/^translateY\(-\d+(\.\d)?px\)$/);
    expect(screen.getByTestId('counter-details-net').textContent).toBe('100.0kg');
  });

  it('🔴 A 審①: 7 行（m の段）は点線を引かない', () => {
    boxOf(373);
    render(<DetailsFace total="¥406,000" onConfirm={noop} onBack={noop} items={[1, 2, 3, 4, 5, 6, 7].map(row)} />);
    expect(screen.getAllByTestId('counter-details-net')).toHaveLength(7);
    expect(screen.queryByTestId('counter-details-leader')).toBeNull();
    expect(screen.queryByTestId('counter-details-leader-net')).toBeNull();
  });

  it('🔴 ③ 内訳の「−」は欧文の字体の U+2212 を細い空白で挟み、左右に .2em ずつ足す（約 .4em・D 11-24）', () => {
    render(<DetailsFace total="¥58,000" onConfirm={noop} onBack={noop} items={[row(1)]} />);
    const minus = [...screen.getByTestId('counter-details-breakdown').querySelectorAll('span')]
      .find((s) => s.textContent === ' − ');
    expect(minus).toBeTruthy();
    expect(minus!.style.fontFamily).toContain('Helvetica');
    expect(minus!.style.margin).toMatch(/^0(px)? 0?\.2em$/);
  });

  it('🔴 ① 表頭は 2 行: 正味・単価・金額の 2 行目は単位と税の区分', () => {
    render(<DetailsFace total="¥58,000" onConfirm={noop} onBack={noop} items={[row(1)]} />);
    expect(screen.getByTestId('counter-details-head-unit').textContent).toBe('kg');
    expect(screen.getByRole('columnheader', { name: '単価 円/kg・税込' })).toBeTruthy();
    expect(screen.getByTestId('counter-details-tax-note').textContent).toBe('金額 税込');
  });

  it('🔴 ① 英語の単価の 2 行目は「¥/kg incl. tax」（D 11-24）', () => {
    boxOf(373);
    useLayoutStore.setState({ locale: 'en-US' });
    render(<DetailsFace total="¥58,000" onConfirm={noop} onBack={noop} items={[row(1)]} />);
    expect(screen.getAllByRole('columnheader')[3].textContent).toBe('Unit price ¥/kg incl. tax');
  });

  it('🔴 D 11-24 守衛: 表頭の 2 行目は三か国語・仕入/販売とも 12px・折らない（iPad 984 幅）', () => {
    let checked = 0;
    for (const locale of ['ja-JP', 'zh-CN', 'en-US'] as const) {
      for (const slipType of ['PURCHASE', 'SALE'] as const) {
        boxOf(373);
        useLayoutStore.setState({ locale });
        render(<DetailsFace total="¥58,000" onConfirm={noop} onBack={noop} items={[row(1)]} summary={{ slipType } as never} />);
        const subs = [screen.getByTestId('counter-details-head-unit'), ...screen.getAllByTestId('counter-details-head-sub')];
        expect(subs).toHaveLength(3);
        /* 984 幅（iPad）では単価の 2 行目に単位も出る（狭い柱の逃げ道に落ちていない） */
        expect(subs[1].textContent).toMatch(/kg/);
        for (const el of subs) {
          expect(parseFloat(el.style.fontSize)).toBeGreaterThanOrEqual(11);
          expect(el.className).toContain('whitespace-nowrap');
          checked += 1;
        }
        cleanup();
        vi.restoreAllMocks();
      }
    }
    expect(checked).toBe(18);
  });

  it('🔴 A 審②: 行の余白は全部測ってから全部書く（測り直しは字・列・明細が変わったときだけ）', () => {
    boxOf(373);
    const { rerender } = render(<DetailsFace total="¥58,000" onConfirm={noop} onBack={noop} items={[row(1), row(2)]} />);
    const rows = document.querySelectorAll<HTMLElement>('tr[data-details-row]');
    expect(rows).toHaveLength(2);
    for (const tr of rows) expect(tr.style.getPropertyValue('--details-pad')).toMatch(/^\d+px$/);
    const spy = vi.spyOn(CSSStyleDeclaration.prototype, 'setProperty');
    rerender(<DetailsFace total="¥58,000" onConfirm={noop} onBack={noop} items={[row(1), row(2)]} />);
    expect(spy.mock.calls.filter(([k]) => k === '--details-pad')).toHaveLength(0);
  });

  it('🔴 Codex 審: 明細が同じで revision だけ変わっても（行の DOM が作り直される）新しい行に余白を書く', () => {
    boxOf(373);
    const { rerender } = render(<DetailsFace revision="r1" total="¥58,000" onConfirm={noop} onBack={noop} items={[row(1), row(2)]} />);
    const before = [...document.querySelectorAll<HTMLElement>('tr[data-details-row]')];
    rerender(<DetailsFace revision="r2" total="¥58,000" onConfirm={noop} onBack={noop} items={[row(1), row(2)]} />);
    const after = [...document.querySelectorAll<HTMLElement>('tr[data-details-row]')];
    expect(after).toHaveLength(2);
    /* 作り直されたこと（前提）を確かめてから、余白が書かれていることを見る */
    expect(after[0]).not.toBe(before[0]);
    for (const tr of after) expect(tr.style.getPropertyValue('--details-pad')).toMatch(/^\d+px$/);
  });

  it('🔴 A 審③: 字の読み込みが終わったら測り直す', () => {
    boxOf(373);
    const fonts = new EventTarget();
    Object.defineProperty(document, 'fonts', { value: fonts, configurable: true });
    try {
      render(<DetailsFace total="¥58,000" onConfirm={noop} onBack={noop} items={[row(1), row(2)]} />);
      const spy = vi.spyOn(CSSStyleDeclaration.prototype, 'setProperty');
      act(() => { fonts.dispatchEvent(new Event('loadingdone')); });
      expect(spy.mock.calls.filter(([k]) => k === '--details-pad')).toHaveLength(2);
    } finally {
      delete (document as unknown as { fonts?: unknown }).fonts;
    }
  });
});
