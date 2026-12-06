// @vitest-environment jsdom
//
// 「Escape 1 回で 2 段閉じる」の再発防止。
//
// 取引履歴（宿主）と顧客詳細（子）は**どちらも** document に bubble 段の keydown を
// 張っている。子は自分の内側の層（インライン編集・登録番号の照会画面）が開いている間
// 自分を閉じないよう守っているが、宿主にはその内側の層が見えないので、同じ Escape で
// 顧客ページごと閉じてしまう。宿主ごとに早退の条件を並べる方式は、**子が持っている層**
// には原理的に届かない。
//
// ここで固定するのは「最前面の層だけが Escape を受ける」という一本の規則。
//
// ## 陽性対照（この断言が本当に壊れを捕まえることの確認・2026-09-03 実測）
//
// 守衛を片方ずつ外して、1 本目が**赤くなること**を確かめてある:
//   A) 子（CustomerDetailModal）の `useLayer('customer-detail:inner', …)` を消す
//      → `AssertionError: expected null not to be null`（＝顧客ページが消えた）
//   B) 宿主の switch に `case 'customer-detail:inner':` を足して
//      `history:customer` と同じ扱いにする（＝直す前の姿）→ 同じ失敗
// どちらの変異でも 2 本目（内側の層が無いときは閉じる）は緑のまま通る ——
// つまりこの 2 本は「閉じる／閉じない」を**両方向から**押さえている。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { CustomerDetail, Slip } from '../types';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';

const searchPaged = vi.hoisted(() => vi.fn());
const getById = vi.hoisted(() => vi.fn());
const auditLogs = vi.hoisted(() => vi.fn());
const getDetail = vi.hoisted(() => vi.fn());
const getTransactions = vi.hoisted(() => vi.fn());
const updateCustomer = vi.hoisted(() => vi.fn());
const reassignContext = vi.hoisted(() => vi.fn());
const afterChangePreview = vi.hoisted(() => vi.fn());

vi.mock('../api/slips', () => ({
  slipApi: {
    searchPaged: (...args: unknown[]) => searchPaged(...args),
    getById: (...args: unknown[]) => getById(...args),
    auditLogs: (...args: unknown[]) => auditLogs(...args),
    getCustomerReassignContext: (...args: unknown[]) => reassignContext(...args),
    getAfterChangePreview: (...args: unknown[]) => afterChangePreview(...args),
  },
}));

vi.mock('../api/customers', () => ({
  customerApi: {
    getDetail: (...args: unknown[]) => getDetail(...args),
    getTransactions: (...args: unknown[]) => getTransactions(...args),
    update: (...args: unknown[]) => updateCustomer(...args),
    idThumbs: () => Promise.resolve({ data: [] }),
  },
}));

vi.mock('../api/invoices', () => ({
  invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) },
}));

vi.mock('../api/billingRules', () => ({
  billingRuleApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) },
}));

vi.mock('../hooks/useBackClosesLayer', () => ({ useBackClosesLayer: vi.fn() }));

vi.mock('../api/statistics', () => ({
  operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) },
  statsApi: { getDashboardV2: vi.fn().mockRejectedValue(new Error('summary unavailable')) },
}));

vi.mock('../api/printTasks', () => ({
  printTaskApi: { countFailed: vi.fn().mockResolvedValue({ data: { count: 0 } }) },
}));

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

import TransactionHistory from './TransactionHistory';
import { useLayoutStore } from '../stores/useLayoutStore';

const slip: Slip = {
  id: 91,
  slipNo: 10_091,
  customerId: 7,
  transactionDate: '2026-08-30T10:15:00+09:00',
  customerName: '丸和金属',
  plateNo: '1234',
  region: '千葉',
  operatorName: '現金担当 太郎',
  remarks: '',
  totalNetWeight: 10,
  totalAmount: 1_800,
  taxAmount: 164,
  slipType: 'PURCHASE',
  status: 'PRINTED',
  paymentType: 'CASH',
  paymentMethod: 'CASH',
  printedAt: null,
  ledgerConfirmedAt: null,
  items: [{
    id: 1,
    lineNo: 1,
    productName: '雑線',
    grossWeight: 10,
    emptyWeight: 0,
    dustRate: 0,
    dustDeduction: 0,
    weightDeduction: 0,
    netWeight: 10,
    unitPrice: 180,
    amount: 1_800,
  }],
};

const customerDetail: CustomerDetail = {
  id: 7,
  region: '千葉',
  plateNo: '1234',
  name: '丸和金属',
  features: '',
  createdAt: null,
  lastTransactionAt: null,
  tags: null,
  totalTransactions: 1,
  totalAmount: 1_800,
  totalWeight: 10,
  firstTransactionDate: null,
  lastTransactionDate: null,
  topProducts: [],
  monthlyTrend: [],
  productComposition: [],
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/history']}>
      <TransactionHistory />
    </MemoryRouter>,
  );
}

