// @vitest-environment jsdom
//
// 大王 2026-11-08 卡答「保留四种弹出选择，但所有画面都能点到」（外场 6 条需求 第 5 条・2.0 派 2.2）：
// 全屏の層（車番・車両詳細・品目・備考）や確認框（削除・端末を外す）が上の帯の言語釦を覆っていた（1200×719 実測で 4 層とも COVERED）。
// どの層も見出しの帯に同じ言語釦を持ち、押すと上の帯と同じ 4 つの選択肢が層の上に出る。選んでも層は閉じず、層の字がその言語に変わる。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';

const mem = new Map<string, string>();
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() },
});
afterEach(() => { cleanup(); mem.clear(); vi.restoreAllMocks(); });

/** 層の中の言語釦で中文を選ぶ。層は閉じない */
function switchToZh(layer: HTMLElement) {
  fireEvent.click(within(layer).getByTestId('field-sheet-lang'));
  const list = screen.getByTestId('field-lang-list');
  fireEvent.click(within(list).getByText('中文'));
  expect(screen.queryByTestId('field-lang-list')).toBeNull();
}

describe('言語は どの層からも 切り替えられる', () => {
  it('🔴 車番の鍵盤：見出しの言語釦 → 中文 → 層は開いたまま「车号」', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" initialSheet="numpad" />);
    const layer = await screen.findByTestId('field-numpad');
    expect(within(layer).getByTestId('field-sheet-lang').textContent).toContain('日本語');
    switchToZh(layer);
    expect(screen.getByTestId('field-numpad').querySelector('.hd b')?.textContent).toBe('车号');
  });

  it('🔴 車両詳細：中文に替えても層は閉じない', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" initialSheet="plate" />);
    const layer = await screen.findByTestId('field-plate-sheet');
    switchToZh(layer);
    expect(screen.getByTestId('field-plate-sheet').querySelector('.hd b')?.textContent).toBe('选择车牌详细');
  });

  it('🔴 品目選び：中文に替えると見出しが「选择品目」', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" initialSheet="product" />);
    const layer = await screen.findByTestId('field-product-sheet');
    switchToZh(layer);
    expect(screen.getByTestId('field-product-sheet').querySelector('.hd b')?.textContent).toBe('1234 ・ 选择品目'); // 頭に車番（裁定 278〔仮番〕）
  });

  it('🔴 備考：中文に替えると見出しが「备注」', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-menu')); // 備考は ⋯ の中（手袋版 ⑦）
    fireEvent.click(screen.getByTestId('field-remark'));
    const layer = screen.getByTestId('field-remark-input').closest('.fm-mask') as HTMLElement;
    switchToZh(layer);
    expect(screen.getByTestId('field-remark-input').closest('.fm-sheet')?.querySelector('.hd b')?.textContent).toBe('✎ 备注');
  });

  it('🔴 削除の確認框：中文に替えると題が中文', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-menu'));
    fireEvent.click(screen.getByTestId('field-discard'));
    switchToZh(screen.getByTestId('field-discard-dialog'));
    expect(screen.getByTestId('field-discard-dialog').querySelector('h3')?.textContent).toMatch(/[删拿]/);
  });

  it('🔴 端末を外す確認框：言語を替えても確認框は閉じない（言語の一覧は確認框の状態を上書きしない・Codex #1480 指摘）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" onLeave={async () => {}} />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-menu'));
    fireEvent.click(screen.getByTestId('field-leave'));
    const dlg = screen.getByTestId('field-leave-dialog');
    fireEvent.click(within(dlg).getByTestId('field-sheet-lang'));
    // 一覧が出ている間も確認框は残る
    expect(screen.getByTestId('field-leave-dialog')).toBeTruthy();
    fireEvent.click(within(screen.getByTestId('field-lang-list')).getByText('中文'));
    expect(screen.queryByTestId('field-lang-list')).toBeNull();
    expect(screen.getByTestId('field-leave-dialog').querySelector('h3')?.textContent).toMatch(/[一-鿿]/);
    expect(screen.getByTestId('field-leave-dialog').querySelector('h3')?.textContent).not.toMatch(/[぀-ヿ]/);
  });

  it('🔴 車番候補：見出しの言語釦 → 中文 → 層は開いたまま中文（A #1480 意見② 変異 L5）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByLabelText('新しい車'));
    const np = within(screen.getByTestId('field-numpad'));
    for (const k of '10') fireEvent.click(np.getByLabelText(k));
    fireEvent.click(np.getByText('決定'));
    const layer = await screen.findByTestId('field-plate-cands');
    switchToZh(layer);
    const hd = screen.getByTestId('field-plate-cands').querySelector('.hd')?.textContent ?? '';
    expect(hd).not.toMatch(/[\u3040-\u30ff]/);
  });

  it('🔴 音の設定：見出しの言語釦 → 中文 → 層は開いたまま', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-menu'));
    fireEvent.click(screen.getByTestId('field-menu-sound'));
    switchToZh(screen.getByTestId('field-sound-settings'));
    expect(within(screen.getByTestId('field-sound-settings')).getByTestId('field-sheet-lang').textContent).toContain('中文');
  });

  it('🔴 層の言語釦は開いているかを読み上げ（aria-expanded）、一覧の外（幕）を押せば一覧だけ閉じて層は残る', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" initialSheet="numpad" />);
    const layer = await screen.findByTestId('field-numpad');
    const btn = within(layer).getByTestId('field-sheet-lang');
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(document.querySelector('.fm-langscrim')!);
    expect(screen.queryByTestId('field-lang-list')).toBeNull();
    expect(screen.getByTestId('field-numpad')).toBeTruthy();
    expect(btn.getAttribute('aria-expanded')).toBe('false');
  });

  it('層が無いときは見出しの釦を出さない（上の帯の釦だけ）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    expect(screen.queryByTestId('field-sheet-lang')).toBeNull();
    expect(screen.getByTestId('field-lang')).toBeTruthy();
  });
});

