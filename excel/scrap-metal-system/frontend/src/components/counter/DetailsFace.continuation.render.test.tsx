// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { DetailsFace } from './CounterFaces';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { DETAILS_TABLE_ROW_MIN_H } from '../../utils/counterDetailsLayout';
import { counterSlipGroupStarts, parseCounterDisplay } from '../../utils/counterTablet';

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

/**
 * 続き伝票（BOARD #34）の OCR 明細: 全行を見せたまま、各枚の最初の行の上に組頭「伝票 i/k（c 品目）小計 ¥…」。
 * 0 の 09-26 指示「列出每一张，再显示合计」＋ 10-18 明細 v2（組頭へ移した）。
 */
const noop = () => {};
const row = (n: string, a: string) => ({ productName: n, netWeight: '10 kg', unitPrice: '¥100', amount: a });
const ITEMS = [row('A', '¥1,000'), row('B', '¥2,000'), row('C', '¥500')];
const SLIPS = [{ seq: 1, itemCount: 2, total: '¥3,000' }, { seq: 2, itemCount: 1, total: '¥500' }];

describe('iPad 明細: 続き伝票の束', () => {
  it('各枚の最初の行の上に組頭（枚・品目数・小計）・全行は見せたまま', () => {
    render(<DetailsFace items={ITEMS} total="¥3,500" slips={SLIPS} onConfirm={noop} onBack={noop} />);
    const groups = screen.getAllByTestId('counter-details-slip-group');
    expect(groups.map(s => s.textContent)).toEqual(['伝票 1/2（2 品目）小計 ¥3,000', '伝票 2/2（1 品目）小計 ¥500']);
    // 組頭は A の前と C の前（紙の 1 枚目は A・B、2 枚目は C）
    const rows = [...screen.getByTestId('counter-details-table').querySelectorAll('tbody tr')];
    expect(rows.map(r => r.hasAttribute('data-details-row') ? 'row' : 'group')).toEqual(['group', 'row', 'row', 'group', 'row']);
    for (const n of ['A', 'B', 'C']) expect(screen.getByText(n)).toBeTruthy();
    expect(screen.getByTestId('counter-details-total').textContent).toBe('¥3,500');
  });

  it('No. は続き伝票をまたいで 1・2・3 と通し、組頭は表の幅いっぱい（5 列）', () => {
    render(<DetailsFace items={ITEMS} total="¥3,500" slips={SLIPS} onConfirm={noop} onBack={noop} />);
    expect(screen.getAllByTestId('counter-details-row-no').map(n => n.textContent)).toEqual(['1', '2', '3']);
    const g = screen.getAllByTestId('counter-details-slip-group')[0];
    expect(g.querySelector('td')?.getAttribute('colspan')).toBe('5');
    expect(screen.getByTestId('counter-details-table').querySelectorAll('th').length).toBe(5);
  });

  it('陽性対照: 1 枚だけ（slips なし）なら組頭は出ない', () => {
    render(<DetailsFace items={ITEMS} total="¥3,500" onConfirm={noop} onBack={noop} />);
    expect(screen.queryAllByTestId('counter-details-slip-group')).toHaveLength(0);
  });

  it('行数が合わない束は組頭を出さない（区切りを当て推量しない）', () => {
    expect(counterSlipGroupStarts(SLIPS, 4).size).toBe(0);
    expect([...counterSlipGroupStarts(SLIPS, 3).keys()]).toEqual([0, 2]);
    // 8 行 → 後端の 5/3 をそのまま使う
    expect([...counterSlipGroupStarts([{ seq: 1, itemCount: 5, total: 'x' }, { seq: 2, itemCount: 3, total: 'y' }], 8).keys()]).toEqual([0, 5]);
  });

  it('白名単: 形の崩れた slips は捨てる・正しい形だけ通す', () => {
    expect(parseCounterDisplay(JSON.stringify({ slips: SLIPS })).slips).toEqual(SLIPS);
    expect(parseCounterDisplay(JSON.stringify({ slips: [{ seq: '1', itemCount: 2, total: 'x' }, SLIPS[1]] })).slips).toBeUndefined();
    expect(parseCounterDisplay(JSON.stringify({ slips: [SLIPS[0]] })).slips).toBeUndefined();
  });

  it('🔴 No. の丸は詰めた行高以内。表は最小幅を持たず横に流れない（917 幅で金額が切れた・裁定 232〔仮番〕⑤）', () => {
    render(<DetailsFace items={ITEMS} total="¥3,500" slips={SLIPS} onConfirm={noop} onBack={noop} />);
    const circle = screen.getAllByTestId('counter-details-row-no')[0];
    const h = parseFloat(circle.style.height);
    expect(h).toBeGreaterThan(0);
    expect(h).toBeLessThanOrEqual(DETAILS_TABLE_ROW_MIN_H - 1);
    const table = screen.getByTestId('counter-details-table').querySelector('table')!;
    expect(table.className).not.toMatch(/min-w-/);
    expect(table.className).toContain('w-full');
    const cols = [...table.querySelectorAll('col')];
    expect(cols).toHaveLength(5);
    expect(cols[1].style.width).toBe('');   // 品名だけ余りを取る
  });
});
