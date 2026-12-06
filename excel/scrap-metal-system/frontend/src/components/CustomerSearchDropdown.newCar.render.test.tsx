// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef } from 'react';
import { MemoryRouter } from 'react-router-dom';
import CustomerSearchDropdown from './CustomerSearchDropdown';
import { customerApi } from '../api/customers';
import { idDocumentApi } from '../api/idDocuments';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { Customer, PlateHistoryCar } from '../types';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }) }));
vi.mock('../hooks/usePlateSuggestions', () => ({ usePlateSuggestions: () => ({ regions: [], classes: [], kanas: [], loading: false }) }));

beforeAll(() => {
  if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
      getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); }, clear: () => values.clear() } });
  }
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
});
beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 9 });
  vi.spyOn(customerApi, 'listContacts').mockResolvedValue({ data: [] } as never);
  vi.spyOn(customerApi, 'searchByPlateExact').mockResolvedValue({ data: [] } as never);
  vi.spyOn(idDocumentApi, 'getSideImage').mockRejectedValue(new Error('none'));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

const car = (plateNo: string, over: Partial<PlateHistoryCar> = {}): PlateHistoryCar =>
  ({ plateNo, plateRegion: '', plateClass: '', plateKana: '', lastUsedAt: '2026-11-02', useCount: 2, ...over });
const customer = (over: Partial<Customer> = {}) => ({ id: 1, name: '見本太郎', plateNo: '333', region: '', features: '',
  plateRegion: '品川', plateClass: '300', plateKana: 'あ', ...over }) as Customer;

function Host({ c, typed, onSelect, onContinue, onEditing, sales, onHostKey }: { c: Customer; typed: string; onHostKey?: () => void;
  onSelect: (c: Customer, intent?: unknown) => void; onContinue?: (c: Customer, intent?: unknown) => void; onEditing?: (v: boolean) => void; sales?: boolean }) {
  const anchor = useRef<HTMLInputElement>(null);
  return <MemoryRouter><div role="presentation" onKeyDown={onHostKey}>
    <input ref={anchor} data-testid="search-field" defaultValue={typed} />
    <CustomerSearchDropdown anchorRef={anchor} results={[c]} totalCount={1} hasMore={false} visible enabled loading={false} empty={false} error={false}
      searchLabel={typed} searchKey={1} typedPlateNo={typed} onSelect={onSelect} onSelectAndContinue={onContinue} onClose={vi.fn()} onLoadMore={vi.fn()}
      onRetry={vi.fn()} onEditingChange={onEditing} salesMode={sales} counterTestMode={false} />
  </div></MemoryRouter>;
}
function show(c: Customer, typed = '', extra: { onContinue?: (c: Customer, intent?: unknown) => void; onEditing?: (v: boolean) => void; sales?: boolean; onHostKey?: () => void } = {}) {
  const onSelect = vi.fn();
  render(<Host c={c} typed={typed} onSelect={onSelect} {...extra} />);
  return { onSelect };
}
const open = () => fireEvent.click(screen.getByTestId('candidate-new-car'));
const plateInput = () => screen.getByTestId('candidate-new-car-plate') as HTMLInputElement;
const primary = () => screen.getByTestId('candidate-new-car-primary') as HTMLButtonElement;
const note = () => screen.getByTestId('candidate-new-car-note');
const panel = () => screen.queryByTestId('candidate-new-car-panel');
const foot = () => screen.getByTestId('candidate-new-car-foot');
const secondary = () => screen.getByTestId('candidate-new-car-secondary');
/** 窓の外（暗い背景）を押す */
const outside = () => fireEvent.click(document.querySelector('.bg-black\\/35')!);
/** いま焦点のある欄で Enter を押す */
const enter = () => fireEvent.keyDown(document.activeElement!, { key: 'Enter' });

