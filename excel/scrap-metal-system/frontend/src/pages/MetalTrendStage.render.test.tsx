// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseTrend } from '../utils/metalTrend';

/*
 * 「相場のうごき」の全画面版（横長の画面・大王 2026-11-21）。判断は utils/metalTrend.test が守る。
 * ここは「横長の画面で全画面版が出て、一覧 ⇄ 1 種・キー・表 ⇄ 図・言語・待ち受け／失敗が実際に動くか」を見る。
 * 縦（matchMedia が合わない／無い）では従来の一列のまま —— それは MetalTrendPage.render.test が見ている。
 */
vi.mock('../api/metalTrend', () => ({ fetchMetalTrend: vi.fn() }));
import { fetchMetalTrend } from '../api/metalTrend';
import MetalTrendPage from './MetalTrendPage';

const NOW = Date.parse('2026-11-19T10:00:00+09:00');

function iso(dayOffset: number): string {
  return new Date(Date.UTC(2026, 9, 1 + dayOffset)).toISOString().slice(0, 10);
}

function raw() {
  const days = Array.from({ length: 50 }, (_, i) => i);
  return {
    asOf: iso(49),
    metals: {
      COPPER: days.map(i => ({ d: iso(i), v: i <= 30 ? 1900 : 1840 })),
      ALUMINUM: days.map(i => ({ d: iso(i), v: i <= 30 ? 480 : 500 })),
      NICKEL: [],
    },
    groups: [
      {
        id: 'copper',
        metal: 'COPPER',
        products: [
          { name: 'ピカ線', nameEn: 'Bright copper', nameZh: '光亮铜', unit: 'kg', mode: 'price', price: 1650, changeDiff: -40, changeDate: '2026-11-12' },
          { name: '込銅', unit: 'kg', mode: 'price', price: 1500 },
          { name: '雑線', mode: 'ask' },
        ],
      },
      { id: 'aluminum', metal: 'ALUMINUM', products: [{ name: 'アルミサッシ', unit: 'kg', mode: 'range', priceLow: 200, priceHigh: 260 }] },
    ],
  };
}

const fetchMock = vi.mocked(fetchMetalTrend);
let wideMatches = true;

beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('ja-JP');
  wideMatches = true;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      matches: wideMatches,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(parseTrend(raw()));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (window as { matchMedia?: unknown }).matchMedia;
});

async function stage() {
  render(<MetalTrendPage />);
  const root = await screen.findByTestId('trend-stage');
  await within(root).findAllByTestId('stage-card-dir');
  return root;
}

