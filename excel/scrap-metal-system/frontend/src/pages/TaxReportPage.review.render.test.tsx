// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import TaxReportPage from './TaxReportPage';
import TaxReportReviewPage from './TaxReportReviewPage';
import { taxReportApi } from '../api/taxReports';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { pickMonthIn } from '../components/ui/MonthButton.testHelper';

vi.mock('../api/taxReports', () => ({
  taxReportApi: {
    getStatus: vi.fn(),
    runPreflight: vi.fn(),
    getHistory: vi.fn(),
    backfillShipments: vi.fn(),
    generate: vi.fn(),
    downloadFile: vi.fn(),
    getMailDraft: vi.fn(),
    getTaxReportRecipient: vi.fn(),
    saveTaxReportRecipient: vi.fn(),
    markSent: vi.fn(),
    getReview: vi.fn(),
    getReviewFileRows: vi.fn(),
  },
}));

const status = vi.mocked(taxReportApi.getStatus);
const preflight = vi.mocked(taxReportApi.runPreflight);
const history = vi.mocked(taxReportApi.getHistory);
const mailDraft = vi.mocked(taxReportApi.getMailDraft);
const getRecipient = vi.mocked(taxReportApi.getTaxReportRecipient);
const saveRecipient = vi.mocked(taxReportApi.saveTaxReportRecipient);

function generatedStatus(overrides: Record<string, unknown> = {}) {
  return {
    yearMonth: '2026-07',
    status: 'GENERATED',
    version: 4,
    generatedAt: '2026-08-24T12:46:00',
    sentAt: null,
    reviewedAt: null,
    reviewedBy: null,
    contentStale: false,
    canSend: false,
    correctionRequired: false,
    dataStatus: {
      purchaseCount: 12, saleCount: 8, expenseCount: 4, depositCount: 1,
      pendingShipmentCount: 0, voidedPurchaseCount: 0, daysWithoutClose: 0,
    },
    files: [{ fileType: 'ZIP', fileName: '202607_tax-report.zip', byteSize: 32000, rowCount: null }],
    ...overrides,
  };
}

function renderPage() {
  return render(<MemoryRouter><TaxReportPage /></MemoryRouter>);
}

function BrowserHistoryControls() {
  const location = useLocation();
  const navigate = useNavigate();
  return <>
    <output data-testid="report-location">{location.pathname}{location.search}</output>
    <button onClick={() => navigate(-1)}>ブラウザで戻る</button>
  </>;
}

