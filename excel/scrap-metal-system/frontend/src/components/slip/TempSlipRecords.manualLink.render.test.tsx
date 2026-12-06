// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { TempSlipView } from '../../api/tempSlips';
import { resetLayerStack, topLayer } from '../../utils/layerStack';

const get = vi.fn();
const print = vi.fn();
const link = vi.fn();
const findByNo = vi.fn();
const toastError = vi.fn();
const toastSuccess = vi.fn();
vi.mock('../../api/tempSlips', () => ({
  tempSlipApi: {
    get: (...a: unknown[]) => get(...a),
    print: (...a: unknown[]) => print(...a),
    link: (...a: unknown[]) => link(...a),
  },
}));
vi.mock('../../api/slips', () => ({ slipApi: { findByNo: (...a: unknown[]) => findByNo(...a) } }));
vi.mock('../../utils/printPdf', () => ({ printPdfBlob: vi.fn(async () => {}) }));
vi.mock('sonner', () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: (...a: unknown[]) => toastSuccess(...a) } }));

import TempSlipRecords from './TempSlipRecords';
import { getTempOpenedAt, rememberTempOpened } from '../../utils/tempSlipOpened';

// jsdom の localStorage は環境により無い。最小実装を置く（draftStorage.test.ts と同じ作法）
const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  } as Storage,
});

function rec(over: Partial<TempSlipView> = {}): TempSlipView {
  return {
    id: 1, tempNo: 42, tempNoLabel: '仮No. 0042', status: 'ISSUED', slipType: 'PURCHASE', itemSummary: '鉄 120.5kg 他1件',
    totalWeight: 135.7, totalAmount: 21024, priceComplete: true, customerName: '山田商会', plateNo: '1234',
    issuedAt: '2026-10-05T14:32:00', printCount: 1, ...over,
  };
}

const pending42 = rec();
const pending41 = rec({ id: 2, tempNo: 41, tempNoLabel: '仮No. 0041', itemSummary: 'アルミ 8kg', totalWeight: 8, issuedAt: '2026-10-05T11:10:00' });
const autoConverted = rec({
  id: 3, tempNo: 40, tempNoLabel: '仮No. 0040', status: 'CONVERTED', convertedSlipId: 31, convertedSlipNo: 100231,
  convertSource: 'AUTO_LINK', convertedAt: '2026-10-04T16:50:00', issuedAt: '2026-10-04T16:45:00',
});
const manualConverted = rec({
  id: 4, tempNo: 39, tempNoLabel: '仮No. 0039', status: 'CONVERTED', convertedSlipId: 32, convertedSlipNo: 100245,
  convertSource: 'MANUAL', convertedAt: '2026-10-06T09:12:00', issuedAt: '2026-10-04T10:00:00',
});
const rows = [pending42, pending41, autoConverted, manualConverted];

function slip(over: Record<string, unknown> = {}) {
  return {
    id: 77, slipNo: 100251, transactionDate: '2026-10-05T14:51:00', customerName: '山田商会', plateNo: '1234',
    slipType: 'PURCHASE', status: 'PRINTED', totalNetWeight: 135.7, totalAmount: 21024,
    items: [{ productName: '鉄', netWeight: 120.5, unit: 'kg' }, { productName: '銅', netWeight: 15.2, unit: 'kg' }],
    ...over,
  };
}

function axiosErr(status: number | undefined, message?: string) {
  return Object.assign(new Error('x'), {
    isAxiosError: true,
    response: status === undefined ? undefined : { status, data: { message } },
  });
}

function mount(over: Partial<React.ComponentProps<typeof TempSlipRecords>> = {}) {
  const onContinue = vi.fn();
  const onClose = vi.fn();
  const onChanged = vi.fn();
  render(<TempSlipRecords rows={rows} loading={false} failed={false}
    onContinue={onContinue} onClose={onClose} onChanged={onChanged} {...over} />);
  return { onContinue, onClose, onChanged };
}

const row = (n: number) => screen.getAllByTestId('temp-slip-row')[n];

async function openLinkDialog(rowIndex = 0) {
  fireEvent.click(within(row(rowIndex)).getByTestId('temp-slip-manual-link'));
  return screen.findByTestId('temp-slip-manual-dialog');
}

async function findSlip(no: string) {
  fireEvent.change(screen.getByTestId('temp-link-slip-no'), { target: { value: no } });
  fireEvent.click(screen.getByTestId('temp-link-find'));
}

beforeEach(() => {
  store.clear();
  resetLayerStack();
  useLayoutStore.setState({ locale: 'ja-JP' });
  for (const m of [get, print, link, findByNo, toastError, toastSuccess]) m.mockReset();
});
afterEach(cleanup);

