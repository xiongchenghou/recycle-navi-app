// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseTrend } from '../utils/metalTrend';

/*
 * お客様に見せる「相場のうごき」頁（/trend）。判断は utils/metalTrend.test が守る。
 * ここは「頁がそれを実際に使って、客に読める言葉で出しているか」を見る:
 * 一言（値下がり/値上がり）・線・当店の買取価格・品目と期間の切替・言語・失敗したときの出口。
 */
vi.mock('../api/metalTrend', () => ({ fetchMetalTrend: vi.fn() }));
import { fetchMetalTrend } from '../api/metalTrend';
import MetalTrendPage from './MetalTrendPage';

const NOW = Date.parse('2026-11-19T10:00:00+09:00');

function iso(dayOffset: number): string {
  // 2026-10-01 を 0 日目とする
  return new Date(Date.UTC(2026, 9, 1 + dayOffset)).toISOString().slice(0, 10);
}

/** 10/1〜11/19 の 50 日。銅は 10/31 まで 1,900・11/1 から 1,840（値下がり）、アルミは 480→500（値上がり）、ニッケルは記録なし */
function raw(lastOffset = 49) {
  const days = Array.from({ length: lastOffset + 1 }, (_, i) => i);
  return {
    asOf: iso(lastOffset),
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
      { id: 'aluminum', metal: 'ALUMINUM', products: [{ name: 'アルミサッシ', unit: 'kg', mode: 'range', priceLow: 200, priceHigh: 260, changeDiff: 10, changeDate: '2026-11-10' }] },
    ],
  };
}

const fetchMock = vi.mocked(fetchMetalTrend);

beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  // jsdom の既定は en-US。日本の客の端末として開く
  vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('ja-JP');
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(parseTrend(raw()));
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function ready() {
  render(<MetalTrendPage />);
  await screen.findByTestId('trend-pill');
}

