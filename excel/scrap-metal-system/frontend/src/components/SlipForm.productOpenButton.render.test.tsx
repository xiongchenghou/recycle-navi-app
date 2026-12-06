// @vitest-environment jsdom
// 品名の「一覧を開く」釦（大王 2026-10-06 方案 A）: 20px の折れ線 chevron・40×40 の角丸釦・開いている間は 180° 回る。
// 🔴 Tab では止めない（総司令 2026-10-06: 品名→総重量の Tab 経路を増やさない）。開くのはクリック・タップ・F2。
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import css from '../styles/index.css?raw';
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
let tabId: string;
beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  useLayoutStore.setState({ locale: 'zh-CN' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  store().closeAllTabs();
  tabId = store().activeTabId;
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const buttons = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLButtonElement>('button[data-testid="slip-open-product-selector"]'));

describe('品名の一覧釦', () => {
  it('行ごとに 1 つ・Tab の停点にしない（tabindex=-1）・名前と開閉状態を持つ', () => {
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    const list = buttons(container);
    expect(list).toHaveLength(3);
    for (const b of list) {
      expect(b.getAttribute('tabindex')).toBe('-1');
      expect(b.getAttribute('type')).toBe('button');
      expect(b.getAttribute('aria-label')).toBeTruthy();
      expect(b.getAttribute('aria-expanded')).toBe('false');
      expect(b.className).toContain('entry-product-open');
    }
  });
  it('20px の折れ線 chevron（塗りつぶしの小三角ではない）', () => {
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    const svg = buttons(container)[0].querySelector('svg')!;
    expect(svg.getAttribute('viewBox')).toBe('0 0 20 20');
    expect(svg.getAttribute('fill')).toBe('none');
    expect(svg.getAttribute('stroke')).toBe('currentColor');
    expect(svg.querySelector('path')!.getAttribute('d')).toBe('M5 7.5l5 5 5-5');
  });
  it('押すとその行の一覧が開き、その行だけ aria-expanded が true になる', () => {
    // 先頭の行に品名が入ると次の行が使える（空の続きの行は従来どおり無効）
    store().updateTabItem(tabId, 0, { productName: '合成鉄' });
    const { container, rerender } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(buttons(container).map(b => b.disabled)).toEqual([false, false, true]);
    fireEvent.click(buttons(container)[1]);
    expect(store().getTab(tabId)!.showProductSelector).toBe(1);
    rerender(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(buttons(container).map(b => b.getAttribute('aria-expanded'))).toEqual(['false', 'true', 'false']);
  });
});

describe('キーボードの原路径は変えない', () => {
  it('F2 で一覧が開く（釦を Tab で経由しなくてよい）', () => {
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    const name = container.querySelector<HTMLInputElement>('input[data-row="0"][data-col="0"]')!;
    act(() => name.focus());
    fireEvent.keyDown(name, { key: 'F2' });
    expect(store().getTab(tabId)!.showProductSelector).toBe(0);
  });
});

describe('釦の見た目（index.css）', () => {
  const rule = (selector: string) => {
    const at = css.indexOf(selector);
    expect(at, selector).toBeGreaterThan(-1);
    return css.slice(at, css.indexOf('}', at));
  };
  it('40×40・角丸・縦中央・20px の絵', () => {
    const base = rule('.entry-product-open {');
    expect(base).toMatch(/width:\s*40px/);
    expect(base).toMatch(/height:\s*40px/);
    expect(base).toMatch(/align-self:\s*center/);
    expect(base).toMatch(/border-radius:\s*10px/);
    expect(rule('.entry-product-open svg {')).toMatch(/width:\s*20px[\s\S]*height:\s*20px/);
  });
  it('悬停・開いている間の色と 180° 回転（180ms）', () => {
    expect(rule('.entry-product-open:hover:not(:disabled)')).toMatch(/#eff6ff[\s\S]*#0071e3/);
    expect(rule('.entry-product-open[aria-expanded="true"] {')).toMatch(/#dbeafe[\s\S]*#0066cc/);
    expect(rule('.entry-product-open[aria-expanded="true"] svg')).toMatch(/rotate\(180deg\)/);
    expect(rule('.entry-product-open svg {')).toMatch(/transition:\s*transform\s*\.18s/);
  });
  it('キーボード焦点の輪・深色・「動きを減らす」で回さない', () => {
    expect(rule('.entry-product-open:focus-visible')).toMatch(/outline:\s*2px solid #0071e3/);
    expect(css).toMatch(/\.dark \.entry-product-open\[aria-expanded="true"\]/);
    expect(css).toMatch(/\.dark \.entry-product-open:hover/);
    const reduced = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce) {\n  .entry-product-open'));
    expect(reduced).toMatch(/\.entry-product-open svg \{ transition: none; \}/);
  });
  it('矮い画面（高さ 900px 未満）は 32px に縮める。27 寸（1920×945）の 40px は変えない（一屏契約）', () => {
    const at = css.indexOf('@media (max-height: 899px)');
    expect(at).toBeGreaterThan(-1);
    const block = css.slice(at, css.indexOf('\n}\n', at));
    expect(block).toMatch(/\.entry-product-open \{[^}]*width:\s*32px[^}]*height:\s*32px/);
    // 基本の大きさは 40px のまま（矮い画面の規則は上書きだけ）
    expect(css.slice(css.indexOf('.entry-product-open {'), css.indexOf('}', css.indexOf('.entry-product-open {')))).toMatch(/width:\s*40px[\s\S]*height:\s*40px/);
  });
});

