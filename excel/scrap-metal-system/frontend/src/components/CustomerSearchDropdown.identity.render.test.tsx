// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState, type ComponentProps } from 'react';
import CustomerSearchDropdown from './CustomerSearchDropdown';
import { customerApi } from '../api/customers';
import { toast } from 'sonner';
import { useLayoutStore } from '../stores/useLayoutStore';
import { translate } from '../i18n';
import type { Customer } from '../types';

/**
 * 伝票録入画面の候補行から顧客の「名前・ふりがな・車号」を就地で直す（大王裁定 2026-09-16 Q1〜Q3）。
 *
 * 鉛筆パネルはもともと特徴・車牌詳細・写真を直接主档へ書いていた。足りなかったのは
 * 名前と 4 桁車号の 2 つだけ。ここでは:
 *  - 名前と車号は別々の PUT（車号の PUT に name を載せると後端が改名と見なして読みを作り直す）
 *  - 打鍵ごとには保存しない（車号を 1 桁ずつ保存すると毎回別人の号に当たる）
 *  - Escape は 1 回目で草稿を捨て、2 回目で閉じる
 *  - 撞号（409 CUSTOMER_IDENTITY_CONFLICT）は面板の中で出口を出す（模態にしない・草稿を捨てない）
 *  - 名前で選んだ候補の登録車号が打った車号と違えば、行の中で三択を出す（S6）
 */
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));
vi.mock('../api/customers', () => ({ customerApi: {
  update: vi.fn().mockResolvedValue({ data: {} }), updatePhoto: vi.fn().mockResolvedValue({ data: {} }),
  delete: vi.fn().mockResolvedValue({ data: {} }), getById: vi.fn().mockResolvedValue({ data: {} }),
} }));

