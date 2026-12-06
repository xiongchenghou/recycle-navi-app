// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import TaxReportReviewPage from './TaxReportReviewPage';
import { taxReportApi } from '../api/taxReports';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';

vi.mock('../api/taxReports', () => ({
  taxReportApi: {
    getReview: vi.fn(), getReviewFileRows: vi.fn(), confirmReview: vi.fn(),
    getMailDraft: vi.fn(), getStatus: vi.fn(), sendMail: vi.fn(), markSent: vi.fn(), downloadFile: vi.fn(),
    getTaxReportRecipient: vi.fn(), saveTaxReportRecipient: vi.fn(),
  },
}));

const getReview = vi.mocked(taxReportApi.getReview);
const getRows = vi.mocked(taxReportApi.getReviewFileRows);
const confirmReview = vi.mocked(taxReportApi.confirmReview);
const getMailDraft = vi.mocked(taxReportApi.getMailDraft);
const getStatus = vi.mocked(taxReportApi.getStatus);
const sendMail = vi.mocked(taxReportApi.sendMail);
const markSent = vi.mocked(taxReportApi.markSent);
const saveTaxReportRecipient = vi.mocked(taxReportApi.saveTaxReportRecipient);

const review = {
  yearMonth: '2026-07', version: 4, status: 'GENERATED', generatedAt: '2026-08-24T12:46:00',
  reviewedAt: null, reviewedBy: null, attachmentSha256: 'abc123', contentStale: false,
  summaries: [
    { fileType: 'PURCHASE', rowCount: 12, shipmentCount: null, detailRowCount: 12, totalAmount: 100000, totalDebit: 0, totalCredit: 0, totalNetWeightKg: 0, openingBalance: null, closingBalance: 0 },
    { fileType: 'SALES', rowCount: 8, shipmentCount: 3, detailRowCount: 8, totalAmount: 150000, totalDebit: 0, totalCredit: 0, totalNetWeightKg: 55.5, openingBalance: null, closingBalance: 0 },
    { fileType: 'EXPENSE', rowCount: 4, shipmentCount: null, detailRowCount: 4, totalAmount: 0, totalDebit: 10000, totalCredit: 2000, totalNetWeightKg: 0, openingBalance: 5000, closingBalance: 13000 },
  ],
  previousMonthSummaries: null,
  warnings: [{ code: 'UNPAID_PAYABLE', severity: 'WARNING', message: '未払があります', count: 2, sampleSlipNos: [123] }],
};

const rows = {
  fileType: 'PURCHASE', version: 4,
  headers: ['年', '月', '日', '摘要', '借方金額'],
  columns: [
    { key: 'year', label: '年', index: 0 }, { key: 'month', label: '月', index: 1 },
    { key: 'day', label: '日', index: 2 }, { key: 'description', label: '摘要', index: 3 },
    { key: 'debit', label: '借方金額', index: 4 },
    { key: 'credit', label: '貸方金額', index: 5 }, { key: 'balance', label: '差引残高', index: 6 },
    { key: 'flag', label: '区分', index: 7 },
  ],
  rows: [['8', '7', '1', '山田金属', '', '10000', '-10000', 'T']], page: 0, size: 50, totalElements: 1, totalPages: 1,
};

function renderPage(path = '/tax-reports/2026/7/review?version=4', showVersionSwitch = false) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <LocationText />
      {showVersionSwitch && <Link to="/tax-reports/2026/7/review?version=5">第5版へ切替</Link>}
      <Routes>
        <Route path="/tax-reports/:year/:month/review" element={<TaxReportReviewPage />} />
        <Route path="/tax-reports" element={<div>報告一覧</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

function LocationText() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}{location.search}</output>;
}

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ role: 'ADMIN' });
  useLayoutStore.setState({ locale: 'ja-JP' });
  getReview.mockResolvedValue({ data: review } as never);
  getRows.mockResolvedValue({ data: rows } as never);
  confirmReview.mockResolvedValue({ data: { version: 4, reviewedAt: '2026-08-24T13:00:00', reviewedBy: '管理者', attachmentSha256: 'abc123' } } as never);
  getMailDraft.mockResolvedValue({ data: { to: 'tax@example.jp', cc: '', subject: '2026年7月分', body: 'ご確認ください。', version: 4, attachmentSha256: 'abc123', attachmentFileName: '202607_tax-report.zip', draftSha256: 'draft456' } } as never);
  getStatus.mockResolvedValue({ data: { version: 4, status: 'GENERATED', contentStale: false, canSend: true } } as never);
  sendMail.mockResolvedValue({ data: { to: 'tax@example.jp', test: false, attachment: '202607_tax-report.zip', sentAt: '2026-08-24T14:00:00' } } as Awaited<ReturnType<typeof taxReportApi.sendMail>>);
  markSent.mockResolvedValue({ data: { sentAt: '2026-08-24T14:00:00' } } as never);
  saveTaxReportRecipient.mockResolvedValue({ data: { email: 'tax@example.jp' } } as never);
});

