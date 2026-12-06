// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PlateQuickEntry from './PlateQuickEntry';
import type { PlateQuickEntryProps } from './PlateQuickEntry';
import { useLayoutStore } from '../stores/useLayoutStore';
import { customerApi } from '../api/customers';
import { __clearPlateSuggestionCache } from '../hooks/usePlateSuggestions';
import { __clearPlateComboCache } from '../hooks/usePlateCombos';

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  useLayoutStore.setState({ locale: 'ja-JP' });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function setup(options: Partial<PlateQuickEntryProps> = {}) {
  const onConfirm = options.onConfirm ?? vi.fn().mockResolvedValue(true);
  const onClose = options.onClose ?? vi.fn();
  const onRegionChange = options.onRegionChange ?? vi.fn();
  const onClassChange = options.onClassChange ?? vi.fn();
  const onKanaChange = options.onKanaChange ?? vi.fn();
  function Harness() {
    const [region, setRegion] = useState(options.region ?? '');
    const [plateClass, setPlateClass] = useState(options.plateClass ?? '');
    const [kana, setKana] = useState(options.kana ?? '');
    return <PlateQuickEntry {...options} region={region} plateClass={plateClass} kana={kana}
      onRegionChange={value => { onRegionChange(value); setRegion(value); }}
      onClassChange={value => { onClassChange(value); setPlateClass(value); }}
      onKanaChange={value => { onKanaChange(value); setKana(value); }}
      onClearAll={() => { options.onClearAll?.(); setRegion(''); setPlateClass(''); setKana(''); }}
      onConfirm={onConfirm} onClose={onClose} />;
  }
  const view = render(<Harness />);
  return { ...view, onConfirm, onClose, onRegionChange, onClassChange, onKanaChange };
}

const field = (name: string) => screen.getByRole('textbox', { name }) as HTMLInputElement;

