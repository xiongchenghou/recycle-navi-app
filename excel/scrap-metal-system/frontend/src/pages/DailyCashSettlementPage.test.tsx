// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { daysInMonthOf, monthOf } from '../utils/settlementDay';
import { translate } from '../i18n';
import type { DailyCashSummary, DailyCashCount, CashDeposit } from '../types';
import {
  clearDailyCashSettlementDraft,
  loadDailyCashSettlementDraft,
} from '../utils/dailyCashSettlementDraft';

// 🔴 このファイルは**時間切れでしか落ちない**（断言エラーは一度も出ていない）。
//    2026-09-19 実測: 空いた機械では最も遅い例で 1.0 秒、大半は 0.5 秒未満。
//    ところが同じ機械を load 104〜131 まで込ませると、全量 3 回のうち 3 回とも
//    このファイルだけが `Test timed out in 5000ms` で赤くなった（落ちる例は回ごとに変わる）。
//    ＝ 値が違うのではなく**予算が足りない**。だから待ち方ではなく予算を動かす。
//    ⚠️ 予算は**例ごとではなくファイル単位**で上げる —— 名指しの 1 例だけ広げても、
//       混んだ日は兄弟が同じ線に貼り付いて赤くなるだけ（2026-09-17 に実測済み）。
//    ⚠️ 逆に「待ち方（findBy / waitFor）を直す」で治そうとしないこと。
//       競争なら断言エラーが混ざるはずで、ここには一度も出ていない。
vi.setConfig({ testTimeout: 15000 });

// 過去の日タブを使う桩は月途中へ固定する。Dateだけ替え、デバウンスのタイマーは実時間のまま。
const TEST_NOW = new Date('2026-09-15T12:00:00+09:00');
vi.setSystemTime(TEST_NOW); // describe 内で捕まえる today も同じ日付にする。

const getDailySummary = vi.fn();
const getDeposits = vi.fn();
const getCashCount = vi.fn();
const addDeposit = vi.fn();
const updateDeposit = vi.fn();
const deleteDeposit = vi.fn();
const setOpening = vi.fn();
const clearOpening = vi.fn();
const saveCashCount = vi.fn();
const getLedgerEntries = vi.fn();
const getLedgerDailyTotals = vi.fn();

vi.mock('../api/cashManagement', () => ({
  cashApi: {
    getDailySummary: (...args: unknown[]) => getDailySummary(...args),
    getDeposits: (...args: unknown[]) => getDeposits(...args),
    getCashCount: (...args: unknown[]) => getCashCount(...args),
    addDeposit: (...args: unknown[]) => addDeposit(...args),
    updateDeposit: (...args: unknown[]) => updateDeposit(...args),
    deleteDeposit: (...args: unknown[]) => deleteDeposit(...args),
    setOpening: (...args: unknown[]) => setOpening(...args),
    clearOpening: (...args: unknown[]) => clearOpening(...args),
    saveCashCount: (...args: unknown[]) => saveCashCount(...args),
    getLedgerEntries: (...args: unknown[]) => getLedgerEntries(...args),
    getLedgerDailyTotals: (...args: unknown[]) => getLedgerDailyTotals(...args),
  },
}));

import DailyCashSettlementPage from './DailyCashSettlementPage';
import { expectUnloadBlocked, expectUnloadAllowed } from '../components/cash/unloadGuard.probe';
import { pickMonthIn } from '../components/ui/MonthButton.testHelper';

const baseSummary: DailyCashSummary = {
  date: '2026-09-02',
  totalDeposits: 50000,
  totalSlipPayments: 30000,
  totalCashSlipPayments: 30000,
  totalCashPayablePayments: 0,
  totalExpenses: 0,
  ledgerCount: 2,
  expectedRemaining: 70000,
  openingBalance: 50000,
  openingBalanceDate: '2026-09-01',
  cashCount: null,
};

const baseDeposit: CashDeposit = {
  id: 1,
  depositDate: '2026-09-02',
  depositTime: '2026-09-02T09:00:00',
  // 30000 は避ける — summary.totalCashSlipPayments と同額だと画面上に
  // ¥30,000 が余分に増えて件数断言が読みにくくなる
  amount: 20000,
  depositType: 'ADDITIONAL',
  operatorName: '四本松誠',
  notes: '',
};

function mockLoaded(overrides: {
  summary?: Partial<DailyCashSummary>;
  deposits?: CashDeposit[];
  count?: DailyCashCount | null;
} = {}) {
  getDailySummary.mockResolvedValue({ data: { ...baseSummary, ...overrides.summary } });
  getDeposits.mockResolvedValue({ data: overrides.deposits ?? [baseDeposit] });
  getCashCount.mockResolvedValue({ data: overrides.count ?? null });
  getLedgerEntries.mockResolvedValue({ data: [] });
  getLedgerDailyTotals.mockResolvedValue({ data: [] });
}

async function renderPage() {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={['/cash']}>
        <DailyCashSettlementPage />
      </MemoryRouter>,
    );
  });
}

function NavigationHarness() {
  const navigate = useNavigate();
  return (
    <>
      {/* Layout / MobileBottomNav / NavOverflowMenu と同じ NavLink の代表。 */}
      <NavLink to="/ledger">共通ナビの出納帳</NavLink>
      {/* React Router の命令式遷移は click 捕捉を通らない。草稿復元の兜底を実証する。 */}
      <button type="button" onClick={() => navigate('/ledger')}>命令式に離れる</button>
      <Routes>
        <Route path="/cash" element={<DailyCashSettlementPage />} />
        <Route path="/ledger" element={(
          <>
            <p>出納帳テスト画面</p>
            <button type="button" onClick={() => navigate(-1)}>履歴で戻る</button>
          </>
        )} />
      </Routes>
    </>
  );
}

async function renderNavigationHarness() {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={['/cash']}>
        <NavigationHarness />
      </MemoryRouter>,
    );
  });
}

/** 畳みの見出し行。可視文言で引く（aria-label を足して名前を上書きしないため） */
function toggleByText(text: string): HTMLElement {
  const found = screen
    .getAllByRole('button')
    .find((b) => b.hasAttribute('aria-expanded') && (b.textContent ?? '').includes(text));
  if (!found) throw new Error(`畳みの見出しが見つからない: ${text}`);
  return found;
}

function dayTabs(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-day-tab]'));
}

/** 実際に日タブを押して過去日へ移る。月初でも成立するよう月ピッカーへ退避する */
async function goToPastDay(today: string): Promise<string> {
  const past = () => dayTabs().filter((el) => (el.dataset.dayTab ?? '') < today);
  if (past().length === 0) {
    const ym = monthOf(today);
    const prevMonth = ym.endsWith('-01')
      ? `${Number(ym.slice(0, 4)) - 1}-12`
      : `${ym.slice(0, 4)}-${String(Number(ym.slice(5, 7)) - 1).padStart(2, '0')}`;
    pickMonthIn(screen.getByLabelText('表示する年月'), prevMonth);
    await waitFor(() => expect(past().length).toBeGreaterThan(0));
  }
  const tabs = past();
  const target = tabs[tabs.length - 1];
  const date = target.dataset.dayTab as string;
  fireEvent.click(target);
  return date;
}

/** デバウンス(250ms)を跨いで待つ */
async function passDebounce() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 400));
  });
}

