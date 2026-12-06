// @vitest-environment jsdom
//
// 現金日結（新・横並び版）。計算の細部は utils/cashDaily.test.ts、契約の挙動は api/cashDailyMock.test.ts が固定している。
// ここは「画面が契約どおりに読み書きするか」: 読み込み・枚数入力・＋（補充）・草稿の自動保存と衝突・結算（備考必須・理論残高の変化）。

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CashDailyApi } from '../api/cashDaily';
import { createCashDailyMock, MockApiError, type MockSeed } from '../api/cashDailyMock';
import { enUS } from '../i18n/locales/en-US';
import { jaJP } from '../i18n/locales/ja-JP';
import { zhCN } from '../i18n/locales/zh-CN';
import { countsToDenoms, countsTotal, DENOM_KEYS } from '../utils/cashDaily';
import CashDailyPage from './CashDailyPage';
import { useLayoutStore } from '../stores/useLayoutStore';
import { cashDailySampleSeed } from '../utils/cashDailySample';

/** 既存の試験は v2（実付額を引く）の日の数字で書いてある。v3（伝票合計＋決算時に印紙代を取り出す）は下の専用の試験 */
const sampleV2 = (): MockSeed => ({ ...cashDailySampleSeed(), formulaVersion: 2 });

const DATE = '2026-10-07';
const scrollIntoView = vi.fn();

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  scrollIntoView.mockReset();
  Element.prototype.scrollIntoView = scrollIntoView;
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

/** 呼び出しを記録するだけの包み（本物の挙動はモックのまま）。差し替えたい口だけ override する */
function spyApi(override: Partial<CashDailyApi> = {}) {
  const base = createCashDailyMock(sampleV2());
  const api = { ...base, ...override } as CashDailyApi;
  const spies = {
    putOpening: vi.spyOn(api, 'putOpening'), postReplenish: vi.spyOn(api, 'postReplenish'),
    editReplenish: vi.spyOn(api, 'editReplenish'), deleteReplenish: vi.spyOn(api, 'deleteReplenish'),
    putDraft: vi.spyOn(api, 'putDraft'), postCount: vi.spyOn(api, 'postCount'),
    check: vi.spyOn(api, 'setLedgerChecked'), add: vi.spyOn(api, 'addLedgerEntry'), cancelEntry: vi.spyOn(api, 'cancelLedgerEntry'),
    amendExpense: vi.spyOn(api, 'amendExpense'), cancelExpense: vi.spyOn(api, 'cancelExpense'),
    moveLedger: vi.spyOn(api, 'moveLedgerEntry'), moveExpense: vi.spyOn(api, 'moveExpense'),
  };
  return { api, spies };
}
async function loaded(api?: CashDailyApi) {
  const picked = api ?? spyApi().api;
  render(<MemoryRouter><CashDailyPage api={picked} date={DATE} /></MemoryRouter>);
  await screen.findByTestId('cash-calc-bar');
}
const text = (id: string) => (screen.getByTestId(id).textContent ?? '').replace(/\s+/g, ' ').trim();
/** 印紙代・手がかり・草稿の注記は「ⓘ 説明」の中（2026-10-20）。開いていなければ開く */
const openInfo = () => { const b = screen.getByTestId('calc-info'); if (b.getAttribute('aria-expanded') !== 'true') fireEvent.click(b); };
/** ① 初期資金の小窓を開く（v4 PR2: ① の入力は磁貼から開く小窓だけ・画面の塊は畳んだ）。開いていれば何もしない */
const openInit = () => { if (!screen.queryByTestId('cash-dlg-1')) fireEvent.click(screen.getByTestId('calc-tile-init')); };
/** ② 途中の出し入れの小窓を開く（記録・格子・変更はこの中） */
const openTop = () => { if (!screen.queryByTestId('cash-dlg-2')) fireEvent.click(screen.getByTestId('calc-tile-top')); };
/** 開いている小窓を「完了」で閉じる */
const closeDlg = (n: 1 | 2) => fireEvent.click(screen.getByTestId(`cash-dlg-${n}-done`));
/**
 * ② の「＋入れる／−取り出す／⇄両替」で記録を書き始める。② の小窓が開いていれば小窓の中の釦、閉じていれば磁貼の下の釦
 * （D 草稿 v5: 格子の上で直接押せる → ② の小窓がその種類で開く）
 */
const openRec = (kind: 'IN' | 'OUT' | 'EXCHANGE' = 'OUT') =>
  fireEvent.click(screen.queryByTestId(`cash-rec-open-${kind}`) ?? screen.getByTestId(`calc-top-act-${kind}`));
/** ④ を数える全画面の決算台を開く（v4 PR3: ④ の塊は畳み、④ の磁貼・差額・「決算する」が決算台を開く）。開いていれば何もしない */
const openWb = () => { if (!screen.queryByTestId('cash-wb')) fireEvent.click(screen.getByTestId('calc-tile-counted')); };
/** 枚数を入れる。④（cash-counted）は決算台の中なので、閉じていれば開いてから */
const setCount = (denom: number, value: string, table = 'cash-counted') => {
  if (table === 'cash-counted') openWb();
  fireEvent.change(screen.getByTestId(`${table}-count-${denom}`), { target: { value } });
};
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('現金日結（新）: 読み込みと計算条', () => {
  it('磁貼と ③④ の塊: ① ＋ ② － ③ ＝ 本来あるはずの額 ／ ④、差額 ¥0（見本データは合っている）。①② の塊は畳んである（v4 PR2）', async () => {
    await loaded();
    expect(screen.queryByTestId('cash-block-1')).toBeNull();
    expect(screen.queryByTestId('cash-block-2')).toBeNull();
    expect(text('calc-init')).toContain('¥302,200');
    expect(text('calc-top')).toContain('¥50,000');
    expect(text('cash-block-3-total')).toBe('¥87,720');            // 払った現金（山田 太郎の ¥200 印紙を引いた実付額の合計）
    expect(screen.queryByTestId('cash-block-4')).toBeNull();          // ④ は全画面の決算台の中（v4 PR3）
    openWb();
    expect(text('cash-block-4-total')).toBe('¥264,480');
    expect(text('calc-expected')).toContain('¥264,480');
    expect(screen.getByTestId('calc-diff').dataset.status).toBe('balanced');
    openInfo();
    expect(screen.queryByTestId('calc-clues')).toBeNull();
  });

  it('🔴 見本データのモックだと必ず書く（本物と取り違えない）', async () => {
    await loaded();
    expect(text('cash-sample-banner')).toContain('見本データ');
  });

  it('見出しは「現金日結」だけ（旧日結と並んでいた頃の「（新）」は付けない・大王 2026-10-16）', async () => {
    await loaded();
    const h = screen.getAllByRole('heading').map(e => e.textContent ?? '').find(t => t.includes('現金日結'));
    expect(h).toBeDefined();
    expect(h).not.toContain('（新）');
  });

  it('読み込みに失敗したら、画面を出さず「もう一度読み込む」を出す', async () => {
    const { api } = spyApi({ getDaySummary: async () => { throw new Error('network'); } });
    render(<MemoryRouter><CashDailyPage api={api} date={DATE} /></MemoryRouter>);
    expect((await screen.findByRole('alert')).textContent).toContain('読み込めませんでした');
    expect(screen.getByTestId('cash-reload')).toBeTruthy();
    expect(screen.queryByTestId('cash-calc-bar')).toBeNull();
  });

  it('④ の枚数を直すと差額が赤く出て、② → ③ → ① の順に手がかりが並び、押すと ②① は小窓・出納帳は表へ移る', async () => {
    await loaded();
    setCount(100, '19');                                       // 100 円が 1 枚足りない
    expect(text('calc-diff')).toContain('−¥100');
    expect(screen.queryByTestId('calc-info-pop')).toBeNull();   // 常時は畳んである（大王 2026-10-20「太占空间」）
    expect(text('calc-info-badge')).toBe('1');
    openInfo();
    expect(text('calc-info-pop')).toContain('押すまでは草稿です');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('calc-info-pop')).toBeNull();
    openInfo();
    fireEvent.click(screen.getByTestId('calc-settle'));           // キーボードで「決算する」へ移って押しても、説明が下に残らない（Esc 1 回で 2 層閉じない）
    expect(screen.queryByTestId('calc-info-pop')).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    openInfo();
    const clues = within(screen.getByTestId('calc-clues')).getAllByRole('button').map(b => b.dataset.testid);
    expect(clues).toEqual(['clue-top', 'clue-ledger', 'clue-init']);
    // ①② の塊は畳んだので、手がかりは小窓を開く（v4 PR2）。手がかりを押すと「説明」は閉じるので、毎回開き直す
    openInfo();
    fireEvent.click(screen.getByTestId('clue-top'));
    expect(screen.getByTestId('cash-dlg-2')).toBeTruthy();
    expect(screen.queryByTestId('calc-info-pop')).toBeNull();
    closeDlg(2);
    scrollIntoView.mockClear();
    openInfo();
    fireEvent.click(screen.getByTestId('clue-ledger'));
    expect(scrollIntoView.mock.contexts[0]).toBe(document.getElementById('cash-reconcile-anchor'));
    expect(screen.queryByRole('dialog')).toBeNull();
    openInfo();
    fireEvent.click(screen.getByTestId('clue-init'));
    expect(screen.getByTestId('cash-dlg-1')).toBeTruthy();
  });

  it('v3 ④ 数え違いの目安: 差額 0 では出さず、千円 3 枚分ずれると「千円 3 枚」・500円 6 枚 と出る。100 円 1 枚なら「100円 1 枚」', async () => {
    await loaded();
    openWb();
    expect(screen.queryByTestId('cash-miscount-hint')).toBeNull();
    // 差額の行は常に在る同じ枠（最高指示 111）: 0 なら緑、ずれれば同じ枠が琥珀へ替わるだけ
    const line = screen.getByTestId('cash-diff-line');
    expect(line.getAttribute('data-state')).toBe('ok');
    setCount(1000, String(Number((screen.getByTestId('cash-counted-count-1000') as HTMLInputElement).value) - 3));
    expect(text('calc-diff')).toContain('−¥3,000');
    expect(screen.getByTestId('cash-diff-line')).toBe(line);
    expect(line.getAttribute('data-state')).toBe('off');
    expect(line.contains(screen.getByTestId('cash-miscount-hint'))).toBe(true);
    expect(text('cash-miscount-hint')).toBe('差額 ¥3,000 は 千円 3 枚／500円 6 枚 と同じです。④ の数え違いがないか見てください。');
    setCount(1000, String(Number((screen.getByTestId('cash-counted-count-1000') as HTMLInputElement).value) + 3));
    expect(screen.queryByTestId('cash-miscount-hint')).toBeNull();
    setCount(100, '19');
    expect(text('cash-miscount-hint')).toContain('100円 1 枚');
  });

  it('③ は五列（時刻｜お客様・品目・担当｜伝票合計｜印紙｜払った現金）をサーバの値のまま出す（印紙の要否は画面で判定しない）', async () => {
    const seed = sampleV2();
    seed.spent = {
      date: DATE, total: 49_800, stampDeductionTotal: 200,
      rows: [{ ledgerId: 1, slipId: 1, slipNo: 200001, time: '10:00', customerName: '架空商店', itemsSummary: '銅線', operatorName: '田中', paymentMethod: 'CASH',
        ledgerAmount: 50_000, stampDeduction: 200, amount: 49_800, bundle: { headSlipId: 1, size: 1, bundleTotal: 50_000 } }],
    };
    await loaded(createCashDailyMock(seed));
    expect(text('cash-block-3-total')).toBe('¥49,800');
    expect(text('spent-total-1')).toBe('¥50,000');                  // 伝票合計
    expect(text('spent-stamp-1')).toBe('−¥200');                    // 印紙
    expect(text('spent-paid-1')).toBe('¥49,800');                   // 払った現金
    expect(text('spent-stamp-subtotal')).toContain('−¥200（1 件）');   // 印紙代 計
    const headers = within(screen.getByTestId('cash-spent-table')).getAllByRole('columnheader').map(h => h.textContent);
    expect(headers).toEqual(['時刻', 'お客様・品目・担当', '伝票合計', '印紙', '払った現金']);
  });

  it('印紙の差し引きが無い日は印紙代の計の行を出さない', async () => {
    const seed = sampleV2();
    seed.spent = { date: DATE, total: 8_000, stampDeductionTotal: 0, rows: [{ ledgerId: 3, slipId: 3, slipNo: 1, time: '09:00', customerName: 'x', itemsSummary: 'y', operatorName: 'z', paymentMethod: 'CASH', ledgerAmount: 8_000, stampDeduction: 0, amount: 8_000 }] };
    await loaded(createCashDailyMock(seed));
    expect(screen.queryByTestId('spent-stamp-subtotal')).toBeNull();
    expect(text('spent-stamp-3')).toBe('');
  });

  it('🔴 ③ のカードは算账の数だけ（D 草稿 v2）: 明細の表はカードの外・整頁幅。疑似同一取引は客ごとに 1 行、全束数と合計（本伝票を含む）で言う', async () => {
    const seed = sampleV2();
    const mark = { bundles: 2, total: 110_000 };
    seed.spent = {
      date: DATE, total: 109_600, stampDeductionTotal: 400,
      rows: [
        { ledgerId: 11, slipId: 11, slipNo: 1, time: '10:00', customerName: '架空商店', itemsSummary: '銅線', operatorName: '田中', paymentMethod: 'CASH',
          ledgerAmount: 60_000, stampDeduction: 200, amount: 59_800, suspectedSameTransaction: mark },
        { ledgerId: 12, slipId: 12, slipNo: 2, time: '11:00', customerName: '架空商店', itemsSummary: '真鍮', operatorName: '佐藤', paymentMethod: 'CASH',
          ledgerAmount: 50_000, stampDeduction: 200, amount: 49_800, suspectedSameTransaction: mark },
      ],
    };
    await loaded(createCashDailyMock(seed));
    const card = screen.getByTestId('cash-block-3');
    expect(within(card).queryByTestId('cash-spent-table')).toBeNull();            // 明細はカードに入れない
    expect(within(screen.getByTestId('cash-spent-detail')).getByTestId('cash-spent-table')).toBeTruthy();
    expect(text('spent-sum-gross')).toBe('¥110,000');
    expect(text('spent-sum-stamp')).toBe('−¥400');
    expect(text('spent-sum-net')).toBe('¥109,600');
    expect(text('spent-sum-op-0')).toContain('田中');
    expect(text('spent-sum-op-1')).toContain('佐藤');
    expect(text('spent-sum-suspects')).toContain('要確認 1 人');
    expect(text('spent-sum-suspects')).toContain('今日 2 回に分けて伝票・合計 ¥110,000・印紙代は 2 回差し引き');
    expect(text('spent-suspect-11')).toContain('今日 2 回に分けて');           // 行の印も「別伝票 N 件」と言わない
    expect(text('spent-suspect-11')).not.toContain('別伝票');
    fireEvent.click(screen.getByTestId('spent-sum-jump'));
    expect(scrollIntoView).toHaveBeenCalled();
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(screen.getByTestId('cash-spent-detail'));
  });

  it('③ 担当者が 1 人だけなら担当ごとの行は出さない。買取が無い日は「まだありません」で飛ぶボタンも無い', async () => {
    const seed = sampleV2();
    seed.spent = { date: DATE, total: 0, stampDeductionTotal: 0, rows: [] };
    await loaded(createCashDailyMock(seed));
    expect(text('spent-sum-sub')).toContain('まだ現金の買取がありません');
    expect(screen.queryByTestId('spent-sum-jump')).toBeNull();
    expect(screen.queryByTestId('spent-sum-op-0')).toBeNull();
    expect(screen.queryByTestId('spent-sum-suspects')).toBeNull();
  });
});