describe('言語の選択肢はどの層よりも上', () => {
  const css = readFileSync(resolve(__dirname, 'field.css'), 'utf8');
  const z = (sel: string) => {
    const m = css.match(new RegExp(`(?:^|\\})\\s*${sel.replace(/[.]/g, '\\.')}\\{[^}]*z-index:(\\d+)`, 'm'));
    return m ? Number(m[1]) : NaN;
  };
  it('🔴 言語の幕・一覧の z-index は 層（.fm-mask）・確認框（.fm-scrim）・履歴（.fm-hpanel）より大きい', () => {
    const top = Math.max(z('.fm-mask'), z('.fm-scrim'), z('.fm-hpanel'));
    expect(top).toBeGreaterThan(0);
    expect(z('.fm-langscrim')).toBeGreaterThan(top);
    expect(z('.fm-langmenu')).toBeGreaterThan(z('.fm-langscrim'));
  });
});

describe('言語の一覧は画面からはみ出さない（A #1480 意見①：1000×480 の削除確認框で下へ約 10px 出ていた）', () => {
  it('🔴 釦の真下に置くと下にはみ出すときは、一覧の下端が画面の下 12px に収まるまで上げる', async () => {
    const H = 480;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const r = (x: number, y: number, w: number, h: number) => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON: () => ({}) }) as DOMRect;
      const id = this.dataset.testid;
      if (id === 'field-app') return r(0, 0, 1000, H);
      if (id === 'field-lang-list') return r(0, 0, 330, 336);
      if (id === 'field-sheet-lang') return r(800, 150, 160, 48);
      return r(0, 0, 0, 0);
    });
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-menu'));
    fireEvent.click(screen.getByTestId('field-discard'));
    fireEvent.click(within(screen.getByTestId('field-discard-dialog')).getByTestId('field-sheet-lang'));
    const top = parseFloat(screen.getByTestId('field-lang-list').style.top);
    // 釦の真下なら 150+48+6=204 → 204+336=540 > 480。収めると 480-336-12=132
    expect(top).toBe(H - 336 - 12);
  });

  it('はみ出さないときは釦の真下のまま', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const r = (x: number, y: number, w: number, h: number) => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON: () => ({}) }) as DOMRect;
      const id = this.dataset.testid;
      if (id === 'field-app') return r(0, 0, 1200, 719);
      if (id === 'field-lang-list') return r(0, 0, 330, 336);
      if (id === 'field-sheet-lang') return r(800, 150, 160, 48);
      return r(0, 0, 0, 0);
    });
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-menu'));
    fireEvent.click(screen.getByTestId('field-discard'));
    fireEvent.click(within(screen.getByTestId('field-discard-dialog')).getByTestId('field-sheet-lang'));
    expect(parseFloat(screen.getByTestId('field-lang-list').style.top)).toBe(204);
    // 右端は釦の右端に揃える（1200-(800+160)=240）
    expect(parseFloat(screen.getByTestId('field-lang-list').style.right)).toBe(240);
  });

  /** 画面・一覧・釦の寸法を差し替える。dims は後から書き換えられる（回転・拡大縮小の再現） */
  function stubRects(dims: { appH: number; listH: number; btnY: number }) {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const r = (x: number, y: number, w: number, h: number) => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON: () => ({}) }) as DOMRect;
      const id = this.dataset.testid;
      if (id === 'field-app') return r(0, 0, 1000, dims.appH);
      if (id === 'field-lang-list') return r(0, 0, 330, dims.listH);
      if (id === 'field-sheet-lang') return r(800, dims.btnY, 160, 48);
      return r(0, 0, 0, 0);
    });
  }
  async function openListFromDiscardDialog() {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-menu'));
    fireEvent.click(screen.getByTestId('field-discard'));
    fireEvent.click(within(screen.getByTestId('field-discard-dialog')).getByTestId('field-sheet-lang'));
  }
  const listTop = () => parseFloat(screen.getByTestId('field-lang-list').style.top);

  it('🔴 一覧が画面より高いときは上 12px で止める（上へ突き抜けない・A #1482 C3）', async () => {
    // 釦の真下なら 204。下に収めようとすると 300-336-12=-48 → 上端は 12 で止める（下は切れるが、上の日本語から順に押せる）
    stubRects({ appH: 300, listH: 336, btnY: 150 });
    await openListFromDiscardDialog();
    expect(listTop()).toBe(12);
  });

  it('🔴 一覧を開いたまま画面の大きさが変わったら（回転・拡大縮小）置き直す（A #1482 意見 3）', async () => {
    const dims = { appH: 719, listH: 336, btnY: 150 };
    stubRects(dims);
    await openListFromDiscardDialog();
    expect(listTop()).toBe(204);
    // 横へ回して高さが 480 に: 204+336=540 > 480 → 480-336-12=132 へ上げる
    dims.appH = 480;
    fireEvent(window, new Event('resize'));
    expect(listTop()).toBe(132);
    // 縦へ戻して釦も動いた: 上げたままの 132 ではなく、いまの釦の真下（100+48+6=154）へ
    dims.appH = 719; dims.btnY = 100;
    fireEvent(window, new Event('resize'));
    expect(listTop()).toBe(154);
    // 一覧は開いたまま・確認框も残る
    expect(screen.getByTestId('field-discard-dialog')).toBeTruthy();
  });

  it('🔴 回転の合図（orientationchange）だけでも置き直す・閉じた後は聞かない', async () => {
    const dims = { appH: 719, listH: 336, btnY: 150 };
    stubRects(dims);
    await openListFromDiscardDialog();
    dims.appH = 480;
    fireEvent(window, new Event('orientationchange'));
    expect(listTop()).toBe(132);
    // 日本語を選んで閉じる → 以後の回転では何も起きない（一覧は出てこない・落ちない）
    fireEvent.click(within(screen.getByTestId('field-lang-list')).getAllByRole('menuitemradio')[0]);
    expect(screen.queryByTestId('field-lang-list')).toBeNull();
    fireEvent(window, new Event('resize'));
    expect(screen.queryByTestId('field-lang-list')).toBeNull();
  });

  it('上の帯から開いた一覧は回転しても CSS の位置のまま（top を書かない）', async () => {
    stubRects({ appH: 719, listH: 336, btnY: 150 });
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-lang'));
    expect(screen.getByTestId('field-lang-list').style.top).toBe('');
    fireEvent(window, new Event('resize'));
    expect(screen.getByTestId('field-lang-list').style.top).toBe('');
  });

  it('🔴 層の中で開いて閉じた後、上の帯から開いた一覧は回転しても CSS の位置のまま（前の層の釦を覚えていても置き直さない・A #1502 意見 1）', async () => {
    const dims = { appH: 719, listH: 336, btnY: 150 };
    stubRects(dims);
    await openListFromDiscardDialog();
    expect(listTop()).toBe(204);
    // 層の釦をもう一度押して閉じる（確認框は開いたまま＝前の釦は画面に残っている）
    fireEvent.click(within(screen.getByTestId('field-discard-dialog')).getByTestId('field-sheet-lang'));
    expect(screen.queryByTestId('field-lang-list')).toBeNull();
    // 上の帯の言語釦で開き直す → CSS の位置
    fireEvent.click(screen.getByTestId('field-lang'));
    expect(screen.getByTestId('field-lang-list').style.top).toBe('');
    // 回転しても、覚えている層の釦の真下へは移らない
    dims.appH = 480; dims.btnY = 100;
    fireEvent(window, new Event('resize'));
    fireEvent(window, new Event('orientationchange'));
    expect(screen.getByTestId('field-lang-list').style.top).toBe('');
  });

  it('🔴 開いた釦が画面から消えた後に回転しても、一覧は置き直さない（消えた釦の位置を当てにしない・A #1502 意見 2）', async () => {
    const dims = { appH: 719, listH: 336, btnY: 150 };
    stubRects(dims);
    await openListFromDiscardDialog();
    expect(listTop()).toBe(204);
    // 釦が DOM から外れた状態を作る（jsdom の寸法は差し替えなので、外れた釦でも寸法は返ってくる＝番が無ければ 154 へ動く）
    const btn = within(screen.getByTestId('field-discard-dialog')).getByTestId('field-sheet-lang');
    Object.defineProperty(btn, 'isConnected', { configurable: true, get: () => false });
    dims.btnY = 100;
    fireEvent(window, new Event('resize'));
    expect(listTop()).toBe(204);
    // 一覧は開いたまま・落ちない
    expect(screen.getByTestId('field-lang-list')).toBeTruthy();
  });
});