/** 伝票詳細 →「顧客ページを開く」まで進めて、顧客詳細の dialog を返す */
async function openCustomerPage() {
  renderPage();
  const detailButtons = await screen.findAllByTitle('詳細');
  fireEvent.click(detailButtons[0]);
  await screen.findByRole('dialog', { name: '伝票詳細 No.10091' });
  fireEvent.click(await screen.findByRole('button', { name: /顧客ページを開く/ }));
  return screen.findByRole('dialog', { name: '顧客詳細' });
}

beforeEach(() => {
  // 顧客詳細は useIsMobile 経由で matchMedia を購読する。jsdom には無いので
  // PC 相当（matches:false）を返す — 見たいのは Escape の層順であって畳み方ではない。
  if (typeof window.matchMedia === 'undefined') {
    window.matchMedia = ((query: string) => ({
      matches: false, media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  useAuthStore.setState({ role: 'ADMIN', operatorId: 17, operatorName: '現金担当 太郎' });
  useSlipSearchStore.getState().resetAll();
  searchPaged.mockResolvedValue({
    data: { list: [slip], total: 1, totalPages: 1, page: 1, size: 20 },
  });
  getById.mockResolvedValue({ data: slip });
  auditLogs.mockResolvedValue({ data: [] });
  getDetail.mockResolvedValue({ data: customerDetail });
  getTransactions.mockResolvedValue({ data: { list: [], total: 0 } });
  reassignContext.mockResolvedValue({ data: {
    slipId: 91, slipNo: 10_091, version: 0, customerId: 7, customerName: '丸和金属', plateNo: '1234',
    visitorName: null, visitorHasDocument: false, sameNameCandidates: [], blockedReason: null,
  } });
});

afterEach(cleanup);

describe('取引履歴 × 顧客詳細 の Escape', () => {
  it('顧客詳細の中で編集中の Escape は、編集だけを取り消して顧客ページを残す', async () => {
    const custDialog = await openCustomerPage();

    // 「編集」を押して整块の編集を開始（2026-10-25 から只読が既定）
    // 🔴 ダイアログの「枠」が出た時刻と、その**中身**が描かれる時刻は別。機械が混むと
    //    ここが取れずに `Unable to find ... "特徴を追加..."` で落ちる（2026-09-19 に
    //    load 130 で実際に発生。API を遅らせる変異では再現しなかったので、証拠は実測のほう）。
    fireEvent.click(await within(custDialog).findByTestId('customer-edit'));
    const input = await within(custDialog).findByDisplayValue('丸和金属');

    fireEvent.keyDown(input, { key: 'Escape' });

    // ⚠️ 本命はこちら — 顧客ページは開いたままでなければならない。
    // 判定は必ず screen（＝document）から引き直す。閉じられた dialog の DOM は
    // 参照が残っているので、掴んだままの custDialog に within を掛けると
    // **外された部分木の中を検索してしまい、閉じたことに気付けない**。
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '顧客詳細' })).not.toBeNull();
    });
    const stillOpen = screen.getByRole('dialog', { name: '顧客詳細' });
    expect(screen.getByRole('dialog', { name: '伝票詳細 No.10091' })).toBeTruthy();
    // 内側の編集だけが取り消されている
    expect(within(stillOpen).queryByDisplayValue('丸和金属')).toBeNull();
  });

  // 内側の層が無いときは、同じ Escape がちゃんと顧客ページを閉じ、伝票詳細は残る。
  // ⚠️ これが無いと、上の守衛は「Escape を丸ごと殺す」形でも通ってしまう。
  it('内側の層が無いときの Escape は顧客ページだけを閉じ、伝票詳細は残す', async () => {
    await openCustomerPage();

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '顧客詳細' })).toBeNull();
    });
    expect(screen.getByRole('dialog', { name: '伝票詳細 No.10091' })).toBeTruthy();
  });

  // 子が内側の層を**もう 1 つ**持っていても、宿主には 1 行も手を入れずに守られること。
  // 早退条件を宿主に並べていた頃は、子が層を足すたびに宿主が黙って壊れていた。
  it('特徴メモの編集中の Escape も、顧客ページを閉じない', async () => {
    const custDialog = await openCustomerPage();

    fireEvent.click(await within(custDialog).findByRole('button', { name: '特徴を追加...' }));
    const textarea = await within(custDialog).findByPlaceholderText('特徴を入力...');

    fireEvent.keyDown(textarea, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '顧客詳細' })).not.toBeNull();
    });
    const stillOpen = screen.getByRole('dialog', { name: '顧客詳細' });
    expect(within(stillOpen).queryByPlaceholderText('特徴を入力...')).toBeNull();
  });

  // ── ここから 2 本は「閉じたか」ではなく**閉じ方**を見る ──────────────────
  //
  // 宿主（TransactionHistory）と子（CustomerDetailModal）は同じ札
  // `history:customer` を見ているので、内側の層が無いときの Escape 1 回で
  // **両方の handler が走る**。閉じた結果は同じなので、開閉だけを見る断言は
  // 二重実行を永久に見逃す。
  //
  // 効果の登録順は「子 → 宿主」（React は子の effect を先に流す）。
  // つまり document のリスナーも子が先に付き、先に走る。

  it('顧客ページを Escape で閉じたとき、顧客メモの取り直しは 1 回だけ', async () => {
    await openCustomerPage();
    // 母数 —— 開いた時点で既に取得が走っていることを先に確かめる。
    // これが無いと、以降の「1 回」が「そもそも動いていない」と区別できない。
    await waitFor(() => expect(getDetail).toHaveBeenCalled());
    getDetail.mockClear();
    getTransactions.mockClear();

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '顧客詳細' })).toBeNull();
    });
    // 閉じたあとに走る「この客の今」の取り直しは 1 回。
    // 宿主にも同じ後始末が残っていた頃はここが 2 になる。
    expect(getDetail).toHaveBeenCalledTimes(1);
    expect(getTransactions).toHaveBeenCalledTimes(1);
  });

  it('未保存の車番があるときの Escape は確認を出す —— 宿主が横から閉じてはいけない', async () => {
    const custDialog = await openCustomerPage();
    // 編集中の下書きは子だけが知っている。宿主が横から閉じると打った車番が黙って消える ——
    // ここが宿主と子の競合が出る所。
    fireEvent.click(await within(custDialog).findByTestId('customer-edit'));
    const plate = await within(custDialog).findByPlaceholderText('1234');
    fireEvent.change(plate, { target: { value: '5555' } });

    fireEvent.keyDown(document, { key: 'Escape' });

    // 子は「未保存です」と聞きに来る。宿主が横から setCustModalId(null) すると
    // **この確認ごと画面が消え、打った 5555 が黙って捨てられる**。
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '未保存の入力があります' })).not.toBeNull();
    });
    // 判定は必ず screen から引き直す（外れた部分木の中を探さないため）
    expect(screen.queryByRole('dialog', { name: '顧客詳細' })).not.toBeNull();
    expect(updateCustomer).not.toHaveBeenCalled();
  });
});

