// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { Product } from '../types';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));
vi.mock('../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn() }) }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('./slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('./customer/IdScanLauncher', () => ({ default: () => null }));
vi.mock('./customer/IdScanTray', () => ({ default: () => null }));
vi.mock('./customer/InvoiceRegistrationPicker', () => ({ default: () => null }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('./CustomerSearchDropdown', () => ({ default: () => null }));
const salePriceReferences = vi.hoisted(() => vi.fn());
vi.mock('../api/slips', async (original) => {
  const actual = await original<typeof import('../api/slips')>();
  return { ...actual, slipApi: { ...actual.slipApi, salePriceReferences } };
});
import { toast } from 'sonner';
import SlipForm from './SlipForm';

const store = () => useSlipTabStore.getState();
const master = (p: Partial<Product>): Product => ({ id: 1, name: '架空鉄', unitPrice: 43, category: '鉄類', dustRate: 0, priceDirection: 'flat', ...p } as Product);
const products = [master({ id: 1, name: '架空鉄', salePrice: 50 }), master({ id: 2, name: '架空銅', unitPrice: 900 })];
let tabId: string;

function fill() {
  store().updateTabItem(tabId, 0, { productId: 1, productName: '架空鉄', grossWeight: '100', unitPrice: '43' });
  store().updateTabItem(tabId, 1, { productId: 2, productName: '架空銅', grossWeight: '10', unitPrice: '900' });
  store().updateTabItem(tabId, 2, { productId: 1, productName: '架空鉄', grossWeight: '10', unitPrice: '60' });
}
const row = (i: number) => store().tabs.find(x => x.id === tabId)!.items[i];
const press = (type: 'PURCHASE' | 'SALE') => {
  const button = document.querySelector<HTMLButtonElement>(`.entry-type-switch [data-slip-type="${type}"]`)!;
  fireEvent.click(button);
};

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useLayoutStore.setState({ locale: 'ja-JP', skipSlipTypeSwitchConfirm: true });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  store().addTab();
  tabId = store().activeTabId;
  vi.mocked(toast.warning).mockClear();
  vi.mocked(toast.info).mockClear();
  salePriceReferences.mockReset();
  salePriceReferences.mockResolvedValue({ data: [] });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** 🔴 大王 2026-11-06 問答卡「是买价就换售价」: 明細の後で区分を切り替えたとき、買値のまま売らせない・止めない・一言出す */
describe('取引区分の切替と単価', () => {
  it('🔴 販売へ: 買値の行は売値へ、売値の無い行は空欄へ、手で打った行はそのまま。金額も追いかけ、一言出す', async () => {
    render(<SlipForm tabId={tabId} products={products} operators={[]} isActive />);
    await act(async () => {});
    act(() => fill());
    await act(async () => press('SALE'));

    expect(store().tabs.find(x => x.id === tabId)!.slipType).toBe('SALE');
    expect([row(0).unitPrice, row(0).amount]).toEqual(['50', '5000']);
    expect(row(1).unitPrice).toBe('');
    expect(Number(row(1).amount || 0)).toBe(0);
    expect([row(2).unitPrice, row(2).amount]).toEqual(['60', '600']);
    expect(toast.warning).toHaveBeenCalledWith(
      expect.stringMatching(/1 行.*売値.*1 行.*空/),
      expect.objectContaining({ id: 'slip-type-switch-price' }),
    );
    // 空欄の行があっても切替は止まらない・行は灰色＋合計の横の注記（既存の「伝票に入りません」）で見える
    expect(document.querySelector('[data-unpriced="true"]')).toBeTruthy();
    expect(screen.getAllByText(/単価未入力の行 1 件は伝票に入りません/).length).toBeGreaterThan(0);
  });

  it('🔴 買取へ戻す: 往復で元の買値に戻り、手で打った行は変わらない', async () => {
    render(<SlipForm tabId={tabId} products={products} operators={[]} isActive />);
    await act(async () => {});
    act(() => fill());
    await act(async () => press('SALE'));
    act(() => press('PURCHASE'));
    expect([row(0).unitPrice, row(1).unitPrice, row(2).unitPrice]).toEqual(['43', '900', '60']);
    expect(row(1).amount).toBe('9000');
    expect(toast.info).toHaveBeenCalledWith(expect.stringMatching(/2 行.*買値/), expect.objectContaining({ id: 'slip-type-switch-price' }));
  });

  it('単価が変わらない切替では何も言わない', async () => {
    render(<SlipForm tabId={tabId} products={products} operators={[]} isActive />);
    await act(async () => {});
    act(() => store().updateTabItem(tabId, 0, { productId: 1, productName: '架空鉄', grossWeight: '100', unitPrice: '60' }));
    await act(async () => press('SALE'));
    expect(toast.warning).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
  });

  it('🔴 売値が無く前回売値がある行は前回売値へ。届くまでの間も買値を残さない（大王 11-06 問答卡）', async () => {
    let answer!: (value: unknown) => void;
    salePriceReferences.mockReturnValue(new Promise(resolve => { answer = resolve; }));
    render(<SlipForm tabId={tabId} products={products} operators={[]} isActive />);
    await act(async () => {});
    act(() => fill());
    act(() => press('SALE'));
    expect(row(1).unitPrice).toBe('');
    expect(toast.warning).not.toHaveBeenCalled();
    await act(async () => answer({ data: [{ productName: '架空銅', unitPrice: 880, transactionDate: '2026-11-01' }] }));
    expect([row(1).unitPrice, row(1).amount, row(1).saleSwitchPrice]).toEqual(['880', '8800', '880']);
    expect(row(0).unitPrice).toBe('50');
    expect(toast.warning).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith(expect.stringMatching(/2 行.*売値/), expect.objectContaining({ id: 'slip-type-switch-price' }));
    expect(salePriceReferences).toHaveBeenCalledTimes(1);
  });

  it('🔴 前回売値を入れた行も往復で買値へ戻る', async () => {
    salePriceReferences.mockResolvedValue({ data: [{ productName: '架空銅', unitPrice: 880, transactionDate: '2026-11-01' }] });
    render(<SlipForm tabId={tabId} products={products} operators={[]} isActive />);
    await act(async () => {});
    act(() => fill());
    await act(async () => press('SALE'));
    expect(row(1).unitPrice).toBe('880');
    act(() => press('PURCHASE'));
    expect(row(1).unitPrice).toBe('900');
  });

  it('🔴 前回売値が手元にあれば、次の切替はその場で前回売値へ（空欄を挟まない）', async () => {
    salePriceReferences.mockResolvedValue({ data: [{ productName: '架空銅', unitPrice: 880, transactionDate: '2026-11-01' }] });
    render(<SlipForm tabId={tabId} products={products} operators={[]} isActive />);
    await act(async () => {});
    act(() => fill());
    await act(async () => press('SALE'));
    await act(async () => press('PURCHASE'));
    expect(row(1).unitPrice).toBe('900');
    act(() => press('SALE'));
    expect(row(1).unitPrice).toBe('880');
  });

  it('前回売値が取れなくても切替は止まらない。空のまま一言出す', async () => {
    salePriceReferences.mockRejectedValue(new Error('network'));
    render(<SlipForm tabId={tabId} products={products} operators={[]} isActive />);
    await act(async () => {});
    act(() => fill());
    await act(async () => press('SALE'));
    expect(store().tabs.find(x => x.id === tabId)!.slipType).toBe('SALE');
    expect(row(1).unitPrice).toBe('');
    expect(toast.warning).toHaveBeenCalledWith(expect.stringMatching(/1 行.*空/), expect.objectContaining({ id: 'slip-type-switch-price' }));
  });

  describe('保存済みの伝票（大王 11-06 問答卡）', () => {
    const savedSlip = (slipStatus: 'SAVED' | 'PRINTED') => {
      act(() => {
        fill();
        store().updateTabItem(tabId, 0, { dustRate: '5', weightDeduction: '10', autoWeightDeduction: '10' });
        useSlipTabStore.setState(state => ({ tabs: state.tabs.map(x => x.id === tabId
          ? { ...x, savedSlipId: 555, savedSlipNo: 99123, slipStatus, isDirty: false, savedItemIds: [11],
            items: x.items.map((item, i) => i === 0 ? { ...item, itemId: 11 } : item) } : x) }));
      });
    };

    it('🔴 未印刷: 単価だけ換わり控除は当時のまま。保存し直すまで変更あり。買取へ戻しても同じ', async () => {
      render(<SlipForm tabId={tabId} products={products} operators={[]} isActive />);
      await act(async () => {});
      savedSlip('SAVED');
      await act(async () => press('SALE'));
      expect([row(0).unitPrice, row(0).dustRate, row(0).weightDeduction, row(0).itemId]).toEqual(['50', '5', '10', 11]);
      expect(store().tabs.find(x => x.id === tabId)!.isDirty).toBe(true);
      act(() => press('PURCHASE'));
      expect([row(0).unitPrice, row(0).dustRate, row(0).weightDeduction, row(0).itemId]).toEqual(['43', '5', '10', 11]);
    });

    it('🔴 販売で保存した手の値は、自分が前回売値になっていても買取へ戻すとき動かない。切替で入れた値は戻る', async () => {
      salePriceReferences.mockResolvedValue({ data: [
        { productName: '架空鉄', unitPrice: 99, transactionDate: '2026-11-06' },
        { productName: '架空銅', unitPrice: 880, transactionDate: '2026-11-01' },
      ] });
      render(<SlipForm tabId={tabId} products={products} operators={[]} isActive />);
      await act(async () => {});
      act(() => {
        fill();
        store().updateTabItem(tabId, 0, { unitPrice: '99' });
        useSlipTabStore.setState(state => ({ tabs: state.tabs.map(x => x.id === tabId
          ? { ...x, savedSlipId: 555, savedSlipNo: 99123, slipStatus: 'SAVED', slipType: 'SALE', isDirty: false, savedItemIds: [11, 12],
            items: x.items.map((item, i) => i === 0 ? { ...item, itemId: 11 }
              : i === 1 ? { ...item, itemId: 12, unitPrice: '880', saleSwitchPrice: '880' } : item) } : x) }));
      });
      await act(async () => {});
      await act(async () => press('PURCHASE'));
      expect([row(0).unitPrice, row(1).unitPrice]).toEqual(['99', '900']);
    });

    /** 販売で保存して開き直した伝票: 0 行目は前回売値のまま・1 行目は切替で入れた売値 */
    const reopenedSale = async () => {
      salePriceReferences.mockResolvedValue({ data: [
        { productName: '架空鉄', unitPrice: 99, transactionDate: '2026-11-06' },
        { productName: '架空銅', unitPrice: 880, transactionDate: '2026-11-01' },
      ] });
      render(<SlipForm tabId={tabId} products={products} operators={[]} isActive />);
      await act(async () => {});
      act(() => {
        fill();
        store().updateTabItem(tabId, 0, { unitPrice: '99' });
        useSlipTabStore.setState(state => ({ tabs: state.tabs.map(x => x.id === tabId
          ? { ...x, savedSlipId: 555, savedSlipNo: 99123, slipStatus: 'SAVED', slipType: 'SALE', isDirty: false, savedItemIds: [11, 12],
            items: x.items.map((item, i) => i === 0 ? { ...item, itemId: 11 }
              : i === 1 ? { ...item, itemId: 12, unitPrice: '880', saleSwitchPrice: '880' } : item) } : x) }));
      });
    };

    it('🔴 買取へ戻して前回売値の行が残るなら、警告の色で「N 行は販売の単価のまま」と言う（売値で買わないように）', async () => {
      await reopenedSale();
      await act(async () => {});
      await act(async () => press('PURCHASE'));
      expect(row(0).unitPrice).toBe('99');
      expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('1 行は販売の単価のままです'), expect.objectContaining({ id: 'slip-type-switch-price' }));
      expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('1 行の単価を買値に戻しました'), expect.anything());
    });

    it('前回売値がまだ届いていなくても、届いてから同じ一言を出す', async () => {
      let deliver!: (value: unknown) => void;
      salePriceReferences.mockImplementation(() => new Promise(resolve => { deliver = resolve; }));
      render(<SlipForm tabId={tabId} products={products} operators={[]} isActive />);
      await act(async () => {});
      act(() => {
        fill();
        store().updateTabItem(tabId, 0, { unitPrice: '99' });
        useSlipTabStore.setState(state => ({ tabs: state.tabs.map(x => x.id === tabId
          ? { ...x, savedSlipId: 555, savedSlipNo: 99123, slipStatus: 'SAVED', slipType: 'SALE', isDirty: false, savedItemIds: [11],
            items: x.items.map((item, i) => i === 0 ? { ...item, itemId: 11 } : item) } : x) }));
      });
      await act(async () => {});
      act(() => press('PURCHASE'));
      expect(toast.warning).not.toHaveBeenCalled();
      await act(async () => { deliver({ data: [{ productName: '架空鉄', unitPrice: 99, transactionDate: '2026-11-06' }] }); });
      expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('1 行は販売の単価のままです'), expect.anything());
    });

    it('届く前に販売へ戻したら何も言わない', async () => {
      let deliver!: (value: unknown) => void;
      salePriceReferences.mockImplementation(() => new Promise(resolve => { deliver = resolve; }));
      render(<SlipForm tabId={tabId} products={products} operators={[]} isActive />);
      await act(async () => {});
      act(() => {
        fill();
        store().updateTabItem(tabId, 0, { unitPrice: '99' });
        useSlipTabStore.setState(state => ({ tabs: state.tabs.map(x => x.id === tabId
          ? { ...x, savedSlipId: 555, savedSlipNo: 99123, slipStatus: 'SAVED', slipType: 'SALE', isDirty: false, savedItemIds: [11],
            items: x.items.map((item, i) => i === 0 ? { ...item, itemId: 11 } : item) } : x) }));
      });
      await act(async () => {});
      act(() => press('PURCHASE'));
      act(() => press('SALE'));
      await act(async () => { deliver({ data: [{ productName: '架空鉄', unitPrice: 99, transactionDate: '2026-11-06' }] }); });
      expect(vi.mocked(toast.warning).mock.calls.map(c => String(c[0])).filter(m => m.includes('販売の単価のまま'))).toEqual([]);
    });

    describe('前回売値を待つ間に行を直した（警告は届いた時の行で判定する）', () => {
      const pressBeforeRefsArrive = async () => {
        let deliver!: (value: unknown) => void;
        salePriceReferences.mockImplementation(() => new Promise(resolve => { deliver = resolve; }));
        render(<SlipForm tabId={tabId} products={products} operators={[]} isActive />);
        await act(async () => {});
        act(() => {
          fill();
          store().updateTabItem(tabId, 0, { unitPrice: '99' });
          useSlipTabStore.setState(state => ({ tabs: state.tabs.map(x => x.id === tabId
            ? { ...x, savedSlipId: 555, savedSlipNo: 99123, slipStatus: 'SAVED', slipType: 'SALE', isDirty: false, savedItemIds: [11],
              items: x.items.map((item, i) => i === 0 ? { ...item, itemId: 11 } : item) } : x) }));
        });
        await act(async () => {});
        act(() => press('PURCHASE'));
        return () => act(async () => { deliver({ data: [{ productName: '架空鉄', unitPrice: 99, transactionDate: '2026-11-06' }] }); });
      };
      const keptWarnings = () => vi.mocked(toast.warning).mock.calls.map(c => String(c[0])).filter(m => m.includes('販売の単価のまま'));

      it('🔴 単価を直したら言わない', async () => {
        const arrive = await pressBeforeRefsArrive();
        act(() => store().updateTabItem(tabId, 0, { unitPrice: '50' }));
        await arrive();
        expect(keptWarnings()).toEqual([]);
      });

      it('🔴 行を消したら言わない', async () => {
        const arrive = await pressBeforeRefsArrive();
        act(() => useSlipTabStore.setState(state => ({ tabs: state.tabs.map(x => x.id === tabId
          ? { ...x, items: x.items.filter(item => item.itemId !== 11) } : x) })));
        await arrive();
        expect(keptWarnings()).toEqual([]);
      });

      it('直していなければ言う', async () => {
        const arrive = await pressBeforeRefsArrive();
        await arrive();
        expect(keptWarnings()).toHaveLength(1);
      });
    });

    it('🔴 印刷済み: 切替の釦が押せず、単価も区分も変わらない', async () => {
      render(<SlipForm tabId={tabId} products={products} operators={[]} isActive />);
      await act(async () => {});
      savedSlip('PRINTED');
      const button = document.querySelector<HTMLButtonElement>('.entry-type-switch [data-slip-type="SALE"]')!;
      expect(button.disabled).toBe(true);
      act(() => press('SALE'));
      expect(store().tabs.find(x => x.id === tabId)!.slipType).not.toBe('SALE');
      expect(row(0).unitPrice).toBe('43');
    });
  });
});