/** テスト側の日送り（実装と別実装で持つ — 同じ関数を使うと計算が正しいことを証明できない） */
function shiftForTest(date: string, delta: number): string {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + delta);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function todayStrForTest(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

beforeEach(() => {
  vi.setSystemTime(TEST_NOW);
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({
    token: 'test-token',
    operatorId: 7,
    operatorName: '四本松誠',
    // 大王の裁定 2026-09-02 で権限の門は撤去した。既定は ADMIN のままだが、
    // OPERATOR でも同じ操作ができることを専用テストで固定する
    role: 'ADMIN',
    mustChangePassword: false,
    isAuthenticated: true,
    hasPin: true,
    pinExpired: false,
    canResetOthersPin: false,
  });
  try {
    window.sessionStorage.clear();
  } catch {
    /* jsdom / private mode without storage */
  }
  // module-memory fallback も test ごとに分離する。日タブが扱う直近2か月を覆う。
  for (let delta = -70; delta <= 1; delta += 1) {
    clearDailyCashSettlementDraft(shiftForTest(todayStrForTest(), delta));
  }
  vi.clearAllMocks();
  // 入金の一覧は既定で畳む（大王 09-27）。この試験群の多くは一覧の中身を見るので、既定は「開いてある」人にしておく。
  // 畳む既定そのものは「入金の一覧の開け閉め」の組が別の桩で確かめる
  vi.stubGlobal('localStorage', storageStub({ openByDefault: true }));
});

/** localStorage の桩（jsdom の版によっては無い）。openByDefault なら入金の一覧は開いてある扱い */
function storageStub({ openByDefault }: { openByDefault: boolean }) {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : k.startsWith('jinwa:daily-settlement:deposit-list-open:') && openByDefault ? '1' : null),
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
    removeItem: (k: string) => { m.delete(k); },
    clear: () => m.clear(),
    _map: m,
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('DailyCashSettlementPage — 読み込みと表示', () => {
  it('言語切替で日付・操作文言を更新し、同じ日結データを取り直さない', async () => {
    useLayoutStore.setState({ locale: 'zh-CN' });
    mockLoaded();
    await renderPage();
    expect(await screen.findByRole('heading', { name: '现金日结' })).toBeTruthy();

    const summaryLoads = getDailySummary.mock.calls.length;
    const depositLoads = getDeposits.mock.calls.length;
    const countLoads = getCashCount.mock.calls.length;
    act(() => useLayoutStore.setState({ locale: 'en-US' }));

    expect(screen.getByRole('heading', { name: 'Daily Cash Settlement' })).toBeTruthy();
    expect(screen.getByText(/\d{1,2}\/\d{1,2}\/\d{4} \([A-Za-z]+\)/)).toBeTruthy();
    expect(getDailySummary).toHaveBeenCalledTimes(summaryLoads);
    expect(getDeposits).toHaveBeenCalledTimes(depositLoads);
    expect(getCashCount).toHaveBeenCalledTimes(countLoads);
  });

  it('読み込み中は status ロールを出す', async () => {
    getDailySummary.mockReturnValue(new Promise(() => {}));
    getDeposits.mockReturnValue(new Promise(() => {}));
    getCashCount.mockReturnValue(new Promise(() => {}));
    getLedgerEntries.mockReturnValue(new Promise(() => {}));
    getLedgerDailyTotals.mockReturnValue(new Promise(() => {}));

    await renderPage();

    expect(screen.getByRole('status', { name: '現金日結を読み込み中' })).toBeTruthy();
  });

  it('開始残高・自動集計の現金支払・理論残高を表示する', async () => {
    mockLoaded();
    await renderPage();

    await waitFor(() => expect(getDailySummary).toHaveBeenCalledWith(expect.any(String)));

    // 表紙行と筆算の繰越行に同じ額が出るので複数一致でよい
    expect((await screen.findAllByText('¥50,000')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('¥30,000').length).toBeGreaterThan(0);
    expect(screen.getAllByText('¥70,000').length).toBeGreaterThan(0);
  });

  it('getDailySummary は引数1個で呼ぶ（第2引数を渡すと範囲サマリーへ落ちる）', async () => {
    mockLoaded();
    await renderPage();

    await waitFor(() => expect(getDailySummary).toHaveBeenCalled());
    for (const call of getDailySummary.mock.calls) {
      expect(call.length).toBe(1);
    }
  });

  it('今日の入金を 1 件ずつ一覧表示する（合計にまとめない・Q-20260926-16）', async () => {
    mockLoaded({ deposits: [{ ...baseDeposit, yen10000: 1, yen1000: 10 }] });
    await renderPage();

    const row = await screen.findByTestId('daily-deposit-row');
    expect(row.textContent).toContain('¥20,000');
    const chips = screen.getByTestId('daily-deposit-breakdown').textContent ?? '';
    expect(chips).toContain('1万円札 × 1枚 = ¥10,000');
    expect(chips).toContain('千円札 × 10枚 = ¥10,000');
  });

  it('金種の記録が無い旧い入金は「金種の記録なし」と言う', async () => {
    mockLoaded();
    await renderPage();

    await screen.findByTestId('daily-deposit-row');
    expect(screen.getByText('金種の記録なし')).toBeTruthy();
  });

  it('入金は現金支払の明細より上に並ぶ（Q-20260926-16 ②）', async () => {
    mockLoaded();
    await renderPage();

    const row = await screen.findByTestId('daily-deposit-row');
    const entriesToggle = toggleByText('現金支払の明細');
    expect(row.compareDocumentPosition(entriesToggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('入金が無い日は空文言を出す', async () => {
    mockLoaded({ deposits: [] });
    await renderPage();

    expect(await screen.findByText('今日の入金はまだありません')).toBeTruthy();
  });

  it('主データを読めないときはゼロ円の入力画面を出さず、再読込で復帰する', async () => {
    mockLoaded();
    getDailySummary.mockRejectedValueOnce(new Error('network unavailable'));
    await renderPage();

    expect(await screen.findByText('現金日結データを取得できませんでした')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /日結.*確定/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'スマートフォンの日結ショートカット' })).toBeNull();
    expect(screen.queryByText('¥0')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'もう一度読み込む' }));

    expect(await screen.findByTestId('daily-deposit-row')).toBeTruthy();
    expect(getDailySummary).toHaveBeenCalledTimes(2);
  });
});

describe('DailyCashSettlementPage — 貼付き日タブ帯', () => {
  const today = todayStrForTest();

  it('resizing keeps the selected day visible without changing the date or reloading cash data', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');
    const selected = dayTabs().find(tab => tab.getAttribute('aria-pressed') === 'true')!;
    const scroller = selected.parentElement!;
    vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 48));
    vi.spyOn(selected, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 0, 48, 48));
    const scrollTo = vi.fn();
    scroller.scrollTo = scrollTo;
    const loads = getDailySummary.mock.calls.length;
    fireEvent(window, new Event('resize'));
    expect(scrollTo).toHaveBeenCalledWith({ left: 224, behavior: 'instant' });
    expect(selected.getAttribute('aria-pressed')).toBe('true');
    expect(getDailySummary).toHaveBeenCalledTimes(loads);
  });

  it('その月の1日〜末日ぶんの日タブを出す', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    expect(dayTabs().length).toBe(daysInMonthOf(today));
  });

  it('日タブは貼付き帯（.sticky.top-0）の中に居る', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    const tabs = dayTabs();
    expect(tabs.length).toBeGreaterThan(0);
    for (const tab of tabs) {
      expect(tab.closest('.sticky.top-0')).not.toBeNull();
    }
  });

  it('日タブは画面に1組しかない（PageHeader と帯に二重に出さない）', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    const bands = new Set(dayTabs().map((el) => el.closest('.sticky.top-0')));
    expect(bands.size).toBe(1);
    // 同じ日のタブが2枚ある＝どこかに複製がある
    const dates = dayTabs().map((el) => el.dataset.dayTab);
    expect(new Set(dates).size).toBe(dates.length);
  });

  it('差額チップは日タブと同じ帯の中に居る', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    const band = dayTabs()[0].closest('.sticky.top-0') as HTMLElement;
    // 実測未入力なので差額は '—'
    expect(band.textContent).toContain('—');
  });

  it('未来日のタブは押せない', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    const future = dayTabs().filter((el) => (el.dataset.dayTab ?? '') > today);
    for (const tab of future) {
      expect((tab as HTMLButtonElement).disabled).toBe(true);
    }
    const selected = dayTabs().filter((el) => el.getAttribute('aria-pressed') === 'true');
    expect(selected.map((el) => el.dataset.dayTab)).toEqual([today]);
  });
});

