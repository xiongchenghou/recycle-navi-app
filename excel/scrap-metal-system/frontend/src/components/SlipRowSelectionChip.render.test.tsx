// @vitest-environment jsdom
//
// 選んだ行の合計の札（Q-20261007-10 ①）。数の計算は utils/slipRowSelection.test.ts が固定している。
// ここは「決まった数が、読める文言で出るか」「単位が混ざるとき総重量を出さないか」だけ。

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import SlipRowSelectionChip from './SlipRowSelectionChip';
import { useLayoutStore } from '../stores/useLayoutStore';

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

describe('選択行の合計の札', () => {
  it('kg だけ: 行数・金額・正味・総重量・解除の案内を出す', () => {
    render(<SlipRowSelectionChip summary={{ rowCount: 2, amount: 8800, net: [{ unit: 'kg', quantity: 75.95 }], gross: 79.5 }} />);
    const text = screen.getByTestId('row-selection-sum').textContent ?? '';
    expect(text).toContain('選択 2 行');
    expect(text).toContain('¥8,800');
    expect(text).toContain('正味');
    expect(text).toContain('75.95 kg');
    expect(text).toContain('総重量');
    expect(text).toContain('79.5 kg');
    expect(text).toContain('Esc');
  });
  it('🔴 単位が混ざる: 単位ごとに分けて出し、総重量は出さない', () => {
    render(<SlipRowSelectionChip summary={{ rowCount: 2, amount: 1390, net: [{ unit: 'kg', quantity: 10 }, { unit: '個', quantity: 3 }], gross: null }} />);
    const text = screen.getByTestId('row-selection-sum').textContent ?? '';
    expect(text).toContain('10.0 kg');
    expect(text).toContain('3 個');
    expect(text).not.toContain('総重量');
  });
});
