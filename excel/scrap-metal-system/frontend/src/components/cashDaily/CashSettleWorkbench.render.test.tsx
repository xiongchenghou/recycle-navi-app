// @vitest-environment jsdom
//
// 現金日結 v4 PR3 の全画面「決算台」（CashSettleWorkbench）。画面（CashDailyPage）ごと見本のモックで描き、
// 開き方・Esc は最前面だけ・その場の印紙代の確かめ（成功／失敗）・備考必須・決算済みの表示と入れ直す・手がかりからの補記を固定する。

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CashDailyApi } from '../../api/cashDaily';
import { createCashDailyMock, MockApiError, type MockSeed } from '../../api/cashDailyMock';
import CashDailyPage from '../../pages/CashDailyPage';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { cashDailySampleSeed } from '../../utils/cashDailySample';

const DATE = '2026-10-07';
const sampleV2 = (): MockSeed => ({ ...cashDailySampleSeed(), formulaVersion: 2 });

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

function makeApi(seed: MockSeed = sampleV2(), override: Partial<CashDailyApi> = {}) {
  const api = { ...createCashDailyMock(seed), ...override } as CashDailyApi;
  return {
    api,
    postCount: vi.spyOn(api, 'postCount'), mark: vi.spyOn(api, 'markStampOut'), add: vi.spyOn(api, 'addLedgerEntry'),
    putDraft: vi.spyOn(api, 'putDraft'),
  };
}
async function loaded(api: CashDailyApi) {
  render(<MemoryRouter><CashDailyPage api={api} date={DATE} /></MemoryRouter>);
  await screen.findByTestId('cash-calc-bar');
}
const text = (id: string) => (screen.getByTestId(id).textContent ?? '').replace(/\s+/g, ' ').trim();
const openWb = () => fireEvent.click(screen.getByTestId('calc-tile-counted'));
const countInput = (denom: number) => screen.getByTestId(`cash-counted-count-${denom}`) as HTMLInputElement;
const shiftCount = (denom: number, by: number) => fireEvent.change(countInput(denom), { target: { value: String(Number(countInput(denom).value) + by) } });