describe('single-page plate completion', () => {
  it('shows the three choice areas together and previews the full plate', () => {
    setup({ region: '相模', plateClass: '300', kana: 'さ', plateNo: '1234', customerLabel: '確認先の顧客' });
    expect(screen.getAllByRole('textbox')).toHaveLength(3);
    // 見本は実物の車牌の形（B①）: 全体は一文で読み上げ、下段の番号は「12-34」
    expect(screen.getByRole('group', { name: '車牌の見本 相模 300 さ 1234' })).toBeTruthy();
    expect(screen.getByText('12-34')).toBeTruthy();
    expect(screen.getByText('保存先：確認先の顧客')).toBeTruthy();
    expect(screen.getByRole('button', { name: '相模' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '300' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'さ' })).toBeTruthy();
  });

  it('does not open the soft keyboard automatically and keeps embedded choices on one page', async () => {
    render(<input aria-label="顧客名" autoFocus />);
    const customerName = field('顧客名');
    setup({ embedded: true });
    await act(async () => { await new Promise(requestAnimationFrame); });
    expect(document.activeElement).toBe(customerName);
    expect(screen.getByRole('button', { name: '相模' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '300' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'さ' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '閉じる' })).toBeNull();
    expect(screen.queryByRole('button', { name: '完了' })).toBeNull();
  });

  it('「よく使う」は真のデータが先（BOARD #45）・重複なし・マウスで選んでも次へ跳ばない', async () => {
    __clearPlateSuggestionCache();
    const spy = vi.spyOn(customerApi, 'getPlateSuggestions').mockResolvedValue(
      { data: { classes: ['480'], regions: ['盛岡', '相模'] } } as never);
    const view = setup({ region: '', plateClass: '300', kana: 'さ', customerId: 7 });
    await waitFor(() => expect(screen.getByRole('button', { name: '盛岡' })).toBeTruthy());
    expect(spy).toHaveBeenCalledWith(7);
    const regionChips = [...document.querySelectorAll('.plate-quick-entry__frequent-regions button')].map(b => b.textContent);
    expect(regionChips.slice(0, 2)).toEqual(['盛岡', '相模']);
    expect(screen.getByRole('button', { name: '480' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: '相模' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '相模' }));
    expect(view.onRegionChange).toHaveBeenCalledWith('相模');
    expect(field('地域').value).toBe('相模');
    expect(document.activeElement).not.toBe(field('分類番号'));
    expect(view.onConfirm).not.toHaveBeenCalled();
  });

  it('選んである札をもう一度押すと外せる（地域・分類・かな）', () => {
    const view = setup({ region: '品川', plateClass: '300', kana: 'あ' });
    fireEvent.click(screen.getByRole('button', { name: '品川' }));
    expect(view.onRegionChange).toHaveBeenLastCalledWith('');
    fireEvent.click(screen.getByRole('button', { name: '300' }));
    expect(view.onClassChange).toHaveBeenLastCalledWith('');
    fireEvent.click(screen.getByRole('button', { name: 'あ' }));
    expect(view.onKanaChange).toHaveBeenLastCalledWith('');
  });
  it('🔴 開単の車牌詳細は「よく使う」を分類 18・地域 20 まで出す（大王 2026-10-11「预留数不够」）', async () => {
    __clearPlateSuggestionCache();
    const classes = Array.from({ length: 25 }, (_, i) => String(100 + i));
    const regions = ['湘南', '相模', '横浜', '川崎', '多摩', '品川', '八王子', '千葉', '成田', '川口', '沼津', '名古屋',
      '足立', '富士山', '和泉', '高知', '春日部', '大宮', '江東', '滋賀', '札幌'];
    vi.spyOn(customerApi, 'getPlateSuggestions').mockResolvedValue({ data: { classes, regions } } as never);
    setup({ customerId: 8 });
    await waitFor(() => expect(screen.getByRole('button', { name: '117' })).toBeTruthy());
    const classChips = [...document.querySelectorAll('.plate-quick-entry__common-classes button')].map(b => b.textContent);
    const regionChips = [...document.querySelectorAll('.plate-quick-entry__frequent-regions button')].map(b => b.textContent);
    expect(classChips).toEqual(classes.slice(0, 18));
    expect(regionChips).toEqual(regions.slice(0, 20));
  });

  it('🔴 「よく使う」の控えは 5 分で訊き直す（開単の頁は一日中開いている・今日使い始めた値を上げる）', async () => {
    __clearPlateSuggestionCache();
    const spy = vi.spyOn(customerApi, 'getPlateSuggestions').mockResolvedValue({ data: { classes: ['580'], regions: [] } } as never);
    spy.mockClear();   // 前の試験が同じ spy に残した呼び出しを数えない
    const t0 = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(t0);
    setup({ customerId: 9 });
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    cleanup();
    now.mockReturnValue(t0 + 4 * 60 * 1000);   // 4 分後に開き直す → 控えを使う
    setup({ customerId: 9 });
    await waitFor(() => expect(screen.getByRole('button', { name: '580' })).toBeTruthy());
    expect(spy).toHaveBeenCalledTimes(1);
    cleanup();
    now.mockReturnValue(t0 + 5 * 60 * 1000 + 1);   // 5 分を過ぎて開き直す → 訊き直す
    setup({ customerId: 9 });
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    now.mockRestore();
  });

  it('🔴 5 分を過ぎても古い並びを先に出し、訊き直しが失敗しても古い並びを残す（穴埋めへ落ちない・iPad で客ごとに跳ねない）', async () => {
    __clearPlateSuggestionCache();
    const spy = vi.spyOn(customerApi, 'getPlateSuggestions');
    spy.mockClear();
    spy.mockResolvedValueOnce({ data: { classes: ['580'], regions: ['盛岡'] } } as never);
    const t0 = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(t0);
    setup({ customerId: 11 });
    await waitFor(() => expect(screen.getByRole('button', { name: '580' })).toBeTruthy());
    cleanup();
    // 5 分過ぎ・訊き直しは失敗する → 開いた瞬間から 580 が在り、失敗後も消えない
    now.mockReturnValue(t0 + 5 * 60 * 1000 + 1);
    spy.mockRejectedValueOnce(new Error('network'));
    setup({ customerId: 11 });
    expect(screen.getByRole('button', { name: '580' })).toBeTruthy();
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole('button', { name: '580' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '盛岡' })).toBeTruthy();
    now.mockRestore();
  });

  it('supports region search and consecutive keyboard entry', async () => {
    const view = setup();
    fireEvent.change(field('地域'), { target: { value: '盛' } });
    expect(screen.getByRole('button', { name: '盛岡' })).toBeTruthy();
    fireEvent.keyDown(field('地域'), { key: 'Enter' });
    expect(field('地域').value).toBe('盛岡');
    expect(document.activeElement).toBe(field('分類番号'));
    fireEvent.change(field('分類番号'), { target: { value: '３Ｃ７' } });
    fireEvent.keyDown(field('分類番号'), { key: 'Enter' });
    expect(field('分類番号').value).toBe('3C7');
    expect(document.activeElement).toBe(field('かな'));
    fireEvent.change(field('かな'), { target: { value: 'さ' } });
    fireEvent.keyDown(field('かな'), { key: 'Enter' });
    await waitFor(() => expect(view.onClose).toHaveBeenCalledOnce());
    expect(view.onConfirm).toHaveBeenCalledOnce();
  });

  it('keeps eight shortcuts while allowing arbitrary valid class numbers from the keypad', () => {
    setup();
    for (const digit of ['1', '0', '1']) fireEvent.click(screen.getByRole('button', { name: digit }));
    expect(field('分類番号').value).toBe('101');
    const keypad = document.querySelector<HTMLElement>('.plate-quick-entry__numpad')!;
    fireEvent.click(within(keypad).getByRole('button', { name: '1文字削除' }));
    expect(field('分類番号').value).toBe('10');
    fireEvent.click(within(keypad).getByRole('button', { name: 'クリア' }));
    fireEvent.click(screen.getByRole('button', { name: '3' }));
    fireEvent.click(screen.getByRole('button', { name: 'A' }));
    expect(field('分類番号').value).toBe('3A');
  });

  it('3 桁入っている分類番号に 4 桁目を足そうとしても、値は正しいままなので赤くならず完了も塞がない', async () => {
    // 大王 2026-09-16: 300 を選んで 300 と出ているのに「最多输入 3 位」と赤く出た。
    // 落とした打鍵の説明を「値が間違っている」と同じ見た目・同じ門で扱っていた
    const onValidityChange = vi.fn();
    const view = setup({ region: '相模', plateClass: '300', kana: 'さ', onValidityChange });
    const keypad = document.querySelector<HTMLElement>('.plate-quick-entry__numpad')!;
    const zero = within(keypad).getByRole('button', { name: '0' });
    expect(zero.hasAttribute('disabled')).toBe(true);   // 3 桁埋まったら数字鍵は押せない（英字と同じ）
    fireEvent.click(zero);
    expect(field('分類番号').value).toBe('300');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(field('分類番号').getAttribute('aria-invalid')).toBe('false');
    expect(onValidityChange).toHaveBeenLastCalledWith(true);
    // 実キーボードから 4 桁目が来ても（maxLength を越える貼り付け等）値は 3 桁で止まり、赤くならない
    fireEvent.change(field('分類番号'), { target: { value: '3000' } });
    expect(field('分類番号').value).toBe('300');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '完了' }));
    await waitFor(() => expect(view.onConfirm).toHaveBeenCalledOnce());
  });

  it('saves legal fields, keeps an invalid field open, and explains the remaining correction', async () => {
    const onValidityChange = vi.fn();
    const view = setup({ onValidityChange });
    fireEvent.change(field('地域'), { target: { value: '未確定地域' } });
    fireEvent.click(screen.getByRole('button', { name: '300' }));
    fireEvent.click(screen.getByRole('button', { name: 'さ' }));
    fireEvent.click(screen.getByRole('button', { name: '完了' }));
    await waitFor(() => expect(view.onConfirm).toHaveBeenCalledOnce());
    expect(view.onRegionChange).not.toHaveBeenCalledWith('未確定地域');
    expect(view.onClassChange).toHaveBeenCalledWith('300');
    expect(view.onKanaChange).toHaveBeenCalledWith('さ');
    expect(view.onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toContain('入力できた項目は保存しました');
    expect(onValidityChange).toHaveBeenLastCalledWith(false);
  });

  it('does not confirm while the kana IME is composing', async () => {
    const view = setup({ region: '相模', plateClass: '300' });
    fireEvent.compositionStart(field('かな'));
    fireEvent.change(field('かな'), { target: { value: 'さ' } });
    fireEvent.keyDown(field('かな'), { key: 'Enter', isComposing: true, keyCode: 229 });
    expect(view.onConfirm).not.toHaveBeenCalled();
    fireEvent.compositionEnd(field('かな'), { data: 'さ' });
    fireEvent.keyDown(field('かな'), { key: 'Enter' });
    await waitFor(() => expect(view.onClose).toHaveBeenCalledOnce());
  });

  it('asks before overwriting an existing nonempty detail', async () => {
    const view = setup({ region: '相模', plateClass: '300', kana: 'さ', initialRegion: '横浜', initialPlateClass: '300', initialKana: 'さ' });
    fireEvent.click(screen.getByRole('button', { name: '完了' }));
    const dialog = screen.getByRole('alertdialog', { name: '登録済みの車牌情報を変更します' });
    expect(dialog.textContent).toContain('横浜');
    expect(dialog.textContent).toContain('相模');
    expect(view.onConfirm).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'この内容で保存' }));
    await waitFor(() => expect(view.onClose).toHaveBeenCalledOnce());
    expect(view.onConfirm).toHaveBeenCalledOnce();
  });

  it('allows one known detail and saves from the close control', async () => {
    const view = setup({ region: '相模' });
    fireEvent.click(screen.getByRole('button', { name: '閉じる' }));
    await waitFor(() => expect(view.onClose).toHaveBeenCalledOnce());
    expect(view.onConfirm).toHaveBeenCalledOnce();
    expect(view.onClassChange).not.toHaveBeenCalled();
    expect(view.onKanaChange).not.toHaveBeenCalled();
  });

  it.each(['false', 'rejection'])('preserves edits after %s and allows retry', async outcome => {
    const onConfirm = vi.fn();
    if (outcome === 'false') onConfirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    else onConfirm.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(true);
    const view = setup({ region: '相模', plateClass: '300', kana: 'さ', onConfirm });
    fireEvent.click(screen.getByRole('button', { name: '完了' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('車牌情報の保存に失敗'));
    expect(view.onClose).not.toHaveBeenCalled();
    expect(field('地域').value).toBe('相模');
    fireEvent.click(screen.getByRole('button', { name: '完了' }));
    await waitFor(() => expect(view.onClose).toHaveBeenCalledOnce());
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });

  it('delegates clear to the parent, including invalid local drafts', () => {
    const onClearAll = vi.fn();
    const onValidityChange = vi.fn();
    const view = setup({ embedded: true, onClearAll, onValidityChange });
    fireEvent.change(field('地域'), { target: { value: '未確定' } });
    fireEvent.change(field('かな'), { target: { value: 'お' } });
    expect(onValidityChange).toHaveBeenLastCalledWith(false);
    fireEvent.click(view.container.querySelector('.plate-quick-entry__clear')!);
    expect(onClearAll).toHaveBeenCalledOnce();
    expect(field('地域').value).toBe('');
    expect(field('かな').value).toBe('');
    expect(onValidityChange).toHaveBeenLastCalledWith(true);
  });

  it('disables every field and action when the caller is locked', () => {
    const view = setup({ disabled: true });
    expect(screen.getAllByRole('textbox').every(input => input.matches(':disabled'))).toBe(true);
    expect(screen.getAllByRole('button').every(button => button.matches(':disabled'))).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '完了' }));
    expect(view.onConfirm).not.toHaveBeenCalled();
  });
});