describe('釦の席（裁定 111: 最後の段の右・3 台ちょうどは「＋」）', () => {
  it('1 台の行: 札と同じ段', () => {
    show(customer());
    const foot = screen.getByTestId('candidate-new-car').parentElement!;
    expect(foot.className).toContain('cand-foot');
    expect(within(foot).getByTestId('candidate-plate-state')).toBeTruthy();
    expect(screen.getByTestId('candidate-new-car').textContent).toBe('＋ 車を追加');
  });
  it('0 号の行にも出す（札は無い）', () => {
    show(customer({ plateNo: '0', plateRegion: '', plateClass: '', plateKana: '' }));
    expect(screen.getByTestId('candidate-new-car').parentElement!.className).toContain('cand-foot');
    expect(screen.queryByTestId('candidate-plate-state')).toBeNull();
  });
  it('2 台の行: 車はそのまま・釦は 3 段目', () => {
    show(customer({ plateHistory: [car('333', { registered: true }), car('444')], plateHistoryTotal: 2 }));
    expect(screen.getAllByTestId('candidate-car')).toHaveLength(2);
    const foot = screen.getByTestId('candidate-new-car').parentElement!;
    expect(foot.className).toContain('cand-foot');
    expect(within(foot).queryByTestId('candidate-car')).toBeNull();
  });
  it('3 台ちょうど: 3 台とも残り、3 台目の横に「＋」だけ（名前は読める）', () => {
    show(customer({ plateHistory: [car('1'), car('2'), car('3')], plateHistoryTotal: 3 }));
    expect(screen.getAllByTestId('candidate-car')).toHaveLength(3);
    const button = screen.getByTestId('candidate-new-car');
    expect(button.textContent).toBe('＋');
    expect(button.getAttribute('aria-label')).toBe('＋ 車を追加');
    expect(button.getAttribute('title')).toBe('＋ 車を追加');
    expect(within(button.parentElement!).getAllByTestId('candidate-car')).toHaveLength(1);
  });
  it('4 台以上: 2 台＋「全部」の横', () => {
    show(customer({ plateHistory: [car('1'), car('2'), car('3'), car('4')], plateHistoryTotal: 4 }));
    expect(screen.getAllByTestId('candidate-car')).toHaveLength(2);
    expect(within(screen.getByTestId('candidate-new-car').parentElement!).getByTestId('candidate-cars-all')).toBeTruthy();
  });
  it('車の記録が無い老客にも出す', () => {
    show(customer({ plateNo: '', plateHistory: [], plateHistoryTotal: 0 }));
    expect(within(screen.getByTestId('candidate-cars-none')).getByTestId('candidate-new-car')).toBeTruthy();
  });
});

describe('開く・閉じる', () => {
  it('押しても客を選ばない。窓の中の車号へ焦点が移り、検索一覧を畳ませない保持が先に立つ', () => {
    const onEditing = vi.fn();
    const { onSelect } = show(customer(), '333', { onEditing });
    expect(fireEvent.mouseDown(screen.getByTestId('candidate-new-car'))).toBe(false);   // 焦点を奪わない
    open();
    expect(onSelect).not.toHaveBeenCalled();
    expect(onEditing).toHaveBeenCalledWith(true);
    expect(document.activeElement).toBe(plateInput());
    expect(screen.getByTestId('candidate-new-car-old').textContent).toContain('・3-33');
  });
  it('Esc は何も選ばず閉じ、焦点は検索欄へ戻る', () => {
    const { onSelect } = show(customer(), '333');
    open();
    fireEvent.keyDown(plateInput(), { key: 'Escape' });
    expect(panel()).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByTestId('search-field'));
  });
  it('取消も同じ', () => {
    show(customer(), '333');
    open();
    fireEvent.click(screen.getByTestId('candidate-new-car-cancel'));
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('search-field'));
  });
  it('打つ前に外を押すと窓だけ閉じ、客は選ばない', () => {
    const { onSelect } = show(customer(), '333');
    open();
    outside();
    expect(panel()).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByTestId('search-field'));
  });
  it('打った後に外を押しても閉じない・客も選ばない・下の帯が閉じ方を言う', () => {
    const { onSelect } = show(customer(), '333');
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    outside();
    expect(panel()).not.toBeNull();
    expect(plateInput().value).toBe('444');
    expect(onSelect).not.toHaveBeenCalled();
    expect(foot().textContent).toContain('取消（Esc）');
    fireEvent.change(plateInput(), { target: { value: '4445' } });
    expect(foot().textContent).not.toContain('取消（Esc）');
  });
  it('打った後でも Esc は閉じる', () => {
    show(customer(), '333');
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    fireEvent.keyDown(plateInput(), { key: 'Escape' });
    expect(panel()).toBeNull();
  });
  it('滾っても窓幅が変わっても閉じない（打つ前でも）', () => {
    show(customer(), '333');
    open();
    fireEvent.scroll(document.body);
    fireEvent(window, new Event('resize'));
    expect(panel()).not.toBeNull();
  });
  it('詳細だけ選んだ後も「打った後」と同じで、外を押しても閉じない', () => {
    show(customer(), '');
    open();
    fireEvent.click(within(screen.getByTestId('candidate-new-car-panel')).getByText('あ', { selector: 'button' }));
    outside();
    expect(panel()).not.toBeNull();
  });
  it('変換中の Esc は変換の取消なので閉じない', () => {
    show(customer(), '333');
    open();
    fireEvent.keyDown(plateInput(), { key: 'Escape', isComposing: true });
    expect(panel()).not.toBeNull();
  });
  it('窓は車牌詳細と同じ大きな窓（細い浮き窓に戻らない）・自分の見出しと × は出さない', () => {
    show(customer(), '333');
    open();
    expect(panel()!.closest('.entry-plate-overlay')).not.toBeNull();
    expect(panel()!.querySelector('.plate-quick-entry__heading')).toBeNull();
    expect(panel()!.querySelector('.plate-quick-entry__close')).toBeNull();
    expect(panel()!.querySelector('.plate-quick-entry__confirm')).toBeNull();
  });
  it('窓の打鍵は外の伝票へ流れない（portal でも React の親へ伝わるので止める）', () => {
    const onHostKey = vi.fn();
    show(customer(), '333', { onHostKey });
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    enter();
    enter();
    expect(onHostKey).not.toHaveBeenCalled();
  });
  it('🔴 裁定 111: 提示の席は無いときも在る', () => {
    show(customer(), '');
    open();
    expect(note().textContent).toBe('');
    expect(note().className).toContain('cand-new-car__note');
    expect(foot()).toBeTruthy();
  });
  it('窓の中を押しても閉じない', () => {
    show(customer(), '333');
    open();
    fireEvent.mouseDown(screen.getByTestId('candidate-new-car-note'));
    expect(panel()).not.toBeNull();
  });
});