describe('現金日結（新）: 書き込み', () => {
  it('🔴 ② 格子は見るだけ（草稿 v3）: 入力欄が無い。「記録を追加」の既定は取り出す。入れるで千円 3 枚 → kind=IN・in だけ・理由なしで POST、累計と ¥ が増え「記録しました」', async () => {
    const { api, spies } = spyApi();
    await loaded(api);
    openTop();
    expect(screen.getByTestId('cash-top-grid').querySelector('input')).toBeNull();
    // ボタンは「全面額を表示」の切り替えだけ（数を動かすボタンは無い）
    expect([...screen.getByTestId('cash-top-grid').querySelectorAll('button')].map(b => b.dataset.testid)).toEqual(['cash-top-grid-toggle']);
    expect(text('cash-top-count-1000')).toBe('20');                         // 今日の累計（見本は千円 20 枚）
    expect(screen.queryByTestId('cash-rec-form')).toBeNull();                // 入力欄はカードに無い（小窓）
    openRec('OUT');
    expect(screen.getByTestId('cash-rec-kind-OUT').getAttribute('aria-checked')).toBe('true');
    const btn = screen.getByTestId('cash-rec-save') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);                                        // 1 枚も入れていなければ押せない
    expect(btn.textContent).toBe('枚数を入れてください');
    fireEvent.click(screen.getByTestId('cash-rec-kind-IN'));
    expect(screen.queryByTestId('cash-rec-out-count-1000')).toBeNull();          // 入れるの欄だけ
    setCount(1000, '3', 'cash-rec-in');
    expect(btn.textContent).toBe('入れるを記録（+¥3,000）');
    await act(async () => { fireEvent.click(btn); });
    const req = spies.postReplenish.mock.calls[0][0] as { kind: string; in?: Record<string, number>; out?: unknown; reason?: string; idempotencyKey: string };
    expect(req.kind).toBe('IN');
    expect(req.in?.yen1000).toBe(3);
    expect(req.out).toBeUndefined();
    expect(req.reason).toBeUndefined();                                     // 理由は任意
    expect(req.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(text('cash-dlg-2-total')).toBe('¥53,000');
    expect(text('calc-expected')).toContain('¥267,480');
    expect(text('cash-top-count-1000')).toBe('23');
    expect(text('cash-top-io-1000')).toBe('入 23・出 0');
    expect(screen.getByTestId('cash-top-toast-recorded')).toBeTruthy();
    expect(screen.queryByTestId('cash-rec-form')).toBeNull();                   // 記録したら書く欄は閉じ、② の小窓は残る（続けて記録できる）
    expect(screen.getByTestId('cash-dlg-2')).toBeTruthy();
    const rowId = String((await api.getReplenishToday(DATE)).rows[0].id);
    expect(screen.getByTestId(`replenish-kind-${rowId}`).getAttribute('data-kind')).toBe('IN');
    expect(text(`replenish-row-${rowId}`)).toContain('+¥3,000');
  });

  it('🔴 ② 格子は動いた面額だけ（D 草稿 v2）。切り替えで全面額。書く欄は Esc・「記録しない」で閉じ、Esc 1 回で閉じるのは最前面だけ（2 回目で小窓）', async () => {
    await loaded(spyApi().api);
    openTop();
    const grid = screen.getByTestId('cash-top-grid');
    const shown = within(grid).getAllByTestId(/^cash-top-row-/).length;
    expect(shown).toBeLessThan(DENOM_KEYS.length);
    expect(screen.getByTestId('cash-top-row-yen1000')).toBeTruthy();          // 見本は千円が動いている
    fireEvent.click(screen.getByTestId('cash-top-grid-toggle'));
    expect(within(grid).getAllByTestId(/^cash-top-row-/)).toHaveLength(DENOM_KEYS.length);
    openRec('IN');
    expect(screen.getByTestId('cash-rec-kind-IN').getAttribute('aria-checked')).toBe('true');
    setCount(1000, '3', 'cash-rec-in');
    fireEvent.keyDown(window, { key: 'Escape', isComposing: true });          // 変換中の Esc は候補を消すだけ
    fireEvent.keyDown(window, { key: 'Escape', keyCode: 229 });               // （Safari 等は keyCode 229 で来る）
    expect(screen.getByTestId('cash-rec-form')).toBeTruthy();
    expect(screen.getByTestId('cash-dlg-2')).toBeTruthy();
    expect((screen.getByTestId('cash-rec-in-count-1000') as HTMLInputElement).value).toBe('3');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('cash-rec-form')).toBeTruthy();                 // 書きかけなら黙って捨てずに先に聞く
    expect(screen.getByTestId('cash-dlg-2-unsaved')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });                             // 聞いている間の Esc は「入力に戻る」
    expect(screen.queryByTestId('cash-dlg-2-unsaved')).toBeNull();
    expect((screen.getByTestId('cash-rec-in-count-1000') as HTMLInputElement).value).toBe('3');
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(screen.getByTestId('cash-dlg-2-unsaved-discard'));
    expect(screen.queryByTestId('cash-rec-form')).toBeNull();                 // 最前面（書く欄）だけ閉じる
    expect(screen.getByTestId('cash-dlg-2')).toBeTruthy();
    openRec('EXCHANGE');
    expect(screen.getByTestId('cash-rec-kind-EXCHANGE').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByTestId('cash-rec-cancel'));
    expect(screen.queryByTestId('cash-rec-form')).toBeNull();
    expect(screen.getByTestId('cash-dlg-2')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('cash-dlg-2')).toBeNull();                    // 書く欄が無ければ Esc で小窓
  });

  it('🔴 ② 記録に失敗したら小窓の中で言う（ページの通知は遮罩の後ろ）。小窓は閉じず、入れた枚数も残る', async () => {
    const { api, spies } = spyApi({ postReplenish: () => Promise.reject(new Error('network')) });
    await loaded(api);
    openRec('OUT');
    setCount(1000, '2', 'cash-rec-out');
    await act(async () => { fireEvent.click(screen.getByTestId('cash-rec-save')); });
    expect(spies.postReplenish).toHaveBeenCalledTimes(1);
    const dialog = screen.getByTestId('cash-dlg-2');
    expect(within(dialog).getByTestId('cash-rec-failure').textContent).toBe('保存できませんでした。もう一度お試しください');
    expect(within(dialog).getByTestId('cash-rec-form')).toBeTruthy();
    expect((screen.getByTestId('cash-rec-out-count-1000') as HTMLInputElement).value).toBe('2');
    expect(screen.queryByTestId('cash-top-toast-recorded')).toBeNull();
  });

  it('🔴 ② 取り出しすぎても止めない: 1万円を 1 枚取り出すと累計 −1・赤・注意の一行。行を消すと戻り、灰色の「元に戻す」で再び引かれる', async () => {
    const { api, spies } = spyApi();
    await loaded(api);
    openRec('OUT');
    setCount(10000, '1', 'cash-rec-out');
    fireEvent.click(screen.getByTestId('cash-rec-chip-toSafe'));
    expect((screen.getByTestId('cash-rec-reason') as HTMLInputElement).value).toBe('金庫へ戻す');
    await act(async () => { fireEvent.click(screen.getByTestId('cash-rec-save')); });
    expect((spies.postReplenish.mock.calls[0][0] as { reason?: string }).reason).toBe('金庫へ戻す');
    expect(text('cash-dlg-2-total')).toBe('¥40,000');
    expect(text('cash-top-count-10000')).toBe('−1');
    expect(screen.getByTestId('cash-top-count-10000').dataset.negative).toBe('true');
    expect(text('cash-top-negative')).toContain('そのまま記録できます');
    const rowId = (await api.getReplenishToday(DATE)).rows[0].id;
    expect(text(`replenish-row-${rowId}`)).toContain('理由：金庫へ戻す');
    fireEvent.click(screen.getByTestId(`replenish-toggle-${rowId}`));
    await act(async () => { fireEvent.click(screen.getByTestId(`replenish-line-delete-${rowId}-0`)); });
    expect(text('cash-dlg-2-total')).toBe('¥50,000');
    expect(screen.queryByTestId('cash-top-negative')).toBeNull();
    expect(screen.getByTestId(`replenish-line-${rowId}-0`).dataset.deleted).toBe('true');
    expect(text('cash-top-toast-deleted')).toContain('元に戻す');
    await act(async () => { fireEvent.click(screen.getByTestId(`replenish-line-restore-${rowId}-0`)); });
    expect(text('cash-dlg-2-total')).toBe('¥40,000');
    expect(screen.getByTestId('cash-top-toast-restored')).toBeTruthy();
  });

  it('🔴 ② 両替: 2 列。差があれば注意だけ（記録できる）。行の枚数を直すと「a → b」と保存・やめる、保存で 1 行だけ PUT', async () => {
    const { api } = spyApi();
    const editLine = vi.spyOn(api, 'editReplenishLine');
    await loaded(api);
    openRec('EXCHANGE');
    expect(screen.getByTestId('cash-rec-kind-EXCHANGE').getAttribute('aria-checked')).toBe('true');
    setCount(10000, '1', 'cash-rec-in');
    setCount(1000, '9', 'cash-rec-out');
    expect(text('cash-rec-imbalance')).toContain('+¥1,000');
    setCount(1000, '10', 'cash-rec-out');
    expect(screen.queryByTestId('cash-rec-imbalance')).toBeNull();          // 差 0 なら出さない
    await act(async () => { fireEvent.click(screen.getByTestId('cash-rec-save')); });
    expect(text('cash-dlg-2-total')).toBe('¥50,000');
    const rowId = (await api.getReplenishToday(DATE)).rows[0].id;
    expect(screen.getByTestId(`replenish-kind-${rowId}`).getAttribute('data-kind')).toBe('EXCHANGE');
    fireEvent.click(screen.getByTestId(`replenish-toggle-${rowId}`));
    fireEvent.change(screen.getByTestId(`replenish-line-count-${rowId}-1`), { target: { value: '8' } });
    expect(text(`replenish-line-${rowId}-1`)).toContain('10 → 8');
    fireEvent.click(screen.getByTestId(`replenish-line-cancel-${rowId}-1`));
    expect(screen.queryByTestId(`replenish-line-save-${rowId}-1`)).toBeNull();
    fireEvent.change(screen.getByTestId(`replenish-line-count-${rowId}-1`), { target: { value: '8' } });
    await act(async () => { fireEvent.click(screen.getByTestId(`replenish-line-save-${rowId}-1`)); });
    expect(editLine).toHaveBeenCalledWith({ id: rowId, line: 1, count: 8 });
    expect(text('cash-dlg-2-total')).toBe('¥52,000');                       // 取り出す千円が 2 枚減った
    expect(screen.getByTestId('cash-top-toast-saved')).toBeTruthy();
  });

  it('🔴 ② の変更: 追加・行の削除が新しい順に並び、「取り消す」で戻る（逆の操作が 1 行増える・元の行は取り消し済み）。記録ごと消すと灰色で残り「元に戻す」', async () => {
    const { api } = spyApi();
    await loaded(api);
    openTop();
    expect(screen.queryByTestId('cash-top-changes')).toBeNull();             // 既定は畳んである
    fireEvent.click(screen.getByTestId('cash-top-changes-toggle'));
    expect(screen.getByTestId('cash-top-changes-empty')).toBeTruthy();
    openRec('IN');
    setCount(1000, '2', 'cash-rec-in');
    await act(async () => { fireEvent.click(screen.getByTestId('cash-rec-save')); });
    const today = await api.getReplenishToday(DATE);
    const rowId = today.rows[0].id;
    const addChange = today.changes![0];
    expect(text(`cash-top-change-${addChange.id}`)).toContain('記録を追加（+¥2,000）');
    await act(async () => { fireEvent.click(screen.getByTestId(`cash-top-undo-${addChange.id}`)); });
    expect(text('cash-dlg-2-total')).toBe('¥50,000');
    expect(screen.getByTestId('cash-top-toast-undone')).toBeTruthy();
    expect(screen.getByTestId(`cash-top-change-${addChange.id}`).dataset.undone).toBe('true');
    expect(screen.queryByTestId(`cash-top-undo-${addChange.id}`)).toBeNull();
    expect(screen.getByTestId(`replenish-cancelled-${rowId}`)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByTestId(`replenish-restore-${rowId}`)); });
    expect(text('cash-dlg-2-total')).toBe('¥52,000');
    fireEvent.click(screen.getByTestId(`replenish-toggle-${rowId}`));
    await act(async () => { fireEvent.click(screen.getByTestId(`replenish-delete-${rowId}`)); });
    expect(text('cash-dlg-2-total')).toBe('¥50,000');
    expect(screen.getByTestId(`replenish-restore-${rowId}`)).toBeTruthy();
  });

  it('🔴 ② 別の画面が先に記録を消していたら（REPLENISH_NOT_FOUND）、最新に直して知らせる（勝手に送り直さない）', async () => {
    const { api } = spyApi();
    const delLine = vi.spyOn(api, 'deleteReplenishLine');
    await loaded(api);
    openRec('OUT');
    setCount(1000, '1', 'cash-rec-out');
    await act(async () => { fireEvent.click(screen.getByTestId('cash-rec-save')); });
    const rowId = (await api.getReplenishToday(DATE)).rows[0].id;
    fireEvent.click(screen.getByTestId(`replenish-toggle-${rowId}`));
    await api.deleteReplenish({ id: rowId });                                // 別の画面
    await act(async () => { fireEvent.click(screen.getByTestId(`replenish-line-delete-${rowId}-0`)); });
    expect(delLine).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('cash-top-toast-gone')).toBeTruthy();
    expect(screen.getByTestId(`replenish-cancelled-${rowId}`)).toBeTruthy();
    expect(text('cash-dlg-2-total')).toBe('¥50,000');
  });

  it('① 初期資金は、変えて 800ms 後に PUT /cash/opening（面額つき・正式データ）', async () => {
    const { api, spies } = spyApi();
    await loaded(api);
    openInit();
    vi.useFakeTimers();
    setCount(10000, '21', 'cash-init');
    await tick(799);
    expect(spies.putOpening).not.toHaveBeenCalled();
    await tick(2);
    expect(spies.putOpening).toHaveBeenCalledTimes(1);
    expect(spies.putOpening.mock.calls[0][0]).toMatchObject({ date: DATE, denominations: { yen10000: 21, yen1000: 45 } });
  });

  it('① を保存したら、磁貼の「誰が・何時」は保存の応答の人に変わる（#1020 Codex P2）', async () => {
    const { api, spies } = spyApi();
    await loaded(api);
    spies.putOpening.mockResolvedValueOnce({ amount: 255000, source: 'MANUAL', hasDenominations: true, setBy: '保存した人', setAt: '2026-10-21T10:30:00' });
    openInit();
    vi.useFakeTimers();
    setCount(10000, '21', 'cash-init');
    await tick(801);
    expect(spies.putOpening).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('calc-sub-init').textContent).toContain('保存した人');
    expect(text('cash-init-last-set')).toContain('保存した人');                // 小窓の「最後に入れた」も同じ人
  });

  it('④ 数えた枚数は草稿へ自動保存（payload に counted と notes・日付ごと）', async () => {
    const { api, spies } = spyApi();
    await loaded(api);
    vi.useFakeTimers();
    setCount(100, '19');
    await tick(900);
    expect(spies.putDraft).toHaveBeenCalledTimes(1);
    const req = spies.putDraft.mock.calls[0][0];
    expect(req.date).toBe(DATE);
    expect((req.payload as { counted: number[] }).counted[4]).toBe(19);
    expect(typeof req.baseUpdatedAt).toBe('string');                      // 読み込んだ草稿の版を基準に送る
  });

  it('草稿が衝突（DRAFT_CONFLICT）したら止めて、相手の内容を使うか自分で上書きするかを聞く', async () => {
    const { api } = spyApi();
    let conflict = true;
    const real = api.putDraft.bind(api);
    api.putDraft = async req => {
      if (conflict) {
        conflict = false;
        throw new MockApiError(409, '衝突', 'DRAFT_CONFLICT', { current: { updatedBy: '佐々木', updatedAt: '2026-10-07T16:40:00.000', payload: { counted: [1, 0, 0, 0, 0, 0, 0, 0, 0], notes: '相手' } } });
      }
      return real(req);
    };
    await loaded(api);
    vi.useFakeTimers();
    setCount(100, '19');
    await tick(900);
    expect(screen.getByTestId('cash-draft-conflict').textContent).toContain('佐々木');
    fireEvent.click(screen.getByTestId('cash-conflict-theirs'));
    expect(screen.queryByTestId('cash-draft-conflict')).toBeNull();
    expect(text('cash-block-4-total')).toBe('¥10,000');                   // 相手の内容（10,000 円 1 枚）に置き換わった
  });
});

