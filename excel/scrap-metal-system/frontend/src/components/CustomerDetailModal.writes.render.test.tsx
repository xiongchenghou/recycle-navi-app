// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../stores/useLayoutStore';
const api = vi.hoisted(() => ({ detail: vi.fn(), update: vi.fn(), photo: vi.fn(), compress: vi.fn(), updated: vi.fn(), close: vi.fn(), copy: vi.fn() }));
vi.mock('../api/customers', () => ({ customerApi: { getDetail: (...args: unknown[]) => api.detail(...args), getTransactions: () => Promise.resolve({ data: { list: [], total: 0 } }), update: (...args: unknown[]) => api.update(...args), updatePhoto: (...args: unknown[]) => api.photo(...args) } }));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: () => Promise.resolve({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: () => Promise.resolve({ data: [] }) } }));
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn(), apply: vi.fn() }) }));
vi.mock('../stores/useSlipTabStore', () => ({ useSlipTabStore: () => api.copy }));
vi.mock('../utils/imageCompress', async original => ({ ...await original<typeof import('../utils/imageCompress')>(), compressImage: (...args: unknown[]) => api.compress(...args) }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { toast } from 'sonner';
import CustomerDetailModal from './CustomerDetailModal';
function deferred<T = { data: object }>() { let resolve!: (value: T) => void; let reject!: (reason?: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const customer = (id: number) => ({ data: { id, name: `顧客${id}`, photo: null, features: `特徴${id}`, plateNo: String(id), address: `住所${id}`, birthDate: '1980-01-01', idDocumentNo: String(id), totalAmount: 1000, totalTransactions: 1, monthlyTrend: [], topProducts: [], productComposition: [] } });
const element = (id: number) => <CustomerDetailModal customerId={id} layerToken="test:customer-writes" onClose={api.close} onCustomerUpdated={api.updated} />;
beforeAll(() => { window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }); });
beforeEach(() => { vi.clearAllMocks(); useLayoutStore.setState({ locale: 'ja-JP' }); api.detail.mockImplementation((id: number) => Promise.resolve(customer(id))); api.update.mockResolvedValue({ data: {} }); api.photo.mockResolvedValue({ data: {} }); api.compress.mockResolvedValue('data:image/png;base64,TEST'); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
/** 「編集」（整块編集・大王 2026-10-25 客户页改版 ⑥）を押してから 1 欄を打つ。編集中なら釦は押せないだけ */
async function editAddress(value = '住所Aの未保存入力', field = '住所') {
  fireEvent.click(await screen.findByTestId('customer-edit'));
  const input = screen.getByLabelText(field) as HTMLInputElement;
  fireEvent.change(input, { target: { value } }); return input;
}
const save = () => fireEvent.click(screen.getByTestId('customer-edit-save'));
const closeButton = () => screen.getAllByRole('button', { name: /^閉じる$/ })[0];
/**
 * 「未保存です」の確認ダイアログ。
 *
 * ⚠️ **出ない道は 2 本ある。** 未保存が無かったか、`pendingWrites > 0 || photoBusy`
 * で「保存中だから待て」と断られたか（`requestLeave`）。素で getByRole すると
 * どちらで落ちたのか分からず、CI でだけ落ちたときに調べようがない
 * （2026-09-18 に実際にそうなった。手元では 12 回・遅延 3 種・全量とも再現せず、
 *  落ちたのは `protects an unsaved plate number` の 1 本だけだった）。
 * 先に「保存中」の道を潰しておけば、次に落ちた人は原因を 1 つに絞れる。
 *
 * 📌 <b>2026-09-20 に同じ 1 本がまた CI だけで落ちた。分かったことと、潰した筋。</b>
 *
 * - この診断は<b>通った</b>（言われたのは「保存中」ではない）＝ 残る道は
 *   「閉じる時点で未保存の印が立っていなかった」の 1 本だけ。
 * - 手元では再現しない: 素で 3 回・負荷を掛けて 6 回、いずれも緑（前回は 12 回）。
 * - ❌ <b>潰した筋</b>: 「`PlateEditRow` の同期効果が親の取り直しで印を消す」説は<b>誤り</b>。
 *   同じ客を読み直しても {@code plateNo} の値は変わらないので、<b>あの効果は走らない</b>
 *   （早退を外す変異を入れても 13 例すべて緑のままだった＝その経路は通っていない）。
 *   次の人はここを掘り直さなくてよい。
 * - ✅ 2026-09-27 確定: 下の「keeps a plate number typed before the editor effects have flushed」を見よ。
 * - （旧）まだ見ていない筋: `fireEvent.change` の後に別の再描画が挟まって
 *   {@code plateDirty} を持つ親自体が組み直されていないか。
 */
const confirmation = () => {
  const said = (toast.error as unknown as { mock: { calls: unknown[][] } }).mock.calls.flat().join(' ');
  expect(said).not.toContain('保存中');
  return screen.getByRole('dialog', { name: '未保存の入力があります' });
};

describe('customer-bound writes and unsaved close protection', () => {
  it('does not carry an unsaved A field or plate number into B', async () => {
    const mounted = render(element(1)); const address = await editAddress();
    fireEvent.change(screen.getByPlaceholderText('1234'), { target: { value: '8888' } });
    mounted.rerender(element(2)); await screen.findByText('住所2');
    expect(screen.queryByDisplayValue('住所Aの未保存入力')).toBeNull();
    // B は只読で開き直す（A の編集状態も下書きも持ち込まない）
    expect(screen.queryByPlaceholderText('1234')).toBeNull();
    expect((screen.getByTestId('customer-edit') as HTMLButtonElement).disabled).toBe(false);
    fireEvent.blur(address); expect(api.update).not.toHaveBeenCalled();
  });
  it('sends the captured A identity but does not apply a late success to B or notify its host', async () => {
    const pending = deferred(); api.update.mockReturnValueOnce(pending.promise);
    const mounted = render(element(1)); await editAddress(); save();
    expect(api.update.mock.calls[0][0]).toBe(1);
    mounted.rerender(element(2)); await screen.findByText('住所2');
    await act(async () => { pending.resolve({ data: {} }); });
    expect(screen.getByText('住所2')).toBeTruthy(); expect(screen.queryByText('住所Aの未保存入力')).toBeNull();
    expect(api.updated).not.toHaveBeenCalled();
  });
  it('does not unlock or erase B input when an old A save fails', async () => {
    const pending = deferred(); api.update.mockReturnValueOnce(pending.promise);
    const mounted = render(element(1)); await editAddress(); save();
    mounted.rerender(element(2)); await screen.findByText('住所2'); const inputB = await editAddress('住所Bの入力');
    await act(async () => { pending.reject(new Error('old request failed')); });
    expect(inputB.value).toBe('住所Bの入力'); expect(toast.error).not.toHaveBeenCalled();
    save(); await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
    expect(api.update.mock.calls[1][0]).toBe(2);
  });
  it('asks before discarding, defaults to continue, and never saves through confirmation blur', async () => {
    render(element(1)); const input = await editAddress();
    fireEvent.mouseDown(closeButton()); fireEvent.click(closeButton());
    const dialog = confirmation(); expect(dialog.textContent).toContain('顧客1');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: '編集を続ける' }));
    fireEvent.blur(input); expect(api.update).not.toHaveBeenCalled(); expect(api.close).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: '編集を続ける' }));
    expect((screen.getByLabelText('住所') as HTMLTextAreaElement).value).toBe('住所Aの未保存入力');
    fireEvent.click(closeButton()); fireEvent.click(within(confirmation()).getByRole('button', { name: '破棄して移動' }));
    expect(api.close).toHaveBeenCalledOnce(); expect(api.update).not.toHaveBeenCalled();
  });
  it('the edit cancel and Escape ask first when something changed, and discarding returns to read-only without sending', async () => {
    render(element(1)); const input = await editAddress();
    fireEvent.click(screen.getByTestId('customer-edit-cancel'));
    fireEvent.click(within(confirmation()).getByRole('button', { name: '編集を続ける' }));
    expect(input.value).toBe('住所Aの未保存入力');
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.click(within(confirmation()).getByRole('button', { name: '破棄して移動' }));
    expect(screen.queryByLabelText('住所')).toBeNull();
    expect(screen.getByText('住所1')).toBeTruthy();
    expect(api.update).not.toHaveBeenCalled(); expect(api.close).not.toHaveBeenCalled();
    // 破棄した後もまた「編集」でき、保存も通る（離れる確認の印が残っていると両方黙って弾かれた）
    await editAddress('住所Aの二回目'); save();
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(api.update.mock.calls[0][1]).toMatchObject({ address: '住所Aの二回目' });
  });
  it('protects an unsaved plate number typed in the edit grid', async () => {
    render(element(1)); fireEvent.click(await screen.findByTestId('customer-edit'));
    fireEvent.change(screen.getByPlaceholderText('1234'), { target: { value: '5555' } });
    fireEvent.click(closeButton()); expect(confirmation()).toBeTruthy(); expect(api.update).not.toHaveBeenCalled();
  });
  /**
   * 2026-09-27 に CI でだけ落ちた筋（欄が描かれた直後・受け身の効果が流れる前の打鍵が消えた）の守り。
   * 旧 `PlateEditRow` の同期効果は無くなったが、「欄が DOM に入った瞬間の打鍵が残る」ことは同じく見る ——
   * act を外し、MutationObserver（描画確定と効果の間に走る）で打つ。
   */
  it('keeps a plate number typed before the editor effects have flushed', async () => {
    render(element(1)); const edit = await screen.findByTestId('customer-edit');
    const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const actEnv = g.IS_REACT_ACT_ENVIRONMENT; g.IS_REACT_ACT_ENVIRONMENT = false;
    let typedEarly = false;
    const observer = new MutationObserver(() => {
      const input = document.querySelector<HTMLInputElement>('input[placeholder="1234"]');
      if (!input || typedEarly) return;
      typedEarly = true; observer.disconnect();
      fireEvent.change(input, { target: { value: '5555' } });
    });
    try {
      observer.observe(document.body, { childList: true, subtree: true });
      fireEvent.click(edit); await waitFor(() => expect(typedEarly).toBe(true));
      await new Promise(done => setTimeout(done, 20));
      expect((screen.getByPlaceholderText('1234') as HTMLInputElement).value).toBe('5555');
      fireEvent.click(closeButton()); await waitFor(() => expect(confirmation()).toBeTruthy());
      expect(api.close).not.toHaveBeenCalled();
    } finally { observer.disconnect(); g.IS_REACT_ACT_ENVIRONMENT = actEnv; }
  });
  /**
   * 保存の応答に別の車号が載っていたら（後端が決めた値）、只読の車牌はその値を出し、
   * 「未保存」扱いにもしない（後端の応答が勝つ・A 審査 #368 の筋）。
   */
  it('shows a plate number the server returned on save without calling it unsaved', async () => {
    // 番号は検査用数字の合うもの（main の裁定 156: 新しく打った番号は検査用数字を見る）
    api.update.mockResolvedValueOnce({ data: { plateNo: '5678', invoiceRegistration: 'T9234567890123' } });
    render(element(1)); await screen.findByText('住所1');
    fireEvent.keyDown(await editAddress('T9234567890123', '登録番号'), { key: 'Enter' });
    await waitFor(() => expect(screen.queryByPlaceholderText('1234')).toBeNull());
    expect(screen.getByTestId('customer-profile-card').textContent).toMatch(/56.?78/);
    fireEvent.click(closeButton());
    expect(screen.queryByRole('dialog', { name: '未保存の入力があります' })).toBeNull(); expect(api.close).toHaveBeenCalledOnce();
  });
  it('waits for a sent save, then closes without falsely claiming saved input is unsaved', async () => {
    const pending = deferred(); api.update.mockReturnValueOnce(pending.promise);
    render(element(1)); await editAddress(); save();
    fireEvent.click(closeButton()); expect(api.close).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('保存処理中です。完了してから閉じてください。');
    expect(screen.queryByRole('dialog', { name: '未保存の入力があります' })).toBeNull();
    await act(async () => { pending.resolve({ data: {} }); });
    expect(api.detail).toHaveBeenCalledTimes(1); // A successful write does not depend on a subsequent read.
    fireEvent.click(closeButton()); expect(api.close).toHaveBeenCalledOnce();
  });
  it('cancels the old customer debounce when the customer instance changes', async () => {
    const mounted = render(element(1)); fireEvent.click(await screen.findByRole('button', { name: '特徴1' }));
    vi.useFakeTimers(); fireEvent.change(screen.getByPlaceholderText('特徴を入力...'), { target: { value: 'Aだけの特徴' } });
    mounted.rerender(element(2)); await act(async () => { await Promise.resolve(); await vi.advanceTimersByTimeAsync(900); });
    expect(api.update).not.toHaveBeenCalled(); expect(screen.queryByDisplayValue('Aだけの特徴')).toBeNull();
  });
  it('freezes a pending feature autosave while deciding to discard', async () => {
    render(element(1)); fireEvent.click(await screen.findByRole('button', { name: '特徴1' }));
    vi.useFakeTimers(); fireEvent.change(screen.getByPlaceholderText('特徴を入力...'), { target: { value: '未保存の特徴' } });
    fireEvent.click(closeButton()); expect(confirmation()).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(900); }); expect(api.update).not.toHaveBeenCalled();
    fireEvent.click(within(confirmation()).getByRole('button', { name: '破棄して移動' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(900); }); expect(api.update).not.toHaveBeenCalled(); expect(api.close).toHaveBeenCalledOnce();
  });
  it('serializes rapid feature changes so the last selected value is sent last', async () => {
    const first = deferred(); api.update.mockReturnValueOnce(first.promise);
    render(element(1)); const white = await screen.findByRole('button', { name: /^白$/ });
    fireEvent.click(white); fireEvent.click(screen.getByRole('button', { name: /^ダンプ$/ }));
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    await act(async () => { first.resolve({ data: {} }); });
    expect(api.update).toHaveBeenCalledTimes(2); expect(api.update.mock.calls[1]).toEqual([1, { features: '特徴1・白・ダンプ' }]);
    expect(api.updated).toHaveBeenLastCalledWith({ id: 1, features: '特徴1・白・ダンプ' });
  });
  it('retains a failed feature draft for explicit retry without showing it as saved', async () => {
    api.update.mockRejectedValueOnce(new Error('offline'));
    render(element(1)); fireEvent.click(await screen.findByRole('button', { name: /^白$/ }));
    const warning = await screen.findByText('特徴メモはまだ保存されていません。入力を残して再試行できます。');
    expect(screen.getByRole('button', { name: /^白$/ }).getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(within(warning.parentElement!).getByRole('button', { name: '再試行' }));
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
    expect(api.update.mock.calls[1]).toEqual([1, { features: '特徴1・白' }]);
    await waitFor(() => expect(screen.queryByText('特徴メモはまだ保存されていません。入力を残して再試行できます。')).toBeNull());
  });
  it('does not send a compressed photo after switching customers', async () => {
    const compressed = deferred<string>(); api.compress.mockReturnValueOnce(compressed.promise);
    const mounted = render(element(1)); await screen.findByText('住所1');
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(['photo'], 'customer.png', { type: 'image/png' })] } });
    expect(api.compress).toHaveBeenCalledOnce(); mounted.rerender(element(2)); await screen.findByText('住所2');
    await act(async () => { compressed.resolve('data:image/png;base64,AAAA'); });
    expect(api.photo).not.toHaveBeenCalled();
  });
  it('does not display a successfully uploaded A photo on B', async () => {
    const pending = deferred(); api.photo.mockReturnValueOnce(pending.promise);
    const mounted = render(element(1)); await screen.findByText('住所1');
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(['photo'], 'customer.png', { type: 'image/png' })] } });
    await waitFor(() => expect(api.photo).toHaveBeenCalledOnce()); expect(api.photo.mock.calls[0][0]).toBe(1);
    mounted.rerender(element(2)); await screen.findByText('住所2');
    await act(async () => { pending.resolve({ data: {} }); });
    expect(document.querySelector('img[src="data:image/png;base64,TEST"]')).toBeNull();
  });
});
