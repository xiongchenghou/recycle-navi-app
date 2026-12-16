// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import LegalLedgerPage from './LegalLedgerPage';
import { useLayoutStore } from '../stores/useLayoutStore';
import { legalLedgerApi } from '../api/legalLedger';
import { printLegalLedger } from '../utils/printPdf';

vi.mock('../api/legalLedger', () => ({
  legalLedgerApi: {
    complianceGap: vi.fn(), needsCompletion: vi.fn().mockResolvedValue({ data: [] }),
    pending: vi.fn(),
    backfill: vi.fn(),
    count: vi.fn(),
    archives: vi.fn(),
    printPdf: vi.fn(),
    exportXlsx: vi.fn(),
    exportCsv: vi.fn(),
  },
}));
// 同じ頁に載る「本人確認書をまとめて落とす」（試験は components/legalLedger/HonninBulkSection.render.test.tsx）。網へ出させない
vi.mock('../api/honninBulk', () => ({
  honninBulkApi: { plan: vi.fn(), day: vi.fn(), history: vi.fn().mockResolvedValue({ data: [] }) },
  bulkErrorMessage: vi.fn(),
}));
// 同じ頁の「探して選ぶ」（既定の札）。開いただけでは探さない＝網へ出ない。念のため塞ぐ
vi.mock('../api/honninSearch', () => ({ honninSearchApi: { search: vi.fn(), file: vi.fn() } }));
vi.mock('../api/uiPrefs', () => ({ uiPrefsApi: { get: vi.fn().mockResolvedValue(null), put: vi.fn() } }));
vi.mock('../utils/downloadBlob', () => ({ downloadBlob: vi.fn() }));
vi.mock('../utils/printPdf', () => ({ printLegalLedger: vi.fn() }));

const count = vi.mocked(legalLedgerApi.count);
const archives = vi.mocked(legalLedgerApi.archives);
const printPdf = vi.mocked(legalLedgerApi.printPdf);
const doPrint = vi.mocked(printLegalLedger);
const exportXlsx = vi.mocked(legalLedgerApi.exportXlsx);
const exportCsv = vi.mocked(legalLedgerApi.exportCsv);

/** 母数が 0 の日でも画面は出る。刷る欄は数字と無関係に使える */
const EMPTY_GAP = {
  from: '2025-09-18', to: '2026-09-18', total: 0,
  copperTotal: 0, copperMissingId: 0, highValueTotal: 0, highValueMissingId: 0,
  withAddress: 0, withOccupation: 0, expiredId: 0, unreadableExpiry: 0, missingAge: 0,
  occupationColumnExists: false,
};