describe('現金日結（新）: 決算', () => {
  const openSettle = () => fireEvent.click(screen.getByTestId('calc-settle'));

  it('差額があれば備考が必須: 空のまま確定しても送らず、書けば expectedTotalSeen と備考つきで POST /cash/count', async () => {
    const { api, spies } = spyApi();
    await loaded(api);
    setCount(100, '19');                                                  // 差額 −¥100
    openSettle();
    await act(async () => { fireEvent.click(screen.getByTestId('cash-settle-confirm')); });
    expect(screen.getByTestId('cash-settle-error').textContent).toContain('備考');
    expect(spies.postCount).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('cash-settle-notes'), { target: { value: '100 円 1 枚不明' } });
    await act(async () => { fireEvent.click(screen.getByTestId('cash-settle-confirm')); });
    expect(spies.postCount).toHaveBeenCalledTimes(1);
    const req = spies.postCount.mock.calls[0][0];
    expect(req).toMatchObject({ countDate: DATE, countedTotal: 264_380, expectedTotalSeen: 264_480, notes: '100 円 1 枚不明' });
    expect(req.denominations?.yen100).toBe(19);
    expect(screen.queryByTestId('cash-settle-dialog')).toBeNull();
    expect(text('cash-closed-badge')).toContain('決算済み');
    expect(text('calc-settle')).toBe('決算済み');
    expect((screen.getByTestId('cash-counted-count-100') as HTMLInputElement).disabled).toBe(true);   // 決算後は固まる
  });

  it('差額 0 なら備考なしで決算できる', async () => {
    const { api, spies } = spyApi();
    await loaded(api);
    openSettle();
    expect(screen.queryByTestId('cash-settle-notes')).toBeNull();
    await act(async () => { fireEvent.click(screen.getByTestId('cash-settle-confirm')); });
    expect(spies.postCount).toHaveBeenCalledTimes(1);
    expect(text('calc-settle')).toBe('決算済み');
  });

  it('理論残高が変わっていたら（EXPECTED_CHANGED）閉じずに知らせ、まだ決算済みにしない', async () => {
    const { api } = spyApi({
      postCount: async () => { throw new MockApiError(409, '変わった', 'EXPECTED_CHANGED', { expectedTotal: 299_000 }); },
    });
    await loaded(api);
    openSettle();
    await act(async () => { fireEvent.click(screen.getByTestId('cash-settle-confirm')); });
    expect(screen.getByTestId('cash-settle-error').textContent).toContain('¥299,000');
    expect(screen.getByTestId('cash-settle-dialog')).toBeTruthy();
    expect((screen.getByTestId('calc-settle') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('現金日結（新）: ③ 出納帳 — 差額さがし', () => {
  it('食い違いの分類はサーバの結果を注記する（画面で判定しない）。印紙の差は金額不符にしない', async () => {
    await loaded();
    const block = screen.getByTestId('cash-ledger-table');
    expect(screen.getByTestId('lt-missing-5003')).toBeTruthy();
    expect(text('lt-row-m5003')).toContain('印刷済み・出納帳に未記入');
    expect(text('lt-row-l9002')).toContain('金額が違います（取引 ¥11,500）');
    expect(text('lt-row-l9004')).toContain('対応する取引なし');
    expect(block.textContent).not.toContain('金額が違います（取引 ¥68');
    // 山田 太郎: 伝票合計 ¥68,420・印紙 −¥200・実際の現金 ¥68,220
    expect(text('lt-row-l9001')).toContain('¥68,420');
    expect(text('lt-row-l9001')).toContain('−¥200');
    expect(text('lt-net-l9001')).toBe('¥68,220');
    // 未記入の行はいつも一番上
    expect(within(block).getAllByRole('row')[1].getAttribute('data-kind')).toBe('missing');
  });

  it('検索・絞り込み: 件数の案内が出て、条件をクリアで戻る', async () => {
    await loaded();
    fireEvent.change(screen.getByTestId('lt-query'), { target: { value: '佐藤' } });
    expect(screen.queryByTestId('lt-row-l9001')).toBeNull();
    expect(screen.getByTestId('lt-row-l9002')).toBeTruthy();
    expect(text('lt-filter-info')).toContain('6 件中 1 件');
    fireEvent.click(screen.getByTestId('lt-clear'));
    fireEvent.click(screen.getByTestId('lt-chip-miss'));
    expect(screen.getByTestId('lt-row-m5003')).toBeTruthy();
    expect(screen.queryByTestId('lt-row-l9002')).toBeNull();
  });

  it('🔴 逐単の「確認済み」は無い（v4・大王 2026-10-20「不要逐单打钩」）: 印の欄・未確認チップ・並べ替えが無く、PUT も飛ばない', async () => {
    const { api, spies } = spyApi();
    await loaded(api);
    // 陽性対照: 同じ行は在り、取消・補記の口は残っている
    expect(screen.getByTestId('lt-row-l9002')).toBeTruthy();
    expect(screen.getByTestId('lt-cancel-9002')).toBeTruthy();
    expect(screen.getByTestId('lt-chip-miss')).toBeTruthy();
    const table = screen.getByTestId('cash-ledger-table');
    expect(table.querySelectorAll('[data-testid^="lt-check-"]')).toHaveLength(0);
    expect(table.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
    expect(screen.queryByTestId('lt-chip-unck')).toBeNull();
    expect(screen.queryByTestId('lt-sort-ck')).toBeNull();
    expect(text('lt-summary')).not.toContain('確認済み');
    expect(table.querySelectorAll('thead th')).toHaveLength(10);
    expect(spies.check).not.toHaveBeenCalled();
  });

  it('🔴 記入を取り消す: 理由が必須。取り消すと出納帳の行が消え、その伝票は未記入の行へ移る', async () => {
    const { api, spies } = spyApi();
    await loaded(api);
    fireEvent.click(screen.getByTestId('lt-cancel-9001'));
    await act(async () => { fireEvent.click(screen.getByTestId('lt-cancel-submit')); });
    expect(spies.cancelEntry).not.toHaveBeenCalled();
    expect(text('lt-error-l9001')).toContain('理由');
    fireEvent.change(screen.getByTestId('lt-reason'), { target: { value: '二重記入' } });
    await act(async () => { fireEvent.click(screen.getByTestId('lt-cancel-submit')); });
    expect(spies.cancelEntry).toHaveBeenCalledWith({ ledgerId: 9001, reason: '二重記入' });
    expect(screen.queryByTestId('lt-row-l9001')).toBeNull();
    expect(screen.getByTestId('lt-missing-5001')).toBeTruthy();
  });

  it('補記は今日だけ: 過去の日には出ない', async () => {
    await loaded();
    expect(screen.queryByTestId('lt-add-5003')).toBeNull();
  });

  it('補記: 今日なら押せて、未記入の行が出納帳の行になる', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-10-07T12:00:00+09:00'));
    try {
      const { api, spies } = spyApi();
      await loaded(api);
      await act(async () => { fireEvent.click(screen.getByTestId('lt-add-5003')); });
      expect(spies.add).toHaveBeenCalledWith(5003);
      expect(screen.queryByTestId('lt-row-m5003')).toBeNull();
      expect(screen.getByTestId('lt-row-l95003')).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });

  it('補記に失敗: 行の中へ文を差し込まず上に浮かぶ知らせ・行は赤い外枠・釦は同じ場所で「再試行」になり、押し直せる（最高指示 111）', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-10-07T12:00:00+09:00'));
    try {
      let fail = true;
      const { api } = spyApi();
      const realAdd = api.addLedgerEntry.bind(api);
      api.addLedgerEntry = async id => { if (fail) throw new MockApiError(500, '落ちた'); return realAdd(id); };
      await loaded(api);
      const row = screen.getByTestId('lt-row-m5003');
      const btnEl = screen.getByTestId('lt-add-5003');
      await act(async () => { fireEvent.click(btnEl); });
      const notice = screen.getByTestId('lt-error-m5003');
      expect(row.contains(notice)).toBe(false);                                      // 行の中には入らない
      expect(notice.closest('[data-floating-notice]')).toBeTruthy();
      expect(row.getAttribute('data-add-failed')).toBe('true');
      expect(row.className).toContain('outline-red-500');
      expect(screen.getByTestId('lt-add-5003')).toBe(btnEl);                         // 同じ釦が中身だけ替わる
      // 「補記」と「再試行」は同じ格子に重ねた 2 層。見えるのは再試行の層だけ（A 査読 #1059）
      const [addLayer, retryLayer] = Array.from(btnEl.querySelectorAll(':scope span.col-start-1')) as HTMLElement[];
      expect(addLayer.textContent).toBe('補記');
      expect(addLayer.className.split(/\s+/)).toContain('invisible');
      expect(retryLayer.textContent).toBe('⚠ 再試行');
      expect(retryLayer.className.split(/\s+/)).not.toContain('invisible');
      fail = false;
      await act(async () => { fireEvent.click(btnEl); });
      expect(screen.queryByTestId('lt-row-m5003')).toBeNull();
      expect(screen.getByTestId('lt-row-l95003')).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });

  it('補記: サーバが注意（買掛金を作れない等）を返したら表の上に出す。閉じれば消える', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-10-07T12:00:00+09:00'));
    try {
      const base = spyApi().api;
      const { api } = spyApi({ addLedgerEntry: async id => { await base.addLedgerEntry(id); return { warning: '取引先が未登録のため買掛金は作られません' }; } });
      await loaded(api);
      await act(async () => { fireEvent.click(screen.getByTestId('lt-add-5003')); });
      expect(text('lt-warning')).toContain('買掛金は作られません');
      fireEvent.click(within(screen.getByTestId('lt-warning')).getByRole('button'));
      expect(screen.queryByTestId('lt-warning')).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('日結に入らない行: 販売の受け取りと手書きの経費は灰色で並ぶ。販売に補記・取消は無く、経費は「金額を直す」「記入を取り消す」「別の日へ移す」だけ。件数・差額・「現金だけ」に入らない', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-10-07T12:00:00+09:00'));
    try {
      await loaded();
      const before = text('calc-diff');
      const sale = screen.getByTestId('lt-row-s9101');
      expect(sale.dataset.kind).toBe('outside');
      expect(text('lt-outside-s9101')).toBe('販売・日結に入らない');
      expect(sale.textContent).toContain('入・現金');
      expect(within(sale).queryByRole('checkbox')).toBeNull();
      expect(within(sale).getByTestId('lt-open-s9101')).toBeTruthy();
      expect(within(sale).queryByText('補記')).toBeNull();
      const exp = screen.getByTestId('lt-row-e31');
      expect(text('lt-outside-e31')).toBe('経費・日結に入らない');
      expect(exp.textContent).toContain('事務用品');
      expect(exp.textContent).toContain('コピー用紙');
      expect(within(exp).queryByRole('checkbox')).toBeNull();
      expect(within(exp).getAllByRole('button').map(b => b.textContent)).toEqual(['金額を直す', '記入を取り消す', '別の日へ移す']);
      expect(within(sale).queryByText('金額を直す')).toBeNull();
      expect(within(exp).queryByRole('link')).toBeNull();
      expect(text('lt-summary')).toContain('販売と経費 2 件');
      expect(text('lt-summary')).toContain('現金 3 件・現金以外 0 件・販売と経費 2 件');   // 灰色の行は「現金以外」に数えない
      expect(text('lt-summary')).toContain('あやしい行');
      expect(text('lt-summary')).not.toContain('確認済み');   // 逐単の「確認済み」は v4 で廃止
      fireEvent.click(screen.getByTestId('lt-chip-cash'));
      expect(screen.queryByTestId('lt-row-s9101')).toBeNull();
      expect(screen.queryByTestId('lt-row-e31')).toBeNull();
      expect(text('calc-diff')).toBe(before);
    } finally { vi.useRealTimers(); }
  });

  it('第 4 批 経費の金額を直す: 金額・理由が無ければ送らない。送ると表が新しい金額になり「金額を直した」と履歴が出る。差額・件数は動かない', async () => {
    const { api, spies } = spyApi();
    await loaded(api);
    const before = text('calc-diff');
    const summary = text('lt-summary');
    fireEvent.click(screen.getByTestId('lt-exp-amend-31'));
    expect(text('lt-exp-amend-panel-e31')).toContain('日付・科目・摘要は変わりません');
    expect((screen.getByTestId('lt-exp-amount') as HTMLInputElement).value).toBe('1200');
    fireEvent.change(screen.getByTestId('lt-exp-amount'), { target: { value: '0' } });
    fireEvent.change(screen.getByTestId('lt-reason'), { target: { value: '打ち間違い' } });
    await act(async () => { fireEvent.click(screen.getByTestId('lt-exp-amend-submit')); });
    expect(spies.amendExpense).not.toHaveBeenCalled();
    expect(text('lt-error-e31')).toContain('1 円以上の整数');
    fireEvent.change(screen.getByTestId('lt-exp-amount'), { target: { value: '１，０００' } });
    fireEvent.change(screen.getByTestId('lt-reason'), { target: { value: '  ' } });
    await act(async () => { fireEvent.click(screen.getByTestId('lt-exp-amend-submit')); });
    expect(spies.amendExpense).not.toHaveBeenCalled();
    expect(text('lt-error-e31')).toContain('理由');
    fireEvent.change(screen.getByTestId('lt-reason'), { target: { value: '領収書を見直し' } });
    await act(async () => { fireEvent.click(screen.getByTestId('lt-exp-amend-submit')); });
    expect(spies.amendExpense).toHaveBeenCalledWith({ expenseId: 31, amount: 1000, reason: '領収書を見直し' });
    expect(screen.queryByTestId('lt-exp-amend-panel-e31')).toBeNull();
    expect(text('lt-net-e31')).toBe('¥1,000');
    expect(text('lt-exp-edited-e31')).toBe('金額を直した');
    fireEvent.click(screen.getByTestId('lt-exp-history-31'));
    expect(screen.getAllByTestId('lt-exp-change').map(e => (e.textContent ?? '').replace(/\s+/g, ' '))).toEqual([expect.stringContaining('¥1,200 → ¥1,000（領収書を見直し）')]);
    expect(text('calc-diff')).toBe(before);
    expect(text('lt-summary')).toBe(summary);
  });

  it('第 4 批 経費を取り消す: 理由が無ければ送らない。伝票のない行なので出納帳から消えるだけと書き、送ると行が消える', async () => {
    const { api, spies } = spyApi();
    await loaded(api);
    const before = text('calc-diff');
    fireEvent.click(screen.getByTestId('lt-exp-cancel-31'));
    expect(text('lt-exp-cancel-panel-e31')).toContain('伝票のない行なので、出納帳から消えるだけです');
    await act(async () => { fireEvent.click(screen.getByTestId('lt-exp-cancel-submit')); });
    expect(spies.cancelExpense).not.toHaveBeenCalled();
    expect(text('lt-error-e31')).toContain('理由');
    fireEvent.change(screen.getByTestId('lt-reason'), { target: { value: '二重に書いた' } });
    await act(async () => { fireEvent.click(screen.getByTestId('lt-exp-cancel-submit')); });
    expect(spies.cancelExpense).toHaveBeenCalledWith({ expenseId: 31, reason: '二重に書いた' });
    expect(spies.cancelEntry).not.toHaveBeenCalled();
    expect(screen.queryByTestId('lt-row-e31')).toBeNull();
    expect(text('lt-summary')).toContain('販売と経費 1 件');
    expect(text('calc-diff')).toBe(before);
  });

  it('第 4 批: 現金支払済みの経費（locked）は直す・取り消すの釦を出さず、現金返却へ案内する。失敗したら行に失敗を出して金額は変えない', async () => {
    const base = spyApi().api;
    const { api } = spyApi({
      getReconcile: async d => {
        const r = await base.getReconcile(d);
        return { ...r, outsideRows: r.outsideRows?.map(o => (o.kind === 'EXPENSE' ? { ...o, locked: true } : o)) };
      },
    });
    await loaded(api);
    expect(screen.queryByTestId('lt-exp-amend-31')).toBeNull();
    expect(screen.queryByTestId('lt-exp-cancel-31')).toBeNull();
    expect(text('lt-exp-locked-31')).toContain('現金返却');
    cleanup();

    const { api: failing } = spyApi({ amendExpense: async () => { throw new MockApiError(409, '現金支払済み'); } });
    await loaded(failing);
    fireEvent.click(screen.getByTestId('lt-exp-amend-31'));
    fireEvent.change(screen.getByTestId('lt-exp-amount'), { target: { value: '900' } });
    fireEvent.change(screen.getByTestId('lt-reason'), { target: { value: '打ち間違い' } });
    await act(async () => { fireEvent.click(screen.getByTestId('lt-exp-amend-submit')); });
    expect(screen.getByTestId('lt-error-e31')).toBeTruthy();
    expect(text('lt-net-e31')).toBe('¥1,200');
  });

  describe('第 7 批: 別の日へ移す', () => {
    beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); vi.setSystemTime(new Date('2026-10-07T12:00:00+09:00')); });
    afterEach(() => { vi.useRealTimers(); });

    it('記入: 既定は前日・理由を選ぶまで押せない・両日の見込み・押すとこの日の表から消える', async () => {
      const { api, spies } = spyApi();
      await loaded(api);
      fireEvent.click(screen.getByTestId('lt-move-9001'));
      const panel = text('lt-move-panel-l9001');
      expect(panel).toContain('伝票の日付・金額・番号は変わりません');
      expect(screen.getByTestId('lt-move-date-2026-10-06').getAttribute('aria-pressed')).toBe('true');
      expect(screen.queryByTestId('lt-move-date-2026-10-08')).toBeNull();          // 未来は出さない
      // 両日の札の下には常に 1 行（未精算／調べ中／精算済み）が在る（最高指示 111: 精算済みでも文を差し込まない）
      expect(text('lt-move-effect')).toMatch(/^10\/7 あるべき残高\+¥68,220.+10\/6 あるべき残高−¥68,220.+$/);
      expect(screen.queryByTestId('lt-move-settled')).toBeNull();
      expect(screen.queryByTestId('lt-move-settled-self')).toBeNull();               // この日（移す元）も未精算
      expect((screen.getByTestId('lt-move-submit') as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(screen.getByTestId('lt-move-reason-paidEarlier'));
      expect((screen.getByTestId('lt-reason') as HTMLInputElement).value).toBe('前日に払ったが記入が今日になった');
      fireEvent.click(screen.getByTestId('lt-move-date-2026-10-05'));
      await waitFor(() => expect((screen.getByTestId('lt-move-submit') as HTMLButtonElement).disabled).toBe(false));
      await act(async () => { fireEvent.click(screen.getByTestId('lt-move-submit')); });
      expect(spies.moveLedger).toHaveBeenCalledWith({ ledgerId: 9001, toDate: '2026-10-05', reason: '前日に払ったが記入が今日になった' });
      expect(screen.queryByTestId('lt-row-l9001')).toBeNull();
    });

    it('移す先が精算済みなら黄色の注意と「精算済みの日へ移す」。「その他」は自分で書くまで押せない', async () => {
      const base = spyApi().api;
      const { api, spies } = spyApi({
        getDaySummary: async d => {
          const s = await base.getDaySummary(d);
          return d === '2026-10-06' ? { ...s, closed: { closedAt: '2026-10-06T18:00:00', closedBy: '山田', countedTotal: 0, formulaVersion: 2, components: { opening: 0, midDeposits: 0, purchaseSpent: 0, expected: 0, difference: 0 } } } : s;
        },
      });
      await loaded(api);
      fireEvent.click(screen.getByTestId('lt-move-9002'));
      expect(await screen.findByTestId('lt-move-settled')).toBeTruthy();
      expect(screen.getByTestId('lt-move-effect').contains(screen.getByTestId('lt-move-settled'))).toBe(true);   // 札の中の 1 行が替わるだけ
      expect(text('lt-move-submit')).toBe('精算済みの日へ移す');
      expect(screen.getByTestId('lt-move-submit').getAttribute('title')).toContain('精算済みです');            // 長い説明は title
      fireEvent.click(screen.getByTestId('lt-move-reason-other'));
      expect((screen.getByTestId('lt-move-submit') as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(screen.getByTestId('lt-reason'), { target: { value: '昨日の分' } });
      await act(async () => { fireEvent.click(screen.getByTestId('lt-move-submit')); });
      expect(spies.moveLedger).toHaveBeenCalledWith({ ledgerId: 9002, toDate: '2026-10-06', reason: '昨日の分' });
      // 精算していない日を選び直せば注意は消え、ふつうの「移す」
      fireEvent.click(screen.getByTestId('lt-move-9001'));
      fireEvent.click(screen.getByTestId('lt-move-date-2026-10-05'));
      expect(screen.queryByTestId('lt-move-settled')).toBeNull();
      expect(text('lt-move-submit')).toBe('移す');
    });

    it('移す元のこの日が精算済みなら、左の札の常駐行が「⚠ 精算済み」へ替わる（頁が daySettled を渡す・A 査読 #1059）', async () => {
      const base = spyApi().api;
      const { api } = spyApi({
        getDaySummary: async d => {
          const s = await base.getDaySummary(d);
          return d === '2026-10-07' ? { ...s, closed: { closedAt: '2026-10-07T18:00:00', closedBy: '山田', countedTotal: 0, formulaVersion: 2, components: { opening: 0, midDeposits: 0, purchaseSpent: 0, expected: 0, difference: 0 } } } : s;
        },
      });
      await loaded(api);
      fireEvent.click(screen.getByTestId('lt-move-9001'));
      expect(screen.getByTestId('lt-move-effect').contains(screen.getByTestId('lt-move-settled-self'))).toBe(true);
      expect(text('lt-move-settled-self')).toContain('精算済み');
    });

    it('移す先が精算済みかを読み終えるまでは押せない（警告を飛ばして移さない）。読めなければ通す', async () => {
      let release: (closed: boolean) => void = () => undefined;
      const gate = new Promise<boolean>(res => { release = res; });
      const base = spyApi().api;
      const { api, spies } = spyApi({
        getDaySummary: async d => {
          const s = await base.getDaySummary(d);
          if (d !== '2026-10-06') return s;
          const closed = await gate;
          return closed ? { ...s, closed: { closedAt: '2026-10-06T18:00:00', closedBy: '山田', countedTotal: 0, formulaVersion: 2, components: { opening: 0, midDeposits: 0, purchaseSpent: 0, expected: 0, difference: 0 } } } : s;
        },
      });
      await loaded(api);
      fireEvent.click(screen.getByTestId('lt-move-9001'));
      fireEvent.click(screen.getByTestId('lt-move-reason-paidEarlier'));
      expect((screen.getByTestId('lt-move-submit') as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(screen.getByTestId('lt-move-submit'));
      expect(spies.moveLedger).not.toHaveBeenCalled();
      await act(async () => { release(true); });
      expect(await screen.findByTestId('lt-move-settled')).toBeTruthy();
      expect((screen.getByTestId('lt-move-submit') as HTMLButtonElement).disabled).toBe(false);
      expect(text('lt-move-submit')).toBe('精算済みの日へ移す');
      cleanup();

      const { api: failing } = spyApi({
        getDaySummary: async d => { if (d === '2026-10-06') throw new Error('network'); return base.getDaySummary(d); },
      });
      await loaded(failing);
      fireEvent.click(screen.getByTestId('lt-move-9001'));
      fireEvent.click(screen.getByTestId('lt-move-reason-paidEarlier'));
      await waitFor(() => expect((screen.getByTestId('lt-move-submit') as HTMLButtonElement).disabled).toBe(false));
    });

    it('経費: あるべき残高は動かないと書き、移すと表から消える。現金支払済みには釦を出さない', async () => {
      const { api, spies } = spyApi();
      await loaded(api);
      fireEvent.click(screen.getByTestId('lt-exp-move-31'));
      expect(text('lt-move-effect')).toContain('どちらの日のあるべき残高も動きません');
      fireEvent.click(screen.getByTestId('lt-move-reason-wrongDate'));
      await waitFor(() => expect((screen.getByTestId('lt-move-submit') as HTMLButtonElement).disabled).toBe(false));
      await act(async () => { fireEvent.click(screen.getByTestId('lt-move-submit')); });
      expect(spies.moveExpense).toHaveBeenCalledWith({ expenseId: 31, toDate: '2026-10-06', reason: '日付を間違えて記入' });
      expect(screen.queryByTestId('lt-row-e31')).toBeNull();
      cleanup();

      const base2 = spyApi().api;
      const { api: locked } = spyApi({
        getReconcile: async d => {
          const r = await base2.getReconcile(d);
          return { ...r, outsideRows: r.outsideRows?.map(o => (o.kind === 'EXPENSE' ? { ...o, locked: true } : o)) };
        },
      });
      await loaded(locked);
      expect(screen.queryByTestId('lt-exp-move-31')).toBeNull();
    });
  });

  it('補記: 後日払いの伝票には補記の釦を出さず、支払時に入る旨を書く', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-10-07T12:00:00+09:00'));
    try {
      const base = spyApi().api;
      const { api } = spyApi({
        getReconcile: async d => {
          const r = await base.getReconcile(d);
          return { ...r, slipRows: r.slipRows.map(s => (s.slipId === 5003 ? { ...s, paymentMethod: 'PAY_LATER' } : s)) };
        },
      });
      await loaded(api);
      expect(screen.getByTestId('lt-row-m5003')).toBeTruthy();
      expect(screen.queryByTestId('lt-add-5003')).toBeNull();
      expect(text('lt-row-m5003')).toContain('後日払い');
    } finally { vi.useRealTimers(); }
  });
});

describe('現金日結（新）: ?live=1 の決算ゲート（A 条件・後端 1a が落ちるまで本物の日結を書かせない）', () => {
  async function liveWith(formulaVersion: 1 | 2) {
    const { api, spies } = spyApi();
    const real = api.getDaySummary.bind(api);
    api.getDaySummary = async d => ({ ...(await real(d)), formulaVersion });
    render(<MemoryRouter initialEntries={['/cash/new?live=1']}><CashDailyPage api={api} date={DATE} /></MemoryRouter>);
    await screen.findByTestId('cash-calc-bar');
    return spies;
  }
  it('🔴 live で formulaVersion が 2 でなければ「決算する」は押せず、理由が画面に出る。POST /cash/count は飛ばない', async () => {
    const spies = await liveWith(1);
    const btn = screen.getByTestId('calc-settle') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(screen.getByTestId('calc-settle-blocked').textContent).toContain('後端');
    fireEvent.click(btn);
    expect(screen.queryByTestId('cash-settle-confirm')).toBeNull();
    expect(spies.postCount).not.toHaveBeenCalled();
  });
  it('🔴 PR3 磁貼から決算台を開いても、formulaVersion が 2 でなければ決算台の「決算する」は押せず理由が出る。POST /cash/count は飛ばない', async () => {
    const spies = await liveWith(1);
    fireEvent.click(screen.getByTestId('calc-tile-counted'));
    const btn = screen.getByTestId('cash-settle-confirm') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(text('cash-wb-settle-blocked')).toContain('後端');
    fireEvent.click(btn);
    expect(spies.postCount).not.toHaveBeenCalled();
  });
  it('live でも formulaVersion===2 なら押せる（放開信号）', async () => {
    await liveWith(2);
    expect((screen.getByTestId('calc-settle') as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByTestId('calc-settle-blocked')).toBeNull();
  });
});


describe('現金日結（新）: ?live=1 でも逐単の「確認済み」は出さない（v4。後端の能力 ledgerChecked は見ない）', () => {
  it('🔴 capabilities.ledgerChecked===true でも印の欄は無い（取消は使える）', async () => {
    const { api, spies } = spyApi();
    const real = api.getDaySummary.bind(api);
    api.getDaySummary = async d => { const s = await real(d); return { ...s, capabilities: { ledgerAmend: false, ledgerChecked: true } }; };
    render(<MemoryRouter initialEntries={['/cash/new?live=1']}><CashDailyPage api={api} date={DATE} /></MemoryRouter>);
    await screen.findByTestId('cash-ledger-table');
    expect((screen.getByTestId('lt-cancel-9001') as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByTestId('cash-ledger-table').querySelectorAll('[data-testid^="lt-check-"]')).toHaveLength(0);
    expect(spies.check).not.toHaveBeenCalled();
  });
});

describe('現金日結（新）: 旧日結から移した機能（保留一覧 ①②③⑥⑨⑫⑬⑭・④）', () => {
  /** 見本の日を 100 円 19 枚（差額 −¥100）で決算済みにしておく（画面を開く前に） */
  async function closedApi() {
    const { api, spies } = spyApi();
    const sum = await api.getDaySummary(DATE);
    const draft = await api.getDraft(DATE);
    const counts = (draft?.payload?.counted as number[]).slice();
    counts[4] = 19;
    const keys = ['yen10000', 'yen5000', 'yen1000', 'yen500', 'yen100', 'yen50', 'yen10', 'yen5', 'yen1'];
    const denominations = Object.fromEntries(keys.map((k, i) => [k, counts[i]]));
    const total = [10000, 5000, 1000, 500, 100, 50, 10, 5, 1].reduce((s, d, i) => s + d * counts[i], 0);
    await api.postCount({ countDate: DATE, denominations, countedTotal: total, notes: '100 円 1 枚不明', expectedTotalSeen: sum.expectedRemaining } as never);
    spies.postCount.mockClear(); spies.putDraft.mockClear();
    return { api, spies };
  }

  it('🔴 ⑬ 決算済みの日を開き直すと ④ は保存された枚数（草稿は消えているので空にならない）・備考も見える', async () => {
    const { api } = await closedApi();
    await loaded(api);
    openWb();
    expect((screen.getByTestId('cash-counted-count-100') as HTMLInputElement).value).toBe('19');
    expect(text('calc-diff')).toContain('−¥100');
    expect(text('cash-closed-notes')).toContain('100 円 1 枚不明');
    expect(text('calc-settle')).toBe('決算済み');
  });

  /** 決算済みの見本の日の summary を読むたびに書き換える（決算の後に出納帳が動いた・旧式で決算した日 など） */
  async function closedApiWith(edit: (s: Awaited<ReturnType<CashDailyApi['getDaySummary']>>) => Awaited<ReturnType<CashDailyApi['getDaySummary']>>) {
    const { api, spies } = await closedApi();
    const orig = api.getDaySummary.bind(api);
    api.getDaySummary = async (d: string) => edit(await orig(d));
    return { api, spies };
  }

  it('🔴 決算済みの日は、決算の後に出納帳・補充が動いても計算条は決算した時の「本来あるはずの額・差額」、② の塊の合計は今の値（#867 P1・#875 P2）', async () => {
    const { api } = await closedApiWith(s => ({ ...s, purchaseSpent: s.purchaseSpent + 8000 }));
    const realRep = api.getReplenishToday.bind(api);
    api.getReplenishToday = async d => { const r = await realRep(d); return { ...r, totals: { ...r.totals, yen10000: (r.totals.yen10000 ?? 0) + 1 } }; };
    await loaded(api);
    expect(text('calc-expected')).toContain('¥264,480');
    expect(text('calc-diff')).toContain('−¥100');
    openTop();
    expect(text('cash-dlg-2-total')).toBe('¥60,000');            // 明細（今の補充）と同じ値。決算時の ¥50,000 で上書きしない
  });

  it('🔴 v3 決算済みでも ①② は直せる・④ は固いまま。下に「決算済みでも直せます」の一行', async () => {
    const { api } = await closedApi();
    await loaded(api);
    openInit();
    expect((screen.getByTestId('cash-init-count-1000') as HTMLInputElement).disabled).toBe(false);
    closeDlg(1);
    openRec('OUT');
    expect((screen.getByTestId('cash-rec-out-count-1000') as HTMLInputElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId('cash-dlg-2-close'));
    openWb();
    expect((screen.getByTestId('cash-counted-count-100') as HTMLInputElement).disabled).toBe(true);
    expect(text('cash-settled-footer')).toContain('入れ直す');
  });

  it('🔴 v3 ただ開き直しただけ（決算後の修正 0 件）では橙の箱を出さない', async () => {
    const { api } = await closedApiWith(s => ({ ...s, postCloseChanges: { count: 0, lastAt: null, items: [] } }));
    await loaded(api);
    expect(screen.queryByTestId('cash-post-close')).toBeNull();
    expect(text('calc-diff')).toContain('−¥100');
  });

  it('🔴 決算済みの日に ② を足した直後の summary 引き直しが失敗しても、古い差額のままにせず橙の箱を出す（#878 Codex P2）', async () => {
    const { api } = await closedApiWith(s => ({ ...s, postCloseChanges: { count: 0, lastAt: null, items: [] } }));
    await loaded(api);
    expect(screen.queryByTestId('cash-post-close')).toBeNull();
    api.getDaySummary = async () => { throw new Error('network'); };
    openRec('OUT');
    setCount(1000, '3', 'cash-rec-out');
    await act(async () => { fireEvent.click(screen.getByTestId('cash-rec-save')); });
    expect(screen.getByTestId('cash-post-close')).toBeTruthy();
    expect(text('cash-top-toast-recordedPostClose')).toContain('決算後に修正があります');     // 決算後に直したことを保存の知らせでも言う
    expect(text('calc-diff')).not.toContain('−¥100');
  });

  it('🔴 決算済みの日に別の画面が先に ② の記録を消していた（REPLENISH_NOT_FOUND）ら、summary も引き直して橙の箱を出す（#974 Codex P2）', async () => {
    let otherSaved = false;
    const { api } = await closedApiWith(s => (otherSaved
      ? { ...s, postCloseChanges: { count: 1, lastAt: `${DATE}T19:05:00`, items: [{ at: `${DATE}T19:05:00`, by: '別の係', kind: 'REPLENISH_DELETE', amount: 1000, reason: null }] } }
      : { ...s, postCloseChanges: { count: 0, lastAt: null, items: [] } }));
    const rec = await api.postReplenish({ date: DATE, kind: 'OUT', out: { yen1000: 1 }, idempotencyKey: 'before-open' });
    await loaded(api);
    expect(screen.queryByTestId('cash-post-close')).toBeNull();
    const rowId = rec.rows[0].id;
    openTop();
    fireEvent.click(screen.getByTestId(`replenish-toggle-${rowId}`));
    await api.deleteReplenish({ id: rowId });
    otherSaved = true;
    await act(async () => { fireEvent.click(screen.getByTestId(`replenish-line-delete-${rowId}-0`)); });
    expect(screen.getByTestId('cash-top-toast-gone')).toBeTruthy();
    expect(screen.getByTestId('cash-post-close')).toBeTruthy();
  });

  it('🔴 PR3 決算の後に直された日の橙の箱は置き場が 1 か所: 画面に 1 つ、決算台を開くと決算台の中に 1 つ（画面からは消える）', async () => {
    const { api } = await closedApiWith(s => ({
      ...s, postCloseChanges: { count: 1, lastAt: `${DATE}T19:05:00`, items: [{ at: `${DATE}T19:05:00`, by: '別の係', kind: 'REPLENISH_DELETE', amount: 1000, reason: null }] },
    }));
    await loaded(api);
    expect(screen.getAllByTestId('cash-post-close')).toHaveLength(1);
    openWb();
    expect(screen.getAllByTestId('cash-post-close')).toHaveLength(1);
    expect(within(screen.getByTestId('cash-wb')).getByTestId('cash-post-close')).toBeTruthy();
  });

  it('🔴 v3 決算の後に直された日: 橙の箱に「決算したときの差額 → いまの差額」と 時刻・人・内容、計算条は今の数字', async () => {
    const { api } = await closedApiWith(s => ({
      ...s, purchaseSpent: s.purchaseSpent + 8000, expectedRemaining: s.expectedRemaining - 8000,
      postCloseChanges: { count: 1, lastAt: `${DATE}T19:05:00`, items: [{ at: `${DATE}T19:05:00`, by: '見本係', kind: 'LEDGER_CANCEL', amount: 8000, reason: '二重記入' }] },
    }));
    await loaded(api);
    expect(text('cash-post-close-diff')).toContain('−¥100');
    expect(text('cash-post-close-diff')).toContain('¥7,900');                // −¥100 − (−¥8,000)
    expect(text('cash-post-close-items')).toContain('19:05 見本係 出納帳の取消 ¥8,000 理由：二重記入');
    expect(text('calc-expected')).toContain('¥256,480');
    expect(text('calc-diff')).toContain('¥7,900');
  });

  it('🔴 旧式（formulaVersion 1）で決算した日も入れ直せる: 本来あるはずの額はサーバの旧式の値で、その値を expectedTotalSeen に送る（live）', async () => {
    const { api, spies } = await closedApiWith(s => ({
      ...s, formulaVersion: 1, expectedRemaining: s.expectedRemaining + 5000,
      closed: s.closed ? { ...s.closed, formulaVersion: 1 } : s.closed,
    }));
    spies.postCount.mockImplementation(async () => ({}) as never);   // 旧式の再計算は後端の仕事（モックは新式しか知らない）
    render(<MemoryRouter initialEntries={['/cash/new?live=1']}><CashDailyPage api={api} date={DATE} /></MemoryRouter>);
    await screen.findByTestId('cash-calc-bar');
    openWb();
    fireEvent.click(screen.getByTestId('cash-reenter'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /確認|OK|はい/ }));
    expect(text('calc-expected')).toContain('¥269,480');            // 旧式の expected（画面の新式 ¥264,480 ではない）
    // 決算の確認も旧式の差額（¥264,380 − ¥269,480 ＝ −¥5,100）で開き、備考を求める（後端の旧式の NOTES_REQUIRED と揃える）
    await act(async () => { fireEvent.click(screen.getByTestId('calc-settle')); });
    expect(text('cash-settle-dialog')).toContain('−¥5,100');
    expect(screen.getByTestId('cash-settle-notes')).toBeTruthy();
    fireEvent.click(screen.getByTestId('cash-settle-cancel'));
    expect(screen.queryByTestId('cash-wb')).toBeNull();               // 「閉じる」で決算台を閉じる
    openWb();
    const c5000 = screen.getByTestId('cash-counted-count-5000') as HTMLInputElement;
    setCount(5000, String(Number(c5000.value) + 1));
    setCount(100, '20');
    expect(text('calc-diff')).toContain('¥0');
    const btn = screen.getByTestId('calc-settle') as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    expect(screen.queryByTestId('calc-settle-blocked')).toBeNull();
    await act(async () => { fireEvent.click(btn); });
    await act(async () => { fireEvent.click(screen.getByTestId('cash-settle-confirm')); });
    expect(spies.postCount).toHaveBeenCalledTimes(1);
    expect(spies.postCount.mock.calls[0][0].expectedTotalSeen).toBe(269480);
    expect(spies.postCount.mock.calls[0][0].countedTotal).toBe(269480);
  });

  it('⑬ 入れ直す: 確認すると ④ だけ開く（API は呼ばない）。もう一度決算して初めて記録が変わる・やめると元へ', async () => {
    const { api, spies } = await closedApi();
    await loaded(api);
    openWb();
    fireEvent.click(screen.getByTestId('cash-reenter'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /確認|OK|はい/ }));
    const c100 = screen.getByTestId('cash-counted-count-100') as HTMLInputElement;
    expect(c100.disabled).toBe(false);
    openInit();
    expect((screen.getByTestId('cash-init-count-1000') as HTMLInputElement).disabled).toBe(false);  // v3: ① は決算後も直せる
    closeDlg(1);
    expect(spies.postCount).not.toHaveBeenCalled();
    setCount(100, '20');
    expect(text('calc-diff')).toContain('¥0');
    await act(async () => { fireEvent.click(screen.getByTestId('calc-settle')); });
    await act(async () => { fireEvent.click(screen.getByTestId('cash-settle-confirm')); });
    expect(spies.postCount).toHaveBeenCalledTimes(1);
    expect(spies.postCount.mock.calls[0][0].denominations?.yen100).toBe(20);
    expect(text('calc-settle')).toBe('決算済み');
    expect((screen.getByTestId('cash-counted-count-100') as HTMLInputElement).value).toBe('20');
  });

  it('⑫ 数えた合計が ¥0 なら決算を送らず、理由を出す', async () => {
    const { api, spies } = spyApi({ getDraft: async () => null });
    await loaded(api);
    fireEvent.click(screen.getByTestId('calc-settle'));               // 決算台が開く（v4 PR3）
    expect(screen.getByTestId('cash-wb')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByTestId('cash-settle-confirm')); });
    expect(text('cash-settle-warn')).toContain('¥0');
    expect(spies.postCount).not.toHaveBeenCalled();
    expect(screen.queryByTestId('cash-wb-stamp-ask')).toBeNull();
  });

  it('① 409（盲点検中）は失敗ではなく警告: 再読込の釦を出さない', async () => {
    const { api } = spyApi({ getDaySummary: async () => { throw new MockApiError(409, '盲点検中'); } });
    render(<MemoryRouter><CashDailyPage api={api} date={DATE} /></MemoryRouter>);
    expect(text(await screen.findByTestId('cash-read-blocked').then(() => 'cash-read-blocked'))).toContain('盲点検');
    expect(screen.queryByTestId('cash-reload')).toBeNull();
  });

  it('⑭ 書き込みが 410 なら退役: 入力を全部止め、決算も押せない', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { api } = spyApi({ putDraft: async () => { throw new MockApiError(410, '退役'); } });
    await loaded(api);
    setCount(100, '19');
    await tick(1000);
    expect(text('cash-write-retired')).toContain('移行');
    expect((screen.getByTestId('cash-counted-count-100') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId('calc-settle') as HTMLButtonElement).disabled).toBe(true);
    // PR3: 磁貼から決算台を開いても「決算する」は押せず、なぜかを決算台の中で言う
    openWb();
    expect((screen.getByTestId('cash-settle-confirm') as HTMLButtonElement).disabled).toBe(true);
    expect(text('cash-wb-settle-blocked')).toContain('移行');
    fireEvent.click(screen.getByTestId('cash-wb-close'));
    // ①② は小窓を開いて見ることはできる（閉じ方も見える）が、入力は止まり、なぜかを小窓の中で言う
    for (const k of ['IN', 'OUT', 'EXCHANGE']) expect((screen.getByTestId(`calc-top-act-${k}`) as HTMLButtonElement).disabled).toBe(true);
    openInit();
    expect((screen.getByTestId('cash-init-count-1000') as HTMLInputElement).disabled).toBe(true);
    expect(text('cash-dlg-retired')).toContain('移行');
    closeDlg(1);
    openTop();
    expect((screen.getByTestId('cash-rec-open-OUT') as HTMLButtonElement).disabled).toBe(true);
    expect(text('cash-dlg-retired')).toContain('移行');
    expect(screen.getByTestId('cash-dlg-2-done')).toBeTruthy();
  });

  it('⑨ ③ の明細だけ読めなくても画面は出る（式は summary の合計）。再読込で戻る', async () => {
    let fail = true;
    const base = createCashDailyMock(sampleV2());
    const { api } = spyApi({ getSpentRows: async d => { if (fail) throw new Error('network'); return base.getSpentRows(d); } });
    await loaded(api);
    expect(text('cash-block-3-total')).toBe('¥87,720');
    expect(screen.getByTestId('cash-spent-error')).toBeTruthy();
    fail = false;
    await act(async () => { fireEvent.click(screen.getByTestId('cash-spent-retry')); });
    expect(screen.queryByTestId('cash-spent-error')).toBeNull();
  });

  it('④ 自動保存を待っている間に画面を離れても、その場で送る', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { api, spies } = spyApi();
    await loaded(api);
    setCount(100, '19');
    expect(spies.putDraft).not.toHaveBeenCalled();
    cleanup();                                                          // 800ms を待たずに外れる
    expect(spies.putDraft).toHaveBeenCalledTimes(1);
    expect((spies.putDraft.mock.calls[0][0].payload.counted as number[])[4]).toBe(19);
  });

  it('⑥ 締め忘れがあれば知らせ、その日へ移れる（今日の計算は変えない）', async () => {
    const base = createCashDailyMock(sampleV2());
    const { api } = spyApi({ getDaySummary: async d => ({ ...(await base.getDaySummary(d)), prevUnsettled: { lastClosed: '2026-10-04', from: '2026-10-05', to: '2026-10-06' } }) });
    await loaded(api);
    expect(text('cash-prev-unsettled')).toContain('2026-10-05〜2026-10-06');
    expect(text('calc-expected')).toContain('¥264,480');
    expect(screen.getByTestId('cash-prev-unsettled-go')).toBeTruthy();
  });

  it('最高指示 111 ④: 読み込み中は頁の形の骨架、締め忘れの横幅は開いたときの読み込みで固定（出納帳の引き直しで消えて頁が跳ねない）', async () => {
    const base = createCashDailyMock(sampleV2());
    let gap = true;
    let spentFail = true;
    let release: () => void = () => undefined;
    const gate = new Promise<void>(r => { release = r; });
    const { api } = spyApi({
      getDaySummary: async d => {
        await gate;
        return { ...(await base.getDaySummary(d)), prevUnsettled: gap ? { lastClosed: '2026-10-04', from: '2026-10-05', to: '2026-10-06' } : undefined };
      },
      getSpentRows: async d => { if (spentFail) throw new Error('network'); return base.getSpentRows(d); },
    });
    render(<MemoryRouter><CashDailyPage api={api} date={DATE} /></MemoryRouter>);
    expect(screen.getByTestId('cash-daily-skeleton')).toBeTruthy();
    expect(screen.queryByTestId('cash-calc-bar')).toBeNull();
    release();
    await screen.findByTestId('cash-calc-bar');
    expect(screen.queryByTestId('cash-daily-skeleton')).toBeNull();
    expect(screen.getByTestId('cash-prev-unsettled')).toBeTruthy();
    // ③ の再読込（refreshLedger）で summary が引き直され、締め忘れが無くなっていても横幅は残る
    expect(screen.getByTestId('cash-spent-error').dataset.noJump).toBe('float');
    gap = false; spentFail = false;
    await act(async () => { fireEvent.click(screen.getByTestId('cash-spent-retry')); });
    await waitFor(() => expect(screen.queryByTestId('cash-spent-error')).toBeNull());
    expect(screen.getByTestId('cash-prev-unsettled')).toBeTruthy();
  });

  it('②③ 日付条と前日・翌日: 未来日は押せない・選んだ日に印', async () => {
    await loaded();
    expect(screen.getByTestId(`cash-day-${DATE}`).getAttribute('aria-current')).toBe('date');
    expect(screen.getByTestId('cash-date-strip').querySelectorAll('button').length).toBe(31);
  });
});

describe('現金日結（新）: ① に前回の結算の残りを写す', () => {
  const PREV = '2026-10-06';
  const OPEN_COUNTS = [20, 10, 45, 6, 40, 3, 5, 0, 0];                 // ¥302,200（見本の初期資金と同じ額 → 差額 0）
  /** 初期資金を手填していない見本＋前日を結算済みにしたモック */
  async function carriedApi(prevCounts = OPEN_COUNTS, extra: Partial<MockSeed> = {}) {
    const { opening: _unused, ...rest } = sampleV2();
    void _unused;
    const base = createCashDailyMock({ ...rest, ...extra });
    await base.postCount({ countDate: PREV, denominations: countsToDenoms(prevCounts), countedTotal: countsTotal(prevCounts), notes: '前日' });
    const putOpening = vi.spyOn(base, 'putOpening');
    const postCount = vi.spyOn(base, 'postCount');
    return { api: base, putOpening, postCount };
  }

  it('未填の日は前回の結算の枚数が入り、上に一行出る。読み込んだだけでは保存しない', async () => {
    const { api, putOpening } = await carriedApi();
    await loaded(api);
    expect(text('calc-sub-init')).toContain('10/06');                       // 磁貼の下の一行も言う
    openInit();
    expect((screen.getByTestId('cash-init-count-10000') as HTMLInputElement).value).toBe('20');
    expect(text('cash-dlg-1-total')).toBe('¥302,200');
    expect(text('cash-init-note')).toContain('10-06 の結算の残りを入れました');
    expect(screen.getByTestId('cash-init-note').dataset.kind).toBe('carried');
    expect(screen.getByTestId('calc-diff').dataset.status).toBe('balanced');
    expect(putOpening).not.toHaveBeenCalled();
  });

  it('直せば普段どおり保存され、一行は消える', async () => {
    const { api, putOpening } = await carriedApi();
    await loaded(api);
    openInit();
    vi.useFakeTimers();
    setCount(10000, '21', 'cash-init');
    await tick(900);
    expect(putOpening).toHaveBeenCalledTimes(1);
    expect(putOpening.mock.calls[0][0].denominations?.yen10000).toBe(21);
    expect(screen.queryByTestId('cash-init-note')).toBeNull();
  });

  it('直さずに決算すると、決算の前に写した初期資金を保存する（サーバの理論残高と揃う）', async () => {
    const { api, putOpening, postCount } = await carriedApi();
    await loaded(api);
    fireEvent.click(screen.getByTestId('calc-settle'));
    await act(async () => { fireEvent.click(screen.getByTestId('cash-settle-confirm')); });
    expect(putOpening).toHaveBeenCalledTimes(1);
    expect(putOpening.mock.calls[0][0]).toMatchObject({ date: DATE, denominations: { yen10000: 20, yen1000: 45 } });
    expect(putOpening.mock.invocationCallOrder[0]).toBeLessThan(postCount.mock.invocationCallOrder[0]);
    expect(postCount.mock.calls[0][0]).toMatchObject({ countDate: DATE, expectedTotalSeen: 264_480 });
    expect(text('calc-settle')).toBe('決算済み');
  });

  it('「この金額にする」: ① を決めた後に前の日を入れ直したら一行と釦が出る。押すと前の日の残りが入って保存され、枠は消えずに緑の「済み」へ替わる（最高指示 111）', async () => {
    const { api, putOpening } = await carriedApi();
    await api.putOpening({ date: DATE, denominations: countsToDenoms(OPEN_COUNTS) });          // 朝 ¥302,200 で決めた
    const recount = [21, 10, 45, 6, 40, 3, 5, 0, 0];                                          // 前の日を数え直して ¥312,200
    await api.postCount({ countDate: PREV, denominations: countsToDenoms(recount), countedTotal: countsTotal(recount), notes: '入れ直し' });
    putOpening.mockClear();
    await loaded(api);
    openInit();
    expect(text('cash-dlg-1-total')).toBe('¥302,200');
    expect(text('cash-init-followup')).toContain('10-06 の結算の残りが変わりました');
    expect(text('cash-init-followup')).toContain('¥312,200');
    expect(putOpening).not.toHaveBeenCalled();                                                  // 勝手に変えない
    vi.useFakeTimers();
    fireEvent.click(screen.getByTestId('cash-init-adopt'));
    expect(text('cash-dlg-1-total')).toBe('¥312,200');
    expect(screen.getByTestId('cash-init-followup').getAttribute('data-state')).toBe('adopted');   // 枠は残り、下の「最後に設定」は動かない
    await tick(900);
    expect(putOpening).toHaveBeenCalledTimes(1);
    expect(putOpening.mock.calls[0][0]).toMatchObject({ date: DATE, denominations: { yen10000: 21 } });
  });

  it('「この金額にする」→「元に戻す」: 押す前の額へ戻り、枠は同じ場所で琥珀の問いへ戻る（D 草稿 ②）', async () => {
    const { api, putOpening } = await carriedApi();
    await api.putOpening({ date: DATE, denominations: countsToDenoms(OPEN_COUNTS) });
    const recount = [21, 10, 45, 6, 40, 3, 5, 0, 0];
    await api.postCount({ countDate: PREV, denominations: countsToDenoms(recount), countedTotal: countsTotal(recount), notes: '入れ直し' });
    putOpening.mockClear();
    await loaded(api);
    openInit();
    const box = screen.getByTestId('cash-init-followup');
    expect(box.getAttribute('data-state')).toBe('ask');
    fireEvent.click(screen.getByTestId('cash-init-adopt'));
    expect(screen.getByTestId('cash-init-followup')).toBe(box);                                 // 同じ枠のまま中身だけ替わる
    expect(box.getAttribute('data-state')).toBe('adopted');
    expect(text('cash-init-adopted')).toContain('¥312,200');
    fireEvent.click(screen.getByTestId('cash-init-adopt-undo'));
    expect(text('cash-dlg-1-total')).toBe('¥302,200');
    expect(screen.getByTestId('cash-init-followup')).toBe(box);
    expect(box.getAttribute('data-state')).toBe('ask');
  });

  it('「この金額にする」→ 保存が済んでから「元に戻す」でも、琥珀の問いと「この金額にする」へ戻る（#1059 Codex P2）', async () => {
    const { api, putOpening } = await carriedApi();
    await api.putOpening({ date: DATE, denominations: countsToDenoms(OPEN_COUNTS) });
    const recount = [21, 10, 45, 6, 40, 3, 5, 0, 0];
    await api.postCount({ countDate: PREV, denominations: countsToDenoms(recount), countedTotal: countsTotal(recount), notes: '入れ直し' });
    putOpening.mockClear();
    await loaded(api);
    openInit();
    vi.useFakeTimers();
    fireEvent.click(screen.getByTestId('cash-init-adopt'));
    await tick(900);
    expect(putOpening).toHaveBeenCalledTimes(1);                                               // 採った額が保存された
    fireEvent.click(screen.getByTestId('cash-init-adopt-undo'));
    expect(text('cash-dlg-1-total')).toBe('¥302,200');
    await tick(900);
    expect(putOpening).toHaveBeenCalledTimes(2);                                               // 戻した額も保存された
    expect(screen.getByTestId('cash-init-followup').getAttribute('data-state')).toBe('ask');
    fireEvent.click(screen.getByTestId('cash-init-adopt'));                                    // もう一度採れる
    expect(text('cash-dlg-1-total')).toBe('¥312,200');
  });

  it('「この金額にする」: 採らずに手で別の額を入れて保存したら、一行は消える（保存した時の前回の残りが控えになる・#899 Codex P2）', async () => {
    const { api, putOpening } = await carriedApi();
    await api.putOpening({ date: DATE, denominations: countsToDenoms(OPEN_COUNTS) });
    const recount = [21, 10, 45, 6, 40, 3, 5, 0, 0];
    await api.postCount({ countDate: PREV, denominations: countsToDenoms(recount), countedTotal: countsTotal(recount), notes: '入れ直し' });
    putOpening.mockClear();
    await loaded(api);
    openInit();
    expect(screen.getByTestId('cash-init-followup')).toBeTruthy();
    vi.useFakeTimers();
    setCount(1, '7', 'cash-init');
    await tick(900);
    expect(putOpening).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('cash-init-followup')).toBeNull();
  });

  it('「この金額にする」: 書き込みが退役（410）して ① が止まったら一行と釦も出さない', async () => {
    const { api } = await carriedApi();
    await api.putOpening({ date: DATE, denominations: countsToDenoms(OPEN_COUNTS) });
    const recount = [21, 10, 45, 6, 40, 3, 5, 0, 0];
    await api.postCount({ countDate: PREV, denominations: countsToDenoms(recount), countedTotal: countsTotal(recount), notes: '入れ直し' });
    vi.spyOn(api, 'putDraft').mockRejectedValue(new MockApiError(410, '退役'));
    await loaded(api);
    openInit();
    expect(screen.getByTestId('cash-init-followup')).toBeTruthy();
    closeDlg(1);
    vi.useFakeTimers();
    setCount(100, '19');
    await tick(1000);
    expect(text('cash-write-retired')).toContain('移行');
    openInit();
    expect(screen.queryByTestId('cash-init-followup')).toBeNull();
  });

  it('「この金額にする」: 前の日が変わっていなければ出ない（手で決めた額が違っても）', async () => {
    const { api } = await carriedApi();
    await api.putOpening({ date: DATE, denominations: countsToDenoms([1, 0, 0, 0, 0, 0, 0, 0, 0]) });
    await loaded(api);
    openInit();
    expect(text('cash-dlg-1-total')).toBe('¥10,000');
    expect(screen.queryByTestId('cash-init-followup')).toBeNull();
  });

  it('🔴 決算の前に読み直し、別の端末が ① を入れていたら写しで上書きせず、最新を見せて止める', async () => {
    const { api, putOpening, postCount } = await carriedApi();
    await loaded(api);
    await api.putOpening({ date: DATE, denominations: countsToDenoms([1, 0, 0, 0, 0, 0, 0, 0, 0]) });   // 別の端末
    fireEvent.click(screen.getByTestId('calc-settle'));
    await act(async () => { fireEvent.click(screen.getByTestId('cash-settle-confirm')); });
    expect(putOpening).toHaveBeenCalledTimes(1);                              // 別の端末の 1 回だけ（写しは送らない）
    expect(postCount).not.toHaveBeenCalled();
    expect(screen.getByTestId('cash-settle-error').textContent).toContain('理論残高が変わりました');
    expect(text('calc-init')).toContain('¥10,000');
    expect(screen.queryByTestId('calc-sub-init')?.textContent ?? '').not.toContain('決算の残り');
  });

  it('🔴 決算の前に読み直し、写した元（前日）が結算し直されていたら古い写しを送らない', async () => {
    const { api, putOpening, postCount } = await carriedApi();
    await loaded(api);
    await api.postCount({ countDate: PREV, denominations: countsToDenoms([10, 0, 0, 0, 0, 0, 0, 0, 0]), countedTotal: 100_000, notes: '入れ直し' });
    postCount.mockClear();
    fireEvent.click(screen.getByTestId('calc-settle'));
    await act(async () => { fireEvent.click(screen.getByTestId('cash-settle-confirm')); });
    expect(putOpening).not.toHaveBeenCalled();
    expect(postCount).not.toHaveBeenCalled();
    expect(text('calc-init')).toContain('¥100,000');
  });

  it('🔴 写した ① を直して小窓を閉じ、すぐ決算しても、送っている ① の保存を送り切ってから決算する', async () => {
    const { api, putOpening, postCount } = await carriedApi();
    await loaded(api);
    openInit();
    setCount(10000, '21', 'cash-init');                                       // debounce 中（まだ送っていない）
    closeDlg(1);                                                              // 閉じると送り始める（応答はまだ）
    expect(putOpening).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('calc-settle'));
    fireEvent.change(screen.getByTestId('cash-settle-notes'), { target: { value: '1 万円 1 枚多い' } });
    await act(async () => { fireEvent.click(screen.getByTestId('cash-settle-confirm')); });
    expect(putOpening).toHaveBeenCalledTimes(1);
    expect(putOpening.mock.calls[0][0].denominations?.yen10000).toBe(21);
    expect(putOpening.mock.invocationCallOrder[0]).toBeLessThan(postCount.mock.invocationCallOrder[0]);
    expect(postCount.mock.calls[0][0]).toMatchObject({ expectedTotalSeen: 274_480 });
    expect(text('calc-settle')).toBe('決算済み');
  });

  it('🔴 決算の前に送った ① の保存が失敗したら、決算を送らない', async () => {
    const { api, putOpening, postCount } = await carriedApi();
    putOpening.mockRejectedValueOnce(new MockApiError(500, 'down'));
    await loaded(api);
    openInit();
    setCount(10000, '21', 'cash-init');
    closeDlg(1);
    fireEvent.click(screen.getByTestId('calc-settle'));
    fireEvent.change(screen.getByTestId('cash-settle-notes'), { target: { value: '1 万円 1 枚多い' } });
    await act(async () => { fireEvent.click(screen.getByTestId('cash-settle-confirm')); });
    expect(putOpening).toHaveBeenCalledTimes(1);
    expect(postCount).not.toHaveBeenCalled();
    expect(screen.getByTestId('cash-settle-dialog')).toBeTruthy();
  });

  it('手で入れた初期資金は前回の結算で上書きしない', async () => {
    const { api } = await carriedApi(OPEN_COUNTS, { opening: { counts: [1, 0, 0, 0, 0, 0, 0, 0, 0] } });
    await loaded(api);
    openInit();
    expect(text('cash-dlg-1-total')).toBe('¥10,000');
    expect(screen.queryByTestId('cash-init-note')).toBeNull();
  });

  it('前日を結算し直したら、直していない翌日は新しい残りに付いていく', async () => {
    const { api } = await carriedApi();
    const again = [10, 0, 0, 0, 0, 0, 0, 0, 0];
    await api.postCount({ countDate: PREV, denominations: countsToDenoms(again), countedTotal: 100_000, notes: '入れ直し' });
    await loaded(api);
    openInit();
    expect(text('cash-dlg-1-total')).toBe('¥100,000');
  });

  it('一度も結算していなければ空のまま（一行も「未入力」のまま）', async () => {
    const { opening: _unused, ...rest } = sampleV2();
    void _unused;
    await loaded(createCashDailyMock(rest));
    openInit();
    expect(text('cash-dlg-1-total')).toBe('¥0');
    expect(screen.getByTestId('cash-init-note').dataset.kind).toBe('empty');
    expect(text('cash-init-note')).not.toContain('結算の残り');
  });
});

describe('現金日結 v3: ③ は伝票合計・印紙代は決算時に取り出す（大王 2026-10-18 草稿 v1+v2）', () => {
  /** v3 の見本（未決算の日）: ① 302,200 ＋ ② 50,000 − ③ 伝票合計 87,920（実付 87,720 ＋ 印紙 200）＝ 264,280 */
  function v3Api(override: Partial<CashDailyApi> = {}, seed: MockSeed = cashDailySampleSeed()) {
    const base = createCashDailyMock(seed);
    const api = { ...base, ...override } as CashDailyApi;
    return { api, mark: vi.spyOn(api, 'markStampOut'), clear: vi.spyOn(api, 'clearStampOut'), postCount: vi.spyOn(api, 'postCount') };
  }

  it('🔴 面額の推算は撤去（大王 2026-11-06「毫无意义」）: ④ を数える前も数えた後も、「あるはず」の磁貼に入口は無く、画面に「推算」の字が出ない', async () => {
    for (const seed of [
      { ...cashDailySampleSeed(), draftCounted: [0, 0, 0, 0, 0, 0, 0, 0, 0] },   // ④ が空
      cashDailySampleSeed(),                                                     // 見本は ④ を途中まで数えてある（旧版なら入口が押せた）
      { ...cashDailySampleSeed(), replenish: undefined },                        // ② の記録が無い日（旧版なら推算が組めた）
    ]) {
      await loaded(v3Api({}, seed).api);
      expect(text('calc-expected')).toContain('あるはずの額');                  // 「あるはず」そのものは残す
      expect(within(screen.getByTestId('calc-tile-expected')).queryByRole('button')).toBeNull();
      expect(document.body.textContent).not.toContain('推算');
      cleanup();
    }
  });

  it('🔴 推算の文言は 3 語とも残さない（母数を見てから 0 件と言う）', () => {
    for (const dict of [jaJP, zhCN, enUS]) {
      const cash = Object.entries(dict).filter(([k]) => k.startsWith('cashDaily.'));
      expect(cash.length).toBeGreaterThan(100);
      expect(cash.filter(([k, v]) => k.startsWith('cashDaily.estimate.') || /推算|estimat/i.test(v)).map(([k]) => k)).toEqual([]);
    }
  });

  it('計算条: ①＋② の小計「今日入れた現金」、③ は伝票合計、あるはずの額は印紙代を取り出した後。下に橙の一行', async () => {
    await loaded(v3Api().api);
    expect(text('calc-subtotal')).toBe('今日入れた現金（①＋②）¥352,200');
    expect(within(screen.getByTestId('calc-tile-expected')).queryByTestId('calc-subtotal')).toBeNull();
    expect(text('calc-spent')).toBe('③ 買取（伝票合計）¥87,920');
    expect(text('calc-expected')).toBe('あるはずの額（印紙代を取り出した後）¥264,280');
    openInfo();
    expect(text('calc-stamp')).toContain('印紙代を取り出してから数えてください');
    expect(text('calc-stamp')).toContain('5 万円超 1 件 × ¥200 ＝ ¥200');
    expect(screen.queryByTestId('calc-legacy-note')).toBeNull();
  });

  it('③ の塊: 見出しと大きい数字は伝票合計、行の印紙代は負号なし、最後に「合計（N 件）｜伝票合計｜印紙代（件数）｜渡した現金」', async () => {
    await loaded(v3Api().api);
    expect(text('cash-block-3')).toContain('今日の買取（伝票合計）');
    expect(text('cash-block-3-total')).toBe('¥87,920');
    expect(text('spent-stamp-9001')).toBe('¥200');
    expect(text('spent-total-row')).toContain('合計（3 件）');
    expect(text('spent-total-gross')).toBe('¥87,920');
    expect(text('spent-total-stamp')).toBe('¥2001 件');
    expect(text('spent-total-net')).toBe('¥87,720');
    expect(screen.queryByTestId('spent-formula')).toBeNull();
  });

  it('④ STEP 1: 押す前は橙で額と件数、STEP 2 は淡いが数えられる。押すと緑「取り出し済み」、取り消すと戻る', async () => {
    const { api, mark, clear } = v3Api();
    await loaded(api);
    openWb();
    expect(text('stamp-step-amount')).toBe('¥200');
    expect(text('stamp-step-todo')).toContain('今日 5 万円超の買取 1 件 × ¥200');
    expect(screen.getByTestId('stamp-step-2').dataset.dim).toBe('true');
    expect((screen.getByTestId('cash-counted-count-1000') as HTMLInputElement).disabled).toBe(false);   // 止めない
    await act(async () => { fireEvent.click(screen.getByTestId('stamp-step-take')); });
    expect(mark).toHaveBeenCalledWith(DATE);
    expect(text('stamp-step-done')).toContain('✓ 印紙代 ¥200 取り出し済み（1 件）');
    expect(screen.getByTestId('stamp-step-2').dataset.dim).toBe('false');
    // 取り出した後は上の橙の催促を消し、緑で済んだことだけ示す（二重に取り出させない）
    openInfo();
    expect(screen.queryByTestId('calc-stamp')).toBeNull();
    expect(text('calc-stamp-done')).toContain('✓ 印紙代 ¥200 取り出し済み（1 件）');
    await act(async () => { fireEvent.click(screen.getByTestId('stamp-step-undo')); });
    expect(clear).toHaveBeenCalledWith(DATE);
    expect(screen.getByTestId('stamp-step-todo')).toBeTruthy();
    openInfo();
    expect(screen.getByTestId('calc-stamp')).toBeTruthy();
    expect(screen.queryByTestId('calc-stamp-done')).toBeNull();
  });

  it('STEP 1 を押さずに「決算する」: 一度確かめる。「まだ（戻る）」は何も送らず、「取り出した・決算する」は記録してから決算する（差額があれば備考で止まる）', async () => {
    const { api, mark, postCount } = v3Api();
    await loaded(api);
    fireEvent.click(screen.getByTestId('calc-settle'));                // 決算台が開く（v4 PR3）
    fireEvent.click(screen.getByTestId('cash-settle-confirm'));        // 決算台の「決算する」で、その場で一度だけ聞く
    expect(screen.getByRole('dialog').textContent).toContain('印紙代 ¥200 を取り出しましたか？');
    expect(screen.getByRole('dialog').textContent).toContain('5 万円超 1 件 × ¥200。取り出してから数えた額で決算します。');
    fireEvent.click(screen.getByRole('button', { name: 'まだ（戻る）' }));
    expect(mark).not.toHaveBeenCalled();
    expect(screen.queryByTestId('cash-wb-stamp-ask')).toBeNull();
    expect(postCount).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('cash-settle-confirm'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '取り出した・決算する' })); });
    expect(mark).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('cash-settle-dialog')).toBeTruthy();
    expect(screen.queryByTestId('cash-wb-stamp-ask')).toBeNull();
    expect(text('cash-settle-error')).toContain('備考');               // 見本は差額 ＋¥200 → 備考が要る
    expect(postCount).not.toHaveBeenCalled();                          // 決算そのものは備考を書いて確定してから
  });

  it('STEP 1 を押した後の「決算する」は確かめずに決算の画面へ', async () => {
    const { api } = v3Api();
    await loaded(api);
    openWb();
    await act(async () => { fireEvent.click(screen.getByTestId('stamp-step-take')); });
    fireEvent.click(screen.getByTestId('calc-settle'));
    expect(screen.getByTestId('cash-settle-dialog')).toBeTruthy();
    fireEvent.click(screen.getByTestId('cash-settle-confirm'));
    expect(screen.queryByRole('button', { name: '取り出した・決算する' })).toBeNull();
    expect(screen.queryByTestId('cash-wb-stamp-ask')).toBeNull();
  });

  it('記録に失敗したら決算の画面へ進まず知らせる', async () => {
    const { api, postCount } = v3Api({ markStampOut: async () => { throw new MockApiError(500, 'down'); } });
    await loaded(api);
    fireEvent.click(screen.getByTestId('calc-settle'));
    fireEvent.change(screen.getByTestId('cash-settle-notes'), { target: { value: '確認中' } });   // 備考があっても印紙代の記録が先
    fireEvent.click(screen.getByTestId('cash-settle-confirm'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '取り出した・決算する' })); });
    expect(postCount).not.toHaveBeenCalled();
    expect(screen.getByTestId('cash-wb-stamp-ask')).toBeTruthy();     // 止まったまま（もう一度押せる）
    expect(document.body.textContent).toContain('印紙代の記録に失敗しました');
  });

  it('取り出した後に印紙代の合計が変わった（current=false）: STEP 1 を新しい額でもう一度出す', async () => {
    const base = createCashDailyMock(cashDailySampleSeed());
    const { api } = v3Api({
      getDaySummary: async d => ({ ...(await base.getDaySummary(d)), stampOut: { amount: 0, count: 0, takenBy: '田中', takenAt: '2026-10-07T17:00:00', current: false } }),
    });
    await loaded(api);
    openWb();
    expect(text('stamp-step-amount')).toBe('¥200');
    expect(screen.queryByTestId('stamp-step-done')).toBeNull();
  });

  it('印紙代の無い日: 「今日は印紙代なし」・橙の一行なし・決算で確かめない', async () => {
    const seed = cashDailySampleSeed();
    const spent = { ...seed.spent!, stampDeductionTotal: 0, rows: seed.spent!.rows.map(r => ({ ...r, stampDeduction: 0, amount: r.ledgerAmount })) };
    const { api } = v3Api({}, { ...seed, spent: { ...spent, total: spent.rows.reduce((s, r) => s + r.amount, 0) } });
    await loaded(api);
    openWb();
    expect(text('stamp-step-none')).toBe('今日は印紙代なし');
    openInfo();
    expect(screen.queryByTestId('calc-stamp')).toBeNull();
    fireEvent.click(screen.getByTestId('calc-settle'));
    expect(screen.getByTestId('cash-settle-dialog')).toBeTruthy();
    fireEvent.click(screen.getByTestId('cash-settle-confirm'));
    expect(screen.queryByTestId('cash-wb-stamp-ask')).toBeNull();
  });

  it('旧い計算（v2）で決算した日: 灰色の注記・旧い見出し・STEP も印紙代の行も出さない', async () => {
    const api = createCashDailyMock(sampleV2());
    const s = await api.getDaySummary(DATE);
    await api.postCount({ countDate: DATE, countedTotal: s.expectedRemaining, expectedTotalSeen: s.expectedRemaining });
    await loaded(api);
    expect(text('calc-legacy-note')).toBe('この日は旧い計算（印紙代を引いた後の額）で決算しました');
    expect(text('calc-spent')).toBe('③ 仕入の現金支払¥87,720');
    expect(text('calc-subtotal')).toMatch(/^今日入れた現金（①＋②）¥/);   // ①＋② の小計は v2 の日も在る（大王 2026-10-24・常に出す）
    openInfo();
    expect(screen.queryByTestId('calc-stamp')).toBeNull();
    expect(screen.queryByTestId('stamp-step-todo')).toBeNull();
    expect(screen.queryByTestId('stamp-step-2')).toBeNull();
  });

  it('v3 で決算した日: 決算した時の印紙代を見せるだけ（取り消し・押し直しは出さない）', async () => {
    const api = createCashDailyMock(cashDailySampleSeed());
    const s = await api.getDaySummary(DATE);
    await api.markStampOut(DATE);
    await api.postCount({ countDate: DATE, countedTotal: s.expectedRemaining, expectedTotalSeen: s.expectedRemaining });
    await loaded(api);
    openWb();
    expect(text('stamp-step-settled')).toBe('決算時の印紙代 ¥200（1 件）');
    expect(screen.queryByTestId('stamp-step-undo')).toBeNull();
    openInfo();
    expect(screen.queryByTestId('calc-stamp')).toBeNull();
    expect(screen.queryByTestId('calc-legacy-note')).toBeNull();
  });
});

