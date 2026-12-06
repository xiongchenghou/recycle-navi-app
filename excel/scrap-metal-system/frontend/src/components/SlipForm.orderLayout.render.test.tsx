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
import SlipViewPrefsMenu from './SlipViewPrefsMenu';
import { useOrderLayoutStore } from '../stores/useOrderLayoutStore';
import { useNavMenuStore } from '../stores/useNavMenuStore';
import { ENTRY_RAIL_MIN_WIDTH } from '../utils/entryRail';

/** media query ごとの change の聞き手（幅が門槛を跨いだ瞬間を試験から起こす） */
const mqlListeners = new Map<string, ((e: { matches: boolean }) => void)[]>();
/** 視口の幅を決め、`(max-width: Npx)` を実際の幅で答える matchMedia（useIsMobile が読む） */
function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  mqlListeners.clear();
  vi.stubGlobal('matchMedia', (q: string) => {
    const m = /max-width:\s*(\d+)px/.exec(q);
    return {
      matches: m ? width <= Number(m[1]) : false,
      addEventListener: (_type: string, fn: (e: { matches: boolean }) => void) => { mqlListeners.set(q, [...(mqlListeners.get(q) ?? []), fn]); },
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

const form = (view: ReturnType<typeof render>) => view.container.querySelector('.entry-form')!;
const settlement = (view: ReturnType<typeof render>) => view.container.querySelector('.entry-form__settlement')!;

describe('☰ の「配置」で元の配置⇄新しい配置（大王 2026-11-18 問答卡）', () => {
  it('元の配置を選んだ人は底部条。1920 で「新しい配置」を押すと右栏、「元の配置」で 1 手で戻る', () => {
    setViewport(1920);
    const view = render(<><SlipViewPrefsMenu /><SlipForm tabId={tabId} products={[]} operators={[]} isActive /></>);
    expect(form(view).classList.contains('entry-form--rail')).toBe(false);
    expect(view.getByTestId('slip-layout-classic').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(view.getByTestId('slip-layout-rail'));
    expect(form(view).classList.contains('entry-form--rail')).toBe(true);
    expect(view.getByTestId('slip-layout-rail').getAttribute('aria-pressed')).toBe('true');
    expect(view.queryByTestId('slip-layout-narrow')).toBeNull();
    fireEvent.click(view.getByTestId('slip-layout-classic'));
    expect(form(view).classList.contains('entry-form--rail')).toBe(false);
  });
  it('幅が足りない画面では新しい配置を選んでも元の配置で描き、☰ の釦は押せず「大画面で切替」と言う（大王 2026-11-20 問答卡）', () => {
    setViewport(ENTRY_RAIL_MIN_WIDTH - 1);
    useOrderLayoutStore.setState({ layout: 'rail' });
    const view = render(<><SlipViewPrefsMenu /><SlipForm tabId={tabId} products={[]} operators={[]} isActive /></>);
    expect(form(view).classList.contains('entry-form--rail')).toBe(false);
    expect(view.getByTestId('slip-layout-locked').textContent).toBe('大画面で切替');
    expect(view.queryByTestId('slip-layout-narrow')).toBeNull();
    expect(view.getByTestId('slip-layout-row').hasAttribute('data-locked')).toBe(true);
  });
  it('手機の幅では「元の配置」「新しい配置」とも押せず、押しても人ごとの設定（柜台の配置）は替わらない（11-19 夜の手機の誤操作・大王 2026-11-20）', () => {
    setViewport(383);
    useOrderLayoutStore.setState({ layout: 'rail' });
    const view = render(<SlipViewPrefsMenu />);
    for (const id of ['slip-layout-classic', 'slip-layout-rail']) {
      const btn = view.getByTestId(id) as HTMLButtonElement;
      expect(btn.disabled).toBe(true);
      fireEvent.click(btn);
    }
    expect(useOrderLayoutStore.getState().layout).toBe('rail');
    // 見た目（色と線だけ）は狭くても押せるまま —— 止めたのは配置だけ
    expect((view.getByTestId('slip-skin-v1') as HTMLButtonElement).disabled).toBe(false);
  });
  it('菜单を「固定」にした 1920 も元の配置へ戻し、そう言う。替えるのは止めない（菜单を畳めば新しい配置が出せる）', () => {
    setViewport(1920);
    useNavMenuStore.setState(s => ({ prefs: { ...s.prefs, mode: 'pinned' } }));
    useOrderLayoutStore.setState({ layout: 'rail' });
    const view = render(<><SlipViewPrefsMenu /><SlipForm tabId={tabId} products={[]} operators={[]} isActive /></>);
    expect(form(view).classList.contains('entry-form--rail')).toBe(false);
    expect(view.getByTestId('slip-layout-narrow').textContent).toBe('幅不足');
    expect(view.queryByTestId('slip-layout-locked')).toBeNull();
    expect((view.getByTestId('slip-layout-classic') as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(view.getByTestId('slip-layout-classic'));
    expect(useOrderLayoutStore.getState().layout).toBe('classic');
  });

  it('右栏には重量計の格を置かず、明細の最後の行「合計」に総重量・正味・金額を出す（元の配置は底部条の重量計のまま・合計行なし）', () => {
    setViewport(1920);
    const classic = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(classic.container.querySelectorAll('.entry-form__weight')).toHaveLength(1);
    expect(settlement(classic).querySelector('.entry-form__weight')).not.toBeNull();
    expect(classic.queryByTestId('entry-total-row')).toBeNull();
    classic.unmount();
    useOrderLayoutStore.setState({ layout: 'rail' });
    act(() => {
      store().updateTabItem(tabId, 0, { grossWeight: '1200', emptyWeight: '200', unitPrice: '50' });
      store().updateTabItem(tabId, 1, { grossWeight: '177.5', unitPrice: '100' });
    });
    const rail = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(rail.container.querySelectorAll('.entry-form__weight')).toHaveLength(0);
    const row = rail.getByTestId('entry-total-row');
    expect(row.closest('table')!.classList.contains('entry-form__table')).toBe(true);
    // 総重量・正味・金額は、それぞれの列の真下（見出しと同じ列の番号）
    const heads = [...row.closest('table')!.querySelectorAll('thead th')];
    const colOf = (cell: Element) => {
      let col = 0;
      for (const td of row.querySelectorAll('td')) { if (td === cell) return col; col += Number(td.getAttribute('colspan') ?? 1); }
      return -1;
    };
    expect(heads).toHaveLength(10);
    expect(colOf(rail.getByTestId('entry-total-gross'))).toBe(2);
    expect(colOf(rail.getByTestId('entry-total-tare'))).toBe(3);
    expect(colOf(rail.getByTestId('entry-total-dust'))).toBe(4);
    expect(colOf(rail.getByTestId('entry-total-weight-deduction'))).toBe(5);
    expect(colOf(rail.getByTestId('entry-total-net'))).toBe(6);
    expect(colOf(rail.getByTestId('entry-total-amount'))).toBe(8);
    // 全部の列に和（D 稿 v2 ①）。表の単位が kg だけなので数に単位を付けない（単位は列の見出し）
    const value = (id: string) => rail.getByTestId(id).querySelector('.entry-form__total-value')!.textContent;
    const cap = (id: string) => rail.getByTestId(id).querySelector('.entry-form__total-cap')!.textContent;
    const op = (id: string) => rail.getByTestId(id).querySelector('.entry-form__total-op');
    expect(value('entry-total-gross')).toBe('1,377.5');
    expect(value('entry-total-tare')).toBe('200.0');
    expect(value('entry-total-dust')).toBe('0.0');
    expect(value('entry-total-weight-deduction')).toBe('0.0');
    expect(value('entry-total-net')).toBe('1,177.5');
    expect(value('entry-total-amount')).toBe('¥67,750');
    // 11-21 大王「这么多数字都是啥玩意」: どの数にも見出しと同じ名前（単位は名前の側）
    expect(['entry-total-gross', 'entry-total-tare', 'entry-total-dust', 'entry-total-weight-deduction', 'entry-total-net', 'entry-total-amount'].map(cap))
      .toEqual(['総重量kg', '皮重kg', 'ダスト引kg', '重量引kg', '正味kg', '金額']);
    // 1,377.5 − 200 − 0 − 0 ＝ 1,177.5 が成り立つ → 記号を描く・0 の前は薄く・0 の数も薄く
    expect(op('entry-total-gross')).toBeNull();
    expect([op('entry-total-tare'), op('entry-total-dust'), op('entry-total-weight-deduction'), op('entry-total-net')]
      .map(el => `${el?.textContent}:${el?.getAttribute('data-op')}`)).toEqual(['−:strong', '−:faint', '−:faint', '=:strong']);
    expect(rail.getByTestId('entry-total-dust').hasAttribute('data-zero')).toBe(true);
    expect(rail.getByTestId('entry-total-gross').hasAttribute('data-zero')).toBe(false);
    expect(rail.getByTestId('entry-total-count').textContent).toBe('2 行');
  });

  it('新しい配置: 表の器の高さから行の高さを決め（7 行＋合計）、余裕があればゴミの席に「ゴミ処分費 なし」（D 稿 v2「甲」）', () => {
    setViewport(1920);
    useOrderLayoutStore.setState({ layout: 'rail' });
    // jsdom は配置を計算しないので、器の高さ（1920×1009 の実測 636px）と ResizeObserver を差し込む
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('entry-form__table-scroll') ? 636 : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { height: this.tagName === 'THEAD' ? 46 : 0, width: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    const view = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    const card = view.container.querySelector<HTMLElement>('[data-trace-region="items"]')!;
    expect(card.style.getPropertyValue('--entry-rail-row-h')).toBe('64px');
    expect(card.style.getPropertyValue('--entry-rail-total-h')).toBe('68px');
    expect(card.hasAttribute('data-rail-capped')).toBe(false);
    expect(view.getByTestId('off-slip-slot').textContent).toContain('ゴミ処分費 なし');
    expect(view.getByTestId('off-slip-slot-hint')).toBeTruthy();
    // 受付が無い間の iPad の席は、押せない灰の本物の釦（D 稿 v2 ④）
    const push = view.getByTestId('push-details-placeholder');
    expect(push.tagName).toBe('BUTTON');
    expect((push as HTMLButtonElement).disabled).toBe(true);
  });

  it('右栏では明細を常に 7 行出す（初期行数 3 でも）。元の配置は初期行数のまま。足すのは空行だけで「未保存」にしない', () => {
    setViewport(1920);
    store().setDefaultItemRows(3);
    // 前の試験の右栏で 7 行に足されたタブが残り得るので、この試験のタブは 3 行から始める
    act(() => useSlipTabStore.setState(s => ({ tabs: s.tabs.map(one => (one.id === tabId ? { ...one, items: one.items.slice(0, 3) } : one)) })));
    const classic = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(store().getTab(tabId)!.items).toHaveLength(3);
    classic.unmount();
    const dirtyBefore = store().getTab(tabId)!.isDirty;
    useOrderLayoutStore.setState({ layout: 'rail' });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(store().getTab(tabId)!.items).toHaveLength(7);
    expect(store().getTab(tabId)!.isDirty).toBe(dirtyBefore);
    expect(store().defaultItemRows).toBe(3);
  });

  it('右栏では ☰ の「初期行数」を押せなくし（効かないので）、元の配置では押せる', () => {
    setViewport(1920);
    const classic = render(<SlipViewPrefsMenu />);
    expect((classic.getByTestId('slip-default-rows-5') as HTMLButtonElement).disabled).toBe(false);
    classic.unmount();
    useOrderLayoutStore.setState({ layout: 'rail' });
    const rail = render(<SlipViewPrefsMenu />);
    for (const n of [3, 5, 7]) expect((rail.getByTestId(`slip-default-rows-${n}`) as HTMLButtonElement).disabled).toBe(true);
    expect(rail.getByTestId('slip-default-rows-3').getAttribute('title')).toContain('7 行');
  });

  it('伝票番号の席は、右栏では交易条の ☰ の左にだけ在り、明細の見出し条には空の席だけ残す（元の配置では見出し条の先頭）', () => {
    setViewport(1920);
    const classic = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(classic.getAllByTestId('slip-heading-slipno')).toHaveLength(1);
    expect(classic.container.querySelector('.entry-form__toolbar')!.firstElementChild!.getAttribute('data-testid')).toBe('slip-heading-slipno');
    expect(classic.getByTestId('entry-trade-strip').querySelector('[data-testid="slip-heading-slipno"]')).toBeNull();
    classic.unmount();
    useOrderLayoutStore.setState({ layout: 'rail' });
    const rail = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(rail.getAllByTestId('slip-heading-slipno')).toHaveLength(1);
    const seat = rail.getByTestId('entry-trade-strip').querySelector('[data-slot="slipno"]')!;
    expect(seat.querySelector('[data-testid="slip-heading-slipno"]')).not.toBeNull();
    // ☰ の席の直前（CSS の「+ .entry-form__order-tools」が当たる並び）・ロック中でも札を押せる
    expect(seat.nextElementSibling?.getAttribute('data-slot')).toBe('order-tools');
    expect(seat.className).toContain('pointer-events-auto');
    // 見出し条の先頭は空の席（index.css の :first-child の字号を ✂ の帯へ繰り上げない）
    const head = rail.container.querySelector('.entry-form__toolbar')!.firstElementChild!;
    expect(head.getAttribute('data-slot')).toBe('slipno-moved');
    expect(head.childElementCount).toBe(0);
  });

  it('確認後の印刷の合図（青）は、右栏では右栏だけに付け、底部条には付けない（元の配置では底部条）', () => {
    setViewport(1920);
    cueBox.cue = { kind: 'waiting', key: 'k1', auto: false };
    const classic = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(settlement(classic).getAttribute('data-print-cue')).toBe('waiting');
    classic.unmount();
    useOrderLayoutStore.setState({ layout: 'rail' });
    const rail = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(rail.getByTestId('entry-rail').getAttribute('data-print-cue')).toBe('waiting');
    expect(settlement(rail).hasAttribute('data-print-cue')).toBe(false);
  });

  it('幅が門槛を跨ぐ直前に、開単頁の中で入力中の欄を確定させる（打ちかけの数字を落とさない）', () => {
    setViewport(ENTRY_RAIL_MIN_WIDTH);
    useOrderLayoutStore.setState({ layout: 'rail' });
    const view = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(form(view).classList.contains('entry-form--rail')).toBe(true);
    const input = form(view).querySelector<HTMLInputElement>('input:not([type="hidden"])')!;
    input.focus();
    expect(document.activeElement).toBe(input);
    const blur = vi.spyOn(input, 'blur');
    const railQuery = `(max-width: ${ENTRY_RAIL_MIN_WIDTH - 1}px)`;
    expect(mqlListeners.get(railQuery)?.length).toBeGreaterThan(0);
    act(() => { for (const fn of mqlListeners.get(railQuery)!) fn({ matches: true }); });
    expect(blur).toHaveBeenCalled();
    expect(form(view).classList.contains('entry-form--rail')).toBe(false);
  });
});

