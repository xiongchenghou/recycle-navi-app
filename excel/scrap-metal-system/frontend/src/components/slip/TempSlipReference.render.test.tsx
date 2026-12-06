// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { SlipTabState } from '../../types';

const link = vi.fn();
vi.mock('../../api/tempSlips', () => ({ tempSlipApi: { link: (...a: unknown[]) => link(...a) } }));

import TempSlipReference from './TempSlipReference';

const REF = {
  id: 7, label: '仮No. 0042', issuedAt: '2026-10-05T14:32:00',
  prices: [{ name: '鉄', price: 35 }, { name: '銅', price: 0 }, { name: 'アルミ', price: null }],
};

function tab(over: Record<string, unknown> = {}): SlipTabState {
  return { tempSlip: REF, savedSlipId: null, ...over } as unknown as SlipTabState;
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  link.mockReset();
  link.mockResolvedValue({ data: {} });
});
afterEach(cleanup);

describe('仮条の単価（参考）', () => {
  it('通常の開単（仮一時記録なし）では何も描かない', () => {
    const { container } = render(<TempSlipReference tab={tab({ tempSlip: undefined })} />);
    expect(container.innerHTML).toBe('');
  });

  it('仮No.・日時・品名ごとの単価を出す。🔴 単価 0 は ¥0・空の行は「未入力」（別物）', () => {
    render(<TempSlipReference tab={tab()} />);
    const text = screen.getByTestId('temp-slip-reference').textContent ?? '';
    expect(text).toContain('仮No. 0042 から続けています');
    expect(text).toContain('仮条の単価（参考）');
    expect(text).toContain('10/05 14:32');
    expect(text).toContain('参考表示のみです');
    const prices = screen.getAllByTestId('temp-slip-reference-price').map(n => n.textContent);
    expect(prices).toEqual(['¥35', '¥0', '未入力']);
    expect(screen.getByTestId('temp-slip-reference-prices').textContent).toContain('鉄');
  });

  it('保存前は関連づけを呼ばない', () => {
    render(<TempSlipReference tab={tab()} />);
    expect(link).not.toHaveBeenCalled();
  });
});

describe('保存できた後の関連づけ', () => {
  it('🔴 正式伝票が保存できたら 1 回だけ link を呼び、転記済みにしたと言う', async () => {
    const { rerender } = render(<TempSlipReference tab={tab()} />);
    rerender(<TempSlipReference tab={tab({ savedSlipId: 101 })} />);
    await waitFor(() => expect(screen.getByTestId('temp-slip-linked')).toBeTruthy());
    expect(link).toHaveBeenCalledTimes(1);
    expect(link).toHaveBeenCalledWith(7, 101);
    expect(screen.getByTestId('temp-slip-linked').textContent).toContain('仮No. 0042 を転記済みにしました');
    // 再描画しても二重に呼ばない
    rerender(<TempSlipReference tab={tab({ savedSlipId: 101 })} />);
    expect(link).toHaveBeenCalledTimes(1);
  });

  it('最初から保存済みのタブ（復元など）でも 1 回だけ呼ぶ', async () => {
    render(<TempSlipReference tab={tab({ savedSlipId: 55 })} />);
    await waitFor(() => expect(link).toHaveBeenCalledTimes(1));
    expect(link).toHaveBeenCalledWith(7, 55);
  });

  it('失敗したら理由と「再試行」を出す。再試行で同じ伝票へもう一度呼ぶ。保存済みの伝票には何もしない', async () => {
    link.mockRejectedValueOnce({ isAxiosError: true, response: { status: 409, data: { message: '種別が違います' } } });
    render(<TempSlipReference tab={tab({ savedSlipId: 101 })} />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByRole('alert').textContent).toContain('転記の記録に失敗しました');
    fireEvent.click(screen.getByTestId('temp-slip-link-retry'));
    await waitFor(() => expect(screen.getByTestId('temp-slip-linked')).toBeTruthy());
    expect(link).toHaveBeenCalledTimes(2);
    expect(link.mock.calls[1]).toEqual([7, 101]);
  });

  it('タブ（store）には何も書かない: 渡した tab は変わらない', async () => {
    const t = tab({ savedSlipId: 101 });
    const before = JSON.stringify(t);
    render(<TempSlipReference tab={t} />);
    await waitFor(() => expect(link).toHaveBeenCalled());
    expect(JSON.stringify(t)).toBe(before);
  });
});