describe('MetalTrendPage 相場のうごき', () => {
  it('縦の一列にも「← 戻る」が最初から在り、押すとこのタブを閉じにいく（大王 11-24）', async () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => {});
    await ready();
    fireEvent.click(screen.getByTestId('trend-back'));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('読み込み中は図と同じ枠に一言だけ出し、届いたら一言・線・買取価格に替わる', async () => {
    let resolve: (v: ReturnType<typeof parseTrend>) => void = () => {};
    fetchMock.mockReturnValue(new Promise(r => { resolve = r; }));
    render(<MetalTrendPage />);
    const empty = screen.getByTestId('trend-chart-empty');
    expect(empty.textContent).toBe('読み込み中…');
    expect(screen.queryByTestId('trend-pill')).toBeNull();
    const heightBefore = empty.style.height;

    resolve(parseTrend(raw()));
    const pill = await screen.findByTestId('trend-pill');
    expect(pill.textContent).toBe('▼ 値下がり');
    expect(pill.getAttribute('data-dir')).toBe('down');
    // 図は待ち受けの枠と同じ高さ（届いても下を押し下げない・裁定 111）
    const chart = screen.getByTestId('trend-chart');
    expect(chart.getAttribute('height')).toBe(heightBefore.replace('px', ''));
    expect(chart.getAttribute('data-dir')).toBe('down');
    expect(screen.getByTestId('trend-updated').textContent).toBe('2026年11月19日 更新');
  });

  it('🔴 一言は「銅の相場・この1か月で・−3.2%」（大字に円の差を出さない・大王 11-21）、円は「銅の相場：」を付けて並べる', async () => {
    await ready();
    const verdict = screen.getByTestId('trend-verdict');
    expect(verdict.textContent).toContain('銅の相場 ・ この1か月で');
    expect(screen.getByTestId('trend-big').textContent).toBe('−3.2%');
    expect(verdict.textContent).not.toMatch(/[−+±]¥/);
    expect(verdict.textContent).toContain('銅の相場：1か月前 ¥1,900 → 今日 ¥1,840');
    expect(screen.getByTestId('trend-chart').getAttribute('aria-label')).toBe('銅の相場、この1か月で、値下がり −3.2%');
  });

  it('当店の買取価格: 単価は差額と改定日つき・変更なしはそう書く・店頭の品は値段を出さない', async () => {
    await ready();
    const rows = screen.getAllByTestId('trend-row');
    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain('ピカ線');
    expect(rows[0].textContent).toContain('¥1,650/kg');
    const change = within(rows[0]).getByTestId('trend-change');
    expect(change.textContent).toBe('▼ ¥40');
    expect(change.getAttribute('data-dir')).toBe('down');
    expect(rows[0].textContent).toContain('11/12 改定');
    expect(rows[1].textContent).toContain('最近の変更なし');
    expect(within(rows[1]).queryByTestId('trend-change')).toBeNull();
    expect(rows[2].textContent).toBe('雑線店頭でおたずねください');
  });

  it('🔴 官网で「最高」と出している品目は、ここでも「最高」を付ける（ただの買取単価に見せない・Codex P2 #1758）', async () => {
    const data = raw();
    data.groups[0].products = [
      { name: '上銅', unit: 'kg', mode: 'highest', price: 1800, changeDiff: 20, changeDate: '2026-11-16' },
      { name: '込銅', unit: 'kg', mode: 'price', price: 1500 },
    ] as typeof data.groups[0]['products'];
    fetchMock.mockResolvedValue(parseTrend(data));
    await ready();
    const rows = screen.getAllByTestId('trend-row');
    expect(within(rows[0]).getByTestId('trend-highest').textContent).toBe('最高');
    expect(rows[0].textContent).toContain('最高¥1,800/kg');
    // 上限の値が動いたことは単価と同じに出す
    expect(within(rows[0]).getByTestId('trend-change').textContent).toBe('▲ ¥20');
    expect(rows[0].textContent).toContain('11/16 改定');
    // ただの単価には付けない
    expect(within(rows[1]).queryByTestId('trend-highest')).toBeNull();
    expect(rows[1].textContent).toContain('¥1,500/kg');

    fireEvent.click(screen.getByRole('button', { name: 'EN' }));
    await screen.findByText('Metal Price Trends');
    expect(within(screen.getAllByTestId('trend-row')[0]).getByTestId('trend-highest').textContent).toBe('Up to');
    fireEvent.click(screen.getByRole('button', { name: '中文' }));
    await screen.findByText('有色金属 行情走势');
    expect(within(screen.getAllByTestId('trend-row')[0]).getByTestId('trend-highest').textContent).toBe('最高');
  });

  it('品目を替えると、その品目の相場と買取価格に替わる（アルミは値上がり・幅のある価格）', async () => {
    await ready();
    fireEvent.click(screen.getByTestId('trend-chip-aluminum'));
    expect(screen.getByTestId('trend-pill').textContent).toBe('▲ 値上がり');
    expect(screen.getByTestId('trend-verdict').textContent).toContain('アルミの相場 ・ この1か月で');
    expect(screen.getByTestId('trend-big').textContent).toBe('+4.2%');
    expect(screen.getByTestId('trend-verdict').textContent).toContain('アルミの相場：1か月前 ¥480 → 今日 ¥500');
    const rows = screen.getAllByTestId('trend-row');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toBe('アルミサッシ¥200 – ¥260/kg');
    expect(screen.getByTestId('trend-chip-aluminum').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('trend-chip-copper').getAttribute('aria-pressed')).toBe('false');
  });

  it('真鍮・電線は銅の相場で描き、「連動します」と一言添える', async () => {
    await ready();
    fireEvent.click(screen.getByTestId('trend-chip-brass'));
    expect(screen.getByTestId('trend-verdict').textContent).toContain('銅の相場 ・ この1か月で');
    expect(screen.getByText('真鍮の値段は銅の相場に連動します')).toBeTruthy();
    // 真鍮の値段が 60 円下がったように見せない（円は「銅の相場：」の行だけ）
    expect(screen.getByTestId('trend-big').textContent).toBe('−3.2%');
    expect(screen.getByTestId('trend-verdict').textContent).not.toMatch(/[−+±]¥/);
    expect(screen.getByTestId('trend-verdict').textContent).toContain('銅の相場：1か月前');
    // 買取価格の登録が無い品目は、空の表ではなく店頭へ案内する
    expect(screen.getByTestId('trend-shop').textContent).toContain('買取価格は店頭でおたずねください。');
  });

  it('🔴 真鍮・電線・ステンレスは頭に当店の買取価格、連動する相場はその下に小さく（大王 11-22「按黄铜还是铜」）。銅・アルミは今のまま', async () => {
    await ready();
    const order = () => {
      const shop = screen.getByTestId('trend-shop');
      const verdict = screen.getByTestId('trend-verdict');
      return shop.compareDocumentPosition(verdict) & Node.DOCUMENT_POSITION_FOLLOWING ? 'shop-first' : 'verdict-first';
    };
    expect(order()).toBe('verdict-first');
    expect(screen.getByTestId('trend-verdict').getAttribute('data-follow')).toBeNull();
    for (const id of ['brass', 'wire', 'stainless'] as const) {
      fireEvent.click(screen.getByTestId(`trend-chip-${id}`));
      expect(order()).toBe('shop-first');
      expect(screen.getByTestId('trend-verdict').getAttribute('data-follow')).toBe('true');
      // 当店の価格が期間の切替より上（期間は相場にしか効かない）
      const shop = screen.getByTestId('trend-shop');
      expect(shop.compareDocumentPosition(screen.getByTestId('trend-period-m1')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    fireEvent.click(screen.getByTestId('trend-chip-aluminum'));
    expect(order()).toBe('verdict-first');
    expect(screen.getAllByTestId('trend-shop')).toHaveLength(1);
  });

  it('品目の釦には、その期間の向きの矢印が付く（記録の無い相場には付けない）', async () => {
    await ready();
    expect(screen.getByTestId('trend-chip-copper').textContent).toBe('銅▼');
    expect(screen.getByTestId('trend-chip-aluminum').textContent).toBe('アルミ▲');
    expect(screen.getByTestId('trend-chip-stainless').textContent).toBe('ステンレス');
  });

  it('記録の無い相場は「準備中」と書き、図の枠は残す', async () => {
    await ready();
    fireEvent.click(screen.getByTestId('trend-chip-stainless'));
    expect(screen.queryByTestId('trend-pill')).toBeNull();
    expect(screen.getByTestId('trend-chart-empty').textContent).toBe('この相場は準備中です。');
    expect(screen.getByTestId('trend-verdict').textContent).toContain('この相場は準備中です。');
  });

  it('🔴 記録が期間より短いときは「1年前」と言わず、在る最初の日を言う', async () => {
    await ready();
    fireEvent.click(screen.getByTestId('trend-period-y1'));
    const verdict = screen.getByTestId('trend-verdict');
    expect(verdict.textContent).toContain('銅の相場 ・ 10/1 から');
    expect(verdict.textContent).toContain('銅の相場：10/1 ¥1,900 → 今日 ¥1,840');
    expect(verdict.textContent).not.toContain('1年');
  });

  it('1週間に替えると、その間に動いていなければ「ほぼ横ばい」', async () => {
    await ready();
    fireEvent.click(screen.getByTestId('trend-period-w1'));
    expect(screen.getByTestId('trend-pill').textContent).toBe('→ ほぼ横ばい');
    expect(screen.getByTestId('trend-big').textContent).toBe('0.0%');
  });

  it('🔴 線の終わりが今日でないときは「今日」と書かず、その日付を書く', async () => {
    fetchMock.mockResolvedValue(parseTrend(raw(46))); // 最後の点は 11/16
    await ready();
    const verdict = screen.getByTestId('trend-verdict');
    expect(verdict.textContent).toContain('→ 11/16 ¥1,840');
    expect(verdict.textContent).not.toContain('今日');
  });

  it('言語を替えると頁の言葉と品名が替わり、次に開いたときも覚えている（操作員の画面の言語には触れない）', async () => {
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '中文' }));
    await screen.findByText('有色金属 行情走势');
    expect(screen.getByTestId('trend-pill').textContent).toBe('▼ 降价');
    expect(screen.getAllByTestId('trend-row')[0].textContent).toContain('光亮铜');
    expect(screen.getByTestId('metal-trend-page').getAttribute('lang')).toBe('zh-CN');
    expect(window.localStorage.getItem('metalTrend.lang')).toBe('zh-CN');
    expect(window.localStorage.getItem('layout-storage')).toBeNull();

    cleanup();
    render(<MetalTrendPage />);
    await screen.findByText('有色金属 行情走势');
  });

  it('保存が無ければ端末の言語で開く（英語の端末は English）', async () => {
    vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('en-GB');
    render(<MetalTrendPage />);
    await screen.findByText('Metal Price Trends');
    expect((await screen.findByTestId('trend-pill')).textContent).toBe('▼ Down');
    expect(screen.getAllByTestId('trend-row')[0].textContent).toContain('Bright copper');
  });

  it('読めなかったら理由と「もう一度読み込む」を出し、押すと読み直す', async () => {
    fetchMock.mockRejectedValueOnce(new Error('metal-trend 503'));
    render(<MetalTrendPage />);
    const retry = await screen.findByRole('button', { name: 'もう一度読み込む' });
    expect(screen.getByTestId('trend-chart-empty').textContent).toContain('ただいま相場を表示できません。');
    fireEvent.click(retry);
    expect((await screen.findByTestId('trend-pill')).textContent).toBe('▼ 値下がり');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'もう一度読み込む' })).toBeNull();
  });

  it('戻ってきたとき 5 分より古ければ読み直す。読み直しに失敗しても、出ている図は消さない', async () => {
    await ready();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // 直後に戻ってきても読み直さない
    fireEvent(document, new Event('visibilitychange'));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.spyOn(Date, 'now').mockReturnValue(NOW + 6 * 60 * 1000);
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('trend-pill').textContent).toBe('▼ 値下がり');
    expect(screen.queryByTestId('trend-chart-empty')).toBeNull();
    // 読み直しの失敗を「読めなかった」に化けさせない: 記録の無い相場は準備中のまま・読み直しの釦も出さない
    fireEvent.click(screen.getByTestId('trend-chip-stainless'));
    expect(screen.getByTestId('trend-chart-empty').textContent).toBe('この相場は準備中です。');
    expect(screen.queryByRole('button', { name: 'もう一度読み込む' })).toBeNull();
  });

  it('数字で見る表は新しい日が上', async () => {
    await ready();
    const table = screen.getByRole('table', { hidden: true });
    const cells = within(table).getAllByRole('cell', { hidden: true }).map(c => c.textContent);
    expect(cells.slice(0, 2)).toEqual(['2026/11/19', '¥1,840']);
    expect(cells.slice(-2)).toEqual(['2026/10/20', '¥1,900']);
  });

  it('頁の題をブラウザの題にも出し、離れたら元へ戻す', async () => {
    document.title = '元の題';
    const view = render(<MetalTrendPage />);
    await screen.findByTestId('trend-pill');
    expect(document.title).toBe('非鉄金属 相場のうごき');
    view.unmount();
    expect(document.title).toBe('元の題');
  });

  it('🔴 「印刷する」で紙にできる（大王 11-19「打印出来给客人看」）。言葉は頁の言語に従う', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '印刷する' }));
    expect(print).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '中文' }));
    expect(screen.getByRole('button', { name: '打印' })).toBeTruthy();
  });

  it('🔴 刷る瞬間だけ図を紙の幅で描き直し、刷り終えたら画面の幅へ戻す（画面の幅のまま縮めると字が潰れ、上下が空く）', async () => {
    await ready();
    const widthOf = () => screen.getByTestId('trend-chart').getAttribute('viewBox')?.split(' ')[2];
    const screenWidth = widthOf();
    window.dispatchEvent(new Event('beforeprint'));
    expect(widthOf()).toBe('668');
    window.dispatchEvent(new Event('afterprint'));
    expect(widthOf()).toBe(screenWidth);
  });
});
