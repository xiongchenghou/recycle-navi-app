// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError } from 'axios';
import type { FillFieldView } from '../../api/idDocumentFill';

const api = { preview: vi.fn(), fill: vi.fn(), history: vi.fn() };
vi.mock('../../api/idDocumentFill', () => ({
  idDocumentFillApi: { preview: (...a: unknown[]) => api.preview(...a), fill: (...a: unknown[]) => api.fill(...a) },
  customerChangeHistoryApi: { list: (...a: unknown[]) => api.history(...a) },
}));

import IdDocumentFillPanel from './IdDocumentFillPanel';
import CustomerChangeHistory from './CustomerChangeHistory';

const views: FillFieldView[] = [
  { field: 'name', current: '鈴木', fromDocument: '鈴木 一郎', state: 'DIFF' },
  { field: 'address', current: '埼玉県川口市本町 4-5', fromDocument: '埼玉県川口市本町4丁目5番6号', state: 'DIFF' },
  { field: 'birthDate', current: null, fromDocument: '1980-04-12', state: 'BLANK_FILL' },
  { field: 'idDocumentNo', current: null, fromDocument: '123456789000', state: 'BLANK_FILL' },
];

beforeEach(() => { api.preview.mockReset(); api.fill.mockReset(); api.history.mockReset(); });
afterEach(() => cleanup());

async function open(v: FillFieldView[] = views, props: Partial<React.ComponentProps<typeof IdDocumentFillPanel>> = {}) {
  api.preview.mockResolvedValue({ data: v });
  const onSaved = vi.fn();
  const onDirty = vi.fn();
  render(<IdDocumentFillPanel customerId={7} onSaved={onSaved} onDirtyChange={onDirty} {...props} />);
  await waitFor(() => expect(screen.getByTestId('idfill-panel')).toBeTruthy());
  return { onSaved, onDirty };
}
const save = () => screen.getByTestId('idfill-save') as HTMLButtonElement;

describe('IdDocumentFillPanel', () => {
  it('最初は保存できない。勾選だけでは足りず、同意が要る。同意だけでも採る項目が無ければ保存できない', async () => {
    await open();
    expect(save().disabled).toBe(true);
    fireEvent.click(screen.getByTestId('idfill-consent'));
    expect(save().disabled).toBe(true);
    fireEvent.click(screen.getByTestId('idfill-tick-address'));
    expect(save().disabled).toBe(false);
    fireEvent.click(screen.getByTestId('idfill-consent'));
    expect(save().disabled).toBe(true);
  });

  it('空欄をまとめて補う → 保存で fill に採る項目と開いたときの値が送られる。直していない値は null', async () => {
    api.fill.mockResolvedValue({ data: { id: 7, name: '鈴木 一郎', address: '埼玉県川口市本町4丁目5番6号', birthDate: '1980-04-12', idDocumentNo: '123456789000' } });
    const { onSaved } = await open();
    fireEvent.click(screen.getByTestId('idfill-blank-all'));
    fireEvent.click(screen.getByTestId('idfill-tick-name'));
    fireEvent.click(screen.getByTestId('idfill-consent'));
    await act(async () => { fireEvent.click(save()); });
    expect(api.fill).toHaveBeenCalledWith(7, {
      expectedName: '鈴木', expectedAddress: '埼玉県川口市本町 4-5', expectedBirthDate: null, expectedDocNo: null,
      name: { take: true, value: null }, address: { take: false, value: null },
      birthDate: { take: true, value: null }, docNo: { take: true, value: null }, customerConsent: true,
    });
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 7, name: '鈴木 一郎' }));
  });

  it('勾選すると直せる入力欄が出て、直した値が送られる。外すと入力欄ごと消える', async () => {
    api.fill.mockResolvedValue({ data: { id: 7 } });
    await open();
    expect(screen.queryByTestId('idfill-edit-name')).toBeNull();
    fireEvent.click(screen.getByTestId('idfill-tick-name'));
    fireEvent.change(screen.getByTestId('idfill-edit-name'), { target: { value: '鈴木 一朗' } });
    fireEvent.click(screen.getByTestId('idfill-tick-name'));
    expect(screen.queryByTestId('idfill-edit-name')).toBeNull();
    fireEvent.click(screen.getByTestId('idfill-tick-name'));
    expect((screen.getByTestId('idfill-edit-name') as HTMLInputElement).value).toBe('鈴木 一郎');   // 外すと直した値は捨てる
    fireEvent.change(screen.getByTestId('idfill-edit-name'), { target: { value: '鈴木 一朗' } });
    fireEvent.click(screen.getByTestId('idfill-consent'));
    await act(async () => { fireEvent.click(save()); });
    expect(api.fill.mock.calls[0][1].name).toEqual({ take: true, value: '鈴木 一朗' });
  });

  it('直した値が空なら保存できない', async () => {
    await open();
    fireEvent.click(screen.getByTestId('idfill-tick-name'));
    fireEvent.click(screen.getByTestId('idfill-consent'));
    fireEvent.change(screen.getByTestId('idfill-edit-name'), { target: { value: '   ' } });
    expect(save().disabled).toBe(true);
  });

  it('保存時に 409 なら「ほかの人が先に」を出して、開き直しで読み直す（書いていない）', async () => {
    api.fill.mockRejectedValue(Object.assign(new AxiosError('conflict'), { response: { status: 409, data: { message: 'x' } } }));
    await open();
    fireEvent.click(screen.getByTestId('idfill-tick-address'));
    fireEvent.click(screen.getByTestId('idfill-consent'));
    await act(async () => { fireEvent.click(save()); });
    expect(screen.getByTestId('idfill-message').textContent).toMatch(/别人先修改|ほかの人が先|Someone else/);
    await act(async () => { fireEvent.click(screen.getAllByRole('button').find((b) => /重新打开|開き直す|Reopen/.test(b.textContent ?? ''))!); });
    expect(api.preview).toHaveBeenCalledTimes(2);
  });

  it('未保存の選択があれば親へ dirty を知らせる・元に戻すで解ける', async () => {
    const { onDirty } = await open();
    expect(onDirty).toHaveBeenLastCalledWith(false);
    fireEvent.click(screen.getByTestId('idfill-tick-name'));
    expect(onDirty).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByTestId('idfill-reset'));
    expect(onDirty).toHaveBeenLastCalledWith(false);
  });

  it('補う中身が無い（全部同じ）・法人（409）ならパネルを出さない。マイナンバーは番号を写さない案内を出す', async () => {
    api.preview.mockResolvedValue({ data: [{ field: 'name', current: 'A', fromDocument: 'A', state: 'SAME' }] });
    render(<IdDocumentFillPanel customerId={7} onSaved={vi.fn()} />);
    await waitFor(() => expect(api.preview).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId('idfill-panel')).toBeNull());
    cleanup();
    api.preview.mockRejectedValue(Object.assign(new AxiosError('corp'), { response: { status: 409, data: {} } }));
    render(<IdDocumentFillPanel customerId={8} onSaved={vi.fn()} />);
    await waitFor(() => expect(api.preview).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByTestId('idfill-panel')).toBeNull());
    expect(screen.queryByTestId('idfill-error')).toBeNull();
    cleanup();
    await open([{ field: 'idDocumentNo', current: null, fromDocument: null, state: 'BLOCKED_MY_NUMBER' }, views[2]]);
    expect(screen.getByTestId('idfill-blocked')).toBeTruthy();
  });

  it('scrollOnReady を渡すと、読み込み後に自分の先頭へスクロールする（渡さなければしない）', async () => {
    const scroll = vi.fn();
    (Element.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView = scroll;
    await open(views, { scrollOnReady: true });
    // 負荷の高い CI（24 分かかった実行）で、effect の反映が一拍遅れて 0 回に見えた。待って確かめる
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    cleanup();
    scroll.mockClear();
    await open(views);
    expect(scroll).not.toHaveBeenCalled();
  });

  it('通信エラー（権限以外）は再読み込みを出す', async () => {
    api.preview.mockRejectedValue(new AxiosError('net'));
    render(<IdDocumentFillPanel customerId={7} onSaved={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId('idfill-error')).toBeTruthy());
  });
});

