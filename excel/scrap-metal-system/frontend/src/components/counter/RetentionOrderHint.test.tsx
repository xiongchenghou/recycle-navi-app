// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RetentionOrderHint as Hint } from '../../api/retention';
import { popLayer, pushLayer, resetLayerStack } from '../../utils/layerStack';
import RetentionOrderHint from './RetentionOrderHint';

/**
 * 差の表の Escape と層の帳簿（PR #1820 A 審の意見③）。判断は utils の純関数で釘を刺してあるが、
 * 「表が開いたら帳簿へ載る」「最前面でなければ Escape を受けない」は部品の繋ぎなので描いて確かめる。
 */
const hint: Hint = {
  customerId: 7, watched: true, today: '2026-11-22', competitorCode: 'SHINEI', officialFetchedToday: true,
  focusProductIds: [], soldProducts: ['ピカ銅'],
  gaps: [{ productId: 1, productName: 'ピカ銅', ourPrice: 2000, competitorPrice: 2030, competitorSource: 'OFFICIAL',
    competitorDay: '2026-11-22', gap: 30, overThreshold: true }],
};

vi.mock('../../api/retention', () => ({
  retentionApi: { orderHint: vi.fn(() => Promise.resolve({ data: hint })) },
}));

async function openTable() {
  render(<RetentionOrderHint customerId={7} allowed lines={[]} active />);
  const btn = await screen.findByTestId('retention-order-hint-open');
  act(() => { fireEvent.click(btn); });
  expect(screen.getByTestId('retention-order-hint-table')).toBeTruthy();
}

const esc = () => act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });

beforeEach(() => { resetLayerStack(); });
afterEach(() => { cleanup(); resetLayerStack(); });

describe('RetentionOrderHint の差の表と Escape', () => {
  it('最前面なら Escape で表だけ閉じる', async () => {
    await openTable();
    esc();
    expect(screen.queryByTestId('retention-order-hint-table')).toBeNull();
  });

  it('上に別の層（F2 の商品選択など）が積まれている間は Escape を受けない・その層が閉じたら受ける', async () => {
    await openTable();
    pushLayer('other-modal');
    esc();
    expect(screen.getByTestId('retention-order-hint-table')).toBeTruthy();
    popLayer('other-modal');
    esc();
    expect(screen.queryByTestId('retention-order-hint-table')).toBeNull();
  });
});
