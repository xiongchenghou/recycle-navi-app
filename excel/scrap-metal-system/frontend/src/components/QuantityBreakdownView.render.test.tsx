// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLayoutStore } from '../stores/useLayoutStore';
import QuantityBreakdownView from './QuantityBreakdownView';
const complete = { quantities: [{ unit: 'kg', quantity: 100.25 }, { unit: '本', quantity: 3 }], unknownUnitRows: 0, missingDetailSlips: 0 };
beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);
describe('quantity presentation', () => {
  it('keeps numbers and units paired, never sums them into a kg value', () => {
    const { container } = render(<QuantityBreakdownView breakdown={complete} />);
    expect(container.textContent).toContain('100.25 kg'); expect(container.textContent).toContain('3 本'); expect(container.textContent).not.toContain('103.25');
  });
  it('identifies known quantities as partial when slips have no details, and never shows an unknown-unit line', () => {
    render(<QuantityBreakdownView breakdown={{ ...complete, unknownUnitRows: 700, missingDetailSlips: 2 }} />);
    expect(screen.getByText('確認できた数量のみ')).toBeTruthy(); expect(screen.queryByText(/単位未記録/)).toBeNull(); expect(screen.getByText('明細なし：2伝票')).toBeTruthy();
  });
  it('does not call all-missing history zero kg', () => {
    const { container } = render(<QuantityBreakdownView breakdown={{ quantities: [], unknownUnitRows: 0, missingDetailSlips: 3 }} />);
    expect(screen.getByText('確認できる数量なし')).toBeTruthy(); expect(container.textContent).not.toContain('kg');
  });
  it('announces absent legacy contract rather than guessing', () => {
    render(<QuantityBreakdownView />); expect(screen.getByText('数量の単位を確認できません')).toBeTruthy();
  });
  it('uses same-unit signed differences without a mixed percentage', () => {
    const { container } = render(<QuantityBreakdownView breakdown={complete} comparison={{ ...complete, quantities: [{ unit: 'kg', quantity: 90.25 }, { unit: '本', quantity: 4 }] }} comparisonLabel="前日比" />);
    expect(container.textContent).toContain('前日比 +10 kg'); expect(container.textContent).toContain('前日比 -1 本'); expect(container.textContent).not.toContain('%');
  });
  it('suppresses comparison if either period is incomplete', () => {
    render(<QuantityBreakdownView breakdown={complete} comparison={{ ...complete, missingDetailSlips: 1 }} comparisonLabel="前日比" />);
    expect(screen.getByText('明細のない伝票があるため数量比較なし')).toBeTruthy(); expect(screen.queryByText(/前日比/)).toBeNull();
  });
  it('does not abbreviate large quantities or long recorded units', () => {
    const { container } = render(<QuantityBreakdownView breakdown={{ ...complete, quantities: [{ unit: '検証用の長い単位', quantity: 99999999.99 }] }} />);
    expect(container.textContent).toContain('99,999,999.99 検証用の長い単位');
  });
  it.each([['zh-CN', '无法确认数量单位'], ['en-US', 'Quantity units unavailable']] as const)('supports %s', (locale, label) => {
    useLayoutStore.setState({ locale }); render(<QuantityBreakdownView />); expect(screen.getByText(label)).toBeTruthy();
  });
});
