// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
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
import SlipForm from './SlipForm';
import { useOrderLayoutStore } from '../stores/useOrderLayoutStore';

// この試験は元の配置（底部条）の振る舞いを見る。既定は新しい配置（大王 2026-11-29）なので明示する
beforeEach(() => { useOrderLayoutStore.setState({ layout: 'classic' }); });
const store = () => useSlipTabStore.getState();
let seq = 0;
let tabId: string;
beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  store().closeAllTabs();
  seq++;   // 作業ごとに別の来場（前の試験のタブを掴まない）
  tabId = store().openFieldWorkTab({ workId: `w${seq}`, shiftId: 's1', plate: { number: '8', region: null, class: null, kana: null } }).tabId;
  store().setActiveTab(tabId);
  const items = store().getTab(tabId)!.items.map((it, i) => (i === 0 ? { ...it, productName: '鉄くず', grossWeight: '100', unitPrice: '30', amount: '3000' } : it));
  store().updateTabFields(tabId, { items, customerName: '山田', plateNo: '8' });
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const form = () => render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
const q = (c: HTMLElement, sel: string) => c.querySelector(sel) as HTMLButtonElement | null;

describe('外場へ戻してある間の開単（大王 10-18 Q1「先不能印，留取消出口」・D 草稿 v1）', () => {
  it('🔴 表単カードの最上段に「外場」の線が出る・車両の組の中には無い（外場のタブだけ・D 草稿 A 10-22）', () => {
    const { container } = form();
    expect(container.querySelector('.entry-form__customer > [data-field-top] [data-field-band="normal"]')).not.toBeNull();
    expect(container.querySelector('.entry-form__vehicle-group [data-field-band]')).toBeNull();
  });

  it('🔴 戻してある間: 帯は橙・印刷（実行）と保存は押せず理由を出す・明細の欄は直せない', () => {
    store().patchFieldWork(tabId, { returnedAt: Date.now() });
    const { container } = form();
    expect(container.querySelector('[data-field-band="returned"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="field-returned-print-blocked"]')!.textContent).toBe('外場で再計量中のため印刷できません（「戻すを取り消す」で再開）');
    expect(q(container, '[data-tour="btn-execute"]')!.disabled).toBe(true);
    expect(q(container, '.entry-form__save')!.disabled).toBe(true);
    const cells = Array.from(container.querySelectorAll<HTMLInputElement>('tbody input[data-row="0"]'));
    expect(cells.length).toBeGreaterThan(0);
    expect(cells.every((c) => c.disabled)).toBe(true);
  });

  it('戻していなければ止めない（理由の札も出ない・明細を直せる）', () => {
    const { container } = form();
    expect(container.querySelector('[data-testid="field-returned-print-blocked"]')).toBeNull();
    expect(Array.from(container.querySelectorAll<HTMLInputElement>('tbody input[data-row="0"]')).some((c) => !c.disabled)).toBe(true);
  });
});

describe('外場が送り直したら、変えた欄を黄色「外場が変更」で示す（草稿 v1 ⑤・大王 10-18 Q2）', () => {
  const marked = () => {
    const items = store().getTab(tabId)!.items.map((it, i) => (i === 0 ? { ...it, clientItemKey: 'field:r1' } : it));
    store().updateTabFields(tabId, { items });
    store().patchFieldWork(tabId, { resentAt: Date.now(), returnMarks: { 'field:r1': { cells: ['gross'] } } });
  };
  const cellOf = (c: HTMLElement, field: string) => c.querySelector(`input[data-row="0"][data-entry-field="${field}"]`)!.closest('td')!;

  it('🔴 変えた欄（総重量）と正味が黄色・札は総重量に 1 つだけ・品名は印さない', () => {
    marked();
    const { container } = form();
    expect(cellOf(container, 'grossWeight').className).toContain('bg-[#fff6c2]');
    expect(cellOf(container, 'productName').className).not.toContain('bg-[#fff6c2]');
    const tags = container.querySelectorAll('[data-field-return-tag]');
    expect(tags).toHaveLength(1);
    expect(tags[0].textContent).toBe('外場が変更');
    expect(cellOf(container, 'grossWeight').contains(tags[0])).toBe(true);
    expect(container.querySelector('[data-sel-row="0"][data-sel-col="4.5"]')!.className).toContain('bg-[#fff6c2]');
  });

  it('🔴 印刷したら黄色も札も消える', () => {
    marked();
    store().setSlipStatus(tabId, 'PRINTED');
    const { container } = form();
    expect(container.querySelector('[data-field-return-tag]')).toBeNull();
    expect(cellOf(container, 'grossWeight').className).not.toContain('bg-[#fff6c2]');
  });

  it('外場が消した行は「外場で削除」', () => {
    marked();
    store().patchFieldWork(tabId, { returnMarks: { 'field:r1': { row: 'removed' } } });
    const { container } = form();
    expect(container.querySelector('[data-field-return-tag="removed"]')!.textContent).toBe('外場で削除');
  });
});

describe('戻し中に取り消しが届かない —— 実行欄の赤い「署名なしで強制印刷」（D 草稿 v2・大王 10-19）', () => {
  const stuck = (ended = false) => store().patchFieldWork(tabId, { returnedAt: Date.now(), cancelReturnFailed: { at: Date.now(), ended } });

  it('🔴 届かなければ実行欄が赤い釦に替わり、理由も赤（実行釦は隠す・裁定 92 の灰の釦は出さない）', () => {
    stuck();
    const { container } = form();
    const reason = container.querySelector('[data-testid="field-returned-print-blocked"]')!;
    expect(reason.textContent).toBe('外場につながらないため、戻しを取り消せません');
    expect(reason.getAttribute('data-field-stuck')).toBe('unreachable');
    const bar = q(container, '[data-field-force-print="bar"]')!;
    expect(bar.textContent).toContain('署名なしで強制印刷');
    expect(bar.textContent).toContain('F8');
    expect(container.querySelector('.entry-form__execute')!.className).toContain('hidden');
    expect(container.querySelectorAll('[data-field-force-print]').length).toBe(2);   // 帯と実行欄の 2 か所
  });

  it('外場が終わっていれば「外場が終了しているため…」', () => {
    stuck(true);
    const { container } = form();
    expect(container.querySelector('[data-testid="field-returned-print-blocked"]')!.textContent).toBe('外場が終了しているため、戻しを取り消せません');
  });

  it('🔴 F8 は刷らずに赤い釦へ焦点を移す（確認窓も開かない）', () => {
    stuck();
    const { container } = form();
    fireEvent.keyDown(window, { key: 'F8' });
    expect(document.activeElement).toBe(q(container, '[data-field-force-print="bar"]'));
    expect(document.querySelector('[data-field-force-print-confirm]')).toBeNull();
  });

  it('普通の戻し中（まだ届かなくない）は赤い釦を出さず、実行欄も隠さない', () => {
    store().patchFieldWork(tabId, { returnedAt: Date.now() });
    const { container } = form();
    expect(container.querySelector('[data-field-force-print]')).toBeNull();
    expect(container.querySelector('.entry-form__execute')!.className).not.toContain('hidden');
  });
});

