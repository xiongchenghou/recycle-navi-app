// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn() }) }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('./slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('./customer/IdScanLauncher', () => ({ default: () => null }));
vi.mock('./customer/IdScanTray', () => ({ default: () => null }));
vi.mock('./customer/InvoiceRegistrationPicker', () => ({ default: () => null }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('./CustomerSearchDropdown', () => ({ default: () => null }));
// 確認後の印刷の合図（usePrintCue）は試験ごとに決める（既定は合図なし）
const cueBox = vi.hoisted(() => ({ cue: { kind: 'none' } as { kind: 'none' } | { kind: 'waiting'; key: string; auto: boolean } }));
vi.mock('../hooks/usePrintCue', () => ({ usePrintCue: () => ({ cue: cueBox.cue, replay: 0, soundLocked: false }) }));
import SlipForm from './SlipForm';
import { useOrderLayoutStore } from '../stores/useOrderLayoutStore';
import { useNavMenuStore } from '../stores/useNavMenuStore';
import { ORDER_SHORTCUT_EVENT } from '../utils/orderShortcuts';

/** media query ごとの change の聞き手（幅が門槛を跨いだ瞬間を試験から起こす） */
/** 視口の幅を決め、`(max-width: Npx)` を実際の幅で答える matchMedia（useIsMobile が読む） */
function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  vi.stubGlobal('matchMedia', (q: string) => {
    const m = /max-width:\s*(\d+)px/.exec(q);
    return {
      matches: m ? width <= Number(m[1]) : false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
  });
}

const store = () => useSlipTabStore.getState();
let tabId: string;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useOrderLayoutStore.setState({ layout: 'classic', operatorId: null });
  cueBox.cue = { kind: 'none' };
  useNavMenuStore.setState(s => ({ prefs: { ...s.prefs, mode: 'auto' } }));
  store().closeAllTabs();
  tabId = store().activeTabId;
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const settlement = (view: ReturnType<typeof render>) => view.container.querySelector('.entry-form__settlement')!;

/* 新しい配置の右栏・結算区（大王 2026-11-19 問答卡 Q1「方案一」・Q2「甲」）。元の配置（底部条）は今のまま */
describe('右栏の結算区（5 段）と鎖定後の計量表', () => {
  const fill = () => act(() => {
    store().updateTabItem(tabId, 0, { productName: '鉄', grossWeight: '1200', emptyWeight: '200', unitPrice: '50' });
  });

  it('元の配置は今までの底部条（新しい結算区は出ない）', () => {
    setViewport(1920);
    fill();
    const view = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(view.queryByTestId('rail-checkout')).toBeNull();
    expect(settlement(view).querySelector('.entry-form__checkout')).not.toBeNull();
  });

  it('新しい配置: 右栏は 5 段の結算区・主の釦の席に今の「保存して印刷 ▾」・底部条の金額区は無い', () => {
    setViewport(1920);
    useOrderLayoutStore.setState({ layout: 'rail' });
    fill();
    const view = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    const rail = view.getByTestId('entry-rail');
    const co = view.getByTestId('rail-checkout');
    expect(rail.contains(co)).toBe(true);
    expect(view.container.querySelectorAll('.entry-form__checkout')).toHaveLength(0);
    expect(co.querySelector('[data-testid="rail-main"] .entry-form__execute [data-tour="btn-execute"]')).not.toBeNull();
    expect(co.querySelector('[data-testid="rail-tools"] .entry-form__save')).not.toBeNull();
    expect(view.queryByTestId('rail-slip-weighing')).toBeNull();
  });

  it('印刷済: 大秤の格は「この伝票の計量」（実時の読み値は出さない）・主の釦は出納帳へ記入', () => {
    setViewport(1920);
    useOrderLayoutStore.setState({ layout: 'rail' });
    fill();
    act(() => { store().updateTabFields(tabId, { savedSlipId: 9001, savedSlipNo: 100001, slipStatus: 'PRINTED', isDirty: false }); });
    const view = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    const weigh = view.getByTestId('rail-slip-weighing');
    expect(weigh.closest('.entry-form__rail-scale')).not.toBeNull();
    expect(weigh.textContent).toContain('1,200.0 kg');
    expect(view.getByTestId('rail-main').getAttribute('data-action')).toBe('ledger');
    expect(view.getByTestId('rail-tools').getAttribute('data-mode')).toBe('locked');
  });
});

/* 取数が終わったら大秤の格は退く（大王 2026-11-19 問答卡 4 問とも推荐・草稿 GnW6bruyEpkyr8JxHP5dHE） */
describe('新しい配置: 取数が終わった大秤の格（灰の「この伝票の計量」）', () => {
  const fill = () => act(() => {
    store().updateTabItem(tabId, 0, { productName: '鉄', grossWeight: '1200', emptyWeight: '200', unitPrice: '50' });
  });
  const saveClean = () => act(() => { store().updateTabFields(tabId, { savedSlipId: 9002, savedSlipNo: 100002, slipStatus: 'SAVED', isDirty: false }); });

  it('保存して直していない → 同じ格に灰の表と「もう一度量る」・押すと大秤に戻る', () => {
    setViewport(1920);
    useOrderLayoutStore.setState({ layout: 'rail' });
    fill();
    saveClean();
    const view = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    const weigh = view.getByTestId('rail-slip-weighing');
    expect(weigh.getAttribute('data-mode')).toBe('rest');
    expect(weigh.closest('.entry-form__rail-scale')).not.toBeNull();
    expect(weigh.textContent).toContain('1,200.0 kg');
    fireEvent.click(view.getByTestId('rail-scale-wake'));
    expect(view.queryByTestId('rail-slip-weighing')).toBeNull();
  });

  it('編集中（保存前・直した後）は大秤のまま', () => {
    setViewport(1920);
    useOrderLayoutStore.setState({ layout: 'rail' });
    fill();
    const view = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(view.queryByTestId('rail-slip-weighing')).toBeNull();
    saveClean();
    expect(view.getByTestId('rail-slip-weighing').getAttribute('data-mode')).toBe('rest');
    act(() => { store().updateTabItem(tabId, 0, { grossWeight: '1300' }); });
    expect(view.queryByTestId('rail-slip-weighing')).toBeNull();
  });

  it('元の配置は変わらない（灰の表は出ない）', () => {
    setViewport(1920);
    fill();
    saveClean();
    const view = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(view.queryByTestId('rail-slip-weighing')).toBeNull();
  });
});

/* 右栏の回頭路行を畳む（大王 2026-11-25 問答卡「放状态行最右边（推荐）」・草稿 E6weKA5bzbSwq5dSsWSo1V） */
describe('取消は「更多 ▾」の一番下（新しい配置・記入済の買取だけ）', () => {
  const open = (fields: Record<string, unknown>, layout: 'rail' | 'classic' = 'rail') => {
    setViewport(1920);
    useOrderLayoutStore.setState({ layout });
    act(() => {
      store().updateTabItem(tabId, 0, { productName: '鉄', grossWeight: '1200', emptyWeight: '200', unitPrice: '50' });
      store().updateTabFields(tabId, { savedSlipId: 9003, savedSlipNo: 100003, isDirty: false, ...fields });
    });
    return render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
  };

  it('記入済: 更多の最後の項目・押すと今までの確認が開いてメニューは閉じる', () => {
    const view = open({ slipStatus: 'LEDGER_CONFIRMED' });
    const panel = view.getByTestId('entry-zone-more-panel');
    const item = view.getByTestId('zone-void-transaction');
    expect(panel.lastElementChild).toBe(item);
    expect(view.getByTestId('rail-checkout').contains(item)).toBe(false);
    fireEvent.click(view.getByTestId('entry-zone-more-btn'));
    fireEvent.click(item);
    expect(view.getByTestId('entry-zone-more').getAttribute('data-open')).toBe('false');
    expect(view.getByRole('dialog')).toBeTruthy();
  });

  it('印刷済・作廃・販売には出さない（今までも取消の釦は無い）', () => {
    for (const fields of [{ slipStatus: 'PRINTED' }, { slipStatus: 'VOID' }, { slipStatus: 'PRINTED', slipType: 'SALE' }]) {
      const view = open(fields);
      expect(view.queryByTestId('zone-void-transaction'), JSON.stringify(fields)).toBeNull();
      cleanup();
    }
  });

  it('元の配置は今まで通り底部条の釦だけ（2 つ目を足さない）', () => {
    const view = open({ slipStatus: 'LEDGER_CONFIRMED' }, 'classic');
    expect(view.queryByTestId('zone-void-transaction')).toBeNull();
    expect(view.getAllByText('この取引を取消')).toHaveLength(1);
  });

  it('快捷键（本人が録ったとき）: 記入済だけ確認が開く・それ以外は何も起きない', () => {
    const fire = () => act(() => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'voidTransaction' })); });
    const a = open({ slipStatus: 'PRINTED' });
    fire();
    expect(a.queryByRole('dialog')).toBeNull();
    cleanup();
    const b = open({ slipStatus: 'LEDGER_CONFIRMED' });
    fire();
    expect(b.getByRole('dialog')).toBeTruthy();
  });
});