describe('DailyCashSettlementPage — 今日の開始残高（自由入力・Q-20260926-16）', () => {
  it('編集を開くと前回の実測が初期値で入り、減らした額でも setOpening で保存する（入金は作らない）', async () => {
    mockLoaded();
    setOpening.mockResolvedValue({ data: {} });
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    fireEvent.click(screen.getByRole('button', { name: '編集' }));
    const input = screen.getByDisplayValue('50000');
    fireEvent.change(input, { target: { value: '４８，５００' } });
    fireEvent.change(screen.getByLabelText('メモ（任意）'), { target: { value: '両替分を戻した' } });
    fireEvent.click(screen.getByRole('button', { name: '保存する' }));

    await waitFor(() => expect(setOpening).toHaveBeenCalledTimes(1));
    expect(setOpening).toHaveBeenCalledWith({ date: todayStrForTest(), amount: 48500, notes: '両替分を戻した' });
    expect(addDeposit).not.toHaveBeenCalled();
  });

  it('新式で初期資金が未入力（EMPTY）の日: 警告を出し、入力するまで結算できない。入力は前回の実測を初期値に就地で保存する', async () => {
    mockLoaded({ summary: {
      formulaVersion: 2, openingSource: 'EMPTY', openingBalance: 0, carriedBalance: 50000,
      expectedRemaining: 20000,
    } });
    setOpening.mockResolvedValue({ data: {} });
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    expect(screen.getByTestId('daily-opening-empty').textContent).toContain('未入力');
    expect(screen.getByTestId('daily-opening-empty').textContent).toContain('¥50,000');
    const settle = screen.getByRole('button', { name: /日結を確定する|差額なしで確定する|確定する/ });
    expect((settle as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '初期資金を入力' }));
    const input = screen.getByDisplayValue('50000'); // 前回の実測（参考）が初期値
    fireEvent.change(input, { target: { value: '48,000' } });
    fireEvent.click(screen.getByRole('button', { name: '保存する' }));
    await waitFor(() => expect(setOpening).toHaveBeenCalledWith({ date: todayStrForTest(), amount: 48000, notes: undefined }));
  });

  it('旧式の日（formulaVersion 1）や手で決めた日は EMPTY の関所を出さない', async () => {
    mockLoaded({ summary: { openingSource: 'CARRY', openingBalance: 50000 } });
    await renderPage();
    await screen.findByTestId('daily-deposit-row');
    expect(screen.queryByTestId('daily-opening-empty')).toBeNull();
  });

  it('数字でない値は保存しない', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    fireEvent.click(screen.getByRole('button', { name: '編集' }));
    fireEvent.change(screen.getByDisplayValue('50000'), { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: '保存する' }));

    expect(setOpening).not.toHaveBeenCalled();
  });

  it('過去の日でも開始残高を決められる（大王 09-26「过去的日子也能改」）', async () => {
    mockLoaded();
    setOpening.mockResolvedValue({ data: {} });
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    const past = await goToPastDay(todayStrForTest());
    await waitFor(() => expect(getDailySummary).toHaveBeenCalledWith(past));
    fireEvent.click(await screen.findByRole('button', { name: '編集' }));
    fireEvent.change(screen.getByDisplayValue('50000'), { target: { value: '60000' } });
    fireEvent.click(screen.getByRole('button', { name: '保存する' }));

    await waitFor(() => expect(setOpening).toHaveBeenCalledWith(expect.objectContaining({ date: past, amount: 60000 })));
  });

  it('手で決めた日は「手入力」と前回の実測との差・入力者を出し、前回の実測へ戻せる', async () => {
    mockLoaded({ summary: {
      openingBalance: 48500, openingSource: 'MANUAL', carriedBalance: 50000,
      openingManual: { amount: 48500, setBy: '四本松誠', notes: '両替分を戻した' },
    } });
    clearOpening.mockResolvedValue({ data: {} });
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    expect(screen.getByText('手入力')).toBeTruthy();
    const diff = screen.getByTestId('daily-opening-diff').textContent ?? '';
    expect(diff).toContain('¥50,000');
    expect(diff).toContain('-¥1,500');
    expect(diff).toContain('四本松誠');

    fireEvent.click(screen.getByRole('button', { name: '編集' }));
    fireEvent.click(screen.getByRole('button', { name: '前回の実測に戻す' }));
    await waitFor(() => expect(clearOpening).toHaveBeenCalledWith(todayStrForTest()));
  });
});

describe('DailyCashSettlementPage — 入金', () => {
  it('金種を入れて記録すると addDeposit が正しい内訳で呼ばれ、一覧を取り直す', async () => {
    mockLoaded();
    addDeposit.mockResolvedValue({ data: {} });
    await renderPage();
    await screen.findByTestId('daily-deposit-row');
    getDeposits.mockClear();

    fireEvent.click(toggleByText('入金を記録する（'));
    // 入金グリッドが清点グリッドより先に DOM へ出る
    const inputs = screen.getAllByLabelText('1万円札の枚数');
    fireEvent.change(inputs[0], { target: { value: '3' } });

    fireEvent.click(screen.getByRole('button', { name: '入金を記録する' }));

    await waitFor(() => expect(addDeposit).toHaveBeenCalledTimes(1));
    expect(addDeposit).toHaveBeenCalledWith(expect.objectContaining({
      amount: 30000,
      depositType: 'ADDITIONAL',
      denominations: { yen10000: 3 },
    }));
    await waitFor(() => expect(getDeposits).toHaveBeenCalledTimes(1));
  });

  it('枚数を入れずに記録しようとしても addDeposit を呼ばない', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    fireEvent.click(toggleByText('入金を記録する（'));
    fireEvent.click(screen.getByRole('button', { name: '入金を記録する' }));

    expect(addDeposit).not.toHaveBeenCalled();
  });

  it('入金の訂正は金種で直し、内訳つきで updateDeposit を呼ぶ（内訳を捨てない）', async () => {
    mockLoaded({ deposits: [{ ...baseDeposit, yen10000: 2 }] });
    updateDeposit.mockResolvedValue({ data: {} });
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    fireEvent.click(screen.getByRole('button', { name: '入金を訂正' }));
    const tenThousand = screen.getAllByLabelText('1万円札の枚数')[0] as HTMLInputElement;
    expect(tenThousand.value).toBe('2');
    fireEvent.change(tenThousand, { target: { value: '1' } });
    fireEvent.change(screen.getAllByLabelText('千円札の枚数')[0], { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => expect(updateDeposit).toHaveBeenCalledTimes(1));
    expect(updateDeposit).toHaveBeenCalledWith(1, expect.objectContaining({
      amount: 15000,
      denominations: { yen10000: 1, yen1000: 5 },
    }));
  });

  it('削除は確認ダイアログを経てから deleteDeposit を呼ぶ', async () => {
    mockLoaded();
    deleteDeposit.mockResolvedValue({ data: {} });
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    fireEvent.click(screen.getByRole('button', { name: '削除' }));
    expect(deleteDeposit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '削除する' })); // ConfirmDialog confirmCta

    await waitFor(() => expect(deleteDeposit).toHaveBeenCalledWith(1, '四本松誠'));
  });
});