function renderReportRoutes(entries: string[]) {
  vi.mocked(taxReportApi.getReview).mockResolvedValue({ data: {
    yearMonth: '2026-09', version: 4, status: 'GENERATED', generatedAt: null,
    reviewedAt: null, reviewedBy: null, attachmentSha256: 'route-fixture', contentStale: false,
    summaries: [], previousMonthSummaries: null, warnings: [],
  } } as never);
  vi.mocked(taxReportApi.getReviewFileRows).mockResolvedValue({ data: {
    fileType: 'PURCHASE', version: 4, headers: [], columns: [], rows: [],
    page: 0, size: 50, totalElements: 0, totalPages: 0,
  } } as never);
  return render(<MemoryRouter initialEntries={entries}>
    <BrowserHistoryControls />
    <Routes>
      <Route path="/outside" element={<div>直前の画面</div>} />
      <Route path="/tax-reports" element={<TaxReportPage />} />
      <Route path="/tax-reports/:year/:month/review" element={<TaxReportReviewPage />} />
    </Routes>
  </MemoryRouter>);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-08-28T00:00:00+09:00'));
  vi.clearAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
  useAuthStore.setState({ role: 'ADMIN' });
  useLayoutStore.setState({ locale: 'ja-JP' });
  status.mockResolvedValue({ data: generatedStatus() } as never);
  preflight.mockResolvedValue({ data: { checks: [], canGenerate: true } } as never);
  history.mockResolvedValue({ data: [] } as never);
  mailDraft.mockResolvedValue({ data: {
    to: 'tax@example.jp', cc: '', subject: '月次資料', body: '本文',
  } } as never);
  getRecipient.mockResolvedValue({ data: { email: 'tax@example.jp' } } as never);
  saveRecipient.mockImplementation(async ({ email }) => ({ data: { email } }) as never);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('税理士報告の現在版ワークフロー', () => {
  it.each(['一覧リンク', 'ブラウザ履歴'])('9月を選択して実際のレビューへ進み、%sで同じ9月へ戻る', async returnVia => {
    renderReportRoutes(['/outside', '/tax-reports?month=2026-08&keep=1']);
    await screen.findByRole('link', { name: '内容を見る' });
    pickMonthIn(screen.getByTestId('tax-month-picker'), '2026-09');
    await waitFor(() => expect(status).toHaveBeenLastCalledWith(2026, 9));
    expect(screen.getByTestId('report-location').textContent).toBe('/tax-reports?month=2026-09&keep=1');
    fireEvent.click(await screen.findByRole('link', { name: '内容を見る' }));
    await waitFor(() => expect(taxReportApi.getReview).toHaveBeenCalledWith(2026, 9, 4));
    expect(screen.getByTestId('report-location').textContent).toBe('/tax-reports/2026/9/review?version=4');

    fireEvent.click(returnVia === '一覧リンク'
      ? screen.getByRole('link', { name: '報告一覧へ戻る' })
      : screen.getByRole('button', { name: 'ブラウザで戻る' }));
    await waitFor(() => expect(screen.getByTestId('tax-month-picker').dataset.value).toBe('2026-09'));
    await waitFor(() => expect(status).toHaveBeenLastCalledWith(2026, 9));
    if (returnVia === 'ブラウザ履歴') {
      fireEvent.click(screen.getByRole('button', { name: 'ブラウザで戻る' }));
      // 月選択は replace。8月の一覧を別の履歴として増やしていない。
      expect(screen.getByText('直前の画面')).toBeTruthy();
    }
  });

  it('一覧が再マウントされないブラウザ後退でもURLの月を採用する', async () => {
    renderReportRoutes(['/tax-reports?month=2026-08', '/tax-reports?month=2026-09']);
    await waitFor(() => expect(status).toHaveBeenLastCalledWith(2026, 9));
    fireEvent.click(screen.getByRole('button', { name: 'ブラウザで戻る' }));
    expect(screen.getByTestId('tax-month-picker').dataset.value).toBe('2026-08');
    await waitFor(() => expect(status).toHaveBeenLastCalledWith(2026, 8));
  });

  it.each(['', '?month=bad', '?month=1999-12', '?month=2101-01', '?month=2026-13'])(
    '欠落・不正な月URL %s は従来どおり前月へ戻す', async search => {
      renderReportRoutes([`/tax-reports${search}`]);
      expect(screen.getByTestId('tax-month-picker').dataset.value).toBe('2026-07');
      await waitFor(() => expect(status).toHaveBeenLastCalledWith(2026, 7));
    },
  );

  it.each([
    { value: '2000-01', year: 2000, month: 1, disabled: '前月' },
    { value: '2100-12', year: 2100, month: 12, disabled: '翌月' },
  ])('URLから境界 $value を開いても月操作の範囲を守る', async ({ value, year, month, disabled }) => {
    renderReportRoutes([`/tax-reports?month=${value}`]);
    expect(screen.getByTestId('tax-month-picker').dataset.value).toBe(value);
    expect(screen.getByRole('button', { name: disabled }).hasAttribute('disabled')).toBe(true);
    await waitFor(() => expect(status).toHaveBeenLastCalledWith(year, month));
  });

  it('未確認の生成済み版では、主操作として固定版の内容確認へ進める', async () => {
    renderPage();

    const review = await screen.findByRole('link', { name: '内容を見る' });
    expect(review.getAttribute('href')).toBe('/tax-reports/2026/7/review?version=4');
    expect(screen.queryByRole('button', { name: '送付済にする' })).toBeNull();
    expect(await screen.findByText('確認事項なし')).toBeTruthy();
    expect(screen.getByText('内容確認待ち')).toBeTruthy();
  });

  it('確認済みの生成版は、同じ画面を送付内容の確認として明示する', async () => {
    status.mockResolvedValue({ data: generatedStatus({ reviewedAt: '2026-08-24T13:00:00', reviewedBy: '管理者', canSend: true }) } as never);
    renderPage();

    const review = await screen.findByRole('link', { name: '送信内容を確認' });
    expect(review.getAttribute('href')).toBe('/tax-reports/2026/7/review?version=4');
    expect(screen.getByText('送信準備完了')).toBeTruthy();
  });

  it('確認済みでも canSend が false なら、送信可能とは表示しない', async () => {
    status.mockResolvedValue({ data: generatedStatus({ reviewedAt: '2026-08-24T13:00:00', reviewedBy: '管理者', canSend: false }) } as never);
    renderPage();

    expect(await screen.findByText('送信状態を確認')).toBeTruthy();
    expect(screen.getByText('送信不可')).toBeTruthy();
    expect(screen.queryByText('送信可能', { exact: true })).toBeNull();
  });

  it('一覧では判断に必要な状態だけを先に出し、検査・補完・全ファイル・履歴は閉じた詳細に収める', async () => {
    renderPage();

    await screen.findByRole('link', { name: '内容を見る' });
    expect(screen.getByText('提出ファイル')).toBeTruthy();
    const zipDownload = screen.getByRole('button', { name: 'ダウンロード' });
    expect(zipDownload?.className).toContain('min-h-[44px]');
    expect(screen.queryByText('仕入伝票')).toBeNull();
    expect(screen.queryByText('生成履歴')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '生成・検査を開く' }));
    expect(await screen.findByRole('region', { name: '生成・検査・補完・履歴' })).toBeTruthy();
    expect(screen.getByText('仕入伝票')).toBeTruthy();
    expect(screen.getByText('生成履歴')).toBeTruthy();
  });

  // 預検 19（裁定 261・売鉄記録 第 3 便 B）: 送付の印が無い月でも、前の版の後に売鉄伝票を直していれば理由を書いてから作る
  it('前の版の後に直した売鉄伝票が在る月は、理由を書くまで作れず、書いた理由を付けて作成を送る', async () => {
    preflight.mockResolvedValue({ data: { canGenerate: true, checks: [
      { code: 'SALE_CORRECTED_AFTER_REPORT', severity: 'WARNING', message: '第 4 版を作った後に直した売鉄伝票', count: 2, sampleSlipNos: [38011, 38012] },
    ] } } as never);
    vi.mocked(taxReportApi.generate).mockResolvedValue({ data: { reportId: 9, version: 5, status: 'GENERATED', files: [], checks: [] } } as never);
    renderPage();
    await screen.findByRole('link', { name: '内容を見る' });
    fireEvent.click(screen.getByRole('button', { name: '生成・検査を開く' }));

    const reason = await screen.findByLabelText('修正理由 *');
    const generate = screen.getByRole('button', { name: /5ファイル生成/ }) as HTMLButtonElement;
    // 送付済みではないので、釦の名前は「修正版」にしない（ファイル名も状態も変わらない）
    expect(screen.queryByRole('button', { name: /修正版を生成/ })).toBeNull();
    expect(generate.disabled).toBe(true);
    expect(generate.title).toBe('修正理由を入力してください');

    fireEvent.change(reason, { target: { value: ' 仕切書に合わせて直した ' } });
    expect(generate.disabled).toBe(false);
    fireEvent.click(generate);
    fireEvent.click(await screen.findByRole('button', { name: '警告を確認して続行' }));

    await waitFor(() => expect(taxReportApi.generate).toHaveBeenCalledWith(2026, 7, { force: true, correctionReason: '仕切書に合わせて直した' }));
  });

  it('直した売鉄伝票が無い月は、理由の欄を出さず、理由なしで作成を送る（従来どおり）', async () => {
    vi.mocked(taxReportApi.generate).mockResolvedValue({ data: { reportId: 9, version: 5, status: 'GENERATED', files: [], checks: [] } } as never);
    renderPage();
    await screen.findByRole('link', { name: '内容を見る' });
    fireEvent.click(screen.getByRole('button', { name: '生成・検査を開く' }));
    const generate = await screen.findByRole('button', { name: /5ファイル生成/ }) as HTMLButtonElement;
    await waitFor(() => expect(generate.disabled).toBe(false));
    expect(screen.queryByLabelText('修正理由 *')).toBeNull();

    fireEvent.click(generate);

    await waitFor(() => expect(taxReportApi.generate).toHaveBeenCalledWith(2026, 7, { force: undefined, correctionReason: undefined }));
  });

  it('理由を書いて作成できたら預検をやり直し、もう要らない理由の欄を残さない', async () => {
    preflight.mockResolvedValue({ data: { canGenerate: true, checks: [
      { code: 'SALE_CORRECTED_AFTER_REPORT', severity: 'WARNING', message: '第 4 版を作った後に直した売鉄伝票', count: 1, sampleSlipNos: [38011] },
    ] } } as never);
    vi.mocked(taxReportApi.generate).mockResolvedValue({ data: { reportId: 9, version: 5, status: 'GENERATED', files: [], checks: [] } } as never);
    renderPage();
    await screen.findByRole('link', { name: '内容を見る' });
    fireEvent.click(screen.getByRole('button', { name: '生成・検査を開く' }));
    fireEvent.change(await screen.findByLabelText('修正理由 *'), { target: { value: '仕切書に合わせて直した' } });
    // 作った版の後には、直した伝票はもう無い
    preflight.mockResolvedValue({ data: { checks: [], canGenerate: true } } as never);
    const before = preflight.mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: /5ファイル生成/ }));
    fireEvent.click(await screen.findByRole('button', { name: '警告を確認して続行' }));

    await waitFor(() => expect(screen.queryByLabelText('修正理由 *')).toBeNull());
    expect(preflight.mock.calls.length).toBe(before + 1);
    const again = screen.getByRole('button', { name: /5ファイル生成/ }) as HTMLButtonElement;
    await waitFor(() => expect(again.disabled).toBe(false));
  });

  it('画面の預検が古いまま作成して「訂正理由を書いてから」と断られたら、預検をやり直して理由の欄を出す', async () => {
    vi.mocked(taxReportApi.generate).mockRejectedValue({ isAxiosError: true, response: { status: 400, data: {
      message: '前の版を作った後に直した売鉄伝票が 2 枚あります。訂正理由（correctionReason）を書いてから作成してください',
    } } });
    renderPage();
    await screen.findByRole('link', { name: '内容を見る' });
    fireEvent.click(screen.getByRole('button', { name: '生成・検査を開く' }));
    const generate = await screen.findByRole('button', { name: /5ファイル生成/ }) as HTMLButtonElement;
    await waitFor(() => expect(generate.disabled).toBe(false));
    expect(screen.queryByLabelText('修正理由 *')).toBeNull();
    // 預検の後で誰かが売鉄伝票を直した
    preflight.mockResolvedValue({ data: { canGenerate: true, checks: [
      { code: 'SALE_CORRECTED_AFTER_REPORT', severity: 'WARNING', message: '第 4 版を作った後に直した売鉄伝票', count: 2, sampleSlipNos: [38011, 38012] },
    ] } } as never);
    const before = preflight.mock.calls.length;

    fireEvent.click(generate);

    expect(await screen.findByLabelText('修正理由 *')).toBeTruthy();
    expect(preflight.mock.calls.length).toBe(before + 1);
  });

  it('理由の欄が出ていて理由を付けて送ったのに 400 で断られたときは、預検をやり直さない（欄はもう在る・書いた理由を残す）', async () => {
    preflight.mockResolvedValue({ data: { canGenerate: true, checks: [
      { code: 'SALE_CORRECTED_AFTER_REPORT', severity: 'WARNING', message: '第 4 版を作った後に直した売鉄伝票', count: 1, sampleSlipNos: [38011] },
    ] } } as never);
    vi.mocked(taxReportApi.generate).mockRejectedValue({ isAxiosError: true, response: { status: 400, data: { message: '作成できませんでした' } } });
    renderPage();
    await screen.findByRole('link', { name: '内容を見る' });
    fireEvent.click(screen.getByRole('button', { name: '生成・検査を開く' }));
    const reason = await screen.findByLabelText('修正理由 *') as HTMLInputElement;
    fireEvent.change(reason, { target: { value: '仕切書に合わせて直した' } });
    const before = preflight.mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: /5ファイル生成/ }));
    fireEvent.click(await screen.findByRole('button', { name: '警告を確認して続行' }));

    await waitFor(() => expect(taxReportApi.generate).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((screen.getByRole('button', { name: /5ファイル生成/ }) as HTMLButtonElement).disabled).toBe(false));
    expect(preflight.mock.calls.length).toBe(before);
    expect((screen.getByLabelText('修正理由 *') as HTMLInputElement).value).toBe('仕切書に合わせて直した');
  });

  it('年月カレンダーは業務で扱う範囲外の年月を選ばせない', async () => {
    renderPage();

    await screen.findByRole('link', { name: '内容を見る' });
    // 2000 年の盤まで送って、それより前へは進めない
    pickMonthIn(screen.getByTestId('tax-month-picker'), '2000-01');
    fireEvent.click(screen.getByTestId('tax-month-picker'));
    expect((screen.getByTestId('date-panel').querySelector('[data-panel-nav="-1"]') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    pickMonthIn(screen.getByTestId('tax-month-picker'), '2100-12');
    fireEvent.click(screen.getByTestId('tax-month-picker'));
    expect((screen.getByTestId('date-panel').querySelector('[data-panel-nav="1"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('前月・翌月ボタンでも業務で扱う年月の範囲を越えない', async () => {
    renderPage();

    await screen.findByRole('link', { name: '内容を見る' });
    const monthPicker = screen.getByTestId('tax-month-picker');

    pickMonthIn(monthPicker, '2000-01');
    expect(screen.getByRole('button', { name: '前月' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: '翌月' }).hasAttribute('disabled')).toBe(false);

    pickMonthIn(monthPicker, '2100-12');
    expect(screen.getByRole('button', { name: '前月' }).hasAttribute('disabled')).toBe(false);
    expect(screen.getByRole('button', { name: '翌月' }).hasAttribute('disabled')).toBe(true);
  });

  it('外側の状態カードは確認状況を色だけに頼らず、確認事項なしと件数を短く示す', async () => {
    preflight.mockResolvedValue({ data: { checks: [
      { code: 'UNPAID_PAYABLE', severity: 'WARNING', message: '未払があります', count: 3 },
      { code: 'MISSING_DAILY_CLOSE', severity: 'WARNING', message: '未締め日があります', count: 7 },
    ], canGenerate: true } } as never);
    renderPage();

    await screen.findByText('確認事項 2件');
    expect(screen.queryByRole('region', { name: '生成・検査・補完・履歴' })).toBeNull();
  });

  it('API がゼロ件チェックを返しても、外側の状態カードは確認事項なしと表示する', async () => {
    preflight.mockResolvedValue({ data: { checks: [{ code: 'UNPAID_PAYABLE', severity: 'WARNING', message: '未払があります', count: 0 }], canGenerate: true } } as never);
    renderPage();

    await screen.findByText('確認事項なし');
    expect(screen.queryByText('確認事項 0件')).toBeNull();
  });

  it('チェック結果は問題のある項目だけを先に見せ、0件項目は利用者が求めた時だけ表示する', async () => {
    preflight.mockResolvedValue({ data: { checks: [
      { code: 'MISSING_DAILY_CLOSE', severity: 'WARNING', message: '未締め日があります', count: 7 },
      { code: 'UNPAID_PAYABLE', severity: 'WARNING', message: '未払があります', count: 3 },
      { code: 'ZERO_AMOUNT', severity: 'ERROR', message: '金額がゼロです', count: 0 },
    ], canGenerate: true } } as never);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: '生成・検査を開く' }));
    expect(await screen.findByText('確認事項 2項目・延べ10件')).toBeTruthy();
    expect(screen.queryByText('未締め日があります')).toBeNull();
    expect(screen.queryByText('金額がゼロです')).toBeNull();

    const openResults = screen.getByRole('button', { name: 'チェック結果を開く' });
    const rerun = screen.getByRole('button', { name: '再実行' });
    expect(openResults.className).toContain('min-h-[44px]');
    expect(rerun.className).toContain('min-h-[44px]');

    fireEvent.click(openResults);
    expect(await screen.findByText('未締め日があります')).toBeTruthy();
    expect(screen.getByText('未払があります')).toBeTruthy();
    expect(screen.queryByText('金額がゼロです')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'すべてのチェック項目を見る（3項目）' }));
    expect(await screen.findByText('金額がゼロです')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'チェック結果を閉じる' }));
    fireEvent.click(screen.getByRole('button', { name: 'チェック結果を開く' }));
    expect(await screen.findByText('未締め日があります')).toBeTruthy();
    expect(screen.queryByText('金額がゼロです')).toBeNull();
  });

  it('全チェックが0件なら中立の問題なし要約にし、展開した0件行にも警告色を付けない', async () => {
    preflight.mockResolvedValue({ data: { checks: [
      { code: 'ZERO_AMOUNT', severity: 'ERROR', message: '金額がゼロです', count: 0 },
      { code: 'UNPAID_PAYABLE', severity: 'WARNING', message: '未払があります', count: 0 },
    ], canGenerate: true } } as never);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: '生成・検査を開く' }));
    const summary = await screen.findByText('2項目を確認・問題なし');
    expect(summary.className).not.toMatch(/red|amber/);
    expect(screen.queryByText('金額がゼロです')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'チェック結果を開く' }));
    expect(await screen.findByText('問題は見つかりませんでした')).toBeTruthy();
    expect(screen.queryByText('金額がゼロです')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'すべてのチェック項目を見る（2項目）' }));
    const zeroMessage = await screen.findByText('金額がゼロです');
    const zeroRow = zeroMessage.closest('li');
    expect(zeroRow?.className).not.toMatch(/red|amber/);
    expect(zeroMessage.className).not.toMatch(/red|amber/);
    expect(zeroRow?.textContent).toContain('0件');
  });

  it('問題行は視覚的な強調と読み上げ用の重大度を両方持つ', async () => {
    preflight.mockResolvedValue({ data: { checks: [
      { code: 'ZERO_AMOUNT', severity: 'ERROR', message: '金額がゼロです', count: 2 },
      { code: 'UNPAID_PAYABLE', severity: 'WARNING', message: '未払があります', count: 1 },
    ], canGenerate: true } } as never);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: '生成・検査を開く' }));
    fireEvent.click(await screen.findByRole('button', { name: 'チェック結果を開く' }));

    expect((await screen.findByText('金額がゼロです')).className).toContain('accent-red');
    expect(screen.getByText('未払があります').className).toContain('accent-amber');
    expect(screen.getByText('エラー').className).toContain('sr-only');
    expect(screen.getByText('注意').className).toContain('sr-only');
  });

  it('再実行中は前回のチェック結果を現在の結果として残さない', async () => {
    let resolveNext!: (value: unknown) => void;
    preflight
      .mockResolvedValueOnce({ data: { checks: [
        { code: 'UNPAID_PAYABLE', severity: 'WARNING', message: '前回の未払結果', count: 1 },
      ], canGenerate: true } } as never)
      .mockReturnValueOnce(new Promise((resolve) => { resolveNext = resolve; }) as never);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: '生成・検査を開く' }));
    fireEvent.click(await screen.findByRole('button', { name: 'チェック結果を開く' }));
    expect(await screen.findByText('前回の未払結果')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '再実行' }));
    expect(await screen.findByText('チェック中…')).toBeTruthy();
    expect(screen.queryByText('前回の未払結果')).toBeNull();
    expect(screen.queryByRole('button', { name: 'チェック結果を閉じる' })).toBeNull();

    resolveNext({ data: { checks: [], canGenerate: true } });
  });

  it('再実行に失敗しても前回の結果を現在の結果として復活させない', async () => {
    preflight
      .mockResolvedValueOnce({ data: { checks: [
        { code: 'UNPAID_PAYABLE', severity: 'WARNING', message: '前回の未払結果', count: 1 },
      ], canGenerate: true } } as never)
      .mockRejectedValueOnce(new Error('network error'));
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: '生成・検査を開く' }));
    fireEvent.click(await screen.findByRole('button', { name: 'チェック結果を開く' }));
    expect(await screen.findByText('前回の未払結果')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '再実行' }));

    expect(await screen.findAllByText('確認できませんでした')).toHaveLength(2);
    expect(screen.queryByText('前回の未払結果')).toBeNull();
  });

  it('事前チェックの取得失敗を概覧と詳細で同じに示し、再試行で回復できる', async () => {
    preflight.mockRejectedValueOnce(new Error('network error'));
    renderPage();

    expect(await screen.findByText('確認できませんでした')).toBeTruthy();
    expect(screen.queryByText('確認中')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '生成・検査を開く' }));
    expect(screen.getAllByText('確認できませんでした')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: '再試行' }));
    expect(await screen.findByText('チェック完了・問題なし')).toBeTruthy();
    expect(screen.getByText('確認事項なし')).toBeTruthy();
  });

  it('送信先は取得中と、取得後に実際に未設定だった状態を分けて示す', async () => {
    let resolveRecipient!: (value: Awaited<ReturnType<typeof taxReportApi.getTaxReportRecipient>>) => void;
    getRecipient.mockReturnValue(new Promise((resolve) => { resolveRecipient = resolve; }));
    renderPage();

    expect(await screen.findByText('読み込み中…')).toBeTruthy();
    expect(screen.queryByText('未設定')).toBeNull();

    await act(async () => {
      resolveRecipient({ data: { email: '' } } as never);
    });
    expect(await screen.findByText('未設定')).toBeTruthy();
  });

  it('送信先の取得失敗を未設定と誤報しない', async () => {
    getRecipient.mockRejectedValueOnce(new Error('network error'));
    renderPage();

    expect(await screen.findByText('取得できませんでした')).toBeTruthy();
    expect(screen.queryByText('未設定')).toBeNull();
  });

  it('主画面で税理士専用宛先を設定でき、一般通知設定へ回り道させない', async () => {
    getRecipient.mockResolvedValueOnce({ data: { email: '' } } as never);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: '宛先を設定' }));
    const input = screen.getByRole('textbox', { name: '税理士の正式宛先' });
    expect((input as HTMLInputElement).maxLength).toBe(320);
    fireEvent.change(input, { target: { value: ' new-accountant@example.jp ' } });
    fireEvent.click(screen.getByRole('button', { name: '保存する' }));

    await waitFor(() => expect(saveRecipient).toHaveBeenCalledWith({ email: 'new-accountant@example.jp' }));
    expect(await screen.findByText('new-accountant@example.jp')).toBeTruthy();
    expect(screen.queryByRole('link', { name: '設定を見る' })).toBeNull();
  });

  it('検査が完了するまでは、外側の状態カードに確認中を表示する', async () => {
    const pending = new Promise<Awaited<ReturnType<typeof taxReportApi.runPreflight>>>(() => undefined);
    preflight.mockReturnValue(pending);
    renderPage();

    expect(await screen.findByText('確認中')).toBeTruthy();
  });

  it('元データが古くなった版では、確認や送付を促さず再生成を明示する', async () => {
    status.mockResolvedValue({ data: generatedStatus({ contentStale: true }) } as never);
    renderPage();

    await waitFor(() => expect(screen.getByText('再生成が必要')).toBeTruthy());
    expect(screen.getByText('送信不可')).toBeTruthy();
    expect(screen.queryByRole('link', { name: '内容を見る' })).toBeNull();
  });

  it('古い版の ZIP は説明の行をその場で差し替えて知らせ、ダウンロードは止めない', async () => {
    status.mockResolvedValue({ data: generatedStatus({ contentStale: true }) } as never);
    renderPage();

    const hint = await screen.findByTestId('tax-zip-stale');
    expect(hint.textContent).toContain('この ZIP は古い内容です');
    expect(screen.queryByText(/3 ファイル|threeFile/)).toBeNull();
    const zipRow = hint.closest('div.grid') as HTMLElement;
    expect((within(zipRow).getByRole('button') as HTMLButtonElement).disabled).toBe(false);
  });

  it('新しい版の ZIP には古いという提示を出さない', async () => {
    status.mockResolvedValue({ data: generatedStatus({ contentStale: false }) } as never);
    renderPage();

    await waitFor(() => expect(screen.getByRole('link', { name: '内容を見る' })).toBeTruthy());
    expect(screen.queryByTestId('tax-zip-stale')).toBeNull();
  });

  describe('ZIP を落としたときの古いという提示', () => {
    const originalCreate = window.URL.createObjectURL;
    const originalRevoke = window.URL.revokeObjectURL;
    beforeEach(() => {
      window.URL.createObjectURL = vi.fn(() => 'blob:test');
      window.URL.revokeObjectURL = vi.fn();
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      vi.mocked(taxReportApi.downloadFile).mockResolvedValue({ data: new Blob(['x']), headers: {} } as never);
    });
    afterEach(() => {
      window.URL.createObjectURL = originalCreate;
      window.URL.revokeObjectURL = originalRevoke;
      vi.restoreAllMocks();
    });

    const files = [
      { fileType: 'ZIP', fileName: '202607_tax-report.zip', byteSize: 32000, rowCount: null },
    ];
    const zipButton = async () => {
      const zipName = await screen.findAllByText('202607_tax-report.zip');
      return within(zipName[0].closest('div.grid') as HTMLElement).getByRole('button') as HTMLButtonElement;
    };

    it('古い版の ZIP は落とせて、落とした時にも知らせる', async () => {
      const warning = vi.spyOn(toast, 'warning');
      status.mockResolvedValue({ data: generatedStatus({ contentStale: true, files }) } as never);
      renderPage();

      fireEvent.click(await zipButton());

      await waitFor(() => expect(taxReportApi.downloadFile).toHaveBeenCalled());
      await waitFor(() => expect(warning).toHaveBeenCalledWith(expect.stringContaining('この ZIP は古い内容です')));
    });

    it('新しい版の ZIP では知らせない', async () => {
      const warning = vi.spyOn(toast, 'warning');
      status.mockResolvedValue({ data: generatedStatus({ contentStale: false, files }) } as never);
      renderPage();

      fireEvent.click(await zipButton());

      await waitFor(() => expect(window.URL.revokeObjectURL).toHaveBeenCalled());
      expect(warning).not.toHaveBeenCalled();
    });
  });

  it('主操作は中英文に切り替わり、検査のサーバー文と凍結ファイル名は原値を保つ', async () => {
    useLayoutStore.setState({ locale: 'zh-CN' });
    preflight.mockResolvedValue({ data: { checks: [
      { code: 'UNPAID_PAYABLE', severity: 'WARNING', message: '未払があります', count: 2 },
    ], canGenerate: true } } as never);
    renderPage();

    expect(await screen.findByRole('heading', { name: '税务师提交资料' })).toBeTruthy();
    expect(screen.getAllByText('202607_tax-report.zip').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '打开生成与检查' }));
    expect(await screen.findByRole('heading', { name: /^事前检查/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '打开检查结果' }));
    expect(await screen.findByText('未払があります')).toBeTruthy();

    act(() => useLayoutStore.setState({ locale: 'en-US' }));
    expect(await screen.findByRole('heading', { name: 'Accountant submission' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /^Preflight check/ })).toBeTruthy();
    expect(screen.getAllByText('202607_tax-report.zip').length).toBeGreaterThan(0);
    expect(screen.getByText('未払があります')).toBeTruthy();
  });

  it('履歴退避済みの月は凍結帯を出し、件数タイルは隠す', async () => {
    status.mockResolvedValue({ data: generatedStatus({ archivedMonth: true, version: 2 }) } as never);
    renderPage();

    await screen.findByRole('link', { name: '内容を見る' });
    fireEvent.click(screen.getByRole('button', { name: '生成・検査を開く' }));
    await screen.findByRole('region', { name: '生成・検査・補完・履歴' });

    expect(screen.getByTestId('tax-report-archived-banner')).toBeTruthy();
    expect(screen.queryByText('仕入伝票')).toBeNull();
    // 安全上の意味を持つ唯一の前端の門: 凍結月は生成できない
    expect(screen.getByRole('button', { name: '5ファイル生成' }).hasAttribute('disabled')).toBe(true);
  });
});