describe('登記する', () => {
  it('打つまで主釦は灰色で、理由は下の帯。開いた瞬間には叱らず、押したら赤で言う', () => {
    const { onSelect } = show(customer(), '333');
    open();
    expect(primary().getAttribute('aria-disabled')).toBe('true');
    expect(secondary().getAttribute('aria-disabled')).toBe('true');
    expect(foot().textContent).toBe('車番を入れると押せます');
    expect(note().textContent).toBe('');
    fireEvent.click(primary());
    expect(onSelect).not.toHaveBeenCalled();
    expect(note().textContent).toBe('先に車番を入力してください');
    expect(note().className).toContain('cand-new-car__note--error');
    expect(plateInput().getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(plateInput());
    fireEvent.change(plateInput(), { target: { value: '0' } });
    expect(primary().getAttribute('aria-disabled')).toBe('true');
    fireEvent.change(plateInput(), { target: { value: '444' } });
    expect(primary().getAttribute('aria-disabled')).toBe('false');
    expect(foot().textContent).toBe('地域・分類・かなは空でも進めます');
  });
  it('車番が空の Enter は次へ進まず赤で言う', () => {
    show(customer(), '333');
    open();
    fireEvent.keyDown(plateInput(), { key: 'Enter' });
    expect(document.activeElement).toBe(plateInput());
    expect(note().textContent).toBe('先に車番を入力してください');
  });
  it('詳細が空でも登記でき、新しい車だけが本単へ行く（档案は書かない・元の車を控える）', () => {
    const { onSelect } = show(customer(), '333');
    open();
    fireEvent.change(plateInput(), { target: { value: '４４４' } });
    expect(plateInput().value).toBe('444');
    fireEvent.click(primary());
    expect(onSelect).toHaveBeenCalledTimes(1);
    const [picked, intent] = onSelect.mock.calls[0];
    expect(picked).toMatchObject({ id: 1, plateNo: '444', plateRegion: '', plateClass: '', plateKana: '' });
    expect(intent).toMatchObject({ chosenCar: true, historyCar: true, newCarFrom: { plateNo: '333', plateRegion: '品川' } });
    expect(panel()).toBeNull();
  });
  it('窓で選んだ詳細が本単へ行く', async () => {
    const { onSelect } = show(customer(), '333');
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    fireEvent.click(within(screen.getByTestId('candidate-new-car-panel')).getByText('あ', { selector: 'button' }));
    fireEvent.click(primary());
    expect(onSelect.mock.calls[0][0]).toMatchObject({ plateNo: '444', plateKana: 'あ' });
  });
  it('🔴 かなをローマ字で打ちかけのまま登記しない（前に選んだ字も送らない）。字が決まれば進む', () => {
    const { onSelect } = show(customer(), '333');
    open();
    const box = within(screen.getByTestId('candidate-new-car-panel'));
    fireEvent.change(plateInput(), { target: { value: '444' } });
    fireEvent.click(box.getByText('あ', { selector: 'button' }));
    fireEvent.change(box.getByLabelText('かな'), { target: { value: 'k' } });
    fireEvent.click(primary());
    expect(onSelect).not.toHaveBeenCalled();
    expect(panel()).toBeTruthy();
    expect(foot().textContent).toBe('車牌詳細の入力内容を確認してください');
    fireEvent.change(box.getByLabelText('かな'), { target: { value: 'ka' } });
    fireEvent.click(primary());
    expect(onSelect.mock.calls[0][0]).toMatchObject({ plateNo: '444', plateKana: 'か' });
  });
  it('Enter は 車番→地域→分類→かな→登記（詳細が要らなければ 4 回）', () => {
    const { onSelect } = show(customer(), '333');
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    enter();
    expect(document.activeElement).toBe(screen.getByLabelText('地域'));
    expect(onSelect).not.toHaveBeenCalled();
    enter();
    expect(document.activeElement).toBe(screen.getByLabelText('分類番号'));
    enter();
    expect(document.activeElement).toBe(screen.getByLabelText('かな'));
    expect(onSelect).not.toHaveBeenCalled();
    enter();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0]).toMatchObject({ plateNo: '444', plateRegion: '', plateClass: '', plateKana: '' });
  });
  it('Tab は 車番→地域→分類→かな→主釦（札の列を通らない）', () => {
    show(customer(), '333');
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    fireEvent.keyDown(plateInput(), { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByLabelText('地域'));
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByLabelText('分類番号'));
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByLabelText('かな'));
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(document.activeElement).toBe(primary());
  });
  it('札を押すと次の欄へ、かなの次は主釦へ', () => {
    show(customer(), '333');
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    fireEvent.click(within(panel()!).getByText('あ', { selector: 'button' }));
    expect(document.activeElement).toBe(primary());
  });
  it('打ちかけの地域があると、主釦を押しても黙って捨てず登記しない', () => {
    const { onSelect } = show(customer(), '333');
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    fireEvent.change(screen.getByLabelText('地域'), { target: { value: 'zz' } });
    fireEvent.click(primary());
    expect(onSelect).not.toHaveBeenCalled();
    expect(panel()).not.toBeNull();
    expect(foot().textContent).not.toBe('');
  });
  it('車号は頭の 0 を落として本単へ行く（0444 と 444 は同じ車）', () => {
    const { onSelect } = show(customer(), '333');
    open();
    fireEvent.change(plateInput(), { target: { value: '0444' } });
    fireEvent.click(primary());
    expect(onSelect.mock.calls[0][0]).toMatchObject({ plateNo: '444' });
  });
  it('窓の釦の上の Enter は釦の押下に任せ、Enter だけでは登記しない', () => {
    const { onSelect } = show(customer(), '333');
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    fireEvent.keyDown(screen.getByTestId('candidate-new-car-secondary'), { key: 'Enter' });
    expect(onSelect).not.toHaveBeenCalled();
  });
  it('地域に打ちかけの字がある Enter では登記しない（探している途中）', () => {
    const { onSelect } = show(customer(), '333');
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    const region = screen.getByLabelText('地域');
    fireEvent.change(region, { target: { value: 'zz' } });
    fireEvent.keyDown(region, { key: 'Enter' });
    expect(onSelect).not.toHaveBeenCalled();
    expect(panel()).not.toBeNull();
  });
  it('変換中の Enter では登記しない', () => {
    const { onSelect } = show(customer(), '333');
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    fireEvent.keyDown(plateInput(), { key: 'Enter', isComposing: true });
    expect(onSelect).not.toHaveBeenCalled();
  });
  it('車号欄に打ってあった別の番号を持ち込み、それを知らせる', () => {
    const { onSelect } = show(customer(), '444');
    open();
    expect(plateInput().value).toBe('444');
    expect(note().getAttribute('data-note')).toBe('prefilled');
    expect(note().textContent).toContain('・4-44');
    // 持ち込みは「打った」に数えない: 外を押せば閉じる
    outside();
    expect(panel()).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
  });
  it('打った番号がこの客の車なら登記せずその車として選ぶ・副釦は押せない', () => {
    const { onSelect } = show(customer({ plateHistory: [car('333', { registered: true, plateRegion: '品川' }), car('444', { plateRegion: '足立' })], plateHistoryTotal: 2 }), '333');
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    expect(note().getAttribute('data-note')).toBe('ownOther');
    expect(note().textContent).toBe('この方の登録済みの車です。登録はいりません');
    expect(secondary().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(secondary());
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(primary());
    const [picked, intent] = onSelect.mock.calls[0];
    expect(picked).toMatchObject({ plateNo: '444', plateRegion: '足立' });
    expect(intent).toEqual({ chosenCar: true, historyCar: true });
  });
  it('档案の車を打ったら档案の車として選ぶ（印は履歴の車にならない）', () => {
    const { onSelect } = show(customer(), '');
    open();
    fireEvent.change(plateInput(), { target: { value: '333' } });
    expect(note().getAttribute('data-note')).toBe('same');
    fireEvent.click(primary());
    expect(onSelect.mock.calls[0][1]).toEqual({ chosenCar: true, historyCar: false });
    expect(onSelect.mock.calls[0][0]).toMatchObject({ plateNo: '333', plateRegion: '品川' });
  });
});

