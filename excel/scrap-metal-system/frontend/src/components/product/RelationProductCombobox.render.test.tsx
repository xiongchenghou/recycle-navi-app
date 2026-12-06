// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { Product } from '../../types';
import RelationProductCombobox from './RelationProductCombobox';

const p = (id: number, name: string, category: string, unitPrice: number): Product =>
  ({ id, name, category, unitPrice, dustRate: 0, priceDirection: 'FLAT' } as Product);
const self = p(1, '銅くず', '銅類', 900);
const products = [self, p(2, 'SUS304', 'ステンレス', 300), p(3, '銅A', '銅類', 1000), p(4, 'アルミ缶', 'アルミ類', 200), p(5, 'ＳＵＳ316', 'ステンレス', 350)];
const LABEL = '関連価格（基準商品に連動）';

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v), removeItem: (k: string) => saved.delete(k) });
  useLayoutStore.setState({ locale: 'ja-JP' });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function mount(value = '') {
  const onChange = vi.fn();
  const whenClosed = vi.fn();
  render(<RelationProductCombobox products={products} self={self} value={value} onChange={onChange} ariaLabel={LABEL} onKeyDownWhenClosed={whenClosed} />);
  return { onChange, whenClosed, input: screen.getByLabelText(LABEL) as HTMLInputElement };
}
const options = () => screen.getAllByRole('option').map(o => o.textContent ?? '');