describe('DailyCashSettlementPage — 現金支払の明細', () => {
  it('畳んでいる間は getLedgerEntries を呼ばず、開くと1回だけ呼ぶ', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    // PC 幅（jsdom は 1024px）なので既定で開いている。まず畳む
    fireEvent.click(toggleByText('現金支払の明細'));
    getLedgerEntries.mockClear();
    await passDebounce();
    expect(getLedgerEntries).not.toHaveBeenCalled();

    fireEvent.click(toggleByText('現金支払の明細'));
    await waitFor(() => expect(getLedgerEntries).toHaveBeenCalledTimes(1));
    expect(getLedgerEntries).toHaveBeenCalledWith(expect.any(String));
  });

  it('現金の伝票だけを並べ、非現金は畳んだ1行へ降格する', async () => {
    mockLoaded();
    getLedgerEntries.mockResolvedValue({
      data: [
        {
          id: 11, entryDate: '2026-09-02', slipId: 1, slipNo: 100001, customerName: '山田',
          plateNo: '1234', amount: 18000, operatorName: '四本松誠', confirmedAt: '',
          paymentMethod: 'CASH', itemSummary: '雑品', daySeq: 1,
        },
        {
          id: 12, entryDate: '2026-09-02', slipId: 2, slipNo: 100002, customerName: '鈴木',
          plateNo: '5678', amount: 12000, operatorName: '四本松誠', confirmedAt: '',
          paymentMethod: 'MONTHLY', itemSummary: '鉄', daySeq: 2,
        },
      ],
    });
    await renderPage();

    expect(await screen.findByText('山田')).toBeTruthy();
    expect(screen.queryByText('鈴木')).toBeNull();
    expect(screen.getByText(/現金以外 1件/)).toBeTruthy();
  });
});

describe('DailyCashSettlementPage — 日結（清点）', () => {
  it('差額があるのに説明が空だと確定できない（saveCashCount を呼ばない）', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    // 入金グリッドを開いていないので、唯一の「1万円札の枚数」が清点グリッド
    const inputs = screen.getAllByLabelText('1万円札の枚数');
    fireEvent.change(inputs[inputs.length - 1], { target: { value: '6' } });

    fireEvent.click(screen.getByRole('button', { name: '差額 -¥10,000 で確定する' }));

    expect(screen.queryByText('日結を確定しますか')).toBeNull();
    expect(saveCashCount).not.toHaveBeenCalled();
  });

  it('差額があっても説明を入れれば確定でき、正しい差額とメモで保存する', async () => {
    mockLoaded();
    saveCashCount.mockResolvedValue({ data: {} });
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    const inputs = screen.getAllByLabelText('1万円札の枚数');
    fireEvent.change(inputs[inputs.length - 1], { target: { value: '6' } });

    fireEvent.change(screen.getByLabelText('差額の説明'), {
      target: { value: '1万円少なかったので自分で補填した' },
    });

    fireEvent.click(screen.getByRole('button', { name: '差額 -¥10,000 で確定する' }));
    expect(await screen.findByText('日結を確定しますか')).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).toContain('差額 -¥10,000。今回の実測を保存し、保存後も訂正できます。');

    fireEvent.click(screen.getByRole('button', { name: '確定する' }));

    await waitFor(() => expect(saveCashCount).toHaveBeenCalledTimes(1));
    expect(saveCashCount).toHaveBeenCalledWith(expect.objectContaining({
      countDate: expect.any(String),
      countedTotal: 60000,
      expectedTotal: 70000,
      difference: -10000,
      notes: '1万円少なかったので自分で補填した',
      closedBy: '四本松誠',
      yen10000: 6,
    }));
  });

  it('確定の直前に理論残高が動いていたら確認を出さず saveCashCount も呼ばない', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    const inputs = screen.getAllByLabelText('1万円札の枚数');
    fireEvent.change(inputs[inputs.length - 1], { target: { value: '7' } });

    // 押した直後の取り直しで理論残高が変わる
    getDailySummary.mockResolvedValueOnce({
      data: { ...baseSummary, expectedRemaining: 85000 },
    });
    fireEvent.click(screen.getByRole('button', { name: '差額なしで確定する' }));

    expect(await screen.findByText('確定の直前に金額が変わりました。もう一度確認してください'))
      .toBeTruthy();
    expect(screen.queryByText('日結を確定しますか')).toBeNull();
    expect(saveCashCount).not.toHaveBeenCalled();
  });

  it('確定直前の再読込に失敗したら古い理論残高では確定させず、再試行できる', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    const inputs = screen.getAllByLabelText('1万円札の枚数');
    fireEvent.change(inputs[inputs.length - 1], { target: { value: '7' } });
    getDailySummary.mockRejectedValueOnce(new Error('network unavailable'));

    fireEvent.click(screen.getByRole('button', { name: '差額なしで確定する' }));

    expect(await screen.findByText('最新の理論残高を確認できませんでした。日結はまだ確定していません。もう一度お試しください')).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: '日結を確定しますか' })).toBeNull();
    expect(saveCashCount).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '差額なしで確定する' }));
    expect(await screen.findByRole('dialog', { name: '日結を確定しますか' })).toBeTruthy();
  });

  it('差額が無ければ説明が空でも確定できる', async () => {
    mockLoaded();
    saveCashCount.mockResolvedValue({ data: {} });
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    const inputs = screen.getAllByLabelText('1万円札の枚数');
    fireEvent.change(inputs[inputs.length - 1], { target: { value: '7' } }); // 70000 == expected

    fireEvent.click(screen.getByRole('button', { name: '差額なしで確定する' }));
    expect(await screen.findByText('差額なし。今回の実測を保存し、保存後も訂正できます。')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '確定する' }));

    await waitFor(() => expect(saveCashCount).toHaveBeenCalledWith(
      expect.objectContaining({ difference: 0 }),
    ));
  });

  it('既に確定済みの日は実測フォームの代わりに結果と訂正ボタンを出す', async () => {
    mockLoaded({
      count: {
        countDate: '2026-09-02',
        yen10000: 7, yen5000: 0, yen2000: 0, yen1000: 0, yen500: 0,
        yen100: 0, yen50: 0, yen10: 0, yen5: 0, yen1: 0,
        countedTotal: 70000,
        expectedTotal: 70000,
        difference: 0,
        closedBy: '四本松誠',
        closedAt: '2026-09-02T18:00:00',
        notes: '',
      },
    });
    await renderPage();

    expect(await screen.findByText(/本日は 18:00 に確定済みです/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '訂正する' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /確定する$/ })).toBeNull();
  });

  it('確定済みの「訂正する」は確認ダイアログを挟む（サーバは触らない）', async () => {
    mockLoaded({
      count: {
        countDate: '2026-09-02',
        yen10000: 7, yen5000: 0, yen2000: 0, yen1000: 0, yen500: 0,
        yen100: 0, yen50: 0, yen10: 0, yen5: 0, yen1: 0,
        countedTotal: 70000, expectedTotal: 70000, difference: 0,
        closedBy: '四本松誠', closedAt: '2026-09-02T18:00:00', notes: '',
      },
    });
    await renderPage();
    await screen.findByText(/本日は 18:00 に確定済みです/);

    fireEvent.click(screen.getByRole('button', { name: '訂正する' }));
    expect(await screen.findByText('確定を訂正しますか')).toBeTruthy();
    expect(saveCashCount).not.toHaveBeenCalled();

    // 承諾すると入力面が戻り、保存済みの枚数が復元される
    fireEvent.click(screen.getAllByRole('button', { name: '訂正する' })[1]);
    await waitFor(() => expect(screen.getAllByLabelText('1万円札の枚数').length).toBeGreaterThan(0));
    expect((screen.getAllByLabelText('1万円札の枚数')[0] as HTMLInputElement).value).toBe('7');
    expect(saveCashCount).not.toHaveBeenCalled();
  });
});