describe('ローマ字・カタカナで探す（大王 2026-09-26「输入 r 就能出这一行，re 就能确定是れ」）', () => {
  it('かな欄に「r」→ ら行だけ残して他は淡く、誤りとは言わない', () => {
    setup();
    fireEvent.change(field('かな'), { target: { value: 'r' } });
    const hits = document.querySelectorAll('.is-romaji-hit');
    expect([...hits].map(b => b.textContent)).toEqual(['ら', 'り', 'る', 'れ', 'ろ']);
    expect(document.querySelectorAll('.is-romaji-dim').length).toBeGreaterThan(30);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('「re」→ れ に決まる', () => {
    const { onKanaChange } = setup();
    fireEvent.change(field('かな'), { target: { value: 're' } });
    expect(onKanaChange).toHaveBeenLastCalledWith('れ');
    expect(field('かな').value).toBe('れ');
  });

  it('カタカナで打っても ひらがな として入る', () => {
    const { onKanaChange } = setup();
    fireEvent.change(field('かな'), { target: { value: 'レ' } });
    expect(onKanaChange).toHaveBeenLastCalledWith('れ');
  });

  it('地域欄に「yoko」→ 横浜だけが残る', () => {
    setup();
    fireEvent.change(field('地域'), { target: { value: 'yoko' } });
    expect(screen.getByRole('button', { name: '横浜' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '相模' })).toBeNull();
  });
});

describe('開単の車牌詳細 B「一键整套」（大王 2026-11-19）', () => {
  beforeEach(() => {
    __clearPlateSuggestionCache();
    __clearPlateComboCache();
    vi.spyOn(customerApi, 'getPlateSuggestions').mockResolvedValue({ data: { classes: ['100', '300', '130'], regions: ['相模', '横浜'] } } as never);
    vi.spyOn(customerApi, 'getPlateRegionClasses').mockResolvedValue({ data: ['130', '400'] } as never);
  });
  afterEach(() => { vi.restoreAllMocks(); });
  const status = (n: number) => document.querySelectorAll('.plate-quick-entry__status')[n] as HTMLElement;

  it('各欄の札: 最初の空き欄が「入力中」、選ぶと ✓ 値、次の空き欄へ移る', async () => {
    vi.spyOn(customerApi, 'getPlateCombos').mockResolvedValue({ data: [] } as never);
    setup({ plateNo: '1234', history: { camera: null } });
    expect([0, 1, 2].map(i => status(i).dataset.status)).toEqual(['current', 'empty', 'empty']);
    expect(status(0).textContent).toBe('入力中');
    fireEvent.click(await screen.findByRole('button', { name: '相模' }));
    expect(status(0).textContent).toBe('✓ 相模');
    expect([1, 2].map(i => status(i).dataset.status)).toEqual(['current', 'empty']);
    // 入力中の欄だけ青い輪（box-shadow・枠の太さは変えない）
    expect(document.querySelectorAll('.plate-quick-entry__panel.is-current')).toHaveLength(1);
  });

  it('車牌の見本の枠を押すと、その欄へ焦点が移る', () => {
    vi.spyOn(customerApi, 'getPlateCombos').mockResolvedValue({ data: [] } as never);
    setup({ plateNo: '1234', history: { camera: null } });
    fireEvent.click(screen.getByRole('button', { name: 'かな：未入力（押すとこの欄へ）' }));
    expect(document.activeElement).toBe(field('かな'));
  });

  it('かなは五十音の席を詰めない: さ行は「さ・空き・す・せ・そ」、や行は「や・空き・ゆ・空き・よ」', () => {
    setup();
    const rows = [...document.querySelectorAll('.plate-quick-entry__kana-row')];
    const cells = (label: string) => [...rows.find(r => r.querySelector('span')?.textContent === label)!.children].slice(1)
      .map(el => (el.tagName === 'BUTTON' ? el.textContent : '_'));
    expect(cells('さ行')).toEqual(['さ', '_', 'す', 'せ', 'そ']);
    expect(cells('や行')).toEqual(['や', '_', 'ゆ', '_', 'よ']);
    expect(rows).toHaveLength(10);
  });

  it('以前の登録を押すと 3 つまとめて入り、焦点は「完了」へ・カメラの組が先頭', async () => {
    vi.spyOn(customerApi, 'getPlateCombos').mockResolvedValue({ data: [
      { region: '相模', plateClass: '100', kana: 'さ', uses: 3, lastUsed: `${new Date().getFullYear()}-11-02` },
      { region: '多摩', plateClass: '300', kana: 'ね', uses: 0, lastUsed: null },
    ] } as never);
    const { onRegionChange, onClassChange, onKanaChange } = setup({ plateNo: '1234',
      history: { camera: { region: '横浜', plateClass: '500', kana: 'は', seenAt: '2026-11-19T11:42:00+09:00' } } });
    const comboName = { name: /相模 100 さ|多摩 300 ね|横浜 500 は/ };
    await waitFor(() => expect(screen.getAllByRole('button', comboName)).toHaveLength(3));
    const combos = screen.getAllByRole('button', comboName);
    expect(combos.map(b => b.querySelector('span')?.textContent)).toEqual(['横浜 500 は', '相模 100 さ', '多摩 300 ね']);
    expect(combos[0].textContent).toContain('カメラ 11:42');
    expect(combos[1].textContent).toContain('3 回・最近 11/02');
    expect(combos[2].textContent).toContain('顧客の登録');
    fireEvent.click(combos[1]);
    expect(onRegionChange).toHaveBeenLastCalledWith('相模');
    expect(onClassChange).toHaveBeenLastCalledWith('100');
    expect(onKanaChange).toHaveBeenLastCalledWith('さ');
    await waitFor(() => expect(document.activeElement?.className).toContain('plate-quick-entry__confirm'));
    expect(combos[1].getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('status').textContent).toBe('3 つまとめて入れました。合っていれば「完了」');
  });

  it('以前の登録の札は Tab で焦点が来ただけでは入れない（押したときだけ・預填は書き込みではない）', async () => {
    vi.spyOn(customerApi, 'getPlateCombos').mockResolvedValue({ data: [
      { region: '相模', plateClass: '100', kana: 'さ', uses: 3, lastUsed: null },
    ] } as never);
    const { onRegionChange, onClassChange, onKanaChange } = setup({ plateNo: '1234', history: { camera: null } });
    const chip = await screen.findByRole('button', { name: /相模 100 さ/ });
    act(() => { chip.focus(); });
    fireEvent.focus(chip);
    fireEvent.keyUp(chip, { key: 'Tab' });
    expect(document.activeElement).toBe(chip);
    expect(onRegionChange).not.toHaveBeenCalledWith('相模');
    expect(onClassChange).not.toHaveBeenCalledWith('100');
    expect(onKanaChange).not.toHaveBeenCalledWith('さ');
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(chip);
    expect(onRegionChange).toHaveBeenLastCalledWith('相模');
  });

  it('今は断るかな（へ）を含む昔の組は札を出さない——押して地域・分類だけ入る混ざった組を作らない（#1763）', async () => {
    vi.spyOn(customerApi, 'getPlateCombos').mockResolvedValue({ data: [
      { region: '相模', plateClass: '100', kana: 'へ', uses: 9, lastUsed: null },
      { region: '多摩', plateClass: '300', kana: 'ね', uses: 2, lastUsed: null },
    ] } as never);
    const { onRegionChange, onKanaChange } = setup({ plateNo: '1234',
      history: { camera: { region: '横浜', plateClass: '500', kana: 'へ', seenAt: null } } });
    const comboName = { name: /相模 100 へ|多摩 300 ね|横浜 500 へ/ };
    await waitFor(() => expect(screen.getAllByRole('button', comboName)).toHaveLength(1));
    const [only] = screen.getAllByRole('button', comboName);
    expect(only.querySelector('span')?.textContent).toBe('多摩 300 ね');
    fireEvent.click(only);
    expect(onRegionChange).toHaveBeenLastCalledWith('多摩');
    expect(onKanaChange).toHaveBeenLastCalledWith('ね');
  });

  it('以前の登録の行は 読み込み中／失敗／記録なし／車番なし でも同じ席に灰字で残る（111）', async () => {
    let reject: (e: unknown) => void = () => {};
    vi.spyOn(customerApi, 'getPlateCombos').mockReturnValueOnce(new Promise((_, r) => { reject = r; }) as never);
    const first = setup({ plateNo: '77', history: { camera: null } });
    const row = () => document.querySelector('.plate-quick-entry__history') as HTMLElement;
    expect(row().dataset.historyState).toBe('loading');
    expect(row().textContent).toContain('以前の登録を読み込み中…');
    await act(async () => { reject(new Error('down')); });
    expect(row().dataset.historyState).toBe('failed');
    expect(row().textContent).toContain('以前の登録を読めませんでした');
    first.unmount();

    vi.spyOn(customerApi, 'getPlateCombos').mockResolvedValue({ data: [] } as never);
    const second = setup({ plateNo: '88', history: { camera: null } });
    await waitFor(() => expect(row().dataset.historyState).toBe('ready'));
    expect(row().textContent).toContain('この車番の登録はまだありません');
    second.unmount();

    setup({ plateNo: '', history: { camera: null } });
    expect(row().dataset.historyState).toBe('idle');
    expect(row().textContent).toContain('車番を入れると、以前の登録がここに出ます');
  });

  it('地域を選ぶと、その地域でよく使う分類番号に点だけ付く（並びは変えない）', async () => {
    vi.spyOn(customerApi, 'getPlateCombos').mockResolvedValue({ data: [] } as never);
    setup({ region: '相模', plateNo: '1234', history: { camera: null } });
    await waitFor(() => expect(screen.getByRole('button', { name: '130' }).className).toContain('has-region-dot'));
    const order = [...document.querySelectorAll('.plate-quick-entry__common-classes button')].map(b => b.textContent);
    // 客の「よく使う」の順のまま（点の付いた 130・400 を前へ寄せない）
    expect(order.slice(0, 3)).toEqual(['100', '300', '130']);
    const dotted = [...document.querySelectorAll('.plate-quick-entry__common-classes button.has-region-dot')].map(b => b.textContent);
    expect(dotted).toEqual(order.filter(c => c === '130' || c === '400'));
    expect(screen.getByRole('button', { name: '100' }).className).not.toContain('has-region-dot');
    expect(screen.getByText('相模でよく使う')).toBeTruthy();
  });

  it('history を渡さない窓（車を足す・車牌を直す）は以前の登録を読みに行かない', () => {
    const spy = vi.spyOn(customerApi, 'getPlateCombos');
    setup({ plateNo: '1234' });
    expect(document.querySelector('.plate-quick-entry__history')).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });
});