describe('主釦は行の状態に従う', () => {
  const ready = customer({ phone: '090-0000-0000', counterEvidence: { hasFrontImage: true, hasBackImage: true, reusableFrontLive: true, reusableFrontTest: true, phonePresent: true } as Customer['counterEvidence'] });
  const scan = customer({ phone: '090-0000-0000', counterEvidence: { hasFrontImage: false, hasBackImage: false, reusableFrontLive: false, reusableFrontTest: false, phonePresent: true } as Customer['counterEvidence'] });
  it('読み取りが要る客: 「登録して読み取りへ」で受付へ進む', () => {
    const onContinue = vi.fn();
    const { onSelect } = show(scan, '333', { onContinue });
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    expect(primary().textContent).toBe('登録して読み取りへ');
    expect(note().getAttribute('data-note')).toBe('scan');
    fireEvent.click(primary());
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
    expect(onContinue.mock.calls[0][1]).toMatchObject({ chosenCar: true, historyCar: true });
  });
  it('打った番号が来たことのある車でも、主釦は受付へ進む（持ち込みの印は付けない）', () => {
    const onContinue = vi.fn();
    const { onSelect } = show({ ...scan, plateHistory: [car('333', { registered: true }), car('444')], plateHistoryTotal: 2 }, '333', { onContinue });
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    fireEvent.click(primary());
    expect(onSelect).not.toHaveBeenCalled();
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(onContinue.mock.calls[0][0]).toMatchObject({ plateNo: '444' });
    expect(onContinue.mock.calls[0][1]).toMatchObject({ chosenCar: true, historyCar: true });
    expect(onContinue.mock.calls[0][1]).not.toHaveProperty('newCarFrom');
  });
  it('副釦は受付へ進まず選ぶだけ', () => {
    const onContinue = vi.fn();
    const { onSelect } = show(scan, '333', { onContinue });
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    fireEvent.click(screen.getByTestId('candidate-new-car-secondary'));
    expect(onContinue).not.toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
  it('端末が無い（受付へ進めない）客は「登録して選択」', () => {
    show(scan, '333');
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    expect(primary().textContent).toBe('登録して選択');
  });
  it('販売伝票は「登録して選択」で提示は販売', () => {
    show(scan, '333', { onContinue: vi.fn(), sales: true });
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    expect(primary().textContent).toBe('登録して選択');
    expect(note().getAttribute('data-note')).toBe('sale');
  });
  it('販売伝票は主釦でも受付へ進まず、選ぶだけ', () => {
    const onContinue = vi.fn();
    const { onSelect } = show(scan, '333', { onContinue, sales: true });
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    fireEvent.click(primary());
    expect(onContinue).not.toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
  it('法人は「登録して選択」で提示は来店者カード', () => {
    show(customer({ corporate: true }), '333', { onContinue: vi.fn() });
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    expect(primary().textContent).toBe('登録して選択');
    expect(note().getAttribute('data-note')).toBe('corp');
  });
});

describe('他の客が開いた車号', () => {
  it('知らせるが止めない。自分の行は数えない', async () => {
    vi.useFakeTimers();
    vi.mocked(customerApi.searchByPlateExact).mockResolvedValue({ data: [customer(), customer({ id: 2, name: '別人商店', slipPlateLastUsedAt: '2026-10-28T10:00:00' })] } as never);
    const { onSelect } = show(customer(), '333');
    open();
    fireEvent.change(plateInput(), { target: { value: '555' } });
    expect(customerApi.searchByPlateExact).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(customerApi.searchByPlateExact).toHaveBeenCalledWith('555', expect.anything(), true);
    expect(note().getAttribute('data-note')).toBe('other');
    expect(note().textContent).toContain('別人商店');
    expect(note().textContent).toContain('10/28');
    expect(primary().getAttribute('aria-disabled')).toBe('false');
    fireEvent.click(primary());
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
  it('打ち替えたら前の番号の知らせは残らない', async () => {
    vi.useFakeTimers();
    vi.mocked(customerApi.searchByPlateExact).mockResolvedValue({ data: [customer({ id: 2, name: '別人商店' })] } as never);
    show(customer(), '333');
    open();
    fireEvent.change(plateInput(), { target: { value: '555' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(note().getAttribute('data-note')).toBe('other');
    fireEvent.change(plateInput(), { target: { value: '5556' } });
    expect(note().getAttribute('data-note')).toBe('');
  });
  it('この客の知っている車なら他の客を調べない', async () => {
    vi.useFakeTimers();
    show(customer(), '');
    open();
    fireEvent.change(plateInput(), { target: { value: '333' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(customerApi.searchByPlateExact).not.toHaveBeenCalled();
    expect(note().getAttribute('data-note')).toBe('same');
  });
  it('打ち替えたら調べ中の前の番号を中止する', async () => {
    vi.useFakeTimers();
    show(customer(), '333');
    open();
    fireEvent.change(plateInput(), { target: { value: '555' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    const signal = vi.mocked(customerApi.searchByPlateExact).mock.calls[0][1] as AbortSignal;
    expect(signal.aborted).toBe(false);
    fireEvent.change(plateInput(), { target: { value: '5556' } });
    expect(signal.aborted).toBe(true);
  });
  it('調べに失敗しても登記できる', async () => {
    vi.useFakeTimers();
    vi.mocked(customerApi.searchByPlateExact).mockRejectedValue(new Error('down'));
    const { onSelect } = show(customer(), '333');
    open();
    fireEvent.change(plateInput(), { target: { value: '555' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    fireEvent.click(primary());
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

describe('行内編集の途中で車を選ぶ・登記する', () => {
  const editAndType = (text: string) => {
    fireEvent.mouseDown(screen.getByTitle('顧客情報を編集（名前・車号・特徴・写真）'));
    fireEvent.change(screen.getByDisplayValue('白い軽'), { target: { value: text } });
  };
  it('登記の前に編集中の特徴を保存する（打った文字を黙って捨てない）', async () => {
    const update = vi.spyOn(customerApi, 'update').mockResolvedValue({ data: {} } as never);
    const { onSelect } = show(customer({ features: '白い軽' }), '333');
    editAndType('白い軽・右に傷');
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    fireEvent.click(primary());
    await act(async () => { await Promise.resolve(); });
    expect(update).toHaveBeenCalledWith(1, { features: '白い軽・右に傷' });
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
  it('窓で自分の車を選んだときも保存する', async () => {
    const update = vi.spyOn(customerApi, 'update').mockResolvedValue({ data: {} } as never);
    const { onSelect } = show(customer({ features: '白い軽', plateHistory: [car('333', { registered: true }), car('444')], plateHistoryTotal: 2 }), '333');
    editAndType('白い軽・右に傷');
    open();
    fireEvent.change(plateInput(), { target: { value: '444' } });
    fireEvent.click(primary());
    await act(async () => { await Promise.resolve(); });
    expect(update).toHaveBeenCalledWith(1, { features: '白い軽・右に傷' });
    expect(onSelect.mock.calls[0][0]).toMatchObject({ plateNo: '444' });
  });
  it('行の車の札を直接押したときも保存する', async () => {
    const update = vi.spyOn(customerApi, 'update').mockResolvedValue({ data: {} } as never);
    const { onSelect } = show(customer({ features: '白い軽', plateHistory: [car('333', { registered: true }), car('444')], plateHistoryTotal: 2 }), '333');
    editAndType('白い軽・右に傷');
    const chip = screen.getAllByTestId('candidate-car').find(b => b.getAttribute('aria-label')?.includes('4-44'))!;
    fireEvent.click(chip);
    await act(async () => { await Promise.resolve(); });
    expect(update).toHaveBeenCalledWith(1, { features: '白い軽・右に傷' });
    expect(onSelect.mock.calls[0][0]).toMatchObject({ plateNo: '444' });
  });
});
