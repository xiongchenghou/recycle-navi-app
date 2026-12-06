// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { Slip } from '../types';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { __resetCustomerPhotoCache } from '../utils/customerPhotoCache';

const searchPaged = vi.hoisted(() => vi.fn());
const photoThumbs = vi.hoisted(() => vi.fn());
const updatePhoto = vi.hoisted(() => vi.fn());
const compressImage = vi.hoisted(() => vi.fn());

vi.mock('../api/slips', () => ({
  slipApi: {
    searchPaged,
    auditLogs: vi.fn().mockResolvedValue({ data: [] }),
    photoThumbs: vi.fn().mockResolvedValue({ data: [] }),
  },
}));
vi.mock('../api/customers', () => ({
  customerApi: {
    photoThumbs,
    updatePhoto,
    getDetail: vi.fn().mockRejectedValue(new Error('not needed')),
    getTransactions: vi.fn().mockResolvedValue({ data: { list: [], total: 0 } }),
  },
}));
vi.mock('../utils/imageCompress', async () => {
  const actual = await vi.importActual<typeof import('../utils/imageCompress')>('../utils/imageCompress');
  return { ...actual, compressImage };
});
vi.mock('../api/statistics', () => ({
  operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) },
  statsApi: { getDashboardV2: vi.fn().mockRejectedValue(new Error('summary unavailable')) },
}));
vi.mock('../api/printTasks', () => ({ printTaskApi: { countFailed: vi.fn().mockResolvedValue({ data: { count: 0 } }) } }));
vi.mock('../components/slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('../hooks/useBackClosesLayer', () => ({ useBackClosesLayer: vi.fn() }));
import TransactionHistory from './TransactionHistory';

const base: Slip = {
  id: 1, slipNo: 90001, transactionDate: '2026-09-16T09:00:00+09:00',
  customerName: '田中商店', plateNo: '1234', region: '', operatorName: '担当', remarks: '',
  printedAt: null, ledgerConfirmedAt: null, totalNetWeight: 100, totalAmount: 30000,
  taxAmount: 2727, slipType: 'PURCHASE', status: 'SAVED', paymentMethod: 'CASH', items: [],
};

function listOf(...slips: Slip[]) {
  return { data: { list: slips, total: slips.length, totalPages: 1, page: 1, size: 20 } };
}

beforeEach(() => {
  vi.clearAllMocks();
  __resetCustomerPhotoCache();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: 17, operatorName: '担当' });
  useSlipSearchStore.getState().resetAll();
  photoThumbs.mockResolvedValue({ data: [] });
});
afterEach(cleanup);