const customer: Customer = {
  id: 17, name: '佐藤', nameKana: 'さとう', plateNo: '1234', region: '', plateRegion: '相模',
  plateClass: '430', plateKana: 'あ', features: '白いトラック',
} as Customer;
let anchorRect: DOMRect;
let clipRect: DOMRect;
function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) };
}
function Fixture(extra: Partial<ComponentProps<typeof CustomerSearchDropdown>>) {
  const anchor = useRef<HTMLInputElement>(null);
  return <section data-testid="clip" style={{ overflowX: 'hidden', overflowY: 'hidden' }}>
    <input data-testid="anchor" ref={anchor} />
    <CustomerSearchDropdown anchorRef={anchor} results={[customer]} visible loading={false}
      onSelect={vi.fn()} {...extra} />
  </section>;
}
function DismissFixture({ onClose, ...extra }: ComponentProps<typeof Fixture>) {
  const [visible, setVisible] = useState(true);
  return <><h2>品目明細</h2><Fixture {...extra} visible={visible} onClose={() => {
    setVisible(false);
    onClose?.();
  }} /></>;
}
const ja = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate('ja-JP', key, vars);
function openEditor() {
  fireEvent.mouseDown(screen.getByTitle(ja('ui.customerSearch.editFeaturesTitle')));
}
function nameField() { return screen.getByPlaceholderText(ja('ui.customerSearch.edit.namePlaceholder')) as HTMLInputElement; }
function kanaField() { return screen.getByPlaceholderText(ja('ui.customerSearch.edit.kanaPlaceholder')) as HTMLInputElement; }
function plateField() { return screen.getByLabelText(ja('ui.customerSearch.edit.plateNoLabel')) as HTMLInputElement; }
function updateCalls() { return vi.mocked(customerApi.update).mock.calls; }

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.mocked(customerApi.update).mockResolvedValue({ data: {} } as never);
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
  anchorRect = rect(820, 120, 400, 40);
  clipRect = rect(0, 100, 1280, 80);
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? false : window.innerWidth < 768,
    media: query, addEventListener() {}, removeEventListener() {},
  }));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.dataset.testid === 'anchor') return anchorRect;
    if (this.dataset.testid === 'clip') return clipRect;
    if (this.dataset.customerDropdownLayer) return rect(
      parseFloat(this.style.left) || 0, parseFloat(this.style.top) || 0,
      parseFloat(this.style.width) || 720, Math.min(800, parseFloat(this.style.maxHeight) || 360),
    );
    if (this.classList.contains('customer-dropdown-scroll')) return rect(552, 164, 720, 180);
    return rect(0, 0, 0, 0);
  });
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('customer-dropdown-scroll') || this.dataset.customerDropdownLayer ? 800 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('customer-dropdown-scroll') ? 180 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(240);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  HTMLElement.prototype.scrollTo = vi.fn();
  useLayoutStore.setState({ locale: 'ja-JP' });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('鉛筆パネルで名前・ふりがな・車号を直す', () => {
  it('shows name, kana and plate number prefilled from the master row', () => {
    render(<Fixture />);
    openEditor();
    expect(nameField().value).toBe('佐藤');
    expect(kanaField().value).toBe('さとう');
    expect(plateField().value).toBe('1234');
  });

  it('renames with one PUT that carries only the name when the kana was not touched, then closes and writes back', async () => {
    const onCustomerUpdated = vi.fn();
    const onClose = vi.fn();
    vi.mocked(customerApi.update).mockResolvedValue({ data: { id: 17, name: '佐藤商店', nameKana: 'さとうしょうてん' } } as never);
    render(<DismissFixture onClose={onClose} onCustomerUpdated={onCustomerUpdated} />);
    openEditor();
    fireEvent.change(nameField(), { target: { value: '佐藤商店' } });
    await act(async () => { fireEvent.keyDown(nameField(), { key: 'Enter' }); });

    const identityCalls = updateCalls().filter(([, body]) => 'name' in (body as object));
    expect(identityCalls).toEqual([[17, { name: '佐藤商店' }]]);
    expect(onCustomerUpdated).toHaveBeenCalledWith(expect.objectContaining({ id: 17, name: '佐藤商店', nameKana: 'さとうしょうてん' }));
    // 鉛筆パネルは閉じるが、候補一覧そのものは残る（焦点は入力欄へ戻り、列表は新しい値で見える）
    expect(screen.queryByPlaceholderText(ja('ui.customerSearch.edit.namePlaceholder'))).toBeNull();
    expect(document.body.querySelector('[data-customer-dropdown-layer]')).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('sends an explicitly typed kana together with the name', async () => {
    render(<DismissFixture />);
    openEditor();
    fireEvent.change(nameField(), { target: { value: '佐藤商店' } });
    fireEvent.change(kanaField(), { target: { value: 'さとうしょうてん' } });
    await act(async () => { fireEvent.keyDown(nameField(), { key: 'Enter' }); });
    expect(updateCalls()).toContainEqual([17, { name: '佐藤商店', nameKana: 'さとうしょうてん' }]);
  });

  it('changes the plate number with a PUT that never carries the name', async () => {
    const onCustomerUpdated = vi.fn();
    render(<DismissFixture onCustomerUpdated={onCustomerUpdated} />);
    openEditor();
    fireEvent.change(plateField(), { target: { value: '５６７８' } });   // 全角も受ける
    await act(async () => { fireEvent.keyDown(plateField(), { key: 'Enter' }); });

    const plateCalls = updateCalls().filter(([, body]) => 'plateNo' in (body as object));
    expect(plateCalls).toEqual([[17, { plateNo: '5678' }]]);
    expect(plateCalls[0][1]).not.toHaveProperty('name');
    expect(onCustomerUpdated).toHaveBeenCalledWith(expect.objectContaining({ id: 17, plateNo: '5678' }), { plateNoBefore: '1234' });
  });

  it('adds no request when nothing in the identity changed (closing still sends exactly the two legacy saves)', async () => {
    render(<DismissFixture />);
    openEditor();
    await act(async () => { fireEvent.keyDown(nameField(), { key: 'Enter' }); });
    expect(customerApi.update).toHaveBeenCalledTimes(2);          // features + 車牌詳細（既存の挙動）
    expect(updateCalls().some(([, body]) => 'name' in (body as object) || 'plateNo' in (body as object))).toBe(false);
  });

  it('refuses an empty plate number inside the panel instead of clearing the master', async () => {
    render(<DismissFixture />);
    openEditor();
    fireEvent.change(plateField(), { target: { value: '' } });
    await act(async () => { fireEvent.keyDown(plateField(), { key: 'Enter' }); });
    expect(screen.getByText(ja('ui.customerSearch.edit.plateNoRequired'))).toBeTruthy();
    // 誤りは案内の一行と同じ場所・同じ高さ（下へ箱を差し込まない）
    expect(screen.getByTestId('cs-identity-line').textContent).toContain(ja('ui.customerSearch.edit.plateNoRequired'));
    expect(screen.getByTestId('cs-identity-line').className).toContain('h-[30px]');
    expect(updateCalls().some(([, body]) => 'plateNo' in (body as object))).toBe(false);
    expect(document.body.querySelector('[data-customer-dropdown-layer]')).not.toBeNull();   // 開いたまま
  });

  it('Escape first reverts a dirty draft, the second Escape closes', async () => {
    const onClose = vi.fn();
    render(<DismissFixture onClose={onClose} />);
    openEditor();
    fireEvent.change(nameField(), { target: { value: '佐藤商店' } });
    fireEvent.keyDown(nameField(), { key: 'Escape' });
    expect(nameField().value).toBe('佐藤');
    expect(onClose).not.toHaveBeenCalled();
    expect(updateCalls().some(([, body]) => 'name' in (body as object))).toBe(false);
    await act(async () => { fireEvent.keyDown(nameField(), { key: 'Escape' }); });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('does not submit while an IME composition is in progress', () => {
    render(<DismissFixture />);
    openEditor();
    fireEvent.change(nameField(), { target: { value: '佐藤商店' } });
    fireEvent.keyDown(nameField(), { key: 'Enter', isComposing: true });
    fireEvent.keyDown(nameField(), { key: 'Enter', keyCode: 229 });
    expect(updateCalls().some(([, body]) => 'name' in (body as object))).toBe(false);
    expect(nameField().value).toBe('佐藤商店');
  });

  it('keeps the panel and the draft when the save fails, and shows the conflict exit on 409', async () => {
    const onClose = vi.fn();
    const onSelect = vi.fn();
    vi.mocked(customerApi.update).mockImplementation((_id, body) => {
      if ('plateNo' in (body as object)) {
        return Promise.reject({ response: { status: 409, data: {
          code: 'CUSTOMER_IDENTITY_CONFLICT',
          message: '登録済みのお客様「佐藤（車号 5678）」と同じ名前・車号になります。',
          conflict: { id: 99, name: '佐藤', plateNo: '5678', merged: false },
        } } });
      }
      return Promise.resolve({ data: {} } as never);
    });
    vi.mocked(customerApi.getById).mockResolvedValue({ data: { id: 99, name: '佐藤', plateNo: '5678' } } as never);
    render(<DismissFixture onClose={onClose} onSelect={onSelect} />);
    openEditor();
    fireEvent.change(plateField(), { target: { value: '5678' } });
    await act(async () => { fireEvent.keyDown(plateField(), { key: 'Enter' }); });

    expect(onClose).not.toHaveBeenCalled();
    expect(plateField().value).toBe('5678');                                       // 草稿は残る
    // 🔴 最高指示 111: 案内の一行が同じ場所で赤く替わる（箱を差し込まない）。詳細と出口は「詳しく」の浮かぶ小窓
    const line = screen.getByTestId('cs-identity-line');
    expect(line.getAttribute('role')).toBe('alert');
    expect(line.className).toContain('h-[30px]');
    expect(plateField().getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByTestId('cs-identity-detail')).toBeNull();
    fireEvent.mouseDown(screen.getByTestId('cs-identity-detail-toggle'));
    expect(screen.getByTestId('cs-identity-detail').getAttribute('data-no-jump')).toBe('float');
    expect(screen.getByText(/「佐藤（車号 5678）」と同じ名前・車号/)).toBeTruthy();
    expect(screen.getByText(ja('ui.customerSearch.edit.conflictExisting', { name: '佐藤', plateNo: '5678', id: 99 }))).toBeTruthy();
    // 「統合」は浮窗の中でも同じ出口: 顧客管理を新しいタブで開く（A 査読 #1059）
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    fireEvent.mouseDown(screen.getByRole('button', { name: ja('ui.customerSearch.edit.conflictMerge') }));
    expect(openSpy).toHaveBeenCalledWith('/customers', '_blank', 'noopener');
    openSpy.mockRestore();

    // 「この客を選ぶ」= 相手を選んだことにする
    await act(async () => { fireEvent.mouseDown(screen.getByRole('button', { name: ja('ui.customerSearch.edit.conflictSelect') })); });
    expect(customerApi.getById).toHaveBeenCalledWith(99);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 99, plateNo: '5678' }));
  });

  it('「詳しく」はキーボードでも開ける: Enter は保存へ流れず、押下（detail 0 の click）で小窓が開く（#1059 Codex P2）', async () => {
    vi.mocked(customerApi.update).mockRejectedValue({ response: { status: 409, data: {
      code: 'CUSTOMER_IDENTITY_CONFLICT', message: '登録済みのお客様と同じ名前・車号になります。',
      conflict: { id: 99, name: '佐藤', plateNo: '5678', merged: false },
    } } });
    render(<DismissFixture />);
    openEditor();
    fireEvent.change(plateField(), { target: { value: '5678' } });
    await act(async () => { fireEvent.keyDown(plateField(), { key: 'Enter' }); });
    const saves = vi.mocked(customerApi.update).mock.calls.length;
    const toggle = screen.getByTestId('cs-identity-detail-toggle');
    toggle.focus();
    await act(async () => { fireEvent.keyDown(toggle, { key: 'Enter' }); });
    expect(vi.mocked(customerApi.update).mock.calls.length).toBe(saves);             // Enter で保存し直さない
    fireEvent.click(toggle, { detail: 0 });                                          // ブラウザが Enter/Space で起こす click
    expect(screen.getByTestId('cs-identity-detail')).toBeTruthy();
    // マウスは mousedown で開閉し、続く click（detail 1）では二度目に開閉しない（A 査読 #1059）
    fireEvent.mouseDown(toggle);
    expect(screen.queryByTestId('cs-identity-detail')).toBeNull();
    fireEvent.mouseDown(toggle);
    fireEvent.click(toggle, { detail: 1 });
    expect(screen.getByTestId('cs-identity-detail')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ja('ui.customerSearch.edit.revert') }), { detail: 0 });
    expect(plateField().value).toBe('1234');
  });

  it('「詳しく」の小窓の「この客を選ぶ」「統合」もキーボードで押せる（A 査読 #1059）', async () => {
    const onSelect = vi.fn();
    vi.mocked(customerApi.update).mockRejectedValue({ response: { status: 409, data: {
      code: 'CUSTOMER_IDENTITY_CONFLICT', message: '登録済みのお客様と同じ名前・車号になります。',
      conflict: { id: 99, name: '佐藤', plateNo: '5678', merged: false },
    } } });
    vi.mocked(customerApi.getById).mockResolvedValue({ data: { id: 99, name: '佐藤', plateNo: '5678' } } as never);
    render(<DismissFixture onSelect={onSelect} />);
    openEditor();
    fireEvent.change(plateField(), { target: { value: '5678' } });
    await act(async () => { fireEvent.keyDown(plateField(), { key: 'Enter' }); });
    fireEvent.click(screen.getByTestId('cs-identity-detail-toggle'), { detail: 0 });
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    fireEvent.click(screen.getByRole('button', { name: ja('ui.customerSearch.edit.conflictMerge') }), { detail: 0 });
    expect(openSpy).toHaveBeenCalledWith('/customers', '_blank', 'noopener');
    openSpy.mockRestore();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: ja('ui.customerSearch.edit.conflictSelect') }), { detail: 0 }); });
    expect(customerApi.getById).toHaveBeenCalledWith(99);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 99 }));
  });

  it('hides the merge exit when the rival is a merged ghost row, and 元に戻す restores the draft', async () => {
    vi.mocked(customerApi.update).mockRejectedValue({ response: { status: 409, data: {
      code: 'CUSTOMER_IDENTITY_CONFLICT', message: '統合済みの旧データと同じ名前・車号になるため保存できません。',
      conflict: { id: 9001, name: '佐藤', plateNo: '5678', merged: true, mergedIntoCustomerId: 77 },
    } } });
    render(<DismissFixture />);
    openEditor();
    fireEvent.change(plateField(), { target: { value: '5678' } });
    await act(async () => { fireEvent.keyDown(plateField(), { key: 'Enter' }); });
    fireEvent.mouseDown(screen.getByTestId('cs-identity-detail-toggle'));
    expect(screen.queryByRole('button', { name: ja('ui.customerSearch.edit.conflictMerge') })).toBeNull();
    fireEvent.mouseDown(screen.getByRole('button', { name: ja('ui.customerSearch.edit.revert') }));
    expect(plateField().value).toBe('1234');
    expect(screen.queryByText(/統合済みの旧データ/)).toBeNull();
  });
});

