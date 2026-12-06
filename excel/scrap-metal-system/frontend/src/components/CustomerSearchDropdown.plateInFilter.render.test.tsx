// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import CustomerSearchDropdown from './CustomerSearchDropdown';
import { customerApi } from '../api/customers';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { Customer } from '../types';

/**
 * 🔴 候補の絞り込み欄に車牌を打つ（大王 2026-11-08 問答卡「照推荐全做」・D 稿 Mrdgkf9Pt9vsWNMXwdNwzR）。
 * ① 欄と「車牌で絞る」は 1 つ ② 車牌の語は人を消さず並べるだけ・名前と電話は消す
 * ③ Enter／空白／Tab／欄を離れると本単の車牌詳細へ書く。Enter は一番上の人も選ぶ。✕ はその格だけ（裁定 133）
 */
beforeAll(() => {
  if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
      getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v); },
      removeItem: (k: string) => { values.delete(k); }, clear: () => values.clear() } });
  }
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, onchange: null, addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
  (Element.prototype as { scrollTo?: unknown }).scrollTo = vi.fn();
});
beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 9 });
  vi.spyOn(customerApi, 'listContacts').mockResolvedValue({ data: [] } as never);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

// 合成の客（車号 5555）。森下は档案の車号が違い、5555 の伝票が湘南 330 す
const morishita = { id: 1, name: '合成 森下', phone: '090-2231-6137', plateNo: '1234', region: '', plateRegion: '品川', plateClass: '500', plateKana: 'あ',
  slipPlateNo: '5555', slipPlateRegion: '湘南', slipPlateClass: '330', slipPlateKana: 'す', slipPlateLastUsedAt: '2026-11-01T10:00:00' } as Customer;
const takano = { id: 2, name: '合成 高野', phone: '080-5512-0094', plateNo: '5555', region: '' } as Customer;
const komatsu = { id: 3, name: '合成 小松', nameKana: 'こまつ', phone: '080-1190-6137', plateNo: '5555', region: '' } as Customer;
const nishimura = { id: 4, name: '合成 西村', phone: '090-4402-8813', plateNo: '5555', region: '', plateRegion: '湘南', plateClass: '501', plateKana: 'な' } as Customer;
const all = [takano, komatsu, nishimura, morishita];

type Plate = { plateRegion?: string; plateClass?: string; plateKana?: string };
function Host({ start, onPatch, onSelect }: { start: Plate; onPatch: (p: Plate) => void; onSelect: (c: Customer) => void }) {
  const [plate, setPlate] = useState<Plate>(start);
  return (
    <CustomerSearchDropdown results={all} onSelect={onSelect} visible loading={false} counterTestMode={false} typedPlateNo="5555"
      plateFilter={{ plateNo: '5555', ...plate }}
      onPlateFilterChange={(p) => { onPatch(p); setPlate((prev) => ({ ...prev, ...p })); }} />
  );
}
function show(start: Plate = {}) {
  const onPatch = vi.fn();
  const onSelect = vi.fn();
  render(<Host start={start} onPatch={onPatch} onSelect={onSelect} />);
  const box = screen.getByPlaceholderText(/車牌（例 330/) as HTMLInputElement;
  return { onPatch, onSelect, box };
}
const names = () => Array.from(document.querySelectorAll('[aria-label]')).map((e) => e.getAttribute('aria-label') ?? '')
  .filter((n) => n.startsWith('合成'));
const visible = (n: string) => names().some((x) => x.includes(n));