describe('MetalTrendStage 全画面版', () => {
  it('横長の画面では全画面版を出し、一列は紙用に残す（品目・期間は同じ物）', async () => {
    const root = await stage();
    expect(screen.getByTestId('metal-trend-page').getAttribute('data-layout')).toBe('stage');
    expect(root.getAttribute('data-view')).toBe('all');
    // 紙は一列の頁が刷る —— 同じ DOM に居て、紙用の印が付いている
    expect(document.querySelector('.mt-wrap.mt-paper-only')).not.toBeNull();
  });

  it('一覧には「← 戻る」（タブを閉じる）・1 種の画面には出さない（「‹ 5種の一覧」と並べない）', async () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => {});
    await stage();
    const leave = screen.getByTestId('stage-leave');
    expect(leave.textContent).toContain('戻る');
    fireEvent.click(leave);
    expect(close).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('stage-card-copper'));
    expect(screen.queryByTestId('stage-leave')).toBeNull();
  });

  it('縦の画面（matchMedia が合わない）では全画面版を出さない', async () => {
    wideMatches = false;
    render(<MetalTrendPage />);
    await screen.findByTestId('trend-pill');
    expect(screen.queryByTestId('trend-stage')).toBeNull();
    expect(document.querySelector('.mt-paper-only')).toBeNull();
  });

  it('一覧は 5 種の札。銅は値下がり・アルミは値上がりを矢印と言葉で、買取価格は 2 品目まで＋残りの数', async () => {
    const root = await stage();
    const copper = within(root).getByTestId('stage-card-copper');
    expect(copper.getAttribute('data-dir')).toBe('down');
    expect(within(copper).getByTestId('stage-card-dir').textContent).toBe('▼値下がり');
    // 🔴 大字は相場の割合だけ。札の名（真鍮・電線・ステンレス）の値段が何円動いたかのように見せない（大王 11-21）
    expect(within(copper).getByTestId('stage-card-move').textContent).toBe('−3.2%');
    expect(within(copper).getByTestId('stage-card-metal').textContent).toBe('銅の相場');
    expect(copper.textContent).toContain('この1か月で');
    expect(copper.textContent).not.toMatch(/[−+±]¥/);
    expect(within(copper).getAllByTestId('stage-card-item').map(x => x.textContent)).toEqual(['ピカ線¥1,650/kg', '込銅¥1,500/kg']);
    expect(within(copper).getByTestId('stage-more').textContent).toBe('ほか 1 品目');

    const alu = within(root).getByTestId('stage-card-aluminum');
    expect(alu.getAttribute('data-dir')).toBe('up');
    // 札の相場名は札ごとの相場から引く（全部の札を「銅の相場」に固めても赤くなるように・A 審 #1796 の生き残り変異）
    expect(within(alu).getByTestId('stage-card-metal').textContent).toBe('アルミの相場');
    // 🔴 色は大王 11-21 の「値上がり＝赤・値下がり＝緑」。色の class まで固める（A 審 #1793 の生き残り変異）
    expect(copper.classList.contains('mt-v-down')).toBe(true);
    expect(alu.classList.contains('mt-v-up')).toBe(true);
    // 幅のある価格は「¥200–260」（後ろの ¥ を重ねない）
    expect(alu.textContent).toContain('¥200–260/kg');
    expect(within(alu).getByTestId('stage-more').textContent).toBe('');
    // 真鍮は銅の相場に連動・買取価格の無い組は「おたずねください」
    const brass = within(root).getByTestId('stage-card-brass');
    expect(brass.textContent).toContain('銅相場に連動');
    expect(within(brass).getByTestId('stage-card-move').textContent).toBe('−3.2%');
    expect(within(brass).getByTestId('stage-card-metal').textContent).toBe('銅の相場');
    expect(brass.textContent).toContain('この1か月で');
    expect(brass.textContent).not.toMatch(/[−+±]¥/);
    expect(brass.textContent).toContain('買取価格は店頭でおたずねください。');
    // ニッケルの記録が無いステンレスは「準備中」（¥0 や「横ばい」と言わない）
    const stainless = within(root).getByTestId('stage-card-stainless');
    expect(stainless.getAttribute('data-dir')).toBeNull();
    expect(stainless.textContent).toContain('この相場は準備中です。');
    expect(stainless.textContent).not.toContain('横ばい');
  });

  it('札を押すとその 1 種を全画面・「‹ 5種の一覧」と Esc で一覧へ戻る', async () => {
    const root = await stage();
    fireEvent.click(within(root).getByTestId('stage-card-copper'));
    expect(root.getAttribute('data-view')).toBe('one');
    expect(within(root).getByTestId('stage-pill').textContent).toBe('▼ 値下がり');
    expect(within(root).getByTestId('stage-verdict').textContent).toContain('銅の相場 ・ この1か月で');
    expect(within(root).getByTestId('stage-big').textContent).toBe('−3.2%');
    expect(within(root).getByTestId('stage-verdict').textContent).not.toMatch(/[−+±]¥/);
    // 円は「何の値段か」を頭に付けて出す（地金の相場であって、店の買取価格ではない）
    expect(within(root).getByTestId('stage-verdict').textContent).toContain('銅の相場：1か月前 ¥1,900 → 今日 ¥1,840');
    expect(within(root).getByTestId('stage-tab-copper').getAttribute('aria-pressed')).toBe('true');
    // 右は全品目（一覧の 2 品目に切らない）
    expect(within(root).getAllByTestId('stage-row')).toHaveLength(3);
    expect(within(root).getByTestId('stage-change').textContent).toBe('▼ ¥40 (11/12)');

    fireEvent.click(within(root).getByTestId('stage-back'));
    expect(root.getAttribute('data-view')).toBe('all');

    fireEvent.click(within(root).getByTestId('stage-card-aluminum'));
    expect(within(root).getByTestId('stage-pill').getAttribute('data-dir')).toBe('up');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(root.getAttribute('data-view')).toBe('all');
  });

  it('1〜5 のキーでその品目を開く（修飾キーつき・入力中は奪わない）', async () => {
    const root = await stage();
    fireEvent.keyDown(document, { key: '3', ctrlKey: true });
    expect(root.getAttribute('data-view')).toBe('all');
    fireEvent.keyDown(document, { key: '3' });
    expect(root.getAttribute('data-view')).toBe('one');
    expect(within(root).getByTestId('stage-tab-aluminum').getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(document, { key: '1' });
    expect(within(root).getByTestId('stage-tab-copper').getAttribute('aria-pressed')).toBe('true');

    const input = document.createElement('input');
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: '3' });
    expect(within(root).getByTestId('stage-tab-copper').getAttribute('aria-pressed')).toBe('true');
    input.remove();
  });

  it('「数字で見る」は図と同じ枠で表に替わり、もう一度押すと図へ戻る。品目を開き直すと図から', async () => {
    const root = await stage();
    fireEvent.click(within(root).getByTestId('stage-card-copper'));
    const toggle = within(root).getByTestId('stage-table-toggle');
    expect(toggle.textContent).toBe('数字で見る');
    expect(within(root).getByTestId('stage-chart')).toBeTruthy();
    fireEvent.click(toggle);
    expect(within(root).queryByTestId('stage-chart')).toBeNull();
    const table = within(root).getByTestId('stage-table');
    expect(table.querySelectorAll('table')).toHaveLength(2);
    expect(table.textContent).toContain('¥1,840');
    expect(toggle.textContent).toBe('グラフで見る');
    fireEvent.click(toggle);
    expect(within(root).getByTestId('stage-chart')).toBeTruthy();

    fireEvent.click(toggle);
    fireEvent.click(within(root).getByTestId('stage-back'));
    fireEvent.click(within(root).getByTestId('stage-card-copper'));
    expect(within(root).getByTestId('stage-chart')).toBeTruthy();
  });

  it('期間は一覧と 1 種で同じ物を見る（片方で替えたらもう片方も）', async () => {
    const root = await stage();
    fireEvent.click(within(root).getByTestId('stage-period-w1'));
    expect(within(root).getByTestId('stage-period-w1').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(root).getByTestId('stage-card-copper'));
    expect(within(root).getByTestId('stage-dperiod-w1').getAttribute('aria-pressed')).toBe('true');
    expect(within(root).getByTestId('stage-verdict').textContent).toContain('この1週間で');
  });

  it('言語を替えると全画面版の言葉も替わる（EN）', async () => {
    const root = await stage();
    fireEvent.click(within(root).getByRole('button', { name: 'EN' }));
    expect(within(root).getByTestId('stage-card-copper').textContent).toContain('See details ›');
    expect(within(root).getByTestId('stage-card-copper').textContent).toContain('Bright copper');
    expect(window.localStorage.getItem('metalTrend.lang')).toBe('en-US');
  });

  it('読み込み中は札の形のまま灰色の枠、失敗したら一覧の場所に「もう一度」', async () => {
    let resolve: (v: ReturnType<typeof parseTrend>) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise(r => { resolve = r; }));
    render(<MetalTrendPage />);
    const root = await screen.findByTestId('trend-stage');
    expect(within(root).getAllByTestId(/^stage-card-(copper|brass|aluminum|stainless|wire)$/)).toHaveLength(5);
    expect(within(root).queryAllByTestId('stage-card-dir')).toHaveLength(0);
    await act(async () => { resolve(parseTrend(raw())); });
    expect(within(root).getAllByTestId('stage-card-dir').length).toBeGreaterThan(0);
  });

  it('一度も読めなければ一覧の場所に失敗の枠と「もう一度」・押すと読み直す', async () => {
    fetchMock.mockReset();
    fetchMock.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(parseTrend(raw()));
    render(<MetalTrendPage />);
    const failed = await screen.findByTestId('stage-failed');
    expect(failed.textContent).toContain('ただいま相場を表示できません。');
    fireEvent.click(within(failed).getByRole('button', { name: 'もう一度読み込む' }));
    const root = screen.getByTestId('trend-stage');
    await within(root).findAllByTestId('stage-card-dir');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('印刷は 1 種の画面の右下・押すと window.print（紙は一列の頁が同じ品目で刷る）', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const root = await stage();
    expect(within(root).queryByTestId('stage-print')).toBeNull();
    fireEvent.click(within(root).getByTestId('stage-card-aluminum'));
    fireEvent.click(within(root).getByTestId('stage-print'));
    expect(print).toHaveBeenCalledTimes(1);
    // 紙の側も同じ品目（アルミ）を選んでいる
    const paperChip = document.querySelector('.mt-paper-only [data-testid="trend-chip-aluminum"]');
    expect(paperChip?.getAttribute('aria-pressed')).toBe('true');
  });

  it('全画面にできない端末では全画面の釦を出さない', async () => {
    const root = await stage();
    // jsdom は fullscreenEnabled を持たない
    expect(within(root).queryByTestId('stage-full')).toBeNull();
  });
  it('当店の買取価格は品目が多くても全部描き、種類を替えると一覧は頭から（前の種類の送り位置を持ち越さない）', async () => {
    const many = raw();
    many.groups[0].products = Array.from({ length: 12 }, (_, n) => ({ name: `テスト銅${n + 1}`, unit: 'kg', mode: 'price', price: 1600 - n * 10 }));
    many.groups[1].products = Array.from({ length: 12 }, (_, n) => ({ name: `テストアルミ${n + 1}`, unit: 'kg', mode: 'price', price: 300 - n }));
    fetchMock.mockResolvedValue(parseTrend(many));
    const root = await stage();
    fireEvent.click(within(root).getByTestId('stage-card-copper'));
    const before = within(root).getByTestId('stage-rows');
    expect(within(before).getAllByTestId('stage-row')).toHaveLength(12);
    before.scrollTop = 500;
    fireEvent.click(within(root).getByTestId('stage-tab-aluminum'));
    const after = within(root).getByTestId('stage-rows');
    expect(within(after).getAllByTestId('stage-row')).toHaveLength(12);
    expect(after).not.toBe(before);
  });
});