describe('名前で選んだ候補の登録車号が、打った車号と違うとき（10-12 から止めずに選ぶ）', () => {
  const row = () => screen.getByRole('button', { name: ja('ui.customerSearch.selectCustomerAria', { name: '佐藤' }) });

  it('🔴 三択を出さず、この 1 枚だけ打った車号で選ぶ（大王 10-12「直接选中，不拦」）・档案は書かない', () => {
    const onSelect = vi.fn();
    render(<Fixture onSelect={onSelect} typedPlateNo="15" />);
    fireEvent.mouseDown(row());
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].plateNo).toBe('15');
    expect(onSelect.mock.calls[0][1]).toEqual({ preserveVehicleDetails: true });
    expect(customerApi.update).not.toHaveBeenCalled();
    expect(screen.queryByText(ja('ui.customerSearch.plateMismatch.title', { registered: '1234', typed: '15' }))).toBeNull();
  });

  it('🔴 この車号で伝票を切った客は、その伝票の地名・分類番号・かな（＝この車の詳細）で選ぶ（大王 10-13「车牌详情…不给我显示」）', () => {
    const onSelect = vi.fn();
    const used = { ...customer, slipPlateLastUsedAt: '2026-10-12', slipPlateRegion: '和泉', slipPlateClass: '480', slipPlateKana: 'れ' };
    render(<Fixture onSelect={onSelect} typedPlateNo="15" results={[used]} />);
    fireEvent.mouseDown(row());
    expect(onSelect).toHaveBeenCalledTimes(1);
    const [picked, intent] = onSelect.mock.calls[0];
    expect(picked.plateNo).toBe('15');
    expect([picked.plateRegion, picked.plateClass, picked.plateKana]).toEqual(['和泉', '480', 'れ']);
    // 詳細を捨てる指示は付けない（档案の詳細ではなく、この車の詳細だから入れてよい）
    expect(intent?.preserveVehicleDetails).toBeUndefined();
    // 伝票の履歴の値なので「顧客台帳から」と出さない
    expect(intent?.detailsFromSlip).toBe(true);
    expect(customerApi.update).not.toHaveBeenCalled();
  });

  it.each(['0', '0000'])('🔴 %s は「車なし」で換車ではない。登録を変える通知を出さない（大王 2026-11-06「0 不换」）', (typed) => {
    const onSelect = vi.fn();
    vi.mocked(toast).mockClear();
    render(<Fixture onSelect={onSelect} typedPlateNo={typed} />);
    fireEvent.mouseDown(row());
    expect(onSelect.mock.calls[0][0].plateNo).toBe(typed);
    expect(vi.mocked(toast)).not.toHaveBeenCalled();
    expect(customerApi.update).not.toHaveBeenCalled();
  });

  it('陽性対照: 本当に別の車号（15）なら通知が出る', () => {
    vi.mocked(toast).mockClear();
    render(<Fixture onSelect={vi.fn()} typedPlateNo="15" />);
    fireEvent.mouseDown(row());
    expect(vi.mocked(toast)).toHaveBeenCalledTimes(1);
  });

  it('通知の「登録を変える」を押したときだけ档案の車号を PUT し、書き戻す', async () => {
    const onSelect = vi.fn(); const onCustomerUpdated = vi.fn();
    vi.mocked(customerApi.update).mockResolvedValue({ data: { ...customer, plateNo: '15' } } as never);
    render(<Fixture onSelect={onSelect} onCustomerUpdated={onCustomerUpdated} typedPlateNo="15" />);
    fireEvent.mouseDown(row());
    const call = vi.mocked(toast).mock.calls.at(-1)!;
    expect(String(call[0])).toContain('15');
    const action = (call[1] as unknown as { action: { onClick: () => void } }).action;
    await act(async () => { action.onClick(); });
    expect(customerApi.update).toHaveBeenCalledWith(17, { plateNo: '15' });
    expect(onCustomerUpdated).toHaveBeenCalledWith(expect.objectContaining({ plateNo: '15' }), { plateNoBefore: '1234' });
  });

  it('「有参考图片」（参考写真）を押しても客を選ぶ（大王 10-12「点击了没反应」・#774）', () => {
    const onSelect = vi.fn();
    render(<Fixture onSelect={onSelect} results={[{ ...customer, photo: '["https://example.invalid/a.jpg"]' } as Customer]} />);
    fireEvent.mouseDown(screen.getByTestId('candidate-reference-photo'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].id).toBe(17);
  });

  it('車号が一致・未入力ならそのまま選び、通知も出さない', () => {
    const onSelect = vi.fn();
    render(<Fixture onSelect={onSelect} typedPlateNo="1234" />);
    fireEvent.mouseDown(row());
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ plateNo: '1234' }));
    expect(onSelect.mock.calls[0]).toHaveLength(1);
  });
});