describe('現金日結 v4: 算式の磁貼・幅いっぱい（大王 2026-10-20「照 v4 做」第 1 便）', () => {
  it('磁貼を押すと: ①② は小窓が開く（PR2）／③（未記入なし）→明細の表／④・差額→全画面の決算台が開く（PR3）', async () => {
    const api = createCashDailyMock(sampleV2());
    await api.addLedgerEntry(5003);   // 見本の未記入（鈴木 花子・現金）を補記しておく —— 未記入の無い日
    await loaded(api);
    expect(text('calc-sub-spent')).not.toContain('未記入');
    for (const [tile, dlg] of [['calc-tile-init', 'cash-dlg-1'], ['calc-tile-top', 'cash-dlg-2']] as const) {
      scrollIntoView.mockClear();
      fireEvent.click(screen.getByTestId(tile));
      expect(screen.getByTestId(dlg)).toBeTruthy();
      expect(scrollIntoView).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId(`${dlg}-close`));
      expect(screen.queryByTestId(dlg)).toBeNull();
    }
    scrollIntoView.mockClear();
    fireEvent.click(screen.getByTestId('calc-tile-spent'));
    expect(scrollIntoView.mock.contexts[0]).toBe(document.getElementById('cash-spent-detail'));
    expect(document.getElementById('cash-spent-detail')?.classList.contains('cash-flash')).toBe(true);
    fireEvent.click(screen.getByTestId('calc-tile-counted'));
    expect(screen.getByTestId('cash-wb')).toBeTruthy();
    fireEvent.click(screen.getByTestId('cash-wb-close'));
    expect(screen.queryByTestId('cash-wb')).toBeNull();
    fireEvent.click(within(screen.getByTestId('calc-tile-diff')).getAllByRole('button')[0]);
    expect(screen.getByTestId('cash-wb')).toBeTruthy();
  });

  it('🔴 ③ に橙の「未記入 N 件」が出ている日は、押すと出納帳の表へ「未記入」で絞って飛ぶ（補記のボタンがある所。明細の表には未記入の伝票が無い）', async () => {
    await loaded();
    expect(text('calc-sub-spent')).toContain('未記入 1 件');
    fireEvent.change(screen.getByTestId('lt-query'), { target: { value: '佐藤' } });   // 未記入の行を隠す検索が入っていても
    expect(screen.queryByTestId('lt-row-m5003')).toBeNull();
    scrollIntoView.mockClear();
    fireEvent.click(screen.getByTestId('calc-tile-spent'));
    expect(scrollIntoView.mock.contexts[0]).toBe(document.getElementById('cash-reconcile-anchor'));
    expect(document.getElementById('cash-reconcile-anchor')?.classList.contains('cash-flash')).toBe(true);
    expect(screen.getByTestId('lt-chip-miss').getAttribute('aria-pressed')).toBe('true');
    expect((screen.getByTestId('lt-query') as HTMLInputElement).value).toBe('');
    expect(screen.getByTestId('lt-row-m5003')).toBeTruthy();
    expect(screen.queryByTestId('lt-row-l9002')).toBeNull();
    // 絞りを外してもう一度押しても、また絞って飛ぶ（合図は押すたび）
    fireEvent.click(screen.getByTestId('lt-clear'));
    expect(screen.getByTestId('lt-row-l9002')).toBeTruthy();
    scrollIntoView.mockClear();
    fireEvent.click(screen.getByTestId('calc-tile-spent'));
    expect(scrollIntoView.mock.contexts[0]).toBe(document.getElementById('cash-reconcile-anchor'));
    expect(screen.getByTestId('lt-chip-miss').getAttribute('aria-pressed')).toBe('true');
  });

  it('🔴 後払い（PAY_LATER）の未記入は ③ の橙の警告にしない（支払うときに出納帳へ入るのが正常）。押すと明細の表のまま', async () => {
    const seed = sampleV2();
    const rec = seed.reconcile!;
    seed.reconcile = { ...rec, slipRows: rec.slipRows.map(r => (r.slipId === 5003 ? { ...r, paymentMethod: 'PAY_LATER' } : r)) };
    await loaded(createCashDailyMock(seed));
    expect(screen.getByTestId('lt-missing-5003')).toBeTruthy();          // 陽性対照: 出納帳の表には未記入の行として在る
    expect(text('lt-row-m5003')).toContain('お支払いのときに出納帳へ入ります');
    expect(text('calc-sub-spent')).not.toContain('未記入');
    scrollIntoView.mockClear();
    fireEvent.click(screen.getByTestId('calc-tile-spent'));
    expect(scrollIntoView.mock.contexts[0]).toBe(document.getElementById('cash-spent-detail'));
    expect(screen.getByTestId('lt-chip-all').getAttribute('aria-pressed')).toBe('true');
  });

  it('磁貼の下の一行: 見本データ（合っている日）は ① 人と時刻・② 明細の無い分だけ・③ 現金の買取の件数・差額「合っています」', async () => {
    await loaded();
    expect(text('calc-sub-init')).toMatch(/^\d{2}:\d{2} .+ が入れました$/);
    expect(text('calc-sub-top')).toBe('明細の無い記録だけ（合計のみ）');   // 見本の ② ¥50,000 は記録の行を持たない（「今日はまだ」と言わない）
    expect(text('calc-sub-spent')).toMatch(/^現金の買取 3 件/);
    expect(text('calc-sub-expected')).toBe('箱に残っているはずの額');
    expect(text('calc-sub-diff')).toBe('合っています');
    expect(screen.getByTestId('calc-tile-diff').dataset.tone).toBe('ok');
    setCount(100, '19');
    expect(text('calc-sub-diff')).toBe('箱の中が足りません');
    expect(screen.getByTestId('calc-tile-diff').dataset.tone).toBe('bad');
  });

  it('🔴 幅の上限（1500px）を外した: 出納帳は画面の幅いっぱい。古い吸顶の包み（cash-calc-sticky）も無い', async () => {
    await loaded();
    expect(document.querySelector('[class*="max-w-[1500px]"]')).toBeNull();
    expect(screen.queryByTestId('cash-calc-sticky')).toBeNull();
    expect(screen.getByTestId('cash-calc-bar')).toBeTruthy();
    expect(document.getElementById('cash-reconcile-anchor')).toBeTruthy();
  });

  it('出納帳の表頭の右端に、別窓（1.4）の「手書きで 1 件記入」を入れる空きを残してある（この便では空）', async () => {
    await loaded();
    const slot = screen.getByTestId('lt-head-actions');
    expect(slot.childElementCount).toBe(0);
  });
});