describe('関連価格の選択欄（打って絞る）', () => {
  it('開くと先頭が「連動しない」、同じ分類が先、各行に単価。自分自身は出ない', () => {
    const { input } = mount();
    fireEvent.focus(input);
    const rows = options();
    expect(rows[0]).toContain('連動しない');
    expect(rows[1]).toContain('銅A'); // 同じ「銅類」が先
    expect(rows[1]).toContain('¥1,000');
    expect(rows.join('|')).not.toContain('銅くず');
    expect(rows).toHaveLength(5); // 連動しない＋自分以外 4 件
  });

  it('打つと絞る（かな・ローマ字・全半角）', () => {
    const { input } = mount();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'sus' } });
    expect(options().slice(1).map(r => r.slice(0, 6)).sort()).toEqual(['SUS304', 'ＳＵＳ316'].map(r => r.slice(0, 6)).sort());
    fireEvent.change(input, { target: { value: 'あるみ' } });
    expect(options()).toHaveLength(2);
    expect(options()[1]).toContain('アルミ缶');
    fireEvent.change(input, { target: { value: 'zzzz' } });
    expect(screen.getByText('一致する商品がありません')).toBeTruthy();
    expect(options()).toHaveLength(1); // 「連動しない」は常に在る
    expect(options()[0]).toContain('連動しない');
  });

  it('↑↓で動かして Enter で選ぶ。Enter は親（編集の保存）へ届かない', () => {
    const { input, onChange, whenClosed } = mount();
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('3'); // 先頭候補＝同じ分類の「銅A」
    expect(whenClosed).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('開いている間の Enter／Esc は外側の鍵盤処理（編集の保存・取消）へ届かない', () => {
    const outer = vi.fn();
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- 外側の鍵盤処理を模す試験用の枠
    render(<div onKeyDown={outer}><RelationProductCombobox products={products} self={self} value="" onChange={vi.fn()} ariaLabel={LABEL} /></div>);
    const input = screen.getByLabelText(LABEL);
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(outer).not.toHaveBeenCalled();
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(outer).not.toHaveBeenCalled();
    // 陽性対照: 閉じていれば届く
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(outer).toHaveBeenCalledTimes(1);
  });

  /* 🔴 A 審 #589 P1（データを失う道）: 以前は開いた直後・入力のたびに強調が「連動しない」へ戻り、
     既に関連のある商品で「sus」と打って Enter すると関係が黙って消え、保存で改価の依存が消えた。 */
  it('🔴 既に関連のある商品を開いて、そのまま Enter しても値は変わらない', () => {
    const { input, onChange } = mount('3');
    fireEvent.focus(input);
    // 強調は「いま選んでいる行」（銅A）
    expect(document.querySelector('[role="option"][aria-selected="true"]')?.textContent).toContain('銅A');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('🔴 既に関連があっても、打って Enter すると「最初の一致」を選ぶ（「連動しない」へ消さない）', () => {
    const { input, onChange } = mount('3');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'sus' } });
    expect(document.querySelector('[role="option"][aria-selected="true"]')?.textContent).toContain('SUS304');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('2');
  });

  it('🔴 一致が無いときの Enter は何もしない（値は変えず、一覧も閉じず、外側へも渡さない）', () => {
    const outer = vi.fn();
    const onChange = vi.fn();
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- 外側の鍵盤処理を模す試験用の枠
    render(<div onKeyDown={outer}><RelationProductCombobox products={products} self={self} value="3" onChange={onChange} ariaLabel={LABEL} /></div>);
    const input = screen.getByLabelText(LABEL);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'zzzz' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();
    expect(outer).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).not.toBeNull();
  });

  it('🔴 変換確定の Enter（Safari は keyCode 229）では選ばない', () => {
    const { input, onChange } = mount('');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'sus' } });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('「連動しない」は明示して選ぶ（↑で先頭へ → Enter／行を押す）と空に戻る。既に空なら何も呼ばない', () => {
    const { input, onChange } = mount('3');
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('');
    cleanup();
    const again = mount('');
    fireEvent.focus(again.input);
    fireEvent.keyDown(again.input, { key: 'Enter' });
    expect(again.onChange).not.toHaveBeenCalled();
  });

  it('閉じたまま（Esc の後）打っても、ラベルの後ろへ足さず打った文字だけで検索する', () => {
    const { input } = mount('3');
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'Escape' });
    const label = input.value; // 銅A（¥1,000）
    fireEvent.change(input, { target: { value: `${label}s` } });
    expect(options().length).toBeGreaterThan(1);
    expect(screen.queryByText('一致する商品がありません')).toBeNull();
    expect(options().slice(1).every(r => r.toLowerCase().includes('s') || r.includes('ＳＵＳ'))).toBe(true);
  });

  it('強調した行の小さな字（分類・単価）は青の濃い字にする（薄い灰では対比度が足りない・A 審 P1-2）', () => {
    const { input } = mount('3');
    fireEvent.focus(input);
    const active = document.querySelector('[role="option"][aria-selected="true"]')!;
    const smalls = [...active.querySelectorAll('span span, span:last-child')].map(el => el.className).join(' ');
    expect(smalls).toContain('text-blue-700');
    expect(smalls).not.toContain('text-content-tertiary');
    expect(smalls).not.toContain('text-content-secondary');
  });

  it('行を押して選べる。選んだ物は次に開いたとき（同じ分類でなくても）前に出る', () => {
    const { input, onChange } = mount();
    fireEvent.focus(input);
    fireEvent.click(screen.getByRole('option', { name: /アルミ缶/ }));
    expect(onChange).toHaveBeenCalledWith('4');
    fireEvent.focus(input);
    const rows = options();
    // 同じ分類（銅A）が先のまま、最近選んだアルミ缶は異分類の中で先頭
    expect(rows[1]).toContain('銅A');
    expect(rows[2]).toContain('アルミ缶');
  });

  it('Esc: 開いている間はこの欄が受けて閉じ、閉じていれば親（編集を取り消す）へ渡す', () => {
    const { input, whenClosed } = mount();
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(whenClosed).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(whenClosed).toHaveBeenCalledTimes(1);
  });

  it('閉じているときの表示は選択中の「名前（¥単価）」。変換中の Enter は選ばない', () => {
    const { input, onChange } = mount('2');
    expect(input.value).toBe('SUS304（¥300）');
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(onChange).not.toHaveBeenCalled();
  });
});