describe('保存は順に送る（同時に投げると行ごと上書きで車号が戻る）', () => {
  it('issues the identity save only after the earlier saves have finished', async () => {
    const started: string[] = [];
    const finished: string[] = [];
    const pending: (() => void)[] = [];
    vi.mocked(customerApi.update).mockImplementation((_id, body) => {
      const kind = 'plateNo' in (body as object) || 'name' in (body as object) ? 'identity'
        : 'features' in (body as object) ? 'features' : 'plateDetail';
      started.push(kind);
      return new Promise((resolve) => pending.push(() => {
        finished.push(kind);
        resolve({ data: {} } as never);
      }));
    });
    render(<DismissFixture />);
    openEditor();
    fireEvent.change(plateField(), { target: { value: '5678' } });

    fireEvent.keyDown(plateField(), { key: 'Enter' });
    // 1 本目だけが出ている — 同時に 3 本投げていない
    expect(started).toHaveLength(1);
    while (pending.length > 0 && started.length < 3) {
      await act(async () => { pending.shift()!(); });
    }
    expect(started).toEqual(['features', 'plateDetail', 'identity']);
    // 名前・車号の PUT が出る時点で、先の 2 本は終わっている（後端が最新の行を読める）
    expect(finished.slice(0, 2)).toEqual(['features', 'plateDetail']);
  });

  it('returns focus to the search field so the next keystroke goes to the slip', async () => {
    const anchorFocus = () => document.querySelector('[data-testid="anchor"]') === document.activeElement;
    render(<DismissFixture />);
    openEditor();
    fireEvent.change(plateField(), { target: { value: '5678' } });
    await act(async () => { fireEvent.keyDown(plateField(), { key: 'Enter' }); });
    expect(anchorFocus()).toBe(true);
  });
});