describe('取引履歴の行で客を見分ける', () => {
  it('特徴と初回の印が行に出る（詳細を開かずに読める）', async () => {
    searchPaged.mockResolvedValue(listOf({
      ...base, customerId: 7, customerHasPhoto: false, customerSeq: 1, customerFirstVisit: true,
      customerFeatures: '白・ダンプ・2t',
    }));
    render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
    await screen.findAllByText('田中商店');

    expect(screen.getAllByText('白・ダンプ・2t').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('初回').length).toBeGreaterThanOrEqual(1);
  });

  it('写真を持つ客の行は、その顧客のぶんだけサムネを取りに行く', async () => {
    searchPaged.mockResolvedValue(listOf(
      { ...base, id: 1, customerId: 7, customerHasPhoto: true },
      { ...base, id: 2, slipNo: 90002, customerId: 8, customerHasPhoto: false },
      { ...base, id: 3, slipNo: 90003, customerId: 7, customerHasPhoto: true },  // 同じ客
    ));
    photoThumbs.mockResolvedValue({ data: [{ customerId: 7, count: 1, thumbBase64: 'QUJD' }] });

    render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
    await screen.findAllByText('田中商店');

    await waitFor(() => expect(photoThumbs).toHaveBeenCalledTimes(1));
    // 写真を持たない 8 は問い合わせに含めない（本番では大多数が持たない）
    expect(photoThumbs).toHaveBeenCalledWith([7]);

    const images = await screen.findAllByRole('img', { name: /田中商店/ });
    expect(images.length).toBeGreaterThanOrEqual(1);
    expect(images[0].getAttribute('src')).toBe('data:image/jpeg;base64,QUJD');
  });

  it('🔴 写真の無い客は行から直接足せる — 弾窓を開かず、画面も離れない', async () => {
    searchPaged.mockResolvedValue(listOf({ ...base, customerId: 7, customerHasPhoto: false }));
    compressImage.mockResolvedValue('data:image/jpeg;base64,NEW');
    updatePhoto.mockResolvedValue({ data: null });

    render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
    await screen.findAllByText('田中商店');

    const buttons = screen.getAllByTestId('history-add-photo');
    expect(buttons.length).toBeGreaterThanOrEqual(1);

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    // 大王の裁定 2026-08-16: 院子里先拍好、回办公室再选 —— capture は付けない
    expect(input.getAttribute('capture')).toBeNull();

    fireEvent.click(buttons[0]);
    const file = new File(['x'], 'p.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    fireEvent.change(input);

    await waitFor(() => expect(updatePhoto).toHaveBeenCalledTimes(1));
    expect(updatePhoto).toHaveBeenCalledWith(7, JSON.stringify(['data:image/jpeg;base64,NEW']));
    // 書き込む寸法は 480px（既定の 800 ではない）
    expect(compressImage).toHaveBeenCalledWith(file, 480, 0.8);

    // 詳細は開いていない（窓口の 1 手を邪魔しない）
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('写真を既に持つ客には行から足させない（配列ごと上書きして 1 枚失う経路を塞ぐ）', async () => {
    searchPaged.mockResolvedValue(listOf({ ...base, customerId: 7, customerHasPhoto: true }));
    photoThumbs.mockResolvedValue({ data: [{ customerId: 7, count: 2, thumbBase64: 'QUJD' }] });
    render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
    await screen.findAllByText('田中商店');
    expect(screen.queryAllByTestId('history-add-photo')).toHaveLength(0);
  });

  it('🔴 後端の充填が落ちた行に赤い「免許証 未」を出さない', async () => {
    // customerHasPhoto が来ない ＝ enrichCustomerFacts が失敗したか顧客を引けなかった。
    // ここで素朴に「控えが無い＝未コピー」と書くと、充填が落ちた日に全行が赤くなる。
    searchPaged.mockResolvedValue(listOf({ ...base, customerId: 7 }));
    render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
    await screen.findAllByText('田中商店');
    expect(screen.queryAllByText('本人確認 未取得')).toHaveLength(0);
    // 撮る先も確かめられないので誘わない
    expect(screen.queryAllByTestId('history-add-photo')).toHaveLength(0);
  });

  // ⚠️ 文案は 2026-09-18 の改名便（`815810cb` / `6bc18e78`）で
  //   `免許証 未コピー` → **`本人確認 未取得`** に変わった。この 4 本の断言は
  //   `idDoc.badge.missing` の**表示文字列**を直に見ているので、次に改名するときも
  //   ここを一緒に直すこと。仓库の他の小札テスト（`IdDocumentBadge.render.test.tsx`）も
  //   同じく字面で押さえているので、作法を揃えてある。
  //   🔴 「出ない」を見る 3 本は、**存在しない語**を探すと永久に緑になる ——
  //   実在する現行の文字列を探していることが、この断言が意味を持つ前提。
  // 🔴 大王 2026-10-06（Q-20261006-04）: 履歴の行にも「本人確認 未取得」の赤い印は出さない。
  // 材料が届いていて控えが無い行でも出ない（以前はここが「出す」だった）。陽性対照は、同じ行が描けていること
  // （客名が見える）と、控えが在る行の扱いが変わっていないこと（下の 1 本）。
  it('🔴 材料が届いていて控えが無くても、赤い印は出さない', async () => {
    searchPaged.mockResolvedValue(listOf({ ...base, customerId: 7, customerHasPhoto: false }));
    render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
    expect((await screen.findAllByText('田中商店')).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryAllByText('本人確認 未取得')).toHaveLength(0);
  });

  it('控えが在れば赤い印は出ない', async () => {
    searchPaged.mockResolvedValue(listOf({
      ...base, customerId: 7, customerHasPhoto: false,
      customerIdDocumentCopiedAt: '2026-09-01T10:00:00',
    }));
    render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
    await screen.findAllByText('田中商店');
    expect(screen.queryAllByText('本人確認 未取得')).toHaveLength(0);
  });

  it('紐付いていない伝票は何も主張しない（写真の誘いも赤い印も出さない）', async () => {
    searchPaged.mockResolvedValue(listOf({ ...base, customerId: undefined }));
    render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
    await screen.findAllByText('田中商店');
    expect(screen.queryAllByTestId('history-add-photo')).toHaveLength(0);
    expect(screen.queryAllByText('本人確認 未取得')).toHaveLength(0);
    expect(photoThumbs).not.toHaveBeenCalled();
  });
});
