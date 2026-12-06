// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import HonninBulkSection from './HonninBulkSection';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { honninBulkApi, bulkErrorMessage } from '../../api/honninBulk';
import { uiPrefsApi } from '../../api/uiPrefs';
import { downloadBlob } from '../../utils/downloadBlob';
import type { BulkHistoryRow, BulkPlan } from '../../utils/honninBulk';

vi.mock('../../api/honninBulk', () => ({
  honninBulkApi: { plan: vi.fn(), day: vi.fn(), history: vi.fn() },
  bulkErrorMessage: vi.fn(),
}));
vi.mock('../../api/uiPrefs', () => ({ uiPrefsApi: { get: vi.fn(), put: vi.fn() } }));
vi.mock('../../utils/downloadBlob', () => ({ downloadBlob: vi.fn() }));

const plan = vi.mocked(honninBulkApi.plan);
const day = vi.mocked(honninBulkApi.day);
const history = vi.mocked(honninBulkApi.history);
const download = vi.mocked(downloadBlob);

/** 架空の 10 月の頭 4 日。10/03 は 0 件（ファイルにならない） */
const PLAN: BulkPlan = {
  from: '2026-10-01', to: '2026-10-31', total: 9, files: 3,
  days: [
    { date: '2026-10-01', count: 4, slipNoFrom: 90802, slipNoTo: 90805 },
    { date: '2026-10-02', count: 3, slipNoFrom: 90806, slipNoTo: 90808 },
    { date: '2026-10-03', count: 0 },
    { date: '2026-10-04', count: 2, slipNoFrom: 90809, slipNoTo: 90810 },
  ],
  excluded: { voided: 2, sale: 7, unprinted: 0, deleted: 0, notInLedger: 0 },
};

const HISTORY: BulkHistoryRow = {
  batchId: '11111111-2222-3333-4444-555555555555', startedAt: '2026-11-02T17:40:12', operatorName: '見本 花子',
  from: '2026-10-16', to: '2026-10-31', format: 'PDF', slips: 1012, filesDone: 14, files: 14, lastDay: '2026-10-31',
};

const ok = (count: number, extra: Record<string, string> = {}) => ({
  data: new Blob(['%PDF-架空']),
  headers: {
    'x-honnin-count': String(count),
    'content-disposition': `attachment; filename*=UTF-8''%E6%9C%AC%E4%BA%BA_${count}.pdf`,
    ...extra,
  },
});

const row = (date: string) => screen.getByTestId(`honnin-bulk-row-${date}`);
const runButton = () => screen.getByTestId('honnin-bulk-run') as HTMLButtonElement;
const text = (id: string) => screen.getByTestId(id).textContent ?? '';

/** 先月（＝2026-10）を選んで、一覧が出るまで待つ */
async function pickLastMonth() {
  fireEvent.click(screen.getByText('先月'));
  await waitFor(() => expect(row('2026-10-01')).toBeTruthy());
}