describe('法定台帳の「紙に刷る」欄', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // ⚠️ <b>Date だけを止める。</b> setTimeout まで差し替えると、この画面の
    //    300ms の数え直しが自前で進まなくなるうえ、同時に走る他の試験の
    //    時間に敏感な断言まで巻き添えで落とす（実測: 全量で 2 本赤くした）。
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 8, 18, 10, 0, 0));
    useLayoutStore.setState({ locale: 'ja-JP' } as never);
    vi.mocked(legalLedgerApi.complianceGap).mockResolvedValue({ data: EMPTY_GAP } as never);
    vi.mocked(legalLedgerApi.pending).mockResolvedValue({ data: { pending: 0 } } as never);
    count.mockResolvedValue({ data: { count: 79 } } as never);
    archives.mockResolvedValue({ data: [] } as never);
    doPrint.mockResolvedValue(79 as never);
    exportXlsx.mockResolvedValue({ data: new Uint8Array([1, 2]), headers: {} } as never);
    exportCsv.mockResolvedValue({ data: 'a,b\n', headers: {} } as never);
  });

  // ⚠️ この設定では RTL の自動 cleanup が効かない（globals 無し）。
  //    明示的に片付けないと前の試験の画面が残り、「同じボタンが 2 つある」で落ちる。
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  /** 台帳の札へ移ってから測る（頁は「本人確認書を探す」で開く） */
  const open = () => {
    const view = render(<MemoryRouter><LegalLedgerPage /></MemoryRouter>);
    fireEvent.click(screen.getByTestId('legal-ledger-tab-ledger'));
    return view;
  };

  it('🔴 v3.2 T2b②: 年齢の欠け（1 万円以上・個人・有効な証明書なし）を件数で出す。平板で年齢をとばせるようにした分の物差し', async () => {
    vi.mocked(legalLedgerApi.complianceGap).mockResolvedValue({ data: { ...EMPTY_GAP, total: 9, highValueTotal: 6, missingAge: 3 } } as never);
    open();
    const card = await screen.findByTestId('legal-ledger-gap-age');
    expect(card.textContent).toContain('3');
    expect(card.textContent).toContain('年齢');
  });

  it('🔴 開いたら「本人確認書を探す」。札を替えても 3 枚とも居座り、隠すだけ（落としている途中を止めない）', () => {
    render(<MemoryRouter><LegalLedgerPage /></MemoryRouter>);
    const panel = (k: string) => document.getElementById(`legal-ledger-panel-${k}`)!;
    const shown = () => ['search', 'period', 'ledger'].filter(k => !panel(k).hidden);
    expect(shown()).toEqual(['search']);
    expect(screen.getByTestId('legal-ledger-tab-search').getAttribute('aria-selected')).toBe('true');
    expect(panel('search').contains(screen.getByTestId('honnin-search'))).toBe(true);
    const bulk = screen.getByTestId('honnin-bulk');
    fireEvent.click(screen.getByTestId('legal-ledger-tab-period'));
    expect(shown()).toEqual(['period']);
    expect(screen.getByTestId('honnin-bulk')).toBe(bulk);
    fireEvent.click(screen.getByTestId('legal-ledger-tab-ledger'));
    expect(shown()).toEqual(['ledger']);
    expect(panel('ledger').contains(screen.getByTestId('legal-ledger-stale-link'))).toBe(true);
  });


  it('既定の期間は「本月の 1 日から今日まで」（大王の裁定 2026-09-18）', async () => {
    open();
    await waitFor(() => expect(count).toHaveBeenCalled());
    expect(count).toHaveBeenCalledWith(
      expect.objectContaining({ from: '2026-09-01', to: '2026-09-18' }),
    );
  });

  /**
   * 🔴 これがこの試験の本体。{@code /print} は<b>押したら保管が 1 件増える</b>
   * 副作用つきの端点なので、母数を見せるために画面が勝手に叩いてはいけない。
   * 数えるのは副作用の無い {@code /count} だけ。
   */
  it('画面を開いただけでは刷らない（刷る端点に触らない）', async () => {
    open();
    await waitFor(() => expect(count).toHaveBeenCalled());
    expect(printPdf).not.toHaveBeenCalled();
    expect(doPrint).not.toHaveBeenCalled();
  });

  it('母数が出るまで刷るボタンは押せない（件数を知らずに刷らせない）', async () => {
    let release: (v: unknown) => void = () => {};
    count.mockReturnValue(new Promise((r) => { release = r; }) as never);
    open();

    const btn = await screen.findByRole('button', { name: /刷る/ });
    expect((btn as HTMLButtonElement).disabled).toBe(true);

    release({ data: { count: 79 } });
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false));
  });

  it('刷るボタンには件数が出る（押す前に母数が見える）', async () => {
    open();
    expect(await screen.findByRole('button', { name: 'この 79 件を紙に刷る' })).toBeTruthy();
  });

  it('押すと、画面が持っている条件そのままで刷る', async () => {
    open();
    const btn = await screen.findByRole('button', { name: 'この 79 件を紙に刷る' });
    fireEvent.click(btn);
    await waitFor(() => expect(doPrint).toHaveBeenCalledTimes(1));
    expect(doPrint).toHaveBeenCalledWith({ from: '2026-09-01', to: '2026-09-18' });
  });

  it('刷った後は保管一覧を引き直す（自分が足した 1 件がその場で出る）', async () => {
    open();
    await waitFor(() => expect(archives).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole('button', { name: 'この 79 件を紙に刷る' }));
    await waitFor(() => expect(archives).toHaveBeenCalledTimes(2));
  });

  it('「先月」を押すと期間が入れ替わる', async () => {
    open();
    await waitFor(() => expect(count).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: '先月' }));
    await waitFor(() => expect(count).toHaveBeenCalledWith(
      expect.objectContaining({ from: '2026-08-01', to: '2026-08-31' }),
    ));
  });

  it('「すべて」を押すと期間を送らない（空文字を送って 0 件にしない）', async () => {
    open();
    await waitFor(() => expect(count).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: 'すべて' }));
    await waitFor(() => expect(count).toHaveBeenLastCalledWith({}));
  });

  /**
   * 🔴 Excel / CSV は<b>調べるための控え</b>で、保管を 1 件も増やさない。
   * 刷る端点（{@code /print}）へ触れていないことを固定する —— 触ると、
   * 「ちょっと Excel を見た」だけで法定の保管が 1 件増える。
   */
  it('Excel を落としても刷らない・保管も増えない', async () => {
    open();
    await waitFor(() => expect(archives).toHaveBeenCalledTimes(1));
    // ⚠️ 母数が出るまで落とす釦も押せない。数が来る前に押すと何も起きず、
    //    「落とす経路が壊れている」と誤読する（実際に一度そう見えた）。
    const btn = await screen.findByRole('button', { name: 'Excel で落とす' });
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(btn);
    await waitFor(() => expect(exportXlsx).toHaveBeenCalledTimes(1));

    expect(exportXlsx).toHaveBeenCalledWith({ from: '2026-09-01', to: '2026-09-18' });
    expect(printPdf).not.toHaveBeenCalled();
    expect(doPrint).not.toHaveBeenCalled();
    // 保管一覧を引き直さない（引き直すと「増えるのかも」と読ませる）
    expect(archives).toHaveBeenCalledTimes(1);
  });

  it('CSV も同じ条件で、刷る側へは触らない', async () => {
    open();
    await waitFor(() => expect(count).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: 'CSV で落とす' }));
    await waitFor(() => expect(exportCsv).toHaveBeenCalledTimes(1));
    expect(exportCsv).toHaveBeenCalledWith({ from: '2026-09-01', to: '2026-09-18' });
    expect(doPrint).not.toHaveBeenCalled();
  });

  it('条件を変えたら、その条件で落とす', async () => {
    open();
    await waitFor(() => expect(count).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: 'すべて' }));
    await waitFor(() => expect(count).toHaveBeenLastCalledWith({}));
    fireEvent.click(screen.getByRole('button', { name: 'Excel で落とす' }));
    await waitFor(() => expect(exportXlsx).toHaveBeenLastCalledWith({}));
  });

  it('保管一覧は実際に出来た枚数を出す', async () => {
    archives.mockResolvedValue({
      data: [{
        id: 3, book_kind: 'TEXT_LEDGER', criteria_json: '2026-09-01 〜 2026-09-18',
        row_count: 79, page_count: 4, sha256: 'abcdef0123456789',
        printed_by: '四本松 誠', printed_at: '2026-09-18T17:42:11',
      }],
    } as never);
    open();
    expect(await screen.findByText('2026-09-18 17:42')).toBeTruthy();
    expect(screen.getByText('79')).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
    expect(screen.getByText('abcdef012345…')).toBeTruthy();
  });

  it('🔴 要補完の一覧が読めないときは 0 件と見分けて言い、押すと読み直す（他の欄は使える）', async () => {
    const needs = vi.mocked(legalLedgerApi.needsCompletion);
    needs.mockRejectedValueOnce(new Error('timeout'));
    needs.mockResolvedValueOnce({
      data: [{ slipId: 1, slipNo: 100, transactedOn: '2026-10-01', counterpartyName: '合成', totalAmount: 1000, reasonText: '要補完', slipStatus: 'PRINTED' }],
    } as never);
    open();
    const failed = await screen.findByTestId('legal-ledger-needs-completion-failed');
    expect(failed.textContent).toContain('0 件という意味ではありません');
    expect(screen.queryByTestId('legal-ledger-needs-completion')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '再読み込み' }));
    await screen.findByTestId('legal-ledger-needs-completion');
    expect(screen.queryByTestId('legal-ledger-needs-completion-failed')).toBeNull();
  });

  it('要補完が本当に 0 件なら何も出さない', async () => {
    open();
    await waitFor(() => expect(vi.mocked(legalLedgerApi.needsCompletion)).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId('legal-ledger-needs-completion-failed')).toBeNull());
    expect(screen.queryByTestId('legal-ledger-needs-completion')).toBeNull();
  });
});