describe('DailyCashSettlementPage — 繰越の基準が無い日', () => {
  it.each([
    ['ja-JP', '比較できる基準がない', '差額なし', '保存後も訂正できます'],
    ['zh-CN', '缺少可靠的比较基准', '没有差额', '之后仍可订正'],
    ['en-US', 'No reliable comparison baseline', 'No difference.', 'can be corrected later'],
  ] as const)('%s confirmation does not call a first count balanced and explains later correction', async (locale, baselineText, cleanText, correctionText) => {
    useLayoutStore.setState({ locale });
    mockLoaded({ summary: { openingBalance: 0, openingBalanceDate: null, expectedRemaining: 0 }, deposits: [] });
    await renderPage();
    const denominationLabel = translate(locale, 'cashDialog.denom.10000');
    const piecesLabel = translate(locale, 'cashDialog.count.piecesAria', { label: denominationLabel });
    fireEvent.change(screen.getAllByLabelText(piecesLabel)[0], { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: translate(locale, 'dailySettlement.settle.submit') }));
    const dialog = await screen.findByRole('dialog', { name: translate(locale, 'dailySettlement.settle.confirmTitle') });
    expect(dialog.textContent).toContain(baselineText);
    expect(dialog.textContent).toContain(correctionText);
    expect(dialog.textContent).not.toContain(cleanText);
    expect(dialog.textContent).not.toMatch(/取り消せません|不可撤销|cannot be undone/);
    expect(saveCashCount).not.toHaveBeenCalled();
    // The two comparable cases must also explain correction in every UI language.
    for (const key of ['dailySettlement.settle.confirmMessageClean', 'dailySettlement.settle.confirmMessageDiff'] as const) {
      const message = translate(locale, key, { diff: '-¥10,000' });
      expect(message).toContain(correctionText);
      expect(message).not.toMatch(/取り消せません|不可撤销|cannot be undone/);
    }
  });

  it('差額を出さず、色も付けない（偽の巨大赤字を出さない）', async () => {
    mockLoaded({
      summary: {
        openingBalance: 0,
        openingBalanceDate: null,
        totalDeposits: 0,
        totalSlipPayments: 2640187,
        totalCashSlipPayments: 2640187,
        expectedRemaining: -2640187,
      },
      deposits: [],
    });
    await renderPage();

    expect(await screen.findByText('繰越の基準がないため、差額は出しません')).toBeTruthy();
    expect(screen.getByText('本日の現金の動き')).toBeTruthy();

    const dashes = screen.getAllByText('—');
    expect(dashes.length).toBeGreaterThan(0);
    for (const el of dashes) {
      expect(el.className).not.toContain('accent-red');
      expect(el.className).not.toContain('accent-emerald');
    }
    // 差額として -¥2,640,187 を名乗る要素は無い（理論行のラベルは「本日の現金の動き」）
    expect(screen.queryByText('-¥2,640,187')).toBeTruthy(); // 動きの額そのものは事実として出す
  });
});