describe('法定台帳の「本人確認書をまとめて落とす」', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 18, 10, 0, 0));
    useLayoutStore.setState({ locale: 'ja-JP' } as never);
    vi.mocked(uiPrefsApi.get).mockResolvedValue(null as never);
    vi.mocked(uiPrefsApi.put).mockResolvedValue({ data: { updatedAt: '' } } as never);
    plan.mockResolvedValue({ data: PLAN } as never);
    history.mockResolvedValue({ data: [] } as never);
    day.mockImplementation(req => Promise.resolve(
      ok(PLAN.days.find(d => d.date === (req as { date: string }).date)?.count ?? 0)) as never);
    vi.mocked(bulkErrorMessage).mockImplementation(async (_e, fallback) => fallback);
  });

  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('最初は期間が空。件数を聞きに行かず、主釦は押せず、理由を言う。記録は「まだ」', async () => {
    render(<HonninBulkSection />);
    await waitFor(() => expect(history).toHaveBeenCalledTimes(1));
    expect(plan).not.toHaveBeenCalled();
    expect(runButton().disabled).toBe(true);
    expect(runButton().textContent).toBe('まとめて落とす');
    expect(text('honnin-bulk-why')).toBe('期間を選ぶと押せます');
    expect(text('honnin-bulk-scope')).toBe('期間を選ぶと件数が出ます');
    expect(text('honnin-bulk-list')).toContain('期間を選んでください');
    await waitFor(() => expect(text('honnin-bulk-previous')).toBe('まだ一度も落としていません'));
    expect(text('honnin-bulk-history')).toBe('まだ記録がありません');
  });

  it('🔴 記録が読めなかったときに「まだ一度も」と言わない', async () => {
    history.mockRejectedValue(new Error('down'));
    render(<HonninBulkSection />);
    await waitFor(() => expect(text('honnin-bulk-previous')).toBe('前回の記録を読めませんでした'));
    expect(text('honnin-bulk-history')).toBe('記録を読めませんでした');
  });

  it('前回の一行と記録の表（済 14/14）', async () => {
    history.mockResolvedValue({ data: [HISTORY] } as never);
    render(<HonninBulkSection />);
    await waitFor(() => expect(text('honnin-bulk-previous')).toBe('前回は 10/31 まで落としました（11/02 見本 花子）'));
    const h = text('honnin-bulk-history');
    expect(h).toContain('11/02 17:40');
    expect(h).toContain('10/16〜10/31');
    expect(h).toContain('1,012 件');
    expect(h).toContain('済 14/14');
  });

  it('「先月」で先月ぶんの件数を聞き、日ごとの一覧・対象の件数・釦のファイル数を出す。0 件の日は釦なし', async () => {
    render(<HonninBulkSection />);
    await pickLastMonth();
    expect(plan).toHaveBeenCalledWith('2026-10-01', '2026-10-31');
    expect(text('honnin-bulk-scope')).toBe('対象 9 件・3 ファイル（作廃 2・売却 7 は含めません）');
    expect(row('2026-10-01').textContent).toContain('10/01（木）');
    expect(row('2026-10-01').textContent).toContain('No.90802〜90805');
    expect(row('2026-10-01').textContent).toContain('この日だけ');
    expect(row('2026-10-03').textContent).toContain('ファイルなし');
    expect(row('2026-10-03').querySelector('button')).toBeNull();
    expect(runButton().disabled).toBe(false);
    expect(runButton().textContent).toBe('まとめて落とす（3 ファイル）');
    expect(text('honnin-bulk-why')).toBe('');
  });

  it('始まりの日だけ入れた段階では件数を聞きに行かない。終わりも入れたら聞く', async () => {
    render(<HonninBulkSection />);
    const from = screen.getByTestId('honnin-bulk-from') as HTMLInputElement;
    const to = screen.getByTestId('honnin-bulk-to') as HTMLInputElement;
    fireEvent.change(from, { target: { value: '2026-10-01' } });
    fireEvent.blur(from);
    await act(async () => { await Promise.resolve(); });
    expect(from.value).toBe('2026/10/01');
    expect(plan).not.toHaveBeenCalled();
    expect(runButton().disabled).toBe(true);
    expect(text('honnin-bulk-why')).toBe('期間を選ぶと押せます');
    fireEvent.change(to, { target: { value: '2026-10-31' } });
    fireEvent.blur(to);
    await waitFor(() => expect(plan).toHaveBeenCalledWith('2026-10-01', '2026-10-31'));
  });

  it('🔴 366 日を超える期間は件数を聞きに行かず、押せない理由を言う（後端へ断られに行かない）', async () => {
    render(<HonninBulkSection />);
    const from = screen.getByTestId('honnin-bulk-from') as HTMLInputElement;
    const to = screen.getByTestId('honnin-bulk-to') as HTMLInputElement;
    fireEvent.change(from, { target: { value: '2025-01-01' } });
    fireEvent.blur(from);
    fireEvent.change(to, { target: { value: '2026-10-31' } });
    fireEvent.blur(to);
    await waitFor(() => expect(text('honnin-bulk-why')).toBe('期間は 366 日までです。分けて落としてください'));
    await act(async () => { await Promise.resolve(); });
    expect(plan).not.toHaveBeenCalled();
    expect(runButton().disabled).toBe(true);
    expect(text('honnin-bulk-list')).toContain('期間を選んでください');
  });

  it('件数を読めなかったら押せず、一覧の「読み直す」でもう一度聞く', async () => {
    plan.mockRejectedValueOnce(new Error('down'));
    render(<HonninBulkSection />);
    fireEvent.click(screen.getByText('先月'));
    await waitFor(() => expect(text('honnin-bulk-scope')).toBe('件数を読めませんでした'));
    expect(runButton().disabled).toBe(true);
    fireEvent.click(screen.getByText('読み直す'));
    await waitFor(() => expect(row('2026-10-01')).toBeTruthy());
    expect(plan).toHaveBeenCalledTimes(2);
  });

  it('対象が 1 件も無い期間は一覧を出さず、何を含めていないかを言う', async () => {
    plan.mockResolvedValue({ data: {
      ...PLAN, total: 0, files: 0, days: [{ date: '2026-10-03', count: 0 }],
      excluded: { voided: 0, sale: 3, unprinted: 1, deleted: 0, notInLedger: 0 },
    } } as never);
    render(<HonninBulkSection />);
    fireEvent.click(screen.getByText('先月'));
    await waitFor(() => expect(text('honnin-bulk-list')).toContain('この期間に対象の伝票はありません'));
    expect(text('honnin-bulk-list')).toContain('売却 3・未印刷 1 は含めていません');
    expect(runButton().disabled).toBe(true);
    expect(text('honnin-bulk-why')).toBe('この期間は落とす物がありません');
  });

  it('🔴 まとめて落とす: ファイルになる日だけ、上から 1 本ずつ、同じ batchId で。落としたら行は「済」、記録を読み直す', async () => {
    render(<HonninBulkSection />);
    await pickLastMonth();
    fireEvent.click(runButton());
    await waitFor(() => expect(text('honnin-bulk-progress')).toBe('3 / 3 ファイル済。全部落とせました'));

    expect(day.mock.calls.map(c => c[0].date)).toEqual(['2026-10-01', '2026-10-02', '2026-10-04']);
    const ids = new Set(day.mock.calls.map(c => c[0].batchId));
    expect(ids.size).toBe(1);
    expect([...ids][0]).toMatch(/^[0-9a-fA-F-]{36}$/);
    expect(day.mock.calls[0][0]).toMatchObject({ format: 'PDF', from: '2026-10-01', to: '2026-10-31', files: 3 });
    expect(download).toHaveBeenCalledTimes(3);
    // ファイル名は後端が言ってきた名前を渡す（画面で組み立てた名前は予備）
    expect(download.mock.calls[0][1]).toBe('application/pdf');
    expect(download.mock.calls[0][2]).toBe('本人確認書_2026-10-01_4件.pdf');
    expect(download.mock.calls[0][3]).toContain("filename*=UTF-8''");
    expect(row('2026-10-01').dataset.status).toBe('done');
    expect(row('2026-10-01').textContent).toContain('もう一度');
    expect(history).toHaveBeenCalledTimes(2);
    expect(runButton().textContent).toBe('もう一度ぜんぶ落とす（3 ファイル）');
  });

  it('🔴 1 日失敗しても残りは落とす。理由をその行に出し、主釦は失敗した日だけを同じ batchId でやり直す', async () => {
    vi.mocked(bulkErrorMessage).mockResolvedValue('いま別のまとめ落としが動いています');
    day.mockImplementationOnce(() => Promise.resolve(ok(4)) as never)
      .mockImplementationOnce(() => Promise.reject(new Error('409')) as never);
    render(<HonninBulkSection />);
    await pickLastMonth();
    fireEvent.click(runButton());
    await waitFor(() => expect(text('honnin-bulk-progress')).toContain('2 / 3 済・1 日失敗（10/02）'));

    expect(day).toHaveBeenCalledTimes(3);
    expect(download).toHaveBeenCalledTimes(2);
    expect(row('2026-10-02').dataset.status).toBe('fail');
    expect(row('2026-10-02').textContent).toContain('いま別のまとめ落としが動いています');
    expect(row('2026-10-02').textContent).toContain('やり直す');
    expect(runButton().textContent).toBe('まとめて落とす（1 ファイル）');

    fireEvent.click(runButton());
    await waitFor(() => expect(text('honnin-bulk-progress')).toBe('3 / 3 ファイル済。全部落とせました'));
    expect(day).toHaveBeenCalledTimes(4);
    expect(day.mock.calls[3][0].date).toBe('2026-10-02');
    expect(day.mock.calls[3][0].batchId).toBe(day.mock.calls[0][0].batchId);
  });

  it('紙を作れず入らなかった伝票は、その行で番号を言い、件数は実際に入った数にする', async () => {
    day.mockImplementationOnce(() => Promise.resolve(ok(2, { 'x-honnin-skipped': '90803,90805' })) as never);
    render(<HonninBulkSection />);
    await pickLastMonth();
    fireEvent.click(row('2026-10-01').querySelector('button')!);
    await waitFor(() => expect(row('2026-10-01').dataset.status).toBe('done'));
    expect(row('2026-10-01').textContent).toContain('No.90803・90805 は紙を作れず入っていません');
    expect(row('2026-10-01').textContent).toContain('2 件');
    // 「この日だけ」は 1 本だけ
    expect(day).toHaveBeenCalledTimes(1);
    expect(text('honnin-bulk-progress')).toContain('1 / 3 ファイル済');
  });

  it('🔴 中断はいまの 1 本が済んでから止まる（途中で切らない）。走っている間は期間・形式・他の行を触れない', async () => {
    let release: (v: unknown) => void = () => {};
    day.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }) as never);
    render(<HonninBulkSection />);
    await pickLastMonth();
    fireEvent.click(runButton());
    await waitFor(() => expect(row('2026-10-01').dataset.status).toBe('run'));

    expect(runButton().disabled).toBe(true);
    expect(runButton().textContent).toBe('落としています… 0 / 3');
    expect(text('honnin-bulk-progress')).toContain('いま 10/01（木） を作っています');
    expect((screen.getByText('先月') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('honnin-bulk-format-ZIP') as HTMLButtonElement).disabled).toBe(true);
    expect((row('2026-10-02').querySelector('button') as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByTestId('honnin-bulk-stop'));
    expect(text('honnin-bulk-progress')).toContain('いまの 1 ファイルが済んだら止まります');
    await act(async () => { release(ok(4)); });
    await waitFor(() => expect(runButton().disabled).toBe(false));

    expect(day).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledTimes(1);
    expect(row('2026-10-01').dataset.status).toBe('done');
    expect(row('2026-10-02').dataset.status).toBe('wait');
    expect(runButton().textContent).toBe('まとめて落とす（2 ファイル）');
  });

  it('ZIP を選ぶと ZIP で頼む。形式を変えたら別の回（batchId を振り直し、行は待ちへ戻る）', async () => {
    render(<HonninBulkSection />);
    await pickLastMonth();
    fireEvent.click(row('2026-10-01').querySelector('button')!);
    await waitFor(() => expect(row('2026-10-01').dataset.status).toBe('done'));

    fireEvent.click(screen.getByTestId('honnin-bulk-format-ZIP'));
    expect(screen.getByTestId('honnin-bulk-format-ZIP').getAttribute('aria-pressed')).toBe('true');
    expect(row('2026-10-01').dataset.status).toBe('wait');
    fireEvent.click(row('2026-10-01').querySelector('button')!);
    await waitFor(() => expect(row('2026-10-01').dataset.status).toBe('done'));

    expect(day.mock.calls[1][0].format).toBe('ZIP');
    expect(day.mock.calls[1][0].batchId).not.toBe(day.mock.calls[0][0].batchId);
    expect(download.mock.calls[1][1]).toBe('application/zip');
    expect(download.mock.calls[1][2]).toBe('本人確認書_2026-10-01_4件.zip');
  });

  it('🔴 裁定 111: 件数・一覧・進み具合・理由・前回・記録の枠は、空のときも中身が入ったあとも同じ寸法の指定のまま', async () => {
    history.mockResolvedValue({ data: [HISTORY] } as never);
    render(<HonninBulkSection />);
    const ids = ['honnin-bulk-previous', 'honnin-bulk-scope', 'honnin-bulk-list', 'honnin-bulk-progress',
      'honnin-bulk-why', 'honnin-bulk-history'];
    const before = ids.map(id => screen.getByTestId(id).className);
    expect(screen.getByTestId('honnin-bulk-list').className).toMatch(/(^|\s)h-\[385px\](\s|$)/);
    expect(screen.getByTestId('honnin-bulk-history').className).toMatch(/\bh-\[\d+px\]/);
    for (const id of ['honnin-bulk-previous', 'honnin-bulk-scope', 'honnin-bulk-progress', 'honnin-bulk-why']) {
      expect(screen.getByTestId(id).className, id).toMatch(/(^|\s)h-(\d+|\[\d+px\])(\s|$)/);
      expect(screen.getByTestId(id).className, id).toContain('overflow-hidden');
    }
    await pickLastMonth();
    fireEvent.click(runButton());
    await waitFor(() => expect(text('honnin-bulk-progress')).toBe('3 / 3 ファイル済。全部落とせました'));
    // 失敗の赤は色だけ。寸法の指定は変わらない
    expect(ids.map(id => screen.getByTestId(id).className.replace(/text-\S+/g, '').trim()))
      .toEqual(before.map(c => c.replace(/text-\S+/g, '').trim()));
    // 行は状態で高さを変えない
    expect(row('2026-10-01').className).toContain('h-[72px]');
    expect(row('2026-10-01').className).toContain('md:h-12');
  });

  it('裁定 234: 「⌨ ショートカット」で本人が録る窓が開く。帳面は honninBulk.shortcuts・既定のキーは無い', async () => {
    render(<HonninBulkSection />);
    await waitFor(() => expect(uiPrefsApi.get).toHaveBeenCalledWith('honninBulk.shortcuts'));
    fireEvent.click(screen.getByText('⌨ ショートカット'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('まとめて落とす');
    expect(dialog.textContent).toContain('中断');
  });

  it('録ったキーで主釦と同じ事が起きる（押せないときは何もしない）', async () => {
    vi.mocked(uiPrefsApi.get).mockResolvedValue({ version: 1, bindings: { run: 'F8', stop: false } } as never);
    render(<HonninBulkSection />);
    await waitFor(() => expect(uiPrefsApi.get).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    const press = () => fireEvent.keyDown(window, { key: 'F8', code: 'F8', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false });
    press();
    expect(day).not.toHaveBeenCalled();
    await pickLastMonth();
    press();
    await waitFor(() => expect(day).toHaveBeenCalledTimes(3));
  });
});