describe('取引履歴 × お客様の付け替え の Escape', () => {
  // 陽性対照: 宿主の useLayer('history:reassign', …) を消すと、同じ Escape で伝票詳細まで閉じて赤くなる
  it('付け替えの弾窓での Escape は弾窓だけを閉じ、伝票詳細は残す', async () => {
    renderPage();
    const detailButtons = await screen.findAllByTitle('詳細');
    fireEvent.click(detailButtons[0]);
    await screen.findByRole('dialog', { name: '伝票詳細 No.10091' });
    fireEvent.click(await screen.findByTestId('history-reassign-customer'));
    await screen.findByTestId('reassign-search');

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByTestId('slip-customer-reassign-dialog')).toBeNull();
    });
    expect(screen.getByRole('dialog', { name: '伝票詳細 No.10091' })).toBeTruthy();
  });
});

describe('取引履歴 × 事後の訂正（裁定 266）の Escape', () => {
  // 陽性対照: 宿主の useLayer('history:afterChange', …) を消すと、同じ Escape で伝票詳細まで閉じて赤くなる（Codex #1536 P2）
  it('訂正の弾窓での Escape は弾窓だけを閉じ、伝票詳細は残す', async () => {
    afterChangePreview.mockResolvedValue({ data: {
      slipId: 1, slipNo: 10091, version: 1, slipType: 'PURCHASE', paymentMethod: 'MONTHLY', status: 'PRINTED',
      transactionDate: '2026-11-08', totalAmount: 1000, taxAmount: 90, split: false, printed: true, saleConfirmed: false,
      ledgerDate: null, dayClosed: false, ledgerDayClosed: false, payableStatus: 'UNPAID', paymentBlock: null, receivableBlock: null,
    } });
    renderPage();
    const detailButtons = await screen.findAllByTitle('詳細');
    fireEvent.click(detailButtons[0]);
    await screen.findByRole('dialog', { name: '伝票詳細 No.10091' });
    fireEvent.click(await screen.findByTestId('history-after-payment'));
    await screen.findByTestId('after-change-effects');

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByTestId('slip-after-change-dialog')).toBeNull();
    });
    expect(screen.getByRole('dialog', { name: '伝票詳細 No.10091' })).toBeTruthy();
  });
});
