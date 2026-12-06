// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { SlipItem } from '../types';
import { SavedScaleTagChip } from './SavedScaleTagChip';
import historySrc from '../pages/TransactionHistory.tsx?raw';

afterEach(cleanup);
const item = (patch: Partial<SlipItem>): SlipItem =>
  ({ id: 1, productName: '鉄', grossWeight: 8850, emptyWeight: 2380, netWeight: 6470, unitPrice: 30, amount: 194100, ...patch }) as SlipItem;

describe('取引履歴の明細の大秤の小標（第 3 条〔仮番〕）', () => {
  it('出所の無い明細（旧い伝票）は何も描かない', () => {
    const { container } = render(<SavedScaleTagChip item={item({})} />);
    expect(container.innerHTML).toBe('');
  });
  it('直した格があれば「秤→手」・title に元の数と今の数', () => {
    render(<SavedScaleTagChip item={item({ grossScaleSource: 'TRUCK', grossScaleValue: 8860, tareScaleSource: 'TRUCK', tareScaleValue: 2380 })} />);
    const tag = screen.getByTestId('saved-scale-tag');
    expect(tag.textContent).toBe('秤→手');
    expect(tag.getAttribute('title')).toBe('总重量: 秤 8,860 → 手改 8,850\n皮重: 大秤读入'); // 試験の既定は zh-CN
  });
  it('履歴の明細（手机の一覧・PC の表）の両方に付く', () => {
    expect(historySrc.match(/<SavedScaleTagChip item=\{item\} \/>/g)).toHaveLength(2);
  });
});
