// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SaleDetailsFace } from './SaleDetailsFace';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { CounterDisplay } from '../../utils/counterTablet';

afterEach(cleanup);
const display: CounterDisplay = { mode: 'SALE', name: '合成販売先', plateNo: '1234', taxRate: 10,
  subtotal: '¥46,300', tax: '¥4,630', total: '¥65,562',
  items: [{ productName: '合成アルミ', netWeight: '85 kg', unitPrice: '¥380', amount: '¥32,300', priceTaxMode: 'EXCL' }] };
function show(props: Partial<React.ComponentProps<typeof SaleDetailsFace>> = {}, locale: 'ja-JP' | 'zh-CN' | 'en-US' = 'ja-JP') {
  useLayoutStore.setState({ locale });
  return render(<SaleDetailsFace display={display} {...props} />);
}

describe('販売明細のご確認（確認＋署名・印刷を止めない）', () => {
  it('確認前: 一つだけの実心釦「確定する」（大王 10-12）。係員を呼ぶ釦は無く、案内は文字だけ', () => {
    const onConfirm = vi.fn();
    show({ canConfirm: true, onConfirm });
    expect(screen.getByText('販売明細のご確認')).toBeTruthy();
    const ok = screen.getByTestId('counter-sale-ok');
    expect(ok.textContent).toBe('確定する');
    fireEvent.click(ok);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByTestId('counter-sale-ask-staff').textContent).toContain('係員');
    expect(screen.queryByTestId('counter-sale-tax-note')).toBeNull();
  });
  it('明細が届く前・版が無いときは確認釦を押させない（零円確認を作らない）—— 釦は同じ席に灰色で残り、理由を言う（/evolve C1・裁定 111）', () => {
    // 🔴 onConfirm を渡す —— 実頁は常に渡すので、渡さない形だと「押せない」が !onConfirm のおかげに見えてしまう（A 審 #1291 ③）
    const onConfirm = vi.fn();
    show({ canConfirm: false, onConfirm });
    expect((screen.getByTestId('counter-sale-ok') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('counter-sale-ok'));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByTestId('counter-sale-ok-reason').textContent).toBe('係員が入力しています');
    expect(screen.queryByTestId('counter-sale-ask-staff')).toBeNull();
  });
  it('🔴 印刷が出た後は同じ行が「あと N 秒で閉じます」に替わる（3 言語・「印刷」とは言わない・裁定 253〔仮番〕）', () => {
    show({ confirmed: true, autoCloseSeconds: 24 });
    expect(screen.getByTestId('counter-sale-closing-line').textContent).toBe('この画面は あと 24 秒で閉じます');
    expect(screen.getByTestId('counter-sale-closing-line').className).toContain('tabular-nums');
    cleanup();
    show({ confirmed: true, autoCloseSeconds: 3 }, 'zh-CN');
    expect(screen.getByTestId('counter-sale-closing-line').textContent).toBe('本画面将在 3 秒后关闭');
    cleanup();
    show({ confirmed: true, autoCloseSeconds: 3 }, 'en-US');
    expect(screen.getByTestId('counter-sale-closing-line').textContent).toBe('This screen will close in 3 seconds.');
    expect(screen.getByTestId('counter-sale-confirmed').textContent).not.toMatch(/印刷|打印|print/i);
  });
  it('確認済み: 緑の確認条＋「伝票は係員がお持ちします。このままお待ちください」（大王 11-10 Q3）。客側に閉じる釦は無く、明細（計量票）は出たまま', () => {
    show({ confirmed: true });
    expect(screen.getByTestId('counter-sale-confirmed').textContent).toContain('伝票は係員がお持ちします。このままお待ちください');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByTestId('counter-sale-table').textContent).toContain('合成アルミ');
    expect(screen.getByTestId('counter-sale-table').textContent).toContain('85 kg');
    expect(screen.getByTestId('counter-sale-details').textContent).not.toContain('¥');
  });
  it('版が古い等の理由は客の言葉で出す（赤の警告ではなく琥珀）', () => {
    show({ canConfirm: true, error: '明細が更新されました。もう一度ご確認ください', onConfirm: vi.fn() });
    expect(screen.getByRole('alert').textContent).toContain('もう一度');
  });
  it.each([['zh-CN', '确定', '请稍候，单据由店员交给您'], ['en-US', 'Confirm', 'Please wait here. Our staff will bring your slip.']] as const)(
    '%s でも言葉が揃う', (locale, ok, stay) => {
      const { unmount } = show({ canConfirm: true, onConfirm: vi.fn() }, locale);
      expect(screen.getByTestId('counter-sale-ok').textContent).toBe(ok);
      unmount();
      show({ confirmed: true }, locale);
      expect(screen.getByTestId('counter-sale-confirmed').textContent).toContain(stay);
    });
});