describe('証明書の氏名で客名を直す（大王 2026-10-13 問答卡・草図 JBSb9X4RT91jtD56zNnUQK）', () => {
  it('🔴 姓だけの客に「証明書：全名」と「この名前にする」が出て、押すと PUT name だけ・選ばない', async () => {
    const onSelect = vi.fn();
    const onCustomerUpdated = vi.fn();
    vi.mocked(customerApi.update).mockResolvedValue({ data: { ...customer, name: '渡邊 一郎' } } as never);
    const c = { ...customer, name: '渡辺', idDocumentName: '渡邊 一郎', idNameRelation: 'EXPANDS' as const };
    render(<Fixture onSelect={onSelect} onCustomerUpdated={onCustomerUpdated} results={[c]} />);
    expect(screen.getByTestId('candidate-id-name').textContent).toContain('渡邊 一郎');
    await act(async () => { fireEvent.mouseDown(screen.getByTestId('candidate-id-name-apply')); });
    expect(customerApi.update).toHaveBeenCalledWith(c.id, { name: '渡邊 一郎' });
    expect(onCustomerUpdated.mock.calls[0][0].name).toBe('渡邊 一郎');
    expect(onSelect).not.toHaveBeenCalled();
    // 10 秒の「元に戻す」で旧名へ戻す
    const call = vi.mocked(toast.success).mock.calls.at(-1)!;
    vi.mocked(customerApi.update).mockResolvedValue({ data: { ...customer, name: '渡辺' } } as never);
    await act(async () => { (call[1] as unknown as { action: { onClick: () => void } }).action.onClick(); });
    expect(customerApi.update).toHaveBeenLastCalledWith(c.id, { name: '渡辺' });
    expect(onCustomerUpdated.mock.calls.at(-1)![0].name).toBe('渡辺');
  });

  it('全く同じ・名前が違う ときは直す釦を出さない（違う名前は目印だけ）', () => {
    render(<Fixture results={[{ ...customer, idDocumentName: customer.name, idNameRelation: 'SAME' as const }]} />);
    expect(screen.queryByTestId('candidate-id-name-apply')).toBeNull();
    cleanup();
    render(<Fixture results={[{ ...customer, idDocumentName: '別人 花子', idNameRelation: 'DIFFERENT' as const }]} />);
    expect(screen.getByTestId('candidate-id-name').textContent).toContain('名前が違う');
    expect(screen.queryByTestId('candidate-id-name-apply')).toBeNull();
  });

  it('🔴 生年月日が档案と違う写しは、姓だけの客でも直す釦を出さず「生年月日が違う」だけ（10-10 自動転記の護栏と同じ）', () => {
    render(<Fixture results={[{ ...customer, name: '渡辺', idDocumentName: '渡邊 一郎', idNameRelation: 'BIRTH_MISMATCH' as const }]} />);
    expect(screen.getByTestId('candidate-id-name').textContent).toContain('渡邊 一郎');
    expect(screen.getByTestId('candidate-id-name').textContent).toContain('生年月日が違う');
    expect(screen.queryByTestId('candidate-id-name-apply')).toBeNull();
  });
});