afterEach(() => cleanup());

describe('凍結した税理士報告のレビュー', () => {
  it('URL の版を使って凍結行を表示し、タブを替えるとその CSV を取得する', async () => {
    renderPage();
    await screen.findAllByText('山田金属');
    expect(getReview).toHaveBeenCalledWith(2026, 7, 4);
    expect(screen.getByRole('table', { name: '仕入記録 第4版' })).toBeTruthy();
    const content = screen.getByRole('region', { name: '送信内容の確認' });
    // 底の導線の分は入れ物（PAGE_BOTTOM_NAV_SPACE）が空ける。守衛は pageBottomNavSpace.guard.test.ts
    expect(content.className.split(' ')).toEqual(expect.arrayContaining(['pb-8', 'md:pb-10']));
    expect(screen.getByText('正味 55.5 kg')).toBeTruthy();
    expect(screen.getByText('出荷 3件・明細 8行')).toBeTruthy();
    const expenseSummary = screen.getByRole('region', { name: '経費一覧集計' });
    expect(expenseSummary.textContent).toContain('¥2,000');
    expect(screen.getByText('期首 ¥5,000・入金 ¥10,000・経費 ¥2,000・期末 ¥13,000')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'No.123' }).className).toContain('min-h-[44px]');
    expect(screen.getByRole('list', { name: '仕入記録 第4版の明細' }).querySelector('summary')?.textContent).toContain('令和8年7月1日 山田金属');
    expect(screen.getByRole('columnheader', { name: '仕入先・品目摘要' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'インボイス登録フラグ' })).toBeTruthy();
    expect(screen.queryByRole('columnheader', { name: '借方金額' })).toBeNull();
    expect(screen.getByRole('cell', { name: '¥10,000' })).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: '売上記録' }));
    await waitFor(() => expect(getRows).toHaveBeenCalledWith(2026, 7, 'SALES', 4, 0, 50, ''));
  });

  it('タブは tabpanel と対応し、矢印・Home・End キーで選択とフォーカスを移す', async () => {
    renderPage();
    await screen.findAllByText('山田金属');
    const purchase = screen.getByRole('tab', { name: '仕入記録' });
    const sales = screen.getByRole('tab', { name: '売上記録' });
    const expense = screen.getByRole('tab', { name: '経費一覧' });

    expect(purchase.tabIndex).toBe(0);
    expect(sales.tabIndex).toBe(-1);
    expect(purchase.getAttribute('aria-controls')).toBe('tax-report-panel-purchase');
    for (const tab of [purchase, sales, expense]) {
      const controlledId = tab.getAttribute('aria-controls');
      const controlledPanel = controlledId ? document.getElementById(controlledId) : null;
      expect(controlledPanel).toBeTruthy();
      expect(controlledPanel?.getAttribute('role')).toBe('tabpanel');
      expect(controlledPanel?.getAttribute('aria-labelledby')).toBe(tab.id);
    }
    const panel = screen.getByRole('tabpanel');
    expect(panel.id).toBe('tax-report-panel-purchase');
    expect(panel.getAttribute('aria-labelledby')).toBe(purchase.id);

    purchase.focus();
    fireEvent.keyDown(purchase, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(sales);
    expect(sales.getAttribute('aria-selected')).toBe('true');
    await waitFor(() => expect(getRows).toHaveBeenLastCalledWith(2026, 7, 'SALES', 4, 0, 50, ''));

    fireEvent.keyDown(sales, { key: 'End' });
    expect(document.activeElement).toBe(expense);
    fireEvent.keyDown(expense, { key: 'Home' });
    expect(document.activeElement).toBe(purchase);
    fireEvent.keyDown(purchase, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(expense);
  });

  it('税込単価は凍結CSVの小数精度を保ったまま表示する', async () => {
    const salesRows = {
      fileType: 'SALES', version: 4,
      headers: ['年', '月', '日', '品名', '税込単価'],
      columns: [
        { key: 'year', label: '年', index: 0 }, { key: 'month', label: '月', index: 1 },
        { key: 'day', label: '日', index: 2 }, { key: 'itemName', label: '品名', index: 3 },
        { key: 'unitPriceIncl', label: '税込単価', index: 4 },
      ],
      rows: [['8', '7', '1', '銅線', '53.90円']], page: 0, size: 50, totalElements: 1, totalPages: 1,
    };
    getRows.mockResolvedValueOnce({ data: rows } as never).mockResolvedValueOnce({ data: salesRows } as never);
    renderPage();
    await screen.findAllByText('山田金属');

    fireEvent.click(screen.getByRole('tab', { name: '売上記録' }));

    expect((await screen.findAllByText('¥53.90')).length).toBeGreaterThan(0);
    expect(screen.queryByText('¥53')).toBeNull();
  });

  it('出荷件数が未集計の SALES はゼロや総行数として表示せず、明細行数だけを明示する', async () => {
    getReview.mockResolvedValue({ data: { ...review, summaries: review.summaries.map((summary) => summary.fileType === 'SALES' ? { ...summary, shipmentCount: null } : summary) } } as never);
    renderPage();

    await screen.findAllByText('山田金属');
    expect(screen.getByText('出荷件数 不明・明細 8行')).toBeTruthy();
    expect(screen.queryByText('8件')).toBeNull();
  });

  it('凍結CSVのkgと本を混ぜず、明細にも保存済み単位を表示する', async () => {
    getReview.mockResolvedValue({ data: { ...review, summaries: review.summaries.map((summary) =>
      summary.fileType === 'SALES' ? { ...summary, quantityBreakdown: {
        quantities: [{ unit: 'kg', quantity: 160 }, { unit: '本', quantity: 2 }],
        unknownUnitRows: 0, missingDetailSlips: 0,
      } } : summary) } } as never);
    const salesRows = {
      fileType: 'SALES', version: 4,
      headers: ['日付', '品名', '空車重量', '総重量', '重量', 'ダスト引き', '正味重量', '単価(税抜き)', '単価(税込み)', '金額計', '列1', '', ''],
      columns: [
        { key: 'date', label: '日付', index: 0 }, { key: 'itemName', label: '品名', index: 1 },
        { key: 'tareWeight', label: '空車重量', index: 2 }, { key: 'grossWeight', label: '総重量', index: 3 },
        { key: 'weight', label: '重量', index: 4 }, { key: 'dustDeduction', label: 'ダスト引き', index: 5 },
        { key: 'netWeight', label: '正味重量', index: 6 }, { key: 'unitPriceExcl', label: '単価(税抜き)', index: 7 },
        { key: 'unitPriceIncl', label: '単価(税込み)', index: 8 }, { key: 'totalAmount', label: '金額計', index: 9 },
        { key: 'marker', label: '列1', index: 10 }, { key: 'customerName', label: '得意先', index: 11 },
        { key: 'note', label: '備考', index: 12 },
      ],
      rows: [['2026年7月1日', 'タイヤ', '', '2 本', '2 本', '0.0 本 ', '2.0 本 ', '500.0円', '550.00円', '1100.0 円', '', '東京金属', '']],
      page: 0, size: 50, totalElements: 1, totalPages: 1,
    };
    getRows.mockResolvedValueOnce({ data: rows } as never).mockResolvedValueOnce({ data: salesRows } as never);
    renderPage();
    await screen.findAllByText('山田金属');

    expect(screen.getByRole('region', { name: '売上記録集計' }).textContent).toContain('160 kg');
    expect(screen.getByRole('region', { name: '売上記録集計' }).textContent).toContain('2 本');
    fireEvent.click(screen.getByRole('tab', { name: '売上記録' }));
    expect((await screen.findAllByText('2 本')).length).toBeGreaterThan(0);
  });

  it('確認は取得済み digest を送信し、成功時は編集可能な税理士専用宛先とテスト送付を表示する', async () => {
    renderPage();
    await screen.findByRole('button', { name: 'この第4版を確認済みにする' });

    fireEvent.click(screen.getByRole('button', { name: 'この第4版を確認済みにする' }));
    await waitFor(() => expect(confirmReview).toHaveBeenCalledWith(2026, 7, { version: 4, attachmentSha256: 'abc123' }));
    await screen.findByText('正式送付の確認');
    await waitFor(() => expect(getMailDraft).toHaveBeenCalledWith(2026, 7, 4, 'abc123'));
    expect((screen.getByLabelText('税理士の正式宛先') as HTMLInputElement).readOnly).toBe(false);
    expect((screen.getByLabelText('税理士の正式宛先') as HTMLInputElement).maxLength).toBe(320);
    expect((screen.getByRole('button', { name: '宛先を保存' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'テスト送付' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '税理士へ正式送付' })).toBeTruthy();
  });

  it('税理士宛先が未設定なら正式送付を止め、核对页で保存後に锁定草稿を再取得する', async () => {
    getReview.mockResolvedValue({ data: { ...review, reviewedAt: '2026-08-24T13:00:00', reviewedBy: '管理者' } } as never);
    getMailDraft
      .mockResolvedValueOnce({ data: {
        to: '', cc: '', subject: '2026年7月分', body: 'ご確認ください。', version: 4,
        attachmentSha256: 'abc123', attachmentFileName: '202607_tax-report.zip', draftSha256: 'draft-empty',
      } } as never)
      .mockResolvedValueOnce({ data: {
        to: 'new-accountant@example.jp', cc: '', subject: '2026年7月分', body: 'ご確認ください。', version: 4,
        attachmentSha256: 'abc123', attachmentFileName: '202607_tax-report.zip', draftSha256: 'draft-new-recipient',
      } } as never);
    saveTaxReportRecipient.mockResolvedValue({ data: { email: 'new-accountant@example.jp' } } as never);
    renderPage();

    const formalButton = await screen.findByRole('button', { name: '税理士へ正式送付' });
    expect((formalButton as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('正式送付する前に、税理士のメールアドレスを保存してください。')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('税理士の正式宛先'), {
      target: { value: 'new-accountant@example.jp' },
    });
    fireEvent.click(screen.getByRole('button', { name: '宛先を保存' }));

    await waitFor(() => expect(saveTaxReportRecipient).toHaveBeenCalledWith({ email: 'new-accountant@example.jp' }));
    await waitFor(() => expect(getMailDraft).toHaveBeenCalledTimes(2));
    expect((screen.getByLabelText('税理士の正式宛先') as HTMLInputElement).value).toBe('new-accountant@example.jp');
    expect((screen.getByRole('button', { name: '税理士へ正式送付' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('税理士宛先を書き換えただけでは正式送付できず、保存済み草稿とのずれを明示する', async () => {
    getReview.mockResolvedValue({ data: { ...review, reviewedAt: '2026-08-24T13:00:00', reviewedBy: '管理者' } } as never);
    renderPage();
    await screen.findByText('正式送付の確認');

    fireEvent.change(screen.getByLabelText('税理士の正式宛先'), {
      target: { value: 'changed-accountant@example.jp' },
    });

    expect((screen.getByRole('button', { name: '宛先を保存' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: '税理士へ正式送付' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('変更した宛先を保存してください。')).toBeTruthy();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('レビュー確認が 409 で現行版の状態も確定できなければ、旧版の操作を止めて一覧へ戻る', async () => {
    confirmReview.mockRejectedValueOnce({ response: { status: 409, data: { message: '最新の版を確認してください' } } });
    getStatus.mockResolvedValueOnce({ data: { version: 4, status: 'GENERATED', contentStale: false, canSend: true } } as never);
    renderPage();
    await screen.findByRole('button', { name: 'この第4版を確認済みにする' });

    fireEvent.click(screen.getByRole('button', { name: 'この第4版を確認済みにする' }));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/tax-reports?month=2026-07'));
    expect(getStatus).toHaveBeenCalledWith(2026, 7);
  });

  it('検索は第4版の凍結CSVへ渡し、モバイル用の展開可能な明細リストも同時に持つ', async () => {
    renderPage();
    await screen.findAllByText('山田金属');

    fireEvent.change(screen.getByLabelText('仕入記録を検索'), { target: { value: '山田' } });
    await waitFor(() => expect(getRows).toHaveBeenCalledWith(2026, 7, 'PURCHASE', 4, 0, 50, '山田'));
    expect(screen.getByRole('list', { name: '仕入記録 第4版の明細' })).toBeTruthy();
  });

  it('日付や摘要を持たない凍結行は、先頭値に列名を付けてモバイル要約にする', async () => {
    getRows.mockResolvedValue({ data: { ...rows, columns: [{ key: 'balance', label: '差引残高', index: 0 }], rows: [['0']] } } as never);
    renderPage();

    const mobileSummary = (await screen.findByRole('list', { name: '仕入記録 第4版の明細' })).querySelector('summary');
    expect(mobileSummary?.textContent).toContain('差引残高 ¥0');
    expect(mobileSummary?.textContent).not.toMatch(/^0/);
  });

  it('無効な版指定でもページ固有の region を使い、main landmark を入れ子にしない', () => {
    renderPage('/tax-reports/2026/7/review?version=0');
    expect(screen.getByRole('region', { name: '送信内容の確認' })).toBeTruthy();
    expect(screen.queryByRole('main')).toBeNull();
  });

  it('テスト送付だけに入力先を渡し、正式送付はロックされた宛先のまま送る', async () => {
    renderPage();
    await screen.findByRole('button', { name: 'この第4版を確認済みにする' });
    fireEvent.click(screen.getByRole('button', { name: 'この第4版を確認済みにする' }));
    await screen.findByText('正式送付の確認');

    fireEvent.change(screen.getByLabelText('テスト送付先'), { target: { value: 'qa@example.jp' } });
    fireEvent.click(screen.getByRole('button', { name: 'テスト送付' }));
    await waitFor(() => expect(sendMail).toHaveBeenCalledWith(2026, 7, { version: 4, attachmentSha256: 'abc123', to: 'qa@example.jp' }));

    fireEvent.click(await screen.findByRole('button', { name: '税理士へ正式送付' }));
    fireEvent.click(await screen.findByRole('button', { name: '正式送付する' }));
    await waitFor(() => expect(sendMail).toHaveBeenCalledWith(2026, 7, { version: 4, attachmentSha256: 'abc123', draftSha256: 'draft456' }));
  });

  it('正式送付は宛先・版・添付・ハッシュを示し、短い最終按钮の二段階確認を経るまで送らない', async () => {
    getReview.mockResolvedValue({ data: { ...review, reviewedAt: '2026-08-24T13:00:00', reviewedBy: '管理者' } } as never);
    renderPage();
    await screen.findByText('正式送付の確認');

    fireEvent.click(screen.getByRole('button', { name: '税理士へ正式送付' }));

    expect(sendMail).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('第4版');
    expect(dialog.textContent).toContain('tax@example.jp');
    expect(dialog.textContent).toContain('202607_tax-report.zip');
    expect(dialog.textContent).toContain('abc123');

    fireEvent.click(screen.getByRole('button', { name: 'キャンセル' }));
    expect(sendMail).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '税理士へ正式送付' }));
    fireEvent.click(await screen.findByRole('button', { name: '正式送付する' }));

    await waitFor(() => expect(sendMail).toHaveBeenCalledWith(2026, 7, {
      version: 4,
      attachmentSha256: 'abc123',
      draftSha256: 'draft456',
    }));
    await waitFor(() => expect(getStatus).toHaveBeenCalledWith(2026, 7));
  });

  it('元データが古い版は確認ボタンを出さず、再生成を促す', async () => {
    getReview.mockResolvedValue({ data: { ...review, contentStale: true } } as never);
    renderPage();

    await screen.findByText('元データが生成時点から変わりました。この凍結版は確認・送付できません。');
    expect(screen.queryByRole('button', { name: 'この第4版を確認済みにする' })).toBeNull();
    expect(screen.getByRole('link', { name: '報告一覧で再生成する' }).className).toContain('min-h-[44px]');
    expect(screen.getByRole('link', { name: '報告一覧で再生成する' }).getAttribute('href')).toBe('/tax-reports?month=2026-07');
  });

  it('サーバーが確認済みと返した版は、再確認を求めず厳格な草稿を直接表示する', async () => {
    getReview.mockResolvedValue({ data: { ...review, reviewedAt: '2026-08-24T13:00:00', reviewedBy: '管理者' } } as never);
    renderPage();

    await screen.findByText('正式送付の確認');
    expect(screen.queryByRole('button', { name: 'この第4版を確認済みにする' })).toBeNull();
    expect(getMailDraft).toHaveBeenCalledWith(2026, 7, 4, 'abc123');
  });

  it('版を切り替えた後に旧版の草稿が遅れて返っても現在版の送付内容を上書きしない', async () => {
    let resolveOldDraft!: (value: Awaited<ReturnType<typeof taxReportApi.getMailDraft>>) => void;
    const oldDraft = new Promise<Awaited<ReturnType<typeof taxReportApi.getMailDraft>>>((resolve) => {
      resolveOldDraft = resolve;
    });
    getReview.mockImplementation((_year, _month, requestedVersion) => Promise.resolve({
      data: {
        ...review,
        version: requestedVersion,
        reviewedAt: '2026-08-24T13:00:00',
        attachmentSha256: requestedVersion === 5 ? 'sha-new' : 'sha-old',
      },
    } as never));
    getMailDraft.mockImplementation((_year, _month, requestedVersion) => requestedVersion === 4
      ? oldDraft
      : Promise.resolve({ data: {
        to: 'new@example.jp', cc: '', subject: '第5版', body: '新しい本文', version: 5,
        attachmentSha256: 'sha-new', attachmentFileName: 'new.zip', draftSha256: 'draft-new',
      } } as never));
    renderPage('/tax-reports/2026/7/review?version=4', true);
    await waitFor(() => expect(getMailDraft).toHaveBeenCalledWith(2026, 7, 4, 'sha-old'));

    fireEvent.click(await screen.findByRole('link', { name: '第5版へ切替' }));
    expect(await screen.findByDisplayValue('new@example.jp')).toBeTruthy();

    await act(async () => {
      resolveOldDraft({ data: {
        to: 'old@example.jp', cc: '', subject: '第4版', body: '古い本文', version: 4,
        attachmentSha256: 'sha-old', attachmentFileName: 'old.zip', draftSha256: 'draft-old',
      } } as never);
    });
    expect((screen.getByLabelText('税理士の正式宛先') as HTMLInputElement).value).toBe('new@example.jp');
    expect(screen.queryByDisplayValue('old@example.jp')).toBeNull();
  });

  it('送付済みの版は終端状態を表示し、送付操作を再表示しない', async () => {
    getReview.mockResolvedValue({ data: { ...review, status: 'SENT', reviewedAt: '2026-08-24T13:00:00' } } as never);
    renderPage();

    await screen.findByText('送付済み');
    expect(screen.queryByRole('button', { name: '税理士へ正式送付' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'この第4版を確認済みにする' })).toBeNull();
  });

  it('確認が成功した後に草稿取得だけ失敗しても、確認済み状態を維持して草稿だけ再取得できる', async () => {
    getMailDraft.mockRejectedValueOnce(new Error('draft unavailable'));
    renderPage();
    await screen.findByRole('button', { name: 'この第4版を確認済みにする' });

    fireEvent.click(screen.getByRole('button', { name: 'この第4版を確認済みにする' }));
    await screen.findByText('第4版は確認済みです。送付内容を再読み込みしてください。');
    expect(screen.getByRole('button', { name: '送付内容を読み込み直す' })).toBeTruthy();
    expect(confirmReview).toHaveBeenCalledTimes(1);
  });

  it('正式送付の成功後は状態を読み直して送付済みへ遷移する', async () => {
    getStatus.mockResolvedValue({ data: { version: 4, status: 'SENT', contentStale: false, canSend: false } } as never);
    renderPage();
    await screen.findByRole('button', { name: 'この第4版を確認済みにする' });
    fireEvent.click(screen.getByRole('button', { name: 'この第4版を確認済みにする' }));
    await screen.findByText('正式送付の確認');

    fireEvent.click(screen.getByRole('button', { name: '税理士へ正式送付' }));
    fireEvent.click(await screen.findByRole('button', { name: '正式送付する' }));
    await screen.findByText('送付済み');
    expect(getStatus).toHaveBeenCalledWith(2026, 7);
    expect(screen.queryByRole('button', { name: '税理士へ正式送付' })).toBeNull();
  });

  it('正式送付が成功したら、後続 status 取得が失敗しても直ちに送付済みを維持する', async () => {
    getStatus.mockRejectedValueOnce(new Error('status unavailable'));
    renderPage();
    await screen.findByRole('button', { name: 'この第4版を確認済みにする' });
    fireEvent.click(screen.getByRole('button', { name: 'この第4版を確認済みにする' }));
    await screen.findByText('正式送付の確認');

    fireEvent.click(screen.getByRole('button', { name: '税理士へ正式送付' }));
    fireEvent.click(await screen.findByRole('button', { name: '正式送付する' }));
    await screen.findByText('送付済み');
    expect(screen.queryByRole('button', { name: '税理士へ正式送付' })).toBeNull();
    expect(screen.queryByText('送付に失敗しました')).toBeNull();
  });

  it('配信基盤の503は実際の理由を表示し、確認画面と凍結版を保つ', async () => {
    getReview.mockResolvedValue({ data: { ...review, reviewedAt: '2026-08-24T13:00:00', reviewedBy: '管理者' } } as never);
    sendMail.mockRejectedValueOnce({
      isAxiosError: true,
      response: { status: 503, data: { code: 'TAX_REPORT_DELIVERY_UNAVAILABLE', message: 'メール通知が無効のため送信できません' } },
    });
    renderPage();
    await screen.findByText('正式送付の確認');

    fireEvent.click(screen.getByRole('button', { name: '税理士へ正式送付' }));
    fireEvent.click(await screen.findByRole('button', { name: '正式送付する' }));

    await screen.findByText('メール通知が無効のため送信できません');
    expect(screen.getByTestId('location').textContent).toBe('/tax-reports/2026/7/review?version=4');
    expect(screen.getByText('正式送付の確認')).toBeTruthy();
    expect(screen.getByRole('table', { name: '仕入記録 第4版' })).toBeTruthy();
    expect(getStatus).not.toHaveBeenCalled();
  });

  it('手動の送付済み記録が成功したら、後続 status 取得の失敗で操作を復元しない', async () => {
    getReview.mockResolvedValue({ data: { ...review, reviewedAt: '2026-08-24T13:00:00', reviewedBy: '管理者' } } as never);
    getStatus.mockRejectedValueOnce(new Error('status unavailable'));
    renderPage();
    await screen.findByText('正式送付の確認');

    fireEvent.click(screen.getByRole('button', { name: '送信障害時に手動で送付済み記録' }));
    expect(await screen.findByText('このシステム外で第4版のZIPを税理士へ送付済みであることを確認してください。この操作ではメールを送信せず、記録だけを「送付済み（SENT）」に変更します。')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '送付済みに記録する' }));
    await screen.findByText('送付済み');
    expect(markSent).toHaveBeenCalledWith(2026, 7, { version: 4, attachmentSha256: 'abc123' });
    expect(screen.queryByRole('button', { name: '送信障害時に手動で送付済み記録' })).toBeNull();
  });

  it('手動の送付済み記録はキャンセルで実行せず、確定連打でも1回だけ送信する', async () => {
    getReview.mockResolvedValue({ data: { ...review, reviewedAt: '2026-08-24T13:00:00', reviewedBy: '管理者' } } as never);
    markSent.mockImplementation(() => new Promise(() => undefined));
    renderPage();
    await screen.findByText('正式送付の確認');

    fireEvent.click(screen.getByRole('button', { name: '送信障害時に手動で送付済み記録' }));
    fireEvent.click(await screen.findByRole('button', { name: 'キャンセル' }));
    expect(markSent).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '送信障害時に手動で送付済み記録' }));
    const confirm = await screen.findByRole('button', { name: '送付済みに記録する' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);

    await waitFor(() => expect(markSent).toHaveBeenCalledTimes(1));
  });

  it('旧版の409は status を見て最新版本へ移動し、旧版の操作を再開しない', async () => {
    confirmReview.mockRejectedValueOnce({ response: { status: 409, data: { message: '指定した版は最新版ではありません' } } });
    getStatus.mockResolvedValue({ data: { version: 5, status: 'GENERATED', contentStale: false, canSend: false } } as never);
    renderPage();
    await screen.findByRole('button', { name: 'この第4版を確認済みにする' });

    fireEvent.click(screen.getByRole('button', { name: 'この第4版を確認済みにする' }));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/tax-reports/2026/7/review?version=5'));
    expect(getStatus).toHaveBeenCalledWith(2026, 7);
    expect(screen.queryByRole('button', { name: 'この第4版を確認済みにする' })).toBeNull();
  });

  it('旧版の409で最新版本へ移る際は、非ゼロの明細ページを先頭へ戻す', async () => {
    const twoPageRows = { ...rows, totalPages: 2, totalElements: 51 };
    getRows.mockResolvedValue({ data: twoPageRows } as never);
    getReview.mockResolvedValueOnce({ data: review } as never).mockResolvedValueOnce({ data: { ...review, version: 5 } } as never);
    confirmReview.mockRejectedValueOnce({ response: { status: 409 } });
    getStatus.mockResolvedValueOnce({ data: { version: 5, status: 'GENERATED', contentStale: false, canSend: false } } as never);
    renderPage();
    await screen.findByRole('button', { name: '次へ' });
    fireEvent.click(screen.getByRole('button', { name: '次へ' }));
    await waitFor(() => expect(getRows).toHaveBeenLastCalledWith(2026, 7, 'PURCHASE', 4, 1, 50, ''));

    fireEvent.click(screen.getByRole('button', { name: 'この第4版を確認済みにする' }));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/tax-reports/2026/7/review?version=5'));
    await waitFor(() => expect(getRows).toHaveBeenLastCalledWith(2026, 7, 'PURCHASE', 5, 0, 50, ''));
  });

  it('409後のステータス取得も失敗したとき、確認中の月の一覧へ退避する', async () => {
    confirmReview.mockRejectedValueOnce({ response: { status: 409 } });
    getStatus.mockRejectedValueOnce(new Error('unavailable'));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'この第4版を確認済みにする' }));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/tax-reports?month=2026-07'));
    expect(screen.getByText('報告一覧')).toBeTruthy();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('新しいタブの取得が失敗したとき、前タブの行を新しいラベルの下に残さない', async () => {
    getRows.mockResolvedValueOnce({ data: rows } as never).mockRejectedValueOnce(new Error('sales unavailable'));
    renderPage();
    await screen.findAllByText('山田金属');

    fireEvent.click(screen.getByRole('tab', { name: '売上記録' }));
    await screen.findByText('凍結済みCSVを取得できませんでした');
    expect(screen.queryByText('山田金属')).toBeNull();
  });

  it('画面操作は中英文に切り替わるが、凍結CSVの業務見出しとサーバー確認文は原文を保つ', async () => {
    useLayoutStore.setState({ locale: 'zh-CN' });
    renderPage();

    expect(await screen.findByRole('heading', { name: '确认发送内容' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '采购记录' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: '仕入先・品目摘要' })).toBeTruthy();
    expect(screen.getByText((_, element) => element?.tagName === 'LI' && element.textContent?.startsWith('未払があります') === true)).toBeTruthy();

    act(() => useLayoutStore.setState({ locale: 'en-US' }));
    expect(await screen.findByRole('heading', { name: 'Review submission' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Purchase records' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: '仕入先・品目摘要' })).toBeTruthy();
    expect(screen.getByText((_, element) => element?.tagName === 'LI' && element.textContent?.startsWith('未払があります') === true)).toBeTruthy();
  });
});
