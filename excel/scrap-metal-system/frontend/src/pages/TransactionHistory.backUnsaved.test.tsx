// @vitest-environment jsdom
//
// 【調査用・赤を見るための本】ブラウザの「戻る」で顧客ページを閉じると、
// 未保存の入力が確認も出さずに捨てられるか。
//
// Escape 側（#225）は宿主の `case 'history:customer'` を落として直した。
// 戻る側は `useBackClosesLayer({ onClose: () => setCustModalId(null) })` が
// 同じ形のまま残っていた。実測したら**同じ実害が出た**ので同便で塞いだ。
//
// ## 陽性対照（この断言が本当に壊れを捕まえることの確認・2026-09-20 実測）
//
// 変異を入れて**赤くなること**を確かめてある:
//   A) 宿主の `onClose` を `() => setCustModalId(null)` へ戻す → 3 本が赤
//   B) hook の「`false` なら積み直す」を消す → 「断った戻るは取り消される」が赤
//   C) `closeRequestRef={...}` を渡し忘れる → 3 本が赤
//      （受話口が空なら素直に閉じる兜底が在るので、C はその兜底が
//        <b>穴を黙って再開しない</b>ことの確認）
// どの変異でも母数（未保存が無ければ閉じる）と陽性対照（× なら確認が出る）は緑のまま通る。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import type { CustomerDetail, Slip } from '../types';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';
import { resetLayerStack } from '../utils/layerStack';

// ⚠️ 1 本あたり 1〜2 秒、ページ全体を描き直すので CPU を食う（顧客ページを開くまで約 350ms・戻る 1 回で約 250ms・
//    2026-11-01 実測）。待ち切れずに止まっているのではなく、混んだ機械では既定の 5 秒を越える
//    （32 並走 × 2 輪で TransactionHistory の「断った戻る」が 32 回中 16 回 5 秒で赤）。本当に止まれば 20 秒で落ちる
vi.setConfig({ testTimeout: 20000 });

const searchPaged = vi.hoisted(() => vi.fn());
const getById = vi.hoisted(() => vi.fn());
const auditLogs = vi.hoisted(() => vi.fn());
const getDetail = vi.hoisted(() => vi.fn());
const getTransactions = vi.hoisted(() => vi.fn());
const updateCustomer = vi.hoisted(() => vi.fn());