describe('DailyCashSettlementPage — 日付ナビ', () => {
  const today = todayStrForTest();

  it('過去の日タブを押すとその日で読み直し、見出しが過去日を名乗る', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');
    getDailySummary.mockClear();
    getDeposits.mockClear();
    getCashCount.mockClear();

    const past = await goToPastDay(today);

    await waitFor(() => expect(getDailySummary).toHaveBeenCalledWith(past));
    expect(getDeposits).toHaveBeenCalledWith(past);
    expect(getCashCount).toHaveBeenCalledWith(past);
    expect(await screen.findByText(/の記録を見ています/)).toBeTruthy();
  });

  it('未保存の入金を日付移動で黙って捨てず、取消なら入力を保つ', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    // 入力前に上月へ移す。月初にも、現在日と異なる目的日を確実に用意する。
    const sourceDate = await goToPastDay(`${monthOf(today)}-01`);
    await waitFor(() => expect(getDailySummary).toHaveBeenCalledWith(sourceDate));

    fireEvent.click(toggleByText('入金を記録する（'));
    const depositInput = screen.getAllByLabelText('1万円札の枚数')[0] as HTMLInputElement;
    fireEvent.change(depositInput, { target: { value: '3' } });
    getDailySummary.mockClear();

    const pastTabs = dayTabs().filter((tab) => (tab.dataset.dayTab ?? '') < sourceDate);
    const target = pastTabs[pastTabs.length - 1]!;
    expect(target.dataset.dayTab).not.toBe(sourceDate);
    fireEvent.click(target);

    expect(screen.getByRole('dialog', { name: '未保存の入力があります' })).toBeTruthy();
    expect(getDailySummary).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '入力を続ける' }));
    expect(depositInput.value).toBe('3');
    expect(getDailySummary).not.toHaveBeenCalled();

    fireEvent.click(target);
    fireEvent.click(screen.getByRole('button', { name: '破棄して移動' }));
    await waitFor(() => expect(getDailySummary).toHaveBeenCalledWith(target.dataset.dayTab));
  });

  it('未保存の実測がある間はブラウザ離脱を止める', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    const countInput = screen.getAllByLabelText('1万円札の枚数')[0] as HTMLInputElement;
    fireEvent.change(countInput, { target: { value: '7' } });
    await expectUnloadBlocked();
  });

  it('未保存の入力中は出納帳への画面内遷移も保留する', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    fireEvent.click(toggleByText('入金を記録する（'));
    fireEvent.change(screen.getAllByLabelText('1万円札の枚数')[0], { target: { value: '2' } });
    fireEvent.click(screen.getByRole('link', { name: /月計/ }));

    expect(screen.getByRole('dialog', { name: '未保存の入力があります' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '破棄して移動' })).toBeTruthy();
  });

  it('未保存の入力中は共通の戻る操作も保留する', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    fireEvent.click(toggleByText('入金を記録する（'));
    fireEvent.change(screen.getAllByLabelText('1万円札の枚数')[0], { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: '戻る' }));

    expect(screen.getByRole('dialog', { name: '未保存の入力があります' })).toBeTruthy();
  });

  it('側欄や手機底欄と同じ共通 NavLink も一つの守衛で保留する', async () => {
    mockLoaded();
    await renderNavigationHarness();
    await screen.findByTestId('daily-deposit-row');

    fireEvent.change(screen.getAllByLabelText('1万円札の枚数')[0], { target: { value: '4' } });
    fireEvent.click(screen.getByRole('link', { name: '共通ナビの出納帳' }));

    expect(screen.getByRole('dialog', { name: '未保存の入力があります' })).toBeTruthy();
    expect(screen.queryByText('出納帳テスト画面')).toBeNull();
  });

  it('確認中に別の遷移を押しても最初の目的日を上書きしない', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    // 月初の当月には過去日がない。未保存入力を作る前に上月へ移しておく。
    const sourceDate = await goToPastDay(`${monthOf(today)}-01`);
    await waitFor(() => expect(getDailySummary).toHaveBeenCalledWith(sourceDate));

    fireEvent.change(screen.getAllByLabelText('1万円札の枚数')[0], { target: { value: '4' } });
    const pastTabs = dayTabs().filter((tab) => (tab.dataset.dayTab ?? '') < sourceDate);
    const firstTarget = pastTabs[pastTabs.length - 1]!;
    const secondTarget = pastTabs[pastTabs.length - 2]!;
    expect(firstTarget.dataset.dayTab).not.toBe(sourceDate);
    expect(secondTarget.dataset.dayTab).not.toBe(sourceDate);
    expect(firstTarget.dataset.dayTab).not.toBe(secondTarget.dataset.dayTab);
    fireEvent.click(firstTarget);
    fireEvent.click(secondTarget);
    getDailySummary.mockClear();

    fireEvent.click(screen.getByRole('button', { name: '破棄して移動' }));
    await waitFor(() => expect(getDailySummary).toHaveBeenCalledWith(firstTarget.dataset.dayTab));
    expect(getDailySummary).not.toHaveBeenCalledWith(secondTarget.dataset.dayTab);
  });

  it('刷新后恢复开店余额、既有入金订正和日结备注，且同一日期不串值', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    fireEvent.click(screen.getByRole('button', { name: '編集' }));
    fireEvent.change(screen.getByDisplayValue('50000'), { target: { value: '80000' } });
    fireEvent.click(screen.getByRole('button', { name: '入金を訂正' }));
    fireEvent.change(screen.getAllByLabelText('1万円札の枚数')[0], { target: { value: '2' } });
    fireEvent.change(screen.getAllByLabelText('5千円札の枚数')[0], { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('差額の説明'), { target: { value: '閉店前に再確認' } });

    cleanup();
    await renderPage();
    await screen.findByText('¥25,000');

    expect(screen.getByDisplayValue('80000')).toBeTruthy();
    // 入金の訂正は金種で持ち直す（Q-20260926-16）—— 枚数がそのまま戻る
    expect((screen.getAllByLabelText('1万円札の枚数')[0] as HTMLInputElement).value).toBe('2');
    expect((screen.getAllByLabelText('5千円札の枚数')[0] as HTMLInputElement).value).toBe('1');
    expect((screen.getByLabelText('差額の説明') as HTMLInputElement).value).toBe('閉店前に再確認');
  });

  it('命令式遷移が提示を绕过しても、履歴で戻れば当日草稿を无损恢复する', async () => {
    mockLoaded();
    await renderNavigationHarness();
    await screen.findByTestId('daily-deposit-row');

    fireEvent.change(screen.getAllByLabelText('1万円札の枚数')[0], { target: { value: '6' } });
    fireEvent.click(screen.getByRole('button', { name: '命令式に離れる' }));
    expect(await screen.findByText('出納帳テスト画面')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '履歴で戻る' }));
    await screen.findByTestId('daily-deposit-row');
    await waitFor(() => {
      expect((screen.getAllByLabelText('1万円札の枚数')[0] as HTMLInputElement).value).toBe('6');
    });
  });

  it('sessionStorage が禁止されても命令式遷移から戻れば当日草稿を復元する', async () => {
    vi.stubGlobal('sessionStorage', {
      setItem: () => { throw new DOMException('blocked', 'SecurityError'); },
      getItem: () => { throw new DOMException('blocked', 'SecurityError'); },
      removeItem: () => { throw new DOMException('blocked', 'SecurityError'); },
    });
    mockLoaded();
    await renderNavigationHarness();
    await screen.findByTestId('daily-deposit-row');

    fireEvent.change(screen.getAllByLabelText('1万円札の枚数')[0], { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: '命令式に離れる' }));
    expect(await screen.findByText('出納帳テスト画面')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '履歴で戻る' }));
    await screen.findByTestId('daily-deposit-row');
    await waitFor(() => {
      expect((screen.getAllByLabelText('1万円札の枚数')[0] as HTMLInputElement).value).toBe('5');
    });
  });

  it('日結保存が成立したら実測草稿を消し、刷新後に未保存扱いへ戻さない', async () => {
    mockLoaded();
    saveCashCount.mockResolvedValue({ data: {} });
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    fireEvent.change(screen.getAllByLabelText('1万円札の枚数')[0], { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: '差額なしで確定する' }));
    await screen.findByRole('dialog', { name: '日結を確定しますか' });
    fireEvent.click(screen.getByRole('button', { name: '確定する' }));
    await waitFor(() => expect(saveCashCount).toHaveBeenCalledTimes(1));

    cleanup();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');
    expect((screen.getAllByLabelText('1万円札の枚数')[0] as HTMLInputElement).value).toBe('');
    await expectUnloadAllowed();
  });

  it('別の確定結果が成立済みなら古い実測草稿を復元しない', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');
    fireEvent.change(screen.getAllByLabelText('1万円札の枚数')[0], { target: { value: '6' } });
    fireEvent.change(screen.getByLabelText('差額の説明'), { target: { value: '古い草稿' } });
    cleanup();

    mockLoaded({
      count: {
        countDate: today,
        yen10000: 7, yen5000: 0, yen2000: 0, yen1000: 0, yen500: 0,
        yen100: 0, yen50: 0, yen10: 0, yen5: 0, yen1: 0,
        countedTotal: 70000, expectedTotal: 70000, difference: 0,
        closedBy: '別の担当者', closedAt: `${today}T18:00:00`, notes: '新しい確定',
      },
    });
    await renderPage();
    await screen.findByText(/18:00 に確定済みです/);
    await waitFor(() => expect(loadDailyCashSettlementDraft(today)?.count).toBeUndefined());
    fireEvent.click(screen.getByRole('button', { name: '訂正する' }));
    fireEvent.click(screen.getAllByRole('button', { name: '訂正する' })[1]);

    await waitFor(() => {
      expect((screen.getAllByLabelText('1万円札の枚数')[0] as HTMLInputElement).value).toBe('7');
      expect((screen.getByLabelText('差額の説明') as HTMLInputElement).value).toBe('新しい確定');
    });
  });

  it('「今日」ボタンで本日へ戻る', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    await goToPastDay(today);
    await screen.findByText(/の記録を見ています/);
    getDailySummary.mockClear();

    fireEvent.click(screen.getByRole('button', { name: '今日' }));

    await waitFor(() => expect(getDailySummary).toHaveBeenCalledWith(today));
    expect(screen.queryByText(/の記録を見ています/)).toBeNull();
  });

  it('今日を見ているときは「今日」ボタンを出さない', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    expect(screen.queryByRole('button', { name: '今日' })).toBeNull();
  });
});