describe('転記済みの見た目（灰・伝票番号）', () => {
  it('転記済みのバッジは灰底・深い字で、緑ではない。未転記は琥珀のまま', () => {
    mount();
    const badge = (n: number) => within(row(n)).getByText(/^(転記済|未転記)$/);
    for (const n of [2, 3]) {
      expect(badge(n).textContent).toBe('転記済');
      expect(badge(n).className).toContain('bg-gray-200');
      expect(badge(n).className).toContain('text-gray-800');
      expect(badge(n).className).not.toMatch(/green|emerald/);
    }
    expect(badge(0).className).toContain('bg-amber-100');
  });

  it('転記済みの行に伝票番号を出す: 自動は番号だけ・手動は（手動・日時）つき。未転記には出ない', () => {
    mount();
    expect(within(row(2)).getByTestId('temp-slip-converted-line').textContent).toBe('伝票 No. 100231');
    expect(within(row(3)).getByTestId('temp-slip-converted-line').textContent).toBe('伝票 No. 100245（手動・10/06 09:12）');
    expect(within(row(0)).queryByTestId('temp-slip-converted-line')).toBeNull();
  });
});

describe('「伝票 № で転記済みにする」の入口', () => {
  it('未転記の全行に出る（この PC の覚えが無くても）。転記済みには出ない', () => {
    mount();
    expect(screen.getAllByTestId('temp-slip-manual-link')).toHaveLength(2);
    expect(within(row(0)).getByTestId('temp-slip-manual-link').textContent).toBe('伝票 № で転記済みにする');
    expect(within(row(2)).queryByTestId('temp-slip-manual-link')).toBeNull();
    expect(within(row(3)).queryByTestId('temp-slip-manual-link')).toBeNull();
  });

  it('第 1 段: 番号を入れて探す。まだ転記は送らない。仮記録の要点が見える', async () => {
    findByNo.mockResolvedValue(slip());
    mount();
    const dlg = await openLinkDialog();
    expect(dlg.textContent).toContain('仮No. 0042');
    expect(dlg.textContent).toContain('まだ転記済みにはなりません');
    await findSlip('100251');
    await waitFor(() => expect(screen.getByTestId('temp-link-compare')).toBeTruthy());
    expect(findByNo).toHaveBeenCalledWith(100251);
    expect(link).not.toHaveBeenCalled();
  });

  it('第 2 段: 仮記録と見つかった伝票を並べる（番号・日時・客先車番・品目・正味・合計）', async () => {
    findByNo.mockResolvedValue(slip());
    mount();
    await openLinkDialog();
    await findSlip('100251');
    const table = await screen.findByTestId('temp-link-compare');
    const text = table.textContent ?? '';
    for (const s of ['仮No. 0042', '伝票 No. 100251', '10/05 14:32', '10/05 14:51', '山田商会 · 1234',
      '鉄 120.5kg 他1件', '135.7kg', '¥21,024']) expect(text).toContain(s);
  });

  it('確認: 手動（manual=true）で転記を送り、成功したら知らせ・一覧を取り直し・閉じる', async () => {
    findByNo.mockResolvedValue(slip());
    link.mockResolvedValue({ data: { ...pending42, status: 'CONVERTED' } });
    const { onChanged } = mount();
    await openLinkDialog();
    await findSlip('100251');
    fireEvent.click(await screen.findByTestId('temp-link-confirm'));
    await waitFor(() => expect(link).toHaveBeenCalledWith(1, 77, true));
    await waitFor(() => expect(screen.queryByTestId('temp-slip-manual-dialog')).toBeNull());
    expect(toastSuccess).toHaveBeenCalledWith('仮No. 0042 を転記済みにしました');
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('番号を入れ直す: 第 1 段へ戻る（転記は送らない）', async () => {
    findByNo.mockResolvedValue(slip());
    mount();
    await openLinkDialog();
    await findSlip('100251');
    fireEvent.click(await screen.findByTestId('temp-link-back'));
    expect(screen.getByTestId('temp-link-slip-no')).toBeTruthy();
    expect(screen.queryByTestId('temp-link-compare')).toBeNull();
    expect(link).not.toHaveBeenCalled();
  });
});

describe('探す段のエラー（読むだけ・転記は送らない）', () => {
  it('数字以外・空は「伝票番号を数字で入力してください。」で、通信しない', async () => {
    mount();
    await openLinkDialog();
    await findSlip('abc');
    expect((await screen.findByTestId('temp-link-error')).textContent).toBe('伝票番号を数字で入力してください。');
    expect(findByNo).not.toHaveBeenCalled();
  });

  it('見つからない（検索が 0 件）', async () => {
    findByNo.mockResolvedValue(null);
    mount();
    await openLinkDialog();
    await findSlip('100245');
    expect((await screen.findByTestId('temp-link-error')).textContent).toBe('伝票 No. 100245 が見つかりません。番号を確認してください。');
  });

  it('作廃済みの伝票は第 2 段へ進めない', async () => {
    findByNo.mockResolvedValue(slip({ status: 'VOID' }));
    mount();
    await openLinkDialog();
    await findSlip('100251');
    expect((await screen.findByTestId('temp-link-error')).textContent).toContain('取消済みです');
    expect(screen.queryByTestId('temp-link-compare')).toBeNull();
  });

  it('別の仮記録がもう押さえている伝票は、その仮No. を名指しして止める', async () => {
    findByNo.mockResolvedValue(slip({ id: 31, slipNo: 100231 }));
    mount();
    await openLinkDialog();
    await findSlip('100231');
    expect((await screen.findByTestId('temp-link-error')).textContent)
      .toBe('伝票 No. 100231 は、すでに 仮No. 0040 に結び付いています。別の伝票番号を確認してください。');
  });

  it('通信失敗は「伝票を探せませんでした」', async () => {
    findByNo.mockRejectedValue(axiosErr(undefined));
    mount();
    await openLinkDialog();
    await findSlip('100251');
    expect((await screen.findByTestId('temp-link-error')).textContent).toContain('伝票を探せませんでした');
  });
});

describe('確認段のエラー（サーバーの検証結果を文言に言い換えるだけ）', () => {
  async function toConfirm(over: Record<string, unknown> = {}) {
    findByNo.mockResolvedValue(slip(over));
    mount();
    await openLinkDialog();
    await findSlip('100251');
    return screen.findByTestId('temp-link-confirm');
  }

  it('種別違い（販売伝票）', async () => {
    link.mockRejectedValue(axiosErr(409, '仕入／販売の種別が一時計量票と違う伝票です'));
    fireEvent.click(await toConfirm({ slipType: 'SALE' }));
    expect((await screen.findByTestId('temp-link-error')).textContent).toBe('伝票 No. 100251 は販売伝票です。この仮記録は仕入です。');
  });

  it('仮記録より前に作られた伝票', async () => {
    link.mockRejectedValue(axiosErr(409, 'この一時計量票より前に作られた伝票へは関連づけられません'));
    fireEvent.click(await toConfirm());
    expect((await screen.findByTestId('temp-link-error')).textContent)
      .toBe('伝票 No. 100251 は、この仮記録（10/05 14:32）より前に作られています。この仮記録から作った伝票ではありません。');
  });

  it('転記の直前に作廃された伝票・別の仮記録に取られた伝票', async () => {
    link.mockRejectedValueOnce(axiosErr(409, '作廃済みの伝票へは関連づけられません'));
    fireEvent.click(await toConfirm());
    expect((await screen.findByTestId('temp-link-error')).textContent).toContain('取消済みです');
    link.mockRejectedValueOnce(axiosErr(409, 'この伝票は別の一時計量票に関連づけ済みです'));
    fireEvent.click(screen.getByTestId('temp-link-confirm'));
    await waitFor(() => expect(screen.getByTestId('temp-link-error').textContent).toContain('すでに別の仮記録に結び付いています'));
  });

  it('この仮記録がもう転記済み: 番号を添えて知らせ、一覧を取り直す', async () => {
    link.mockRejectedValue(axiosErr(409, 'この一時計量票は別の伝票へ転記済みです'));
    get.mockResolvedValue({ data: rec({ status: 'CONVERTED', convertedSlipNo: 100251 }) });
    const { onChanged } = (() => { findByNo.mockResolvedValue(slip()); return mount(); })();
    await openLinkDialog();
    await findSlip('100251');
    fireEvent.click(await screen.findByTestId('temp-link-confirm'));
    expect((await screen.findByTestId('temp-link-error')).textContent)
      .toBe('この仮記録は、すでに 伝票 No. 100251 に転記済みです。画面を読み込み直してください。');
    expect(onChanged).toHaveBeenCalled();
  });

  it('通信が途切れたら結果不明と言い、ボタンが「もう一度試す」になる。押すと同じ番号を送り直す（二重にならない）', async () => {
    link.mockRejectedValueOnce(axiosErr(undefined));
    fireEvent.click(await toConfirm());
    expect((await screen.findByTestId('temp-link-error')).textContent).toContain('転記済みにできたか確認できませんでした');
    expect(screen.getByTestId('temp-link-confirm').textContent).toBe('もう一度試す');
    link.mockResolvedValueOnce({ data: { ...pending42, status: 'CONVERTED' } });
    fireEvent.click(screen.getByTestId('temp-link-confirm'));
    await waitFor(() => expect(link).toHaveBeenCalledTimes(2));
    expect(link.mock.calls[1]).toEqual([1, 77, true]);
    expect(link.mock.calls[0]).toEqual(link.mock.calls[1]);
  });
});

describe('「正式開単へ続ける」の防二張（この PC が前に開いたとき）', () => {
  it('この PC が開いた覚えのある行にだけ、琥珀のヒントを出す', () => {
    rememberTempOpened(1, '2026-10-05T14:40:00');
    mount();
    expect(within(row(0)).getByTestId('temp-slip-opened-hint').textContent)
      .toContain('前回 10/05 14:40 にこの仮記録から正式開単を開いています');
    expect(within(row(1)).queryByTestId('temp-slip-opened-hint')).toBeNull();
  });

  it('覚えが無い行は今までどおり、確認なしで開く（拦截カードは出ない）', async () => {
    get.mockResolvedValue({ data: rec({ items: [{ productName: '鉄', grossWeight: 10, netWeight: 10 }] }) });
    const { onContinue } = mount();
    fireEvent.click(within(row(1)).getByTestId('temp-slip-continue'));
    await waitFor(() => expect(onContinue).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('temp-slip-continue-guard')).toBeNull();
  });

  it('覚えがある行で「続ける」を押すと拦截カードが出て、まだ開かない・詳細も取らない', () => {
    rememberTempOpened(1, '2026-10-05T14:40:00');
    const { onContinue } = mount();
    fireEvent.click(within(row(0)).getByTestId('temp-slip-continue'));
    const card = screen.getByTestId('temp-slip-continue-guard');
    expect(card.textContent).toContain('この仮記録（仮No. 0042）から、すでに正式伝票を作っていませんか？');
    expect(card.textContent).toContain('同じ計量の伝票が二重にできます');
    expect(onContinue).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });

  it('やめる: 何もせず閉じる', () => {
    rememberTempOpened(1, '2026-10-05T14:40:00');
    const { onContinue } = mount();
    fireEvent.click(within(row(0)).getByTestId('temp-slip-continue'));
    fireEvent.click(screen.getByTestId('temp-guard-cancel'));
    expect(screen.queryByTestId('temp-slip-continue-guard')).toBeNull();
    expect(onContinue).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });

  it('まだ作っていない・開く: ここで初めて詳細を取って開く', async () => {
    rememberTempOpened(1, '2026-10-05T14:40:00');
    get.mockResolvedValue({ data: rec({ items: [{ productName: '鉄', grossWeight: 10, netWeight: 10 }] }) });
    const { onContinue } = mount();
    fireEvent.click(within(row(0)).getByTestId('temp-slip-continue'));
    fireEvent.click(screen.getByTestId('temp-guard-open'));
    await waitFor(() => expect(onContinue).toHaveBeenCalledTimes(1));
  });

  it('伝票 № で転記済みにする: 拦截カードを閉じて転記の入力へ進む', async () => {
    rememberTempOpened(1, '2026-10-05T14:40:00');
    mount();
    fireEvent.click(within(row(0)).getByTestId('temp-slip-continue'));
    fireEvent.click(screen.getByTestId('temp-guard-link'));
    expect(await screen.findByTestId('temp-link-slip-no')).toBeTruthy();
    expect(screen.queryByTestId('temp-slip-continue-guard')).toBeNull();
  });

  it('転記済み・作廃になった記録の覚えは掃除する', () => {
    rememberTempOpened(3, '2026-10-04T17:00:00');
    rememberTempOpened(1, '2026-10-05T14:40:00');
    mount();
    expect(getTempOpenedAt(3)).toBeNull();
    expect(getTempOpenedAt(1)).toBe('2026-10-05T14:40:00');
  });
});

describe('層（Escape が 1 回で 2 段閉じない）', () => {
  it('転記の層を開いている間は最前面がその層で、閉じると外れる', async () => {
    mount();
    expect(topLayer()).toBeNull();
    await openLinkDialog();
    expect(topLayer()).toBe('temp-slip-manual-link');
    fireEvent.click(screen.getByTestId('temp-link-cancel'));
    await waitFor(() => expect(topLayer()).toBeNull());
  });
});