vi.mock('../api/slips', () => ({
  slipApi: {
    searchPaged: (...args: unknown[]) => searchPaged(...args),
    getById: (...args: unknown[]) => getById(...args),
    auditLogs: (...args: unknown[]) => auditLogs(...args),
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
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
// ⚠️ ここでは `useBackClosesLayer` を**モックしない**。見たいのはその本体の振る舞い。
vi.mock('../api/statistics', () => ({
  operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) },
  statsApi: { getDashboardV2: vi.fn().mockRejectedValue(new Error('summary unavailable')) },
}));
vi.mock('../api/printTasks', () => ({ printTaskApi: { countFailed: vi.fn().mockResolvedValue({ data: { count: 0 } }) } }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));

import TransactionHistory from './TransactionHistory';
import { useLayoutStore } from '../stores/useLayoutStore';

const slip: Slip = {
  id: 91, slipNo: 10_091, customerId: 7,
  transactionDate: '2026-08-30T10:15:00+09:00',
  customerName: '丸和金属', plateNo: '1234', region: '千葉',
  operatorName: '現金担当 太郎', remarks: '',
  totalNetWeight: 10, totalAmount: 1_800, taxAmount: 164,
  slipType: 'PURCHASE', status: 'PRINTED', paymentType: 'CASH', paymentMethod: 'CASH',
  printedAt: null, ledgerConfirmedAt: null,
  items: [{ id: 1, lineNo: 1, productName: '雑線', grossWeight: 10, emptyWeight: 0,
    dustRate: 0, dustDeduction: 0, weightDeduction: 0, netWeight: 10, unitPrice: 180, amount: 1_800 }],
};

const customerDetail: CustomerDetail = {
  id: 7, region: '千葉', plateNo: '1234', name: '丸和金属', features: '',
  createdAt: null, lastTransactionAt: null, tags: null,
  totalTransactions: 1, totalAmount: 1_800, totalWeight: 10,
  firstTransactionDate: null, lastTransactionDate: null,
  topProducts: [], monthlyTrend: [], productComposition: [],
};

/** ブラウザの戻る。React Router から見れば `navigate(-1)` と同じもの。 */
function BackButton() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>ブラウザの戻る</button>;
}

async function openCustomerPage() {
  render(
    <MemoryRouter initialEntries={['/history']}>
      <BackButton />
      <TransactionHistory />
    </MemoryRouter>,
  );
  const detailButtons = await screen.findAllByTitle('詳細');
  fireEvent.click(detailButtons[0]);
  await screen.findByRole('dialog', { name: '伝票詳細 No.10091' });
  fireEvent.click(await screen.findByRole('button', { name: /顧客ページを開く/ }));
  return screen.findByRole('dialog', { name: '顧客詳細' });
}


/**
 * 未保存の車番を打ち込む。
 *
 * ⚠️ **落ち着くのを待ってから打つこと。** `PlateEditRow` は
 * `useEffect(() => { setNo(plateNo); onDirtyChange(false); }, [plateNo, onDirtyChange])`
 * を持っており、**マウント時にも一度走る**。描画された直後（＝この効果がまだ流れていない）に
 * 打つと、続く初回の効果が打った値ごと差し戻し、未保存の印まで消える。
 * 実測（2026-09-20・插桩で確認）: `changeNo 8888` → `PlateEditRow MOUNT` → 同期効果 →
 * 入力欄の値が `1234` に戻っていた。これは**試験の手際の問題**であって製品の不具合ではない。
 */
async function typeUnsavedPlate(custDialog: HTMLElement) {
  // 2026-10-25 から只読が既定。「編集」を押して整块で直す（車番は編集中だけ入力欄）
  // ⚠️ 釦も車番の欄も顧客詳細（getDetail）が届いてから出る —— 枠が出た直後に getBy で探すと、
  //    機械が混んでいる時だけ「欄が無い」で落ちた（2026-10-31・16 並走 48 回中 4 回を再現）。find で待つ
  fireEvent.click(await within(custDialog).findByTestId('customer-edit'));
  const input = await within(custDialog).findByPlaceholderText('1234') as HTMLInputElement;
  await waitFor(() => {
    fireEvent.change(input, { target: { value: '8888' } });
    expect(input.value).toBe('8888');
  });
}

const goBack = () => fireEvent.click(screen.getByRole('button', { name: 'ブラウザの戻る' }));

beforeEach(() => {
  if (typeof window.matchMedia === 'undefined') {
    window.matchMedia = ((query: string) => ({
      matches: false, media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
  resetLayerStack();
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  useAuthStore.setState({ role: 'ADMIN', operatorId: 17, operatorName: '現金担当 太郎' });
  useSlipSearchStore.getState().resetAll();
  searchPaged.mockResolvedValue({ data: { list: [slip], total: 1, totalPages: 1, page: 1, size: 20 } });
  getById.mockResolvedValue({ data: slip });
  auditLogs.mockResolvedValue({ data: [] });
  getDetail.mockResolvedValue({ data: customerDetail });
  getTransactions.mockResolvedValue({ data: { list: [], total: 0 } });
});

afterEach(cleanup);

describe('取引履歴 × 顧客詳細 のブラウザ戻る', () => {
  // 母数 —— 未保存が無ければ戻るはちゃんと顧客ページだけを閉じる。
  // これが緑でないと、下の本は「戻るが最初から効いていない」でも通ってしまう。
  it('母数: 未保存が無ければ、戻るは顧客ページだけを閉じ、伝票詳細は残す', async () => {
    await openCustomerPage();
    goBack();
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '顧客詳細' })).toBeNull();
    });
    expect(screen.getByRole('dialog', { name: '伝票詳細 No.10091' })).toBeTruthy();
  });

  it('🔴 未保存の車番があるときの戻るは、確認を出して顧客ページを残さなければならない', async () => {
    const custDialog = await openCustomerPage();
    await typeUnsavedPlate(custDialog);

    goBack();

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '未保存の入力があります' })).not.toBeNull();
    });
    expect(screen.queryByRole('dialog', { name: '顧客詳細' })).not.toBeNull();
  });

  // 「断った戻る」は無かったことにする —— 消費された履歴エントリを積み直していないと、
  // 次の戻るで**画面ごと離脱**する（＝打った内容がやはり消える。1 回遅れるだけ）。
  it('🔴 断った戻るは取り消される: もう一度戻っても、また確認が出て顧客ページは残る', async () => {
    const custDialog = await openCustomerPage();
    await typeUnsavedPlate(custDialog);

    goBack();
    await screen.findByRole('dialog', { name: '未保存の入力があります' });
    // 「継続編集」で確認を閉じる（＝閉じないほうを選ぶ）
    fireEvent.click(screen.getByRole('button', { name: '編集を続ける' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '未保存の入力があります' })).toBeNull();
    });
    expect(screen.queryByRole('dialog', { name: '顧客詳細' })).not.toBeNull();

    // 2 回目の戻る —— エントリが積み直されていれば、また確認が出る
    goBack();
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '未保存の入力があります' })).not.toBeNull();
    });
    expect(screen.queryByRole('dialog', { name: '顧客詳細' })).not.toBeNull();
  });

  // 断ったあとで「破棄して移動」を選んだら、ちゃんと閉じる（＝閉じ込められない）。
  // ここは履歴エントリの後始末も見ている —— 積み直した分を回収し損ねると、
  // 閉じた後の戻るが 1 回空振りする（利用者からは「戻るが効かない」に見える）。
  it('断ったあとで「破棄して移動」を選べば閉じ、次の戻るは伝票詳細を閉じる', async () => {
    const custDialog = await openCustomerPage();
    await typeUnsavedPlate(custDialog);

    goBack();
    await screen.findByRole('dialog', { name: '未保存の入力があります' });
    fireEvent.click(screen.getByRole('button', { name: '破棄して移動' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '顧客詳細' })).toBeNull();
    });
    expect(screen.getByRole('dialog', { name: '伝票詳細 No.10091' })).toBeTruthy();

    // 次の戻るは 1 つ内側の層（伝票詳細）に効かなければならない
    goBack();
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '伝票詳細 No.10091' })).toBeNull();
    });
  });

  // 陽性対照 —— 同じ未保存の状態で、子自身の閉じ口（× 釦）を押せば確認は出る。
  // これが緑なら「確認が出ないのは戻るの経路だけ」と言い切れる。
  // これが赤なら車番の未保存の印そのものが立っていない＝上の本の根拠が崩れる。
  it('陽性対照: 同じ未保存の状態で × を押すと確認は出る', async () => {
    const custDialog = await openCustomerPage();
    await typeUnsavedPlate(custDialog);

    fireEvent.click(within(custDialog).getAllByRole('button', { name: '閉じる' })[0]);

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '未保存の入力があります' })).not.toBeNull();
    });
    expect(screen.queryByRole('dialog', { name: '顧客詳細' })).not.toBeNull();
  });
});