describe('DailyCashSettlementPage — 過去日にも関所を置かない（査読 2026-09-02）', () => {
  const today = todayStrForTest();

  it('過去日でも入力面が最初から出る（追記の確認ダイアログを挟まない）', async () => {
    mockLoaded({ deposits: [] });
    await renderPage();
    await screen.findByText('今日の入金はまだありません');

    const past = await goToPastDay(today);
    await waitFor(() => expect(getDailySummary).toHaveBeenCalledWith(past));

    // 金種の入力面はその場で出ている
    await waitFor(() => expect(screen.getAllByLabelText('1万円札の枚数').length).toBeGreaterThan(0));
    // 「この日に追記する」という名の関所は無い
    expect(screen.queryByRole('button', { name: 'この日に追記する' })).toBeNull();
    expect(screen.queryByText('過去の日を編集しますか')).toBeNull();
    // 入金の記録面も畳みを開くだけで出る（権限でも過去日でも隠さない）
    expect(toggleByText('入金を記録する（')).toBeTruthy();
  });

  it('過去日を確定するときだけ、後続日は自動で直らないと1回言う', async () => {
    mockLoaded({ deposits: [] });
    saveCashCount.mockResolvedValue({ data: {} });
    await renderPage();
    await screen.findByText('今日の入金はまだありません');

    const past = await goToPastDay(today);
    await waitFor(() => expect(getDailySummary).toHaveBeenCalledWith(past));
    await waitFor(() => expect(screen.getAllByLabelText('1万円札の枚数').length).toBeGreaterThan(0));

    fireEvent.change(screen.getAllByLabelText('1万円札の枚数')[0], { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: /確定する/ }));

    expect(await screen.findByText(/この日より後に確定済みの日があっても/)).toBeTruthy();
  });
});

describe('DailyCashSettlementPage — 締め忘れの日がある繰越（偽の赤字を出さない）', () => {
  /** 繰越元は 2 日前。間の日に現金が動いているので後端が prevCloseWarning を返す */
  function mockGapped() {
    mockLoaded({
      summary: {
        openingBalance: 1_633_185,
        openingBalanceDate: '2026-08-30',
        totalDeposits: 0,
        totalSlipPayments: 500_000,
        totalCashSlipPayments: 500_000,
        expectedRemaining: 1_133_185,
        prevCloseWarning:
          '前回の締めは 8月30日 です。8月31日 の入出金が本日の理論残高に含まれていません。',
      },
      deposits: [],
    });
  }

  it('後端の締め忘れ警告を画面に出す', async () => {
    mockGapped();
    await renderPage();

    expect(await screen.findByText(/前回の締めは 8月30日 です/)).toBeTruthy();
    expect(screen.getByText('締め忘れの日があるため、差額は出しません')).toBeTruthy();
  });

  it('警告から最初の締め忘れ日へ直接戻れる', async () => {
    mockGapped();
    await renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /8月31日.*から日結を埋める/ }));
    await waitFor(() => expect(getDailySummary).toHaveBeenCalledWith('2026-08-31'));
  });

  it('実測を入れても差額を出さず、赤い数字を出さない', async () => {
    mockGapped();
    await renderPage();
    await screen.findByText(/前回の締めは 8月30日 です/);

    fireEvent.change(screen.getAllByLabelText('1万円札の枚数')[0], { target: { value: '13' } });

    // 差額として名乗る数字は出ない（-¥1,003,185 は出さない）
    expect(screen.queryByText('-¥1,003,185')).toBeNull();
    const dashes = screen.getAllByText('—');
    expect(dashes.length).toBeGreaterThan(0);
    for (const el of dashes) {
      expect(el.className).not.toContain('accent-red');
      expect(el.className).not.toContain('accent-emerald');
    }
    // 確定ボタンも差額を名乗らない
    expect(screen.getByRole('button', { name: '日結を確定する' })).toBeTruthy();
  });

  it('does not claim zero difference in confirmation when the carry baseline has a closing gap', async () => {
    mockGapped();
    await renderPage();
    fireEvent.change(screen.getAllByLabelText('1万円札の枚数')[0], { target: { value: '13' } });
    fireEvent.click(screen.getByRole('button', { name: '日結を確定する' }));
    const dialog = await screen.findByRole('dialog', { name: '日結を確定しますか' });
    expect(dialog.textContent).toContain('今回は差額を判定しません');
    expect(dialog.textContent).toContain('保存後も訂正できます');
    expect(dialog.textContent).not.toContain('差額なし');
    expect(saveCashCount).not.toHaveBeenCalled();
  });
});

describe('DailyCashSettlementPage — 1日ずつ動く（‹ ›）', () => {
  const today = todayStrForTest();

  it('「前の日」で1日戻り、「次の日」で戻ってくる', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');
    getDailySummary.mockClear();

    fireEvent.click(screen.getByLabelText('前の日'));
    const yesterday = shiftForTest(today, -1);
    await waitFor(() => expect(getDailySummary).toHaveBeenCalledWith(yesterday));

    getDailySummary.mockClear();
    fireEvent.click(screen.getByLabelText('次の日'));
    await waitFor(() => expect(getDailySummary).toHaveBeenCalledWith(today));
  });

  it('今日を見ているときは「次の日」を押せない（未来日は開けない）', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    expect((screen.getByLabelText('次の日') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText('前の日') as HTMLButtonElement).disabled).toBe(false);
  });

  it('月をまたいで前月末へ行ける（月ピッカーを経由しない）', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    // 当月1日まで戻ってから、もう1回押すと前月末へ渡る
    const firstOfMonth = `${monthOf(today)}-01`;
    let cursor = today;
    while (cursor > firstOfMonth) {
      fireEvent.click(screen.getByLabelText('前の日'));
      cursor = shiftForTest(cursor, -1);
      await waitFor(() => expect(getDailySummary).toHaveBeenCalledWith(cursor));
    }
    getDailySummary.mockClear();
    fireEvent.click(screen.getByLabelText('前の日'));
    const prevMonthLast = shiftForTest(firstOfMonth, -1);
    await waitFor(() => expect(getDailySummary).toHaveBeenCalledWith(prevMonthLast));
    expect(prevMonthLast.slice(0, 7)).not.toBe(monthOf(today));
  });
});

describe('DailyCashSettlementPage — 明細の件数は目で数える行数と同じ', () => {
  it('見出しの件数は現金の行数（月結・振込を含む summary.ledgerCount ではない）', async () => {
    mockLoaded({ summary: { ledgerCount: 99 } });
    getLedgerEntries.mockResolvedValue({
      data: [
        { id: 1, date: '2026-09-02', slipId: 11, slipNo: '90001', customerName: '甲', productSummary: '鉄', amount: 10000, paymentMethod: 'CASH', daySeq: 1 },
        { id: 2, date: '2026-09-02', slipId: 12, slipNo: '90002', customerName: '乙', productSummary: '銅', amount: 20000, paymentMethod: 'CASH', daySeq: 2 },
        { id: 3, date: '2026-09-02', slipId: 13, slipNo: '90003', customerName: '丙', productSummary: '真鍮', amount: 30000, paymentMethod: 'MONTHLY', daySeq: 3 },
      ],
    });
    await renderPage();
    await passDebounce();

    // 現金は2件。99件（全支払方法）とは名乗らない
    await waitFor(() => expect(screen.getAllByText('2件').length).toBeGreaterThan(0));
    expect(screen.queryByText('99件')).toBeNull();
    expect(screen.getByText(/現金以外 1件/)).toBeTruthy();
  });

  it('明細は既定で開いている（合計ではなく1件ずつ見るための画面）', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    expect(toggleByText('現金支払の明細').getAttribute('aria-expanded')).toBe('true');
  });
});

describe('DailyCashSettlementPage — 入金の訂正', () => {
  it('入金を訂正すると updateDeposit が呼ばれ、一覧を取り直す', async () => {
    mockLoaded();
    updateDeposit.mockResolvedValue({ data: {} });
    await renderPage();
    await screen.findByTestId('daily-deposit-row');
    getDeposits.mockClear();

    fireEvent.click(screen.getByRole('button', { name: '入金を訂正' }));
    fireEvent.change(screen.getAllByLabelText('1万円札の枚数')[0], { target: { value: '2' } });
    fireEvent.change(screen.getAllByLabelText('5千円札の枚数')[0], { target: { value: '1' } });

    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => expect(updateDeposit).toHaveBeenCalledWith(1, {
      date: todayStrForTest(), amount: 25000, notes: '', denominations: { yen10000: 2, yen5000: 1 },
    }));
    await waitFor(() => expect(getDeposits).toHaveBeenCalledTimes(1));
  });

  it('キャンセルすると updateDeposit を呼ばずに編集を閉じる', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    fireEvent.click(screen.getByRole('button', { name: '入金を訂正' }));
    fireEvent.click(screen.getByRole('button', { name: 'キャンセル' }));

    expect(updateDeposit).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '入金を訂正' })).toBeTruthy();
  });
});