describe('現金日結 v4 PR2: ①② の小窓（D 草稿 v5）', () => {
  it('🔴 ② の磁貼の下の「＋入れる」は ② の小窓をその種類で開き、最初の枚数の欄へ。書いている間は外を押しても閉じず、書いていなければ閉じて元の釦へ戻る', async () => {
    await loaded(spyApi().api);
    const act = screen.getByTestId('calc-top-act-IN');
    act.focus();
    fireEvent.click(act);
    const dlg = screen.getByTestId('cash-dlg-2');
    expect(dlg.getAttribute('role')).toBe('dialog');
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    expect(screen.getByTestId('cash-rec-kind-IN').getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement?.getAttribute('data-testid')).toMatch(/^cash-rec-in-count-/);
    setCount(1000, '2', 'cash-rec-in');
    fireEvent.mouseDown(screen.getByTestId('cash-dlg-2-backdrop'));
    expect(screen.getByTestId('cash-dlg-2')).toBeTruthy();                      // 入れた枚数を黙って消さない
    expect((screen.getByTestId('cash-rec-in-count-1000') as HTMLInputElement).value).toBe('2');
    fireEvent.click(screen.getByTestId('cash-rec-cancel'));
    fireEvent.mouseDown(dlg);                                                   // 小窓の中を押しても閉じない
    expect(screen.getByTestId('cash-dlg-2')).toBeTruthy();
    fireEvent.mouseDown(screen.getByTestId('cash-dlg-2-backdrop'));
    expect(screen.queryByTestId('cash-dlg-2')).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('calc-top-act-IN'));
  });

  it('🔴 ② 記録していない入力があれば ×・「完了」・Esc・外のどれでも黙って閉じない。「入力に戻る」で入れた枚数と理由が残り、「捨てて閉じる」でだけ閉じる（#1020 PR2 査読）', async () => {
    const { api, spies } = spyApi();
    await loaded(api);
    openRec('OUT');
    setCount(1000, '2', 'cash-rec-out');
    fireEvent.change(screen.getByTestId('cash-rec-reason'), { target: { value: '金庫へ' } });
    for (const how of ['done', 'close', 'esc'] as const) {
      if (how === 'esc') fireEvent.keyDown(window, { key: 'Escape' });
      else fireEvent.click(screen.getByTestId(`cash-dlg-2-${how}`));
      expect(screen.getByTestId('cash-dlg-2')).toBeTruthy();
      expect(screen.getByTestId('cash-dlg-2-unsaved')).toBeTruthy();
      expect(document.activeElement).toBe(screen.getByTestId('cash-dlg-2-unsaved-back'));
      fireEvent.click(screen.getByTestId('cash-dlg-2-unsaved-back'));
      expect(screen.queryByTestId('cash-dlg-2-unsaved')).toBeNull();
      expect((screen.getByTestId('cash-rec-out-count-1000') as HTMLInputElement).value).toBe('2');
      expect((screen.getByTestId('cash-rec-reason') as HTMLInputElement).value).toBe('金庫へ');
    }
    fireEvent.mouseDown(screen.getByTestId('cash-dlg-2-backdrop'));
    expect(screen.getByTestId('cash-rec-form')).toBeTruthy();
    fireEvent.click(screen.getByTestId('cash-dlg-2-done'));
    fireEvent.click(screen.getByTestId('cash-dlg-2-unsaved-discard'));
    expect(screen.queryByTestId('cash-dlg-2')).toBeNull();
    expect(spies.postReplenish).not.toHaveBeenCalled();
  });

  it('🔴 ② 書きかけで外（背景そのもの）を押しても何も起きない —— 閉じず、「記録していない入力があります」も出さず、枚数はそのまま（#1021 A 査読: backdropCloses の接線を固定）', async () => {
    // 記録欄が開いている間は記録欄の層が最前面なので、背景はどのみち効かない。
    // 接線（backdropCloses）だけが守っているのは「記録欄は閉じたが、今日の記録の枚数を直しかけ」の形 —— そこで押す。
    const { api } = spyApi();
    await loaded(api);
    openRec('IN');
    setCount(1000, '3', 'cash-rec-in');
    await act(async () => { fireEvent.click(screen.getByTestId('cash-rec-save')); });
    const rowId = (await api.getReplenishToday(DATE)).rows[0].id;
    fireEvent.click(screen.getByTestId(`replenish-toggle-${rowId}`));
    fireEvent.change(screen.getByTestId(`replenish-line-count-${rowId}-0`), { target: { value: '5' } });
    expect(screen.queryByTestId('cash-rec-form')).toBeNull();
    fireEvent.mouseDown(screen.getByTestId('cash-dlg-2-backdrop'));
    expect(screen.getByTestId('cash-dlg-2')).toBeTruthy();
    expect(screen.queryByTestId('cash-dlg-2-unsaved')).toBeNull();               // 背景は「閉じたい」の合図ではない（聞き返しも出さない）
    expect((screen.getByTestId(`replenish-line-count-${rowId}-0`) as HTMLInputElement).value).toBe('5');
  });

  it('🔴 ② 今日の記録の直しかけ（「n → m」で未保存）も「完了」・外で黙って捨てない。元に戻せば聞かずに閉じる', async () => {
    const { api } = spyApi();
    await loaded(api);
    openRec('IN');
    setCount(1000, '3', 'cash-rec-in');
    await act(async () => { fireEvent.click(screen.getByTestId('cash-rec-save')); });
    const rowId = (await api.getReplenishToday(DATE)).rows[0].id;
    fireEvent.click(screen.getByTestId(`replenish-toggle-${rowId}`));
    fireEvent.change(screen.getByTestId(`replenish-line-count-${rowId}-0`), { target: { value: '5' } });
    fireEvent.mouseDown(screen.getByTestId('cash-dlg-2-backdrop'));
    expect(screen.getByTestId('cash-dlg-2')).toBeTruthy();
    fireEvent.click(screen.getByTestId('cash-dlg-2-done'));
    expect(screen.getByTestId('cash-dlg-2-unsaved')).toBeTruthy();
    fireEvent.click(screen.getByTestId('cash-dlg-2-unsaved-back'));
    expect((screen.getByTestId(`replenish-line-count-${rowId}-0`) as HTMLInputElement).value).toBe('5');
    fireEvent.click(screen.getByTestId(`replenish-line-cancel-${rowId}-0`));
    fireEvent.click(screen.getByTestId('cash-dlg-2-done'));
    expect(screen.queryByTestId('cash-dlg-2')).toBeNull();
  });

  it('🔴 ① の小窓: ×・完了・Esc・外のどれで閉じても、待っている保存を 800ms を待たずにその場で送る（2 回は送らない）。変換中の Esc では閉じない', async () => {
    const { api, spies } = spyApi();
    await loaded(api);
    vi.useFakeTimers();
    const ways = ['close', 'done', 'esc', 'backdrop'] as const;
    for (const [i, how] of ways.entries()) {
      openInit();
      expect(document.activeElement?.getAttribute('data-testid')).toMatch(/^cash-init-count-/);
      setCount(10000, String(21 + i), 'cash-init');
      if (how === 'esc') {
        fireEvent.keyDown(window, { key: 'Escape', isComposing: true });
        expect(screen.getByTestId('cash-dlg-1')).toBeTruthy();
        fireEvent.keyDown(window, { key: 'Escape' });
      } else if (how === 'backdrop') fireEvent.mouseDown(screen.getByTestId('cash-dlg-1-backdrop'));
      else fireEvent.click(screen.getByTestId(`cash-dlg-1-${how}`));
      expect(screen.queryByTestId('cash-dlg-1')).toBeNull();
      expect(spies.putOpening).toHaveBeenCalledTimes(i + 1);
      expect(spies.putOpening.mock.calls[i][0].denominations?.yen10000).toBe(21 + i);
      await tick(10);
    }
    await tick(2000);
    expect(spies.putOpening).toHaveBeenCalledTimes(ways.length);
  });

  it('🔴 小窓を開いている間、知らせ（保存できなかった）は小窓の中に 1 つだけ出す（暗い覆いの後ろに出さない）。閉じると画面へ戻る', async () => {
    const { api, spies } = spyApi();
    spies.putOpening.mockRejectedValueOnce(new Error('network'));
    await loaded(api);
    openInit();
    vi.useFakeTimers();
    setCount(10000, '21', 'cash-init');
    await tick(801);
    expect(screen.getAllByTestId('cash-notice')).toHaveLength(1);
    expect(within(screen.getByTestId('cash-dlg-1')).getByTestId('cash-notice').textContent).toContain('保存できませんでした');
    expect(screen.getByTestId('cash-dlg-1-saved').dataset.status).toBe('error');
    closeDlg(1);
    expect(screen.getAllByTestId('cash-notice')).toHaveLength(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('🔴 日が替わったら（ブラウザの戻る等で URL の日付が動いた）開いていた小窓は閉じ、元の日へ戻っても勝手に開き直さない（別の日の ① を黙って直させない）', async () => {
    render(<MemoryRouter initialEntries={[`/cash?date=${DATE}`]}><CashDailyPage api={spyApi().api} /></MemoryRouter>);
    await screen.findByTestId('cash-calc-bar');
    expect(text('cash-date')).toBe(DATE);
    openInit();
    expect(screen.getByTestId('cash-dlg-1')).toBeTruthy();
    fireEvent.click(screen.getByTestId('cash-nav-prev'));
    await waitFor(() => expect(text('cash-date')).toBe('2026-10-06'));
    expect(screen.queryByTestId('cash-dlg-1')).toBeNull();
    fireEvent.click(screen.getByTestId('cash-nav-next'));
    await waitFor(() => expect(text('cash-date')).toBe(DATE));
    await screen.findByTestId('cash-calc-bar');
    expect(screen.queryByTestId('cash-dlg-1')).toBeNull();
  });

  it('🔴 PR3 日が替わったら決算台も閉じ、元の日へ戻っても勝手に開き直さない（別の日の数字で決算させない）', async () => {
    render(<MemoryRouter initialEntries={[`/cash?date=${DATE}`]}><CashDailyPage api={spyApi().api} /></MemoryRouter>);
    await screen.findByTestId('cash-calc-bar');
    openWb();
    expect(screen.getByTestId('cash-wb')).toBeTruthy();
    fireEvent.click(screen.getByTestId('cash-nav-prev'));
    await waitFor(() => expect(text('cash-date')).toBe('2026-10-06'));
    expect(screen.queryByTestId('cash-wb')).toBeNull();
    fireEvent.click(screen.getByTestId('cash-nav-next'));
    await waitFor(() => expect(text('cash-date')).toBe(DATE));
    await screen.findByTestId('cash-calc-bar');
    expect(screen.queryByTestId('cash-wb')).toBeNull();
  });

  it('🔴 PR3 決算台を開いている間、知らせは決算台の中に 1 つだけ（画面に重ねて出さない）。上に ① を開くと ① の中へ移る', async () => {
    const { api, spies } = spyApi();
    spies.putOpening.mockRejectedValue(new Error('network'));
    await loaded(api);
    openWb();
    fireEvent.click(screen.getByTestId('cash-wb-tab-init'));
    fireEvent.click(screen.getByTestId('cash-wb-open-init'));
    vi.useFakeTimers();
    setCount(10000, '21', 'cash-init');
    await tick(801);
    expect(screen.getAllByTestId('cash-notice')).toHaveLength(1);
    expect(within(screen.getByTestId('cash-dlg-1')).getByTestId('cash-notice')).toBeTruthy();
    closeDlg(1);
    expect(screen.getAllByTestId('cash-notice')).toHaveLength(1);
    expect(within(screen.getByTestId('cash-wb')).getByTestId('cash-notice')).toBeTruthy();
  });

  it('🔴 PR3 ④ を数える前（合計 ¥0）は手がかりも出納帳の目印も出さず灰で待つ（−あるはずの全額を差額にしない）', async () => {
    await loaded();
    openWb();
    for (const d of [10000, 5000, 1000, 500, 100, 50, 10, 5, 1]) {
      fireEvent.change(screen.getByTestId(`cash-counted-count-${d}`), { target: { value: '0' } });
    }
    expect(screen.getByTestId('cash-wb-clues').dataset.state).toBe('wait');
    expect(screen.getByTestId('cash-wb-clue-wait')).toBeTruthy();
  });

  it('🔴 #1009 鍵盤で ④ の磁貼を押して決算台を開いても、「ⓘ 説明」は先に閉じる（覆いの後ろに層ごと残さない）', async () => {
    await loaded();
    openInfo();
    expect(screen.getByTestId('calc-info').getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByTestId('calc-tile-counted'));     // click だけ（鍵盤の Enter と同じ・外側の mousedown は来ない）
    expect(screen.getByTestId('cash-wb')).toBeTruthy();
    expect(screen.getByTestId('calc-info').getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(screen.getByTestId('cash-wb-close'));
    expect(screen.queryByTestId('calc-info-pop')).toBeNull();
    openInfo();
    fireEvent.click(screen.getByTestId('calc-tile-diff').querySelector('button')!);   // 差額の磁貼（箱の中の押せる所）
    expect(screen.getByTestId('cash-wb')).toBeTruthy();
    expect(screen.getByTestId('calc-info').getAttribute('aria-expanded')).toBe('false');
  });

  it('🔴 #1020 査読: 現金の未記入と後払いの未記入が同じ日にあると、③ の「未記入 1 件」と飛んだ先に並ぶ行は同じ 1 件（後払いは「すべて」には在る）', async () => {
    const seed = sampleV2();
    const rec = seed.reconcile!;
    const later = { ...rec.slipRows[2], slipId: 5005, slipNo: 100038, customerName: '後払い 商店', paymentMethod: 'PAY_LATER' as const };
    seed.reconcile = { ...rec, slipRows: [...rec.slipRows, later], missing: [...rec.missing, later] };
    await loaded(createCashDailyMock(seed));
    expect(screen.getByTestId('lt-row-m5005')).toBeTruthy();                    // 陽性対照: 「すべて」には後払いの未記入も在る
    expect(screen.getByTestId('lt-row-m5003')).toBeTruthy();
    expect(text('calc-sub-spent')).toContain('未記入 1 件');
    fireEvent.click(screen.getByTestId('calc-tile-spent'));
    expect(screen.getByTestId('lt-chip-miss').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByTestId(/^lt-row-m\d+$/).map(e => e.dataset.testid)).toEqual(['lt-row-m5003']);
    expect(screen.queryByTestId('lt-row-m5005')).toBeNull();
  });
});