describe('候補の絞り込み欄に車牌（D 稿 Mrdgkf9）', () => {
  it('① 旧「車牌で絞る」の行は無く、3 格は欄の中', () => {
    show();
    expect(screen.queryByText('車牌で絞る')).toBeNull();
    const header = screen.getByPlaceholderText(/車牌（例 330/).parentElement!;
    expect(header.querySelector('[data-testid="candidate-plate-filter"]')).toBeTruthy();
    expect(screen.getByTestId('candidate-plate-meta')).toBeTruthy();
  });

  it('② 「330」は誰も消さない。5555 で湘南 330 すを切った森下が一番上で「車牌一致」、501 の西村は畳む', () => {
    const { box } = show();
    fireEvent.change(box, { target: { value: '330' } });
    expect(names()[0]).toContain('合成 森下');
    expect(screen.getByTestId('candidate-plate-match')).toBeTruthy();
    expect(visible('合成 高野') && visible('合成 小松')).toBe(true);
    expect(visible('合成 西村')).toBe(false);
    expect(screen.getByTestId('candidate-plate-slot-plateClass').dataset.typed).toBe('true');
    expect(screen.getByTestId('candidate-plate-typed').textContent).toContain('330');
  });

  it('② 名前・電話は従来どおり消す（6137 は電話の下 4 桁・330 こまつ は小松だけ）', () => {
    const { box } = show();
    fireEvent.change(box, { target: { value: '6137' } });
    expect(names().map((n) => n.replace(/を選択$/, '')).sort()).toEqual(['合成 小松', '合成 森下']);
    fireEvent.change(box, { target: { value: '330 こまつ' } });
    expect(visible('合成 小松')).toBe(true);
    expect(visible('合成 高野') || visible('合成 森下')).toBe(false);
  });

  it('③ Enter で車牌を本単へ書き、一番上の人を選ぶ', () => {
    const { box, onPatch, onSelect } = show();
    fireEvent.change(box, { target: { value: '湘南330す' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onPatch).toHaveBeenCalledWith({ plateRegion: '湘南', plateClass: '330', plateKana: 'す' });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].id).toBe(1);
    // 書く → 選ぶ の順（選ぶ側が書いた車牌を読む）
    expect(onPatch.mock.invocationCallOrder[0]).toBeLessThan(onSelect.mock.invocationCallOrder[0]);
  });

  it('③ Tab と空白は書くだけ（選ばない）。名前の語は欄に残る', () => {
    const { box, onPatch, onSelect } = show();
    fireEvent.change(box, { target: { value: 'こまつ 330' } });
    fireEvent.keyDown(box, { key: 'Tab' });
    expect(onPatch).toHaveBeenCalledWith({ plateClass: '330' });
    expect(onSelect).not.toHaveBeenCalled();
    expect(box.value).toBe('こまつ ');
    fireEvent.change(box, { target: { value: 'こまつ す ' } });
    expect(onPatch).toHaveBeenLastCalledWith({ plateKana: 'す' });
    expect(box.value).toBe('こまつ ');
  });

  it('③ 欄を離れると書く。Escape で抜けたときは書かない', () => {
    const first = show();
    fireEvent.change(first.box, { target: { value: '330' } });
    fireEvent.blur(first.box);
    expect(first.onPatch).toHaveBeenCalledWith({ plateClass: '330' });
    cleanup();
    const second = show();
    second.box.focus();
    fireEvent.change(second.box, { target: { value: '330' } });
    fireEvent.keyDown(second.box, { key: 'Escape' });
    fireEvent.blur(second.box);
    expect(second.onPatch).not.toHaveBeenCalled();
  });

  it('③ 3 桁の途中や 4 桁の電話は書かない（613 のまま離れなければ本単は変わらない）', () => {
    const { box, onPatch } = show();
    fireEvent.change(box, { target: { value: '613' } });
    fireEvent.change(box, { target: { value: '6137' } });
    fireEvent.keyDown(box, { key: 'Tab' });
    fireEvent.blur(box);
    expect(onPatch).not.toHaveBeenCalled();
  });

  it('④ 格の ✕ はその格だけ消す（裁定 133）', () => {
    const { onPatch } = show({ plateRegion: '湘南', plateClass: '330', plateKana: 'す' });
    fireEvent.click(screen.getByTestId('candidate-plate-clear-plateClass'));
    expect(onPatch).toHaveBeenCalledWith({ plateClass: '' });
    expect(onPatch).toHaveBeenCalledTimes(1);
  });

  it('⑤ 0 人のとき、消したのは打った文字で車牌ではないと言う', () => {
    const { box } = show();
    fireEvent.change(box, { target: { value: '6138' } });
    expect(screen.getByTestId('candidate-text-filter-empty').textContent).toContain('「6138」で 0 人。車牌の条件では誰も消していません');
  });

  it('本単に車牌詳細があれば、打たなくても最初から並んでいる（D 稿 情景 D）', () => {
    show({ plateRegion: '湘南', plateClass: '330', plateKana: 'す' });
    expect(names()[0]).toContain('合成 森下');
    expect(screen.getByTestId('candidate-plate-filter-count').textContent).toContain('一致 1');
  });

  it('全員の車牌が違っても欄と「違う N 件を表示」は残り、開けば選べる（Codex P2）', () => {
    const onSelect = vi.fn();
    const others = [{ ...nishimura }, { id: 5, name: '合成 大川', phone: '090-1111-2222', plateNo: '5555', region: '', plateRegion: '湘南', plateClass: '500', plateKana: 'あ' } as Customer];
    render(<CustomerSearchDropdown results={others} onSelect={onSelect} visible loading={false} counterTestMode={false} typedPlateNo="5555"
      plateFilter={{ plateNo: '5555' }} onPlateFilterChange={() => {}} />);
    const box = screen.getByPlaceholderText(/車牌（例 330/) as HTMLInputElement;
    fireEvent.change(box, { target: { value: '330' } });
    expect(screen.getByPlaceholderText(/車牌（例 330/)).toBeTruthy();
    fireEvent.click(screen.getByText('車牌が違う 2 件を表示'));
    expect(visible('合成 西村') && visible('合成 大川')).toBe(true);
  });

  it('IME 変換中の Enter・空白では書かない・選ばない（A 意見 2）', () => {
    const { box, onPatch, onSelect } = show();
    fireEvent.change(box, { target: { value: '330' } });
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true });
    fireEvent.compositionStart(box);
    fireEvent.change(box, { target: { value: '330 ' } });
    expect(onPatch).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('IME 変換が終わった後の Enter・空白は効く（変換中の印を戻し忘れると以後ずっと書けない・#1459 A 意見 N7）', () => {
    const { box, onPatch, onSelect } = show();
    fireEvent.compositionStart(box);
    fireEvent.change(box, { target: { value: '湘南' } });
    fireEvent.compositionEnd(box);
    // 変換を終えた後の空白は区切り＝書く
    fireEvent.change(box, { target: { value: '湘南330す ' } });
    expect(onPatch).toHaveBeenCalledWith({ plateRegion: '湘南', plateClass: '330', plateKana: 'す' });
    // 変換を終えた後の Enter は一番上の人を選ぶ
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].id).toBe(1);
  });

  it('写真の釦で選んでも先に車牌を書く（blur が来ない経路・A 意見 3）', () => {
    const onPatch = vi.fn();
    const onSelect = vi.fn();
    const withPhoto = { ...takano, photo: '["data:image/png;base64,AAAA"]' } as Customer;
    render(<CustomerSearchDropdown results={[withPhoto]} onSelect={onSelect} visible loading={false} counterTestMode={false} typedPlateNo="5555"
      plateFilter={{ plateNo: '5555' }} onPlateFilterChange={onPatch} />);
    const box = screen.getByPlaceholderText(/車牌（例 330/) as HTMLInputElement;
    fireEvent.change(box, { target: { value: '330' } });
    fireEvent.mouseDown(screen.getByTestId('candidate-reference-photo'));
    expect(onPatch).toHaveBeenCalledWith({ plateClass: '330' });
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('住所の市名は車牌の地名に読まない（離れても本単を上書きしない・A 意見 1）', () => {
    const onPatch = vi.fn();
    const yokohama = { ...takano, address: '神奈川県横浜市港北区' } as Customer;
    render(<CustomerSearchDropdown results={[yokohama, komatsu]} onSelect={vi.fn()} visible loading={false} counterTestMode={false} typedPlateNo="5555"
      plateFilter={{ plateNo: '5555', plateRegion: '湘南' }} onPlateFilterChange={onPatch} />);
    const box = screen.getByPlaceholderText(/車牌（例 330/) as HTMLInputElement;
    fireEvent.change(box, { target: { value: '横浜' } });
    expect(visible('合成 高野') && !visible('合成 小松')).toBe(true);
    fireEvent.blur(box);
    expect(onPatch).not.toHaveBeenCalled();
  });
});