describe('DailyCashSettlementPage — 権限の門は無い（大王の裁定 2026-09-02）', () => {
  it.each(['ADMIN', 'OPERATOR'] as const)(
    '%s でも入金の訂正・削除が押せる（disabled でも理由書きでもない）',
    async (role) => {
      useAuthStore.setState({ role });
      mockLoaded();
      await renderPage();
      await screen.findByTestId('daily-deposit-row');

      const editBtn = screen.getByRole('button', { name: '入金を訂正' }) as HTMLButtonElement;
      const deleteBtn = screen.getByRole('button', { name: '削除' }) as HTMLButtonElement;
      expect(editBtn.disabled).toBe(false);
      expect(deleteBtn.disabled).toBe(false);
      expect(editBtn.title).toBe('');
      expect(deleteBtn.title).toBe('');
      expect(screen.queryByText('管理者のみです')).toBeNull();
      expect(screen.queryByText('訂正は管理者へ')).toBeNull();
    },
  );

  it('OPERATOR でも削除が実際に走る', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    mockLoaded();
    deleteDeposit.mockResolvedValue({ data: {} });
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    fireEvent.click(screen.getByRole('button', { name: '削除' }));
    fireEvent.click(screen.getByRole('button', { name: '削除する' }));

    await waitFor(() => expect(deleteDeposit).toHaveBeenCalledWith(1, '四本松誠'));
  });
});

describe('DailyCashSettlementPage — スマートフォンの主要操作', () => {
  it('固定の主要操作は64pxの下部ナビより上に置く', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    const mobileAction = screen.getByRole('button', { name: 'スマートフォンの日結ショートカット' });
    const fixedActionBar = mobileAction.parentElement?.parentElement;

    expect(fixedActionBar?.style.bottom).toBe('calc(64px + env(safe-area-inset-bottom, 0px))');
  });

  it('初期資金が未入力（EMPTY）の日は、下部の結算ショートカットも押せない（デスクトップと同じ関所）', async () => {
    mockLoaded({ summary: { formulaVersion: 2, openingSource: 'EMPTY', openingBalance: 0, carriedBalance: 50000 } });
    await renderPage();
    await screen.findByTestId('daily-deposit-row');
    const mobileAction = screen.getByRole('button', { name: 'スマートフォンの日結ショートカット' });
    expect((mobileAction as HTMLButtonElement).disabled).toBe(true);
  });

  it('「現金を数える」は実測欄へ移動し、最初の金種へフォーカスする', async () => {
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-row');

    const firstCount = screen.getAllByLabelText('1万円札の枚数')[0] as HTMLInputElement;
    const settlement = firstCount.closest('section') as HTMLElement;
    const scrollIntoView = vi.fn();
    settlement.scrollIntoView = scrollIntoView;

    fireEvent.click(screen.getByRole('button', { name: 'スマートフォンの日結ショートカット' }));

    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    expect(document.activeElement).toBe(firstCount);
  });
});

describe('DailyCashSettlementPage — 入金の一覧の開け閉め（大王 09-27）', () => {
  it('既定は畳む: 見出しに「入金 N 件 ¥合計」、明細は出さない。押すと開き、人ごとに憶える', async () => {
    const storage = storageStub({ openByDefault: false });
    vi.stubGlobal('localStorage', storage);
    mockLoaded({ deposits: [{ ...baseDeposit, yen10000: 1, yen1000: 10 }] });
    await renderPage();

    const toggle = await screen.findByTestId('daily-deposit-toggle');
    await waitFor(() => expect(toggle.textContent).toContain('¥20,000'));
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('daily-deposit-row')).toBeNull();

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(await screen.findByTestId('daily-deposit-row')).toBeTruthy();
    expect(storage._map.get('jinwa:daily-settlement:deposit-list-open:7')).toBe('1');

    fireEvent.click(toggle);
    expect(screen.queryByTestId('daily-deposit-row')).toBeNull();
    expect(storage._map.get('jinwa:daily-settlement:deposit-list-open:7')).toBe('0');
  });

  it('畳んだままでも「入金を記録する」を開いて記録できる', async () => {
    vi.stubGlobal('localStorage', storageStub({ openByDefault: false }));
    mockLoaded();
    await renderPage();
    await screen.findByTestId('daily-deposit-toggle');
    expect(screen.queryByTestId('daily-deposit-row')).toBeNull();
    fireEvent.click(toggleByText('入金を記録する（'));
    expect(screen.getByRole('button', { name: '入金を記録する' })).toBeTruthy();
  });

  it('localStorage が使えない環境でも落ちず、畳んだまま出る', async () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } });
    mockLoaded();
    await renderPage();
    const toggle = await screen.findByTestId('daily-deposit-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(await screen.findByTestId('daily-deposit-row')).toBeTruthy();
  });
});

describe('DailyCashSettlementPage — 差額を言葉で添える（大王 09-27「正负号保留，括号里提示多了还是少了」）', () => {
  async function countWith(expected: number, tenThousands: number, fives: number) {
    mockLoaded({ summary: { expectedRemaining: expected } });
    await renderPage();
    await screen.findByTestId('daily-deposit-toggle');
    const tens = screen.getAllByLabelText('1万円札の枚数');
    fireEvent.change(tens[tens.length - 1], { target: { value: String(tenThousands) } });
    if (fives > 0) {
      const fiveYen = screen.getAllByLabelText('5円玉の枚数');
      fireEvent.change(fiveYen[fiveYen.length - 1], { target: { value: String(fives) } });
    }
    return screen.getByTestId('daily-difference-word').textContent;
  }

  it('+¥5: 現金が本来より多い・お支払いが少なかったかもしれない（▲）', async () => {
    expect(await countWith(70000, 7, 1)).toBe('▲ （現金が本来より ¥5 多い。お客様へのお支払いが少なかったかもしれません）');
  });
  it('−¥5: 現金が本来より少ない・多く払ったかもしれない（▼）', async () => {
    expect(await countWith(70005, 7, 0)).toBe('▼ （現金が本来より ¥5 少ない。お客様へ多く払ったかもしれません）');
  });
  it('¥0: ぴったり（✓）', async () => {
    expect(await countWith(70000, 7, 0)).toBe('✓ （ぴったり合っています）');
  });
  it('中文の画面では中文で言う', async () => {
    useLayoutStore.setState({ locale: 'zh-CN' });
    mockLoaded({ summary: { expectedRemaining: 70000 } });
    await renderPage();
    await screen.findByTestId('daily-deposit-toggle');
    const tens = screen.getAllByLabelText('1万元券的枚数');
    fireEvent.change(tens[tens.length - 1], { target: { value: '7' } });
    const fiveYen = screen.getAllByLabelText('5元硬币的枚数');
    fireEvent.change(fiveYen[fiveYen.length - 1], { target: { value: '1' } });
    expect(screen.getByTestId('daily-difference-word').textContent).toBe('▲ （现金比应有的多 ¥5，可能少找了客人钱）');
  });
});

