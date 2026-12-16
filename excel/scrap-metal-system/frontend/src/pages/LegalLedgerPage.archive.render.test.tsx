// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import LegalLedgerPage from './LegalLedgerPage';
import { useLayoutStore } from '../stores/useLayoutStore';
import { legalLedgerApi } from '../api/legalLedger';
import { openArchivedLegalLedger, printLegalLedger } from '../utils/printPdf';

// 同じ頁に載る「本人確認書をまとめて落とす」（試験は components/legalLedger/HonninBulkSection.render.test.tsx）。網へ出させない
vi.mock('../api/honninBulk', () => ({
  honninBulkApi: { plan: vi.fn(), day: vi.fn(), history: vi.fn().mockResolvedValue({ data: [] }) },
  bulkErrorMessage: vi.fn(),
}));
vi.mock('../api/uiPrefs', () => ({ uiPrefsApi: { get: vi.fn().mockResolvedValue(null), put: vi.fn() } }));
vi.mock('../api/legalLedger', () => ({
  legalLedgerApi: {
    complianceGap: vi.fn(), needsCompletion: vi.fn().mockResolvedValue({ data: [] }), pending: vi.fn(), backfill: vi.fn(),
    count: vi.fn(), archives: vi.fn(), printPdf: vi.fn(), archivedPdf: vi.fn(),
  },
}));
vi.mock('../utils/printPdf', () => ({
  printLegalLedger: vi.fn(),
  openArchivedLegalLedger: vi.fn(),
}));

const count = vi.mocked(legalLedgerApi.count);
const archives = vi.mocked(legalLedgerApi.archives);
const doPrint = vi.mocked(printLegalLedger);
const doOpen = vi.mocked(openArchivedLegalLedger);

const EMPTY_GAP = {
  from: '2025-09-18', to: '2026-09-18', total: 0,
  copperTotal: 0, copperMissingId: 0, highValueTotal: 0, highValueMissingId: 0,
  withAddress: 0, withOccupation: 0, expiredId: 0, unreadableExpiry: 0,
  occupationColumnExists: false,
};

const ARCHIVE = {
  id: 7, book_kind: 'TEXT_LEDGER', criteria_json: '2026-09-01 〜 2026-09-18',
  row_count: 412, page_count: 38,
  sha256: '9f2c1ab07d4e5f6089a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f607',
  printed_by: '検査 太郎', printed_at: '2026-09-18T16:40:00',
};

describe('法定台帳: 保管した紙の取り出しと、大量印刷の確認（便4）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 8, 18, 10, 0, 0));
    useLayoutStore.setState({ locale: 'ja-JP' } as never);
    vi.mocked(legalLedgerApi.complianceGap).mockResolvedValue({ data: EMPTY_GAP } as never);
    vi.mocked(legalLedgerApi.pending).mockResolvedValue({ data: { pending: 0 } } as never);
    count.mockResolvedValue({ data: { count: 79 } } as never);
    archives.mockResolvedValue({ data: [ARCHIVE] } as never);
    doPrint.mockResolvedValue(79 as never);
    doOpen.mockResolvedValue(undefined as never);
  });

  afterEach(() => { cleanup(); vi.useRealTimers(); });

  /** 台帳の札へ移ってから測る（頁は「本人確認書を探す」で開く） */
  const open = () => {
    const view = render(<MemoryRouter><LegalLedgerPage /></MemoryRouter>);
    fireEvent.click(screen.getByTestId('legal-ledger-tab-ledger'));
    return view;
  };

  /**
   * 🔴 これが本体。保管を取り出せなければ、保管は<b>書くだけで読めない箱</b>になり、
   * 裁定 18 の目的（あのとき出した台帳を再現する）に届かない。
   */
  it('🔴 保管した 1 枚を取り出せる', async () => {
    open();
    const btn = await screen.findByTestId('ledger-archive-open-7');
    fireEvent.click(btn);
    await waitFor(() => expect(doOpen).toHaveBeenCalledWith(7));
  });

  /**
   * 🔴 取り出しは<b>刷る行為ではない</b>。刷る側を通すと保管が 1 件増え、
   * 「この条件で何回紙を出したか」が数えられなくなる。
   */
  it('🔴 取り出しても保管は増えない（刷る側の経路を一切通らない）', async () => {
    open();
    fireEvent.click(await screen.findByTestId('ledger-archive-open-7'));
    await waitFor(() => expect(doOpen).toHaveBeenCalled());
    expect(doPrint).not.toHaveBeenCalled();
    expect(legalLedgerApi.printPdf).not.toHaveBeenCalled();
  });

  /**
   * 🔴 <b>口径を変えたら、同じ画面の古い約束文も直す</b>（`guard-copy-must-follow-rule-change`）。
   *
   * <p>取り出せるようにする前、この注記は「古い紙そのものは取り出せません」と書いていた。
   * 釦を足しただけで文だけ残すと、画面が<b>自分の機能を否定する</b>ことになる ——
   * しかも文言は誰も断言していないので、<b>テストは全部緑のまま</b>。</p>
   */
  it('🔴 取り出せるのに「取り出せません」と書いたままにしない', async () => {
    open();
    await screen.findByTestId('ledger-archive-open-7');   // 釦が在ることが前提
    const note = document.body.textContent ?? '';
    for (const lie of ['取り出せません', '取り出せない', '取不回', 'cannot be retrieved']) {
      expect(note, `取り出せるのに「${lie}」と書いてある`).not.toContain(lie);
    }
  });

  it('500 件以下では確認を出さない（普段の抽印に摩擦を足さない）', async () => {
    count.mockResolvedValue({ data: { count: 500 } } as never);
    open();
    await waitFor(() => expect(count).toHaveBeenCalled());
    // ⚠️ 釦の名前で引く（この画面には data-testid が無い）。既存の試験と同じ引き方
    const print = await screen.findByRole('button', { name: /刷る/ }) as HTMLButtonElement;
    // ⚠️ jest-dom は入っていない（`toBeDisabled` は使えない）。素の属性で見る
    await waitFor(() => expect(print.disabled).toBe(false));
    fireEvent.click(print);
    await waitFor(() => expect(doPrint).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'やめる' })).toBeNull();
  });

  /** 🔴 刷った物は保管されて<b>後から消せない</b>。大量の紙は誤操作の代価が大きい */
  it('🔴 500 件を超えると確認を出し、断れば刷らない', async () => {
    count.mockResolvedValue({ data: { count: 501 } } as never);
    open();
    await waitFor(() => expect(count).toHaveBeenCalled());
    // ⚠️ 釦の名前で引く（この画面には data-testid が無い）。既存の試験と同じ引き方
    const print = await screen.findByRole('button', { name: /刷る/ }) as HTMLButtonElement;
    // ⚠️ jest-dom は入っていない（`toBeDisabled` は使えない）。素の属性で見る
    await waitFor(() => expect(print.disabled).toBe(false));
    fireEvent.click(print);
    expect(await screen.findByRole('heading', { name: /法定台帳を 501 件 印刷します/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'やめる' })).toBeNull());
    expect(doPrint).not.toHaveBeenCalled();
    // 確かめれば刷る
    fireEvent.click(print);
    fireEvent.click(await screen.findByRole('button', { name: '501 件を印刷する' }));
    await waitFor(() => expect(doPrint).toHaveBeenCalledTimes(1));
  });
});
