// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import SelectMenu from './SelectMenu';
import { pickSelectMenu, selectMenuValues } from './selectMenuTesting';
import { isOutsideGridPane } from '../../utils/productBoard';
import { popLayer, pushLayer, resetLayerStack } from '../../utils/layerStack';

afterEach(() => { cleanup(); resetLayerStack(); vi.restoreAllMocks(); });

const OPTIONS = [
  { value: 'a', label: 'あ' },
  { value: 'b', label: 'い' },
  { value: 'c', label: 'う' },
];

describe('SelectMenu（原生 select の置き換え）', () => {
  it('今の値の名前を出し、押して選ぶと onChange・同じ値は呼ばない', () => {
    const onChange = vi.fn();
    render(<SelectMenu ariaLabel="声" value="b" options={OPTIONS} onChange={onChange} />);
    const btn = screen.getByRole('combobox', { name: '声' });
    expect(btn.textContent).toBe('い');
    expect(selectMenuValues(btn)).toEqual(['a', 'b', 'c']);
    pickSelectMenu(btn, 'b');
    expect(onChange).not.toHaveBeenCalled();
    pickSelectMenu(btn, 'c');
    expect(onChange).toHaveBeenCalledWith('c');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('矢印と Enter で選べ、Escape は閉じるだけ', () => {
    const onChange = vi.fn();
    render(<SelectMenu ariaLabel="声" value="a" options={OPTIONS} onChange={onChange} />);
    const btn = screen.getByRole('combobox', { name: '声' });
    fireEvent.keyDown(btn, { key: 'ArrowDown' });
    const list = screen.getByRole('listbox');
    fireEvent.keyDown(list, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(btn, { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('c');
  });

  it('外を押すと閉じる・disabled は開かない・当たらない値は placeholder', () => {
    const { rerender } = render(<SelectMenu ariaLabel="声" value="zz" placeholder="—" options={OPTIONS} onChange={() => {}} />);
    const btn = screen.getByRole('combobox', { name: '声' });
    expect(btn.textContent).toBe('—');
    fireEvent.click(btn);
    expect(screen.getByRole('listbox')).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('listbox')).toBeNull();
    rerender(<SelectMenu ariaLabel="声" value="a" disabled options={OPTIONS} onChange={() => {}} />);
    fireEvent.click(screen.getByRole('combobox', { name: '声' }));
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});

/** fixed の浮き層の置き方と閉じ方（A 査読 #1292 ①） */
describe('SelectMenu の浮き層', () => {
  const rect = (top: number, bottom: number) =>
    ({ top, bottom, left: 10, right: 110, width: 100, height: bottom - top, x: 10, y: top, toJSON: () => ({}) }) as DOMRect;

  it('外側が滚动したら閉じ、一覧の中の滚动では閉じない', () => {
    render(<SelectMenu ariaLabel="声" value="a" options={OPTIONS} onChange={() => {}} />);
    fireEvent.click(screen.getByRole('combobox', { name: '声' }));
    fireEvent.scroll(screen.getByRole('listbox'));
    expect(screen.getByRole('listbox')).toBeTruthy();
    fireEvent.scroll(window);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('最前面でないときの Escape では閉じない（上に別の層がある）', () => {
    render(<SelectMenu ariaLabel="声" value="a" options={OPTIONS} onChange={() => {}} />);
    fireEvent.click(screen.getByRole('combobox', { name: '声' }));
    pushLayer('test:above');
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    expect(screen.getByRole('listbox')).toBeTruthy();
    popLayer('test:above');
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('下に入り切らなければ上へ開き（bottom で置く）、入り切れば下へ開く（top で置く）', () => {
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(600);
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(rect(560, 596));
    render(<SelectMenu ariaLabel="声" value="a" options={OPTIONS} onChange={() => {}} />);
    const btn = screen.getByRole('combobox', { name: '声' });
    fireEvent.click(btn);
    let style = screen.getByRole('listbox').parentElement!.style;
    expect(style.bottom).toBe(`${600 - 560 + 4}px`);
    expect(style.top).toBe('');
    fireEvent.click(btn);
    spy.mockReturnValue(rect(40, 76));
    fireEvent.click(btn);
    style = screen.getByRole('listbox').parentElement!.style;
    expect(style.top).toBe(`${76 + 4}px`);
    expect(style.bottom).toBe('');
  });

  describe('押せない選択肢', () => {
    const MIXED = [
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B', disabled: true, hint: '準備中' },
      { value: 'c', label: 'C' },
    ];

    it('押しても onChange しない・札が出る・一覧は開いたまま', () => {
      const onChange = vi.fn();
      render(<SelectMenu ariaLabel="声" testId="m" value="a" options={MIXED} onChange={onChange} />);
      fireEvent.click(screen.getByTestId('m'));
      const b = screen.getAllByRole('option')[1];
      expect(b.getAttribute('aria-disabled')).toBe('true');
      expect(b.textContent).toContain('準備中');
      fireEvent.click(b);
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getAllByRole('option')).toHaveLength(3);
    });

    it('矢印は飛ばす・Enter で押せない物を選ばない', () => {
      const onChange = vi.fn();
      render(<SelectMenu ariaLabel="声" testId="m" value="a" options={MIXED} onChange={onChange} />);
      fireEvent.click(screen.getByTestId('m'));
      const list = screen.getByRole('listbox');
      fireEvent.keyDown(list, { key: 'ArrowDown' });
      fireEvent.keyDown(list, { key: 'Enter' });
      expect(onChange).toHaveBeenCalledWith('c');
    });

    it('🔴 高亮が押せない行に居ても Enter で選ばない（値が一覧に無く先頭が押せないとき）', () => {
      const onChange = vi.fn();
      render(<SelectMenu ariaLabel="声" testId="m" value={'x' as string} options={[{ value: 'b', label: 'B', disabled: true }, { value: 'c', label: 'C' }]} onChange={onChange} />);
      fireEvent.click(screen.getByTestId('m'));
      const list = screen.getByRole('listbox');
      fireEvent.keyDown(list, { key: 'Enter' });
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByRole('listbox')).toBeTruthy();
    });

    it('🔴 全部押せないとき矢印を押しても高亮は同じ行のまま（どこも指さない状態にしない）', () => {
      render(<SelectMenu ariaLabel="声" testId="m" value="a" options={[{ value: 'a', label: 'A', disabled: true }, { value: 'b', label: 'B', disabled: true }]} onChange={() => {}} />);
      fireEvent.click(screen.getByTestId('m'));
      const list = screen.getByRole('listbox');
      const before = list.getAttribute('aria-activedescendant');
      fireEvent.keyDown(list, { key: 'ArrowDown' });
      expect(list.getAttribute('aria-activedescendant')).toBe(before);
      expect(before).toMatch(/-opt-0$/);
    });

    it('全部押せなくても矢印で固まらない', () => {
      const onChange = vi.fn();
      render(<SelectMenu ariaLabel="声" testId="m" value="b" options={[MIXED[1]]} onChange={onChange} />);
      fireEvent.click(screen.getByTestId('m'));
      const list = screen.getByRole('listbox');
      fireEvent.keyDown(list, { key: 'ArrowDown' });
      fireEvent.keyDown(list, { key: 'Enter' });
      expect(onChange).not.toHaveBeenCalled();
    });

    it('選ばれている物が押せなければ釦にも札を添える', () => {
      render(<SelectMenu ariaLabel="声" testId="m" value="b" options={MIXED} onChange={() => {}} />);
      expect(screen.getByTestId('m').textContent).toContain('B');
      expect(screen.getByTestId('m').textContent).toContain('準備中');
    });
  });
});

describe('狭い画面', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('🔴 一覧は画面の右端からはみ出さない（幅は「釦の左〜画面の右端 − 余白」まで）', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(375);
    render(<SelectMenu value="a" onChange={() => {}} ariaLabel="声" options={[{ value: 'a', label: 'A' }]} />);
    const btn = screen.getByRole('combobox');
    vi.spyOn(btn, 'getBoundingClientRect').mockReturnValue({ left: 37, right: 283, width: 246, top: 100, bottom: 136, height: 36, x: 37, y: 100, toJSON: () => ({}) } as DOMRect);
    fireEvent.click(btn);
    expect((screen.getByRole('listbox').parentElement as HTMLElement).style.maxWidth).toBe('330px');
  });

  it('🔴 札は名前と別の入れ物で縮まない（長い名前でも「録音準備中」が読める）', () => {
    render(<SelectMenu value="a" onChange={() => {}} ariaLabel="声" options={[{ value: 'a', label: 'とても長い名前', hint: '録音準備中' }]} />);
    const btn = screen.getByRole('combobox');
    const inTrigger = Array.from(btn.querySelectorAll('span')).find((e) => e.textContent === '録音準備中');
    expect(inTrigger?.className).toContain('flex-none');
    fireEvent.click(btn);
    const inRow = Array.from(screen.getByRole('option').querySelectorAll('span')).find((e) => e.textContent === '録音準備中');
    expect(inRow?.className).toContain('flex-none');
    const name = Array.from(screen.getByRole('option').querySelectorAll('span')).find((e) => e.textContent === 'とても長い名前');
    expect(name?.className).toContain('truncate');
  });

  it('🔴 浮き層は z-[9999] の宿主（科目の追加など）より上（body 直下なので宿主の重なりを継がない）', () => {
    render(<SelectMenu ariaLabel="声" value="b" options={OPTIONS} onChange={() => {}} />);
    fireEvent.click(screen.getByRole('combobox', { name: '声' }));
    const float = screen.getByRole('listbox').parentElement as HTMLElement;
    expect(float.parentElement).toBe(document.body);
    const z = Number(/\bz-\[(\d+)\]/.exec(float.className)?.[1]);
    expect(z).toBeGreaterThan(9999);
  });

  it('🔴 浮き層の検索欄や余白を押しても、編集欄の外を押したことにならない（価格表の右栏が閉じない）', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ value: String(i), label: `品${i}` }));
    render(<div data-testid="pane"><SelectMenu ariaLabel="分類" value="1" options={many} onChange={() => {}} /></div>);
    fireEvent.click(screen.getByRole('combobox', { name: '分類' }));
    const pane = screen.getByTestId('pane');
    const input = document.querySelector<HTMLInputElement>('[data-select-float] input')!;
    expect(pane.contains(input)).toBe(false);
    expect(isOutsideGridPane(input, pane)).toBe(false);
    expect(isOutsideGridPane(input.closest('[data-select-float]'), pane)).toBe(false);
    expect(isOutsideGridPane(document.body, pane)).toBe(true);
  });
});

describe('検索欄の読み上げ（combobox：光標の居る欄が今の項目を指す）', () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ value: String(i), label: `品${i}`, ...(i === 3 ? { disabled: true } : {}) }));
  const open = () => {
    render(<SelectMenu ariaLabel="分類" value="1" options={many} onChange={() => {}} />);
    fireEvent.click(screen.getByRole('combobox', { name: '分類' }));
    const input = document.querySelector<HTMLInputElement>('[data-select-float] input')!;
    return { input, list: screen.getByRole('listbox') };
  };
  const activeLabel = (input: HTMLElement) => document.getElementById(input.getAttribute('aria-activedescendant') ?? '')?.textContent;

  it('🔴 検索欄が combobox で一覧と今の項目を指し、光標の無い一覧は指さない', () => {
    const { input, list } = open();
    expect(input.getAttribute('role')).toBe('combobox');
    expect(input.getAttribute('aria-autocomplete')).toBe('list');
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(input.getAttribute('aria-controls')).toBe(list.id);
    expect(document.activeElement).toBe(input);
    expect(activeLabel(input)).toContain('品1');
    expect(list.hasAttribute('aria-activedescendant')).toBe(false);
  });

  it('🔴 矢印と絞り込みに追随し、押せない行は飛ばす', () => {
    const { input } = open();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(activeLabel(input)).toContain('品2');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(activeLabel(input)).toContain('品4');
    fireEvent.change(input, { target: { value: '品11' } });
    expect(activeLabel(input)).toContain('品11');
  });

  it('🔴 当たりが無ければどこも指さない（無い id を指さない）', () => {
    const { input } = open();
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
  });

  it('検索欄の無い短い一覧は、光標の居る一覧が今の項目を指す', () => {
    render(<SelectMenu ariaLabel="声" value="b" options={OPTIONS} onChange={() => {}} />);
    fireEvent.click(screen.getByRole('combobox', { name: '声' }));
    const list = screen.getByRole('listbox');
    expect(document.activeElement).toBe(list);
    expect(document.getElementById(list.getAttribute('aria-activedescendant') ?? '')?.textContent).toContain('い');
  });
});