describe('決算台（現金日結 v4 PR3）', () => {
  it('④ の磁貼・差額・「決算する」で開く。見出しは「決算 MM/DD（曜）」と算式、④ の塊は画面に無く決算台の左にある', async () => {
    const { api } = makeApi();
    await loaded(api);
    expect(screen.queryByTestId('cash-wb')).toBeNull();
    expect(screen.queryByTestId('cash-block-4')).toBeNull();
    openWb();
    const wb = screen.getByTestId('cash-wb');
    expect(wb.getAttribute('aria-label')).toBe('決算 10/07（水）');
    expect(screen.getByTestId('cash-wb-mini')).toBeTruthy();
    expect(text('cash-block-4-total')).toBe('¥264,480');
    expect(screen.getByTestId('cash-wb-clues').dataset.state).toBe('ok');   // 見本は差額 0
    expect(text('cash-wb-clue-ok')).toBe('差額 0、決算できます');
    fireEvent.click(screen.getByTestId('cash-wb-close'));
    expect(screen.queryByTestId('cash-wb')).toBeNull();
    fireEvent.click(screen.getByTestId('calc-settle'));
    expect(screen.getByTestId('cash-wb')).toBeTruthy();
  });

  it('Esc は最前面だけ閉じる: 決算台の上に ② の小窓を開くと、1 回目は小窓だけ・2 回目で決算台', async () => {
    const { api } = makeApi();
    await loaded(api);
    openWb();
    fireEvent.click(screen.getByTestId('cash-wb-tab-top'));
    fireEvent.click(screen.getByTestId('cash-wb-open-top'));
    expect(screen.getByTestId('cash-dlg-2')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('cash-dlg-2')).toBeNull();
    expect(screen.getByTestId('cash-wb')).toBeTruthy();
    fireEvent.click(screen.getByTestId('cash-wb-tab-init'));
    fireEvent.click(screen.getByTestId('cash-wb-open-init'));
    expect(screen.getByTestId('cash-dlg-1')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('cash-dlg-1')).toBeNull();
    expect(screen.getByTestId('cash-wb')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('cash-wb')).toBeNull();
  });

  it('差額があれば備考が必須: 空なら送らず理由、書けば決算して閉じずに決算済みの表示（時刻・人・決算時の差額・備考）へ', async () => {
    const { api, postCount } = makeApi();
    await loaded(api);
    openWb();
    expect(screen.getByTestId('cash-wb-notes-none')).toBeTruthy();       // 差額 0 は備考が要らない
    shiftCount(100, -1);
    expect(screen.queryByTestId('cash-wb-notes-none')).toBeNull();
    await act(async () => { fireEvent.click(screen.getByTestId('cash-settle-confirm')); });
    expect(text('cash-settle-error')).toContain('備考');
    expect(postCount).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('cash-settle-notes'), { target: { value: '100 円 1 枚不明' } });
    await act(async () => { fireEvent.click(screen.getByTestId('cash-settle-confirm')); });
    expect(postCount).toHaveBeenCalledTimes(1);
    expect(postCount.mock.calls[0][0]).toMatchObject({ notes: '100 円 1 枚不明', countedTotal: 264_380, expectedTotalSeen: 264_480 });
    expect(screen.getByTestId('cash-wb')).toBeTruthy();
    expect(screen.queryByTestId('cash-settle-dialog')).toBeNull();
    expect(text('cash-wb-settled')).toMatch(/^決算済み \d{2}:\d{2} \S+/);
    expect(text('cash-wb-settled-diff')).toContain('−¥100');
    expect(text('cash-closed-notes')).toContain('100 円 1 枚不明');
    expect(countInput(100).disabled).toBe(true);
  });

  it('🔴 面額の推算は撤去（大王 2026-11-06「毫无意义」）: STEP 2 の表は 面額｜枚数｜金額 の 3 列だけ。推算が組めた日でも、合計が合って面額が違っても、決算の後でも何も足さない', async () => {
    const { api } = makeApi({ ...sampleV2(), replenish: undefined });   // ② の記録が無い日 ＝ 旧版なら推算の列に数字が出た日
    await loaded(api);
    openWb();
    const headers = () => [...screen.getByTestId('cash-counted').querySelectorAll('thead th')].map(th => th.textContent);
    expect(headers()).toEqual(['面額', '枚数', '金額']);
    expect(screen.getByTestId('cash-wb').textContent).not.toContain('推算');
    // 合計はあるはずの額ぴったり・面額の組み合わせだけ全部違う（1 円だけで数えた）＝ 旧版なら差額の行に灰の「面額が違う」が付いた形
    const expected = Number(text('calc-expected').replace(/^.*¥/, '').replace(/,/g, ''));
    for (const denom of [10000, 5000, 1000, 500, 100, 50, 10, 5]) fireEvent.change(countInput(denom), { target: { value: '0' } });
    fireEvent.change(countInput(1), { target: { value: String(expected) } });
    expect(screen.getByTestId('cash-diff-line').dataset.state).toBe('ok');
    expect(text('cash-diff-line')).toBe('差額 ¥0 ✓ ぴったりです');
    // 差額のまま決算しても列は増えない（旧版は決算済みで全部の行を見せていた）
    fireEvent.change(countInput(1), { target: { value: String(expected - 1) } });
    fireEvent.change(screen.getByTestId('cash-settle-notes'), { target: { value: '1 円足りない' } });
    await act(async () => { fireEvent.click(screen.getByTestId('cash-settle-confirm')); });
    expect(screen.getByTestId('cash-wb-settled')).toBeTruthy();
    expect(headers()).toEqual(['面額', '枚数', '金額']);
    expect(screen.getByTestId('cash-wb').textContent).not.toContain('推算');
  });

  it('備考が 200 字を超えると送らない', async () => {
    const { api, postCount } = makeApi();
    await loaded(api);
    openWb();
    shiftCount(100, -1);
    fireEvent.change(screen.getByTestId('cash-settle-notes'), { target: { value: 'あ'.repeat(201) } });
    await act(async () => { fireEvent.click(screen.getByTestId('cash-settle-confirm')); });
    expect(screen.getByTestId('cash-settle-error')).toBeTruthy();
    expect(postCount).not.toHaveBeenCalled();
  });

  it('STEP 1 が未: 「決算する」でその場に「印紙代 ¥X を取り出しましたか？」。はい → 先に記録して、成功してから決算する', async () => {
    const { api, mark, postCount } = makeApi(cashDailySampleSeed());
    await loaded(api);
    openWb();
    fireEvent.change(screen.getByTestId('cash-settle-notes'), { target: { value: '見本の差額' } });   // v3 見本は差額 ＋¥200
    fireEvent.click(screen.getByTestId('cash-settle-confirm'));
    expect(text('cash-wb-stamp-ask')).toContain('印紙代 ¥200 を取り出しましたか？');
    expect(mark).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByTestId('cash-wb-stamp-yes')); });
    expect(mark).toHaveBeenCalledTimes(1);
    expect(postCount).toHaveBeenCalledTimes(1);
    expect(mark.mock.invocationCallOrder[0]).toBeLessThan(postCount.mock.invocationCallOrder[0]);
    expect(screen.queryByTestId('cash-wb-stamp-ask')).toBeNull();
    expect(screen.getByTestId('cash-wb-settled')).toBeTruthy();
  });

  it('STEP 1 の記録に失敗したら決算しない（止まって b4.stampFailed を知らせる）', async () => {
    const { api, postCount } = makeApi(cashDailySampleSeed(), { markStampOut: async () => { throw new MockApiError(500, 'down'); } });
    await loaded(api);
    openWb();
    fireEvent.change(screen.getByTestId('cash-settle-notes'), { target: { value: '見本の差額' } });
    fireEvent.click(screen.getByTestId('cash-settle-confirm'));
    await act(async () => { fireEvent.click(screen.getByTestId('cash-wb-stamp-yes')); });
    expect(postCount).not.toHaveBeenCalled();
    expect(screen.getByTestId('cash-wb-stamp-ask')).toBeTruthy();
    expect(text('cash-wb')).toContain('印紙代の記録に失敗しました');      // 知らせは決算台の中（置き場は 1 か所）
    expect(screen.queryByTestId('cash-wb-settled')).toBeNull();
  });

  it('決算済みの日: 読むだけ（④ は固い）。「入れ直す」はその場で確かめ、はい で ④ だけ開く・やめると元へ（API は呼ばない）', async () => {
    const { api, postCount } = makeApi();
    const s = await api.getDaySummary(DATE);
    await api.postCount({ countDate: DATE, countedTotal: s.expectedRemaining, expectedTotalSeen: s.expectedRemaining });
    postCount.mockClear();
    await loaded(api);
    openWb();
    expect(screen.getByTestId('cash-wb-settled')).toBeTruthy();
    expect(text('cash-wb-settled-diff')).toContain('¥0');
    expect(screen.queryByTestId('cash-settle-confirm')).toBeNull();
    expect(countInput(100).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('cash-reenter'));
    expect(screen.getByTestId('cash-wb-reenter-ask')).toBeTruthy();
    fireEvent.click(screen.getByTestId('cash-wb-reenter-no'));
    expect(screen.queryByTestId('cash-wb-reenter-ask')).toBeNull();
    expect(countInput(100).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('cash-reenter'));
    fireEvent.click(screen.getByTestId('cash-wb-reenter-yes'));
    expect(countInput(100).disabled).toBe(false);
    expect(screen.getByTestId('cash-reentering')).toBeTruthy();
    expect(screen.getByTestId('cash-settle-confirm')).toBeTruthy();
    fireEvent.click(screen.getByTestId('cash-reenter-cancel'));
    expect(countInput(100).disabled).toBe(true);
    expect(screen.getByTestId('cash-wb-settled')).toBeTruthy();
    expect(postCount).not.toHaveBeenCalled();
  });

  it('手がかり a: 差額が未記入の現金伝票と同額なら一番上に出て、「補記する」で出納帳へ記入する（addLedger）', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${DATE}T12:00:00+09:00`));               // 補記できるのは今日の日だけ
    const { api, add } = makeApi();
    await loaded(api);
    openWb();
    shiftCount(1000, -8);                                              // 差額 −¥8,000 ＝ 未記入の 鈴木 花子（¥8,000）
    expect(screen.getByTestId('cash-wb-clues').dataset.state).toBe('clues');
    const first = screen.getByTestId('cash-wb-clues').querySelector('li');
    expect(first?.dataset.testid).toBe('cash-wb-clue-a-m5003');
    expect(first?.textContent).toContain('鈴木 花子');
    await act(async () => { fireEvent.click(screen.getByTestId('cash-wb-clue-add-5003')); });
    expect(add).toHaveBeenCalledWith(5003);
    expect(text('cash-wb-add-note')).toContain('補記しました');
  });

  it('手がかり e: ④ の数え違いは「その行へ戻る」でその面額の欄へ。「ほかに見ておくこと」は差額に効かない一行で常に在る', async () => {
    const { api } = makeApi();
    await loaded(api);
    openWb();
    expect(screen.getByTestId('cash-wb-also')).toBeTruthy();
    shiftCount(1000, -3);
    fireEvent.click(screen.getByTestId('cash-wb-clue-go-e-1000'));
    expect(document.activeElement).toBe(countInput(1000));
  });

  it('Tab: 決算台の上に ① の小窓を開くと、焦点が体へ落ちても Tab は ① へ戻す（下の決算台へ攫わない）', async () => {
    const { api } = makeApi();
    await loaded(api);
    openWb();
    fireEvent.click(screen.getByTestId('cash-wb-tab-init'));
    fireEvent.click(screen.getByTestId('cash-wb-open-init'));
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(document.body, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByTestId('cash-dlg-1-close'));
  });

  it('Esc: その場の確かめ（印紙代）が開いていれば、まずそれだけ閉じる。次の Esc で決算台', async () => {
    const { api } = makeApi(cashDailySampleSeed());
    await loaded(api);
    openWb();
    fireEvent.change(screen.getByTestId('cash-settle-notes'), { target: { value: '見本の差額' } });
    fireEvent.click(screen.getByTestId('cash-settle-confirm'));
    expect(screen.getByTestId('cash-wb-stamp-ask')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('cash-wb-stamp-ask')).toBeNull();
    expect(screen.getByTestId('cash-wb')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('cash-wb')).toBeNull();
  });

  it('決算を送っている間は × ・ Esc で閉じない（結果の出し場を残す）。返ってきたら閉じられる', async () => {
    let release: () => void = () => undefined;
    const api = createCashDailyMock(sampleV2());
    const real = api.postCount.bind(api);
    api.postCount = req => new Promise(res => { release = () => res(real(req)); }) as ReturnType<CashDailyApi['postCount']>;
    await loaded(api);
    openWb();
    fireEvent.click(screen.getByTestId('cash-settle-confirm'));         // 見本は差額 0 → 備考なしで送る
    fireEvent.click(screen.getByTestId('cash-wb-close'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('cash-wb')).toBeTruthy();
    await act(async () => { release(); await Promise.resolve(); });
    await screen.findByTestId('cash-wb-settled');
    fireEvent.click(screen.getByTestId('cash-wb-close'));
    expect(screen.queryByTestId('cash-wb')).toBeNull();
  });

  it('決算を送っている間は ④ の枚数を打てない（押した時の枚数が送られ、途中の入力が黙って消えるのを防ぐ）', async () => {
    let release: () => void = () => undefined;
    const api = createCashDailyMock(sampleV2());
    const real = api.postCount.bind(api);
    api.postCount = req => new Promise(res => { release = () => res(real(req)); }) as ReturnType<CashDailyApi['postCount']>;
    await loaded(api);
    openWb();
    expect(countInput(1000).disabled).toBe(false);
    fireEvent.click(screen.getByTestId('cash-settle-confirm'));
    expect(countInput(1000).disabled).toBe(true);
    await act(async () => { release(); await Promise.resolve(); });
    await screen.findByTestId('cash-wb-settled');
  });

  it('「明細で見る」は ③ の検索・絞り込みを空にしてから飛ぶ（入っていた条件で行が隠れたままにしない）', async () => {
    const { api } = makeApi();
    await loaded(api);
    openWb();
    const wb = within(screen.getByTestId('cash-wb'));
    fireEvent.change(wb.getByTestId('lt-query'), { target: { value: 'zzz-該当なし' } });
    expect(wb.queryByTestId('lt-row-m5003')).toBeNull();
    shiftCount(1000, -8);
    fireEvent.click(screen.getByTestId('cash-wb-clue-view-a-m5003'));
    expect((wb.getByTestId('lt-query') as HTMLInputElement).value).toBe('');
    expect(wb.getByTestId('lt-row-m5003')).toBeTruthy();
  });

  it('今日でも、この日が書き込めなくなったら（410）「補記する」を出さない', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(`${DATE}T12:00:00+09:00`));
    const { api } = makeApi(sampleV2(), { putDraft: async () => { throw new MockApiError(410, 'gone'); } });
    await loaded(api);
    openWb();
    shiftCount(1000, -8);
    expect(screen.getByTestId('cash-wb-clue-add-5003')).toBeTruthy();   // 退役の前は出ている（陽性対照）
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); }); // 草稿の保存が 410 → 書き込み退役
    expect(screen.getByTestId('cash-wb-clue-a-m5003')).toBeTruthy();
    expect(screen.queryByTestId('cash-wb-clue-add-5003')).toBeNull();
    expect(screen.getByTestId('cash-wb-clue-view-a-m5003')).toBeTruthy();
  });

  it('差額があるときに書いた備考は、差額 0 に直しても欄が残り（任意）、直して決算できる', async () => {
    const { api, postCount } = makeApi();
    await loaded(api);
    openWb();
    shiftCount(100, -1);
    fireEvent.change(screen.getByTestId('cash-settle-notes'), { target: { value: 'あ'.repeat(201) } });
    shiftCount(100, 1);                                                // 差額 0 に戻す
    expect(screen.queryByTestId('cash-wb-notes-none')).toBeNull();
    const notes = screen.getByTestId('cash-settle-notes') as HTMLTextAreaElement;
    expect(notes.value).toHaveLength(201);
    expect(text('cash-wb')).toContain('任意');
    fireEvent.change(notes, { target: { value: '' } });
    expect(screen.getByTestId('cash-wb-notes-none')).toBeTruthy();     // 空にすれば元どおり欄は畳む
    await act(async () => { fireEvent.click(screen.getByTestId('cash-settle-confirm')); });
    expect(postCount).toHaveBeenCalled();
    expect(postCount.mock.calls.at(-1)?.[0]).toMatchObject({ notes: '' });
  });

  it('「補記する」は今日の日だけ（過去の日は「明細で見る」だけ）', async () => {
    const { api } = makeApi();
    await loaded(api);                                                 // 端末の今日は DATE ではない
    openWb();
    shiftCount(1000, -8);
    expect(screen.getByTestId('cash-wb-clue-a-m5003')).toBeTruthy();
    expect(screen.queryByTestId('cash-wb-clue-add-5003')).toBeNull();
    expect(screen.getByTestId('cash-wb-clue-view-a-m5003')).toBeTruthy();
  });

  it('備考を書いてすぐ「決算する」: 待っていた草稿の保存は決算に割り込まず、決算の後にも送らない（中身は決算が運ぶ）', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let release: () => void = () => undefined;
    const api = createCashDailyMock(sampleV2());
    const real = api.postCount.bind(api);
    // 決算の応答が遅い（草稿の debounce より長い）: 割り込むならこの間に PUT が飛ぶ
    api.postCount = req => new Promise(res => { release = () => res(real(req)); }) as ReturnType<CashDailyApi['postCount']>;
    const putDraft = vi.spyOn(api, 'putDraft');
    await loaded(api);
    openWb();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    putDraft.mockClear();
    shiftCount(100, -1);
    fireEvent.change(screen.getByTestId('cash-settle-notes'), { target: { value: '100 円 1 枚不明' } });
    await act(async () => { fireEvent.click(screen.getByTestId('cash-settle-confirm')); });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(putDraft).not.toHaveBeenCalled();
    await act(async () => { release(); await vi.advanceTimersByTimeAsync(3000); });
    expect(screen.getByTestId('cash-wb-settled')).toBeTruthy();
    expect(putDraft).not.toHaveBeenCalled();
  });

  it('決算できなかったら、止めていた草稿の保存は送り直す（書いた備考を落とさない）', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { api, putDraft } = makeApi(sampleV2(), { postCount: async () => { throw new MockApiError(500, 'down'); } });
    await loaded(api);
    openWb();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    putDraft.mockClear();
    shiftCount(100, -1);
    fireEvent.change(screen.getByTestId('cash-settle-notes'), { target: { value: '100 円 1 枚不明' } });
    await act(async () => { fireEvent.click(screen.getByTestId('cash-settle-confirm')); });
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(screen.getByTestId('cash-settle-error')).toBeTruthy();
    expect(putDraft).toHaveBeenCalledTimes(1);
    expect(putDraft.mock.calls[0][0].payload).toMatchObject({ notes: '100 円 1 枚不明' });
  });
});