describe('CustomerChangeHistory', () => {
  it('一覧は 日時・操作者・項目・前→後・来源。空・失敗も出す', async () => {
    api.history.mockResolvedValue({ data: [{ id: 1, field: 'phone', from: '', to: '090-1', source: 'DUP_WORKBENCH', operatorName: '管理員A', createdAt: '2026-10-10T09:00:00' }] });
    render(<CustomerChangeHistory customerId={7} />);
    await waitFor(() => expect(screen.getAllByTestId('chg-row')).toHaveLength(1));
    expect(screen.getByTestId('chg-list').textContent).toContain('090-1');
    expect(screen.getByTestId('chg-list').textContent).toContain('管理員A');
    expect(screen.getByTestId('chg-list').textContent).toMatch(/重复客户工作台|重複顧客ワークベンチ|Duplicate-customer workbench/);
    expect(screen.getByTestId('chg-list').textContent).not.toContain('DUP_WORKBENCH');
    cleanup();
    api.history.mockResolvedValue({ data: [] });
    render(<CustomerChangeHistory customerId={7} />);
    await waitFor(() => expect(screen.getByTestId('chg-empty')).toBeTruthy());
    cleanup();
    api.history.mockRejectedValue(new Error('x'));
    render(<CustomerChangeHistory customerId={7} />);
    await waitFor(() => expect(screen.getByTestId('chg-error')).toBeTruthy());
  });
  it('開単で記入した種別（裁定 Q2）は「客の種別：（空）→ 法人」「開単で記入」と言葉で出す（記号を見せない）', async () => {
    api.history.mockResolvedValue({ data: [{ id: 2, field: 'customerKind', from: '', to: 'CORPORATE', source: 'SLIP_ENTRY', operatorName: '管理員A', createdAt: '2026-10-14T09:00:00' }] });
    render(<CustomerChangeHistory customerId={7} />);
    await waitFor(() => expect(screen.getAllByTestId('chg-row')).toHaveLength(1));
    const text = screen.getByTestId('chg-list').textContent ?? '';
    expect(text).toMatch(/客の種別|客户种类|Customer type/);
    expect(text).toMatch(/開単で記入|开单时记入|Entered at slip entry/);
    expect(text).toMatch(/法人|Corporate|Corporation/);
    expect(text).not.toContain('CORPORATE');
    expect(text).not.toContain('SLIP_ENTRY');
  });
});
