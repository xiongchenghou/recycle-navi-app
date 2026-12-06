// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, cleanup, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LedgerStatsPanel } from './LedgerStatsPanel';
import { cashApi } from '../../api/cashManagement';
import { slipApi } from '../../api/slips';
import type { CashLedgerEntry, QuantityAnalysis } from '../../types';
import type { LedgerRange } from '../../utils/ledgerRange';
import type { LedgerFacet } from '../../utils/cashLedgerFacet';
import { useLayoutStore } from '../../stores/useLayoutStore';

/**
 * 統計区の配線試験。
 *
 * <p>{@code cashLedgerStats.test.ts} 等の純関数テストは集計そのものが正しいことしか
 * 固定できない。「デフォルトで畳まれているか」「クリックしたら本当に facet が発火するか」
 * 「もう一度押したら解除されるか」は、この画面の配線でしか壊れようがない —
 * だからここで固定する。</p>
 */

vi.mock('../../api/cashManagement', () => ({
  cashApi: {
    getDeposits: vi.fn(),
    getLedgerDailyTotals: vi.fn(),
    getLedgerProductSummary: vi.fn(),
    getLedgerQuantitySummary: vi.fn(() => Promise.resolve({ data: { quantityBreakdown: { quantities: [], unknownUnitRows: 0, missingDetailSlips: 0 }, unitAverages: [], excludedAmounts: { zeroQuantityAmount: 0, unknownUnitAmount: 0 } } })),
    getLedgerMisfiled: vi.fn(),
    // pending は 2026-09-01 から専用端点（マウント時に常時取得するので resolve する既定が要る）
    getLedgerPending: vi.fn(() => Promise.resolve({ data: [] })),
    getUnconfirmedSalesPartnerPurchases: vi.fn(),
  },
}));
vi.mock('../../api/slips', () => ({
  slipApi: { searchPaged: vi.fn(), reclassifyAsSale: vi.fn(), correctSlipType: vi.fn() },
}));

const getDeposits = vi.mocked(cashApi.getDeposits);
const getLedgerDailyTotals = vi.mocked(cashApi.getLedgerDailyTotals);
const getLedgerProductSummary = vi.mocked(cashApi.getLedgerProductSummary);
const getLedgerQuantitySummary = vi.mocked(cashApi.getLedgerQuantitySummary);
const searchPaged = vi.mocked(slipApi.searchPaged);
const getLedgerPending = vi.mocked(cashApi.getLedgerPending);
const getLedgerMisfiled = vi.mocked(cashApi.getLedgerMisfiled);
const reclassifyAsSale = vi.mocked(slipApi.reclassifyAsSale);
const getUnconfirmedSalesPartnerPurchases = vi.mocked(cashApi.getUnconfirmedSalesPartnerPurchases);
const correctSlipType = vi.mocked(slipApi.correctSlipType);

function entry(overrides: Partial<CashLedgerEntry> = {}): CashLedgerEntry {
  return {
    id: 1,
    entryDate: '2026-08-18',
    slipId: 100,
    slipNo: 40000,
    customerName: '田中',
    plateNo: '1234',
    amount: 10000,
    operatorName: '塚田',
    confirmedAt: '2026-08-18T09:00:00',
    ...overrides,
  } as CashLedgerEntry;
}

const MONTH_RANGE: LedgerRange = { mode: 'month', year: 2026, month: 8, dateFrom: '2026-08-01', dateTo: '2026-08-31' };

const DEFAULT_LEDGER = [
  entry({ id: 1, slipId: 101, customerName: '田中', amount: 10000 }),
  entry({ id: 2, slipId: 102, customerName: '鈴木', amount: 5000 }),
];

const EMPTY_ANALYSIS: QuantityAnalysis = { quantityBreakdown: { quantities: [], unknownUnitRows: 0, missingDetailSlips: 0 }, unitAverages: [], excludedAmounts: { zeroQuantityAmount: 0, unknownUnitAmount: 0 } };
const MIXED_ANALYSIS: QuantityAnalysis = {
  quantityBreakdown: { quantities: [{ unit: 'kg', quantity: 120 }, { unit: '本', quantity: 2 }], unknownUnitRows: 0, missingDetailSlips: 1 },
  unitAverages: [{ unit: 'kg', quantity: 120, amountWithQuantity: 12000, avgUnitPrice: 100 }, { unit: '本', quantity: 2, amountWithQuantity: -1000, avgUnitPrice: -500 }],
  excludedAmounts: { zeroQuantityAmount: -800, unknownUnitAmount: 0 },
};
const pendingResult = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

beforeEach(() => {
  // このテストが見ているのは<b>配線</b>（データの流れ）であって文言ではないので、
  // 表示言語を日本語に固定して断言をそのまま残す。既定は中文（大王の指示 2026-09-01）なので、
  // 明示しないと日本語の断言が全部落ちる。
  // ついでにこれは<b>「日本語を選べば三言語化の前とまったく同じ画面が出る」ことの実測</b>にもなっている。
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.clearAllMocks();
  // このテスト環境は window.localStorage 自体を持たないことがある。
  // 本体（LedgerStatsPanel の loadPrefs/savePrefs）は try/catch で同じ状況を
  // 折込み済み — テスト側も同じ前提で守る。
  try {
    window.localStorage.clear();
  } catch {
    /* no-op */
  }
  getDeposits.mockResolvedValue({ data: [] } as never);
  getLedgerDailyTotals.mockResolvedValue({ data: [] } as never);
  getLedgerProductSummary.mockResolvedValue({ data: [] } as never);
  getLedgerQuantitySummary.mockResolvedValue({ data: EMPTY_ANALYSIS } as never);
  searchPaged.mockResolvedValue({ data: { total: 0, page: 0, size: 200, totalPages: 0, list: [] } } as never);
  getLedgerMisfiled.mockResolvedValue({ data: [] } as never);
  reclassifyAsSale.mockResolvedValue({ data: { payableWarning: null, saleRecord: 'CREATED', slipNo: 39979, version: 3 } } as never);
  getUnconfirmedSalesPartnerPurchases.mockResolvedValue({ data: [] } as never);
  correctSlipType.mockResolvedValue({ data: { id: 7, slipNo: 43265, slipType: 'SALE', version: 3 } } as never);
});

afterEach(() => cleanup());

describe('recorded quantities and first transactions', () => {
  it('loads quantities only after expansion and keeps the cash amounts independent', async () => {
    getLedgerQuantitySummary.mockResolvedValue({ data: MIXED_ANALYSIS } as never);
    await renderPanel();
    expect(getLedgerQuantitySummary).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('商売はどうか'));
    const section = await screen.findByRole('region', { name:'仕入数量と単価' });
    await waitFor(() => expect(section.textContent).toContain('120'));
    expect(section.textContent).toContain('本');
    expect(section.textContent).toContain('−¥500/本');
    expect(section.textContent).not.toContain('単位未記録');
    expect(section.textContent).toContain('明細なし：1伝票');
    expect(section.textContent).toContain('−¥800');
    expect(getLedgerQuantitySummary).toHaveBeenCalledWith('2026-08-01','2026-08-31');
    fireEvent.click(screen.getByText('現金は足りているか'));
    expect(screen.getAllByText('¥15,000').length).toBeGreaterThan(0);
    expect(screen.queryByText('122 kg')).toBeNull();
  });

  it('leaves quantities unavailable on an old API instead of using the mixed legacy average', async () => {
    getLedgerQuantitySummary.mockResolvedValue({ data: {} } as never);
    getLedgerProductSummary.mockResolvedValue({ data:[{ productName:'旧データ', unit:'kg', count:2, totalWeight:777, totalAmount:15000, avgUnitPrice:9999, slipIds:[101] }] } as never);
    await renderPanel();
    fireEvent.click(screen.getByText('商売はどうか'));
    await screen.findByText('旧データ');
    expect(screen.getAllByText('数量の単位を確認できません').length).toBeGreaterThan(0);
    expect(screen.queryByText('777 kg')).toBeNull();
    expect(screen.queryByText('¥9,999/kg')).toBeNull();
  });

  it('can retry quantity failures without losing the independently loaded product filter', async () => {
    getLedgerQuantitySummary.mockRejectedValueOnce(new Error('isolated failure'));
    getLedgerProductSummary.mockResolvedValue({ data:[{ productName:'銅線', unit:'kg', count:2, totalWeight:777, totalAmount:15000, avgUnitPrice:9999, slipIds:[101], ...MIXED_ANALYSIS }] } as never);
    const { onFacetChange } = await renderPanel();
    fireEvent.click(screen.getByText('商売はどうか'));
    await screen.findByText('数量と単価を取得できませんでした。');
    fireEvent.click(screen.getByText('銅線'));
    expect(onFacetChange).toHaveBeenCalledWith({kind:'item',value:'銅線',slipIds:[101]});
    fireEvent.click(screen.getByRole('button',{name:'再試行'}));
    await waitFor(() => expect(screen.queryByText('数量と単価を取得できませんでした。')).toBeNull());
    expect(getLedgerQuantitySummary).toHaveBeenCalledTimes(2);
  });

  it('filters all unit rows of a product without dropping the other recorded unit', async () => {
    const base = { productName:'共通品目', count:1, totalWeight:777, totalAmount:15000, avgUnitPrice:null };
    getLedgerProductSummary.mockResolvedValue({ data:[{...base,unit:'kg',slipIds:[101,103],...MIXED_ANALYSIS},{...base,unit:'本',slipIds:[102,103],...EMPTY_ANALYSIS}] } as never);
    const { onFacetChange } = await renderPanel();
    fireEvent.click(screen.getByText('商売はどうか'));
    await screen.findAllByText('共通品目');
    fireEvent.click(screen.getAllByText('共通品目')[1]);
    expect(onFacetChange).toHaveBeenCalledWith({kind:'item',value:'共通品目',slipIds:[101,103,102]});
  });

  it('allows the user to reach products beyond the initial twenty', async () => {
    getLedgerProductSummary.mockResolvedValue({ data:Array.from({length:21},(_,index)=>({productName:`品目${index+1}`,unit:'kg',count:1,totalWeight:1,totalAmount:1,avgUnitPrice:1,slipIds:[index],...EMPTY_ANALYSIS})) } as never);
    await renderPanel();
    fireEvent.click(screen.getByText('商売はどうか'));
    await screen.findByText('品目20');
    expect(screen.queryByText('品目21')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'残り 1 品目を表示'}));
    expect(screen.getByText('品目21')).toBeTruthy();
  });

  it('uses true first transactions in the collapsed and expanded summaries', async () => {
    await renderPanel({ledger:[entry({id:1,customerName:'初回の客',customerSeq:1,customerFirstVisit:true}),entry({id:2,customerName:'常連A',customerSeq:52}),entry({id:3,customerName:'常連B',customerSeq:7}),entry({id:4,customerName:'常連B',customerSeq:8})]});
    expect(screen.getByText('3社・初回1件')).toBeTruthy();
    fireEvent.click(screen.getByText('商売はどうか'));
    const first = screen.getByText('今期はじめて（通算）');
    expect(first.parentElement?.textContent).toContain('1件');
  });

  it.each(['resolve','reject'] as const)('ignores a prior range quantity response that later %s', async outcome => {
    const old = pendingResult<{data:QuantityAnalysis}>();
    getLedgerQuantitySummary.mockReturnValueOnce(old.promise as never);
    const props = {ledger:DEFAULT_LEDGER,facet:null,onFacetChange:vi.fn()};
    const ui = (range:LedgerRange) => <MemoryRouter><LedgerStatsPanel {...props} range={range} /></MemoryRouter>;
    const page = render(ui(MONTH_RANGE));
    fireEvent.click(screen.getByText('商売はどうか'));
    const next:LedgerRange={mode:'month',year:2026,month:9,dateFrom:'2026-09-01',dateTo:'2026-09-30'};
    page.rerender(ui(next));
    const section=screen.getByRole('region',{name:'仕入数量と単価'});
    await waitFor(() => expect(within(section).queryByRole('status')).toBeNull());
    await act(async () => { if(outcome==='resolve') old.resolve({data:MIXED_ANALYSIS}); else old.reject(new Error('old')); });
    expect(section.textContent).not.toContain('120');
    expect(within(section).queryByRole('alert')).toBeNull();
  });
});

async function renderPanel(
  opts: { ledger?: CashLedgerEntry[]; facet?: LedgerFacet | null; role?: string | null } = {}
) {
  const onFacetChange = vi.fn();
  const onLedgerChanged = vi.fn();
  await act(async () => {
    render(
      <MemoryRouter>
        <LedgerStatsPanel
          range={MONTH_RANGE}
          ledger={opts.ledger ?? DEFAULT_LEDGER}
          facet={opts.facet ?? null}
          onFacetChange={onFacetChange}
          role={opts.role ?? 'ADMIN'}
          operatorName="makoto"
          onLedgerChanged={onLedgerChanged}
        />
      </MemoryRouter>
    );
  });
  return { onFacetChange, onLedgerChanged };
}

/** 本番の残骸そのままの形（V48 が名指しした 39979 富山繫） */
function misfiledRow(overrides: Record<string, unknown> = {}) {
  return {
    entryId: 11,
    entryDate: '2026-08-13',
    slipId: 7,
    slipNo: 39979,
    customerName: '富山繫',
    amount: 282920,
    paymentMethod: 'CASH',
    slipType: 'SALE',
    slipVersion: 3,
    customerSalesPartner: true,
    reason: 'SALE_IN_LEDGER',
    ...overrides,
  };
}

/** 大王が本番で実際に見つけた実例そのままの形（北村金属・115日放置） */
function unconfirmedRow(overrides: Record<string, unknown> = {}) {
  return {
    slipId: 7,
    slipNo: 43265,
    customerName: '北村金属',
    amount: 21721700,
    paymentMethod: 'CASH',
    printedAt: '2026-04-30 10:00:00',
    slipVersion: 2,
    ...overrides,
  };
}

describe('前提: 画面が描ける', () => {
  it('見出し「現金は足りているか」「商売はどうか」が出る', async () => {
    await renderPanel();
    expect(screen.getByText('現金は足りているか')).toBeTruthy();
    expect(screen.getByText('商売はどうか')).toBeTruthy();
  });

  it('★配線: 統計CSVボタンは既定で無効（畳んだままだと重量・単価が空で出るため）', async () => {
    await renderPanel();
    expect((screen.getByRole('button', { name: '統計CSV' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('（対照）どちらかの段を開くと統計CSVボタンが有効になる', async () => {
    await renderPanel();
    await act(async () => {
      fireEvent.click(screen.getByText('現金は足りているか'));
    });
    expect((screen.getByRole('button', { name: '統計CSV' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('★配線: 既定は収起', () => {
  it('グラフの見出しは初期状態で描画されない', async () => {
    await renderPanel();
    expect(screen.queryByText('毎日の推移（支出・補充）')).toBeNull();
  });

  it('（対照）ヘッダーを押すと展開してグラフの見出しが現れる — 空のまま緑になっていないことの確認', async () => {
    await renderPanel();
    await act(async () => {
      fireEvent.click(screen.getByText('現金は足りているか'));
    });
    expect(screen.getByText('毎日の推移（支出・補充）')).toBeTruthy();
  });
});

describe('★配線: 統計区 → 表への連動絞込み', () => {
  it('顧客行をクリックすると customer facet が発火する', async () => {
    const { onFacetChange } = await renderPanel();
    await act(async () => {
      fireEvent.click(screen.getByText('商売はどうか'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('田中'));
    });
    expect(onFacetChange).toHaveBeenCalledWith({ kind: 'customer', value: '田中' });
  });

  it('同じ顧客をもう一度押すと解除（null）が発火する', async () => {
    const { onFacetChange } = await renderPanel({ facet: { kind: 'customer', value: '田中' } });
    await act(async () => {
      fireEvent.click(screen.getByText('商売はどうか'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('田中'));
    });
    expect(onFacetChange).toHaveBeenCalledWith(null);
  });

  it('品目別集計（後端）の行をクリックすると、後端の slipIds 付きで item facet が発火する', async () => {
    getLedgerProductSummary.mockResolvedValue({
      data: [{ productName: '銅線', unit: 'kg', count: 2, totalWeight: 200, totalAmount: 5000, avgUnitPrice: 25, slipIds: [201, 202] }],
    } as never);
    const { onFacetChange } = await renderPanel({
      ledger: [entry({ id: 1, slipId: 201, itemSummary: '銅線' }), entry({ id: 2, slipId: 202, itemSummary: '銅線、アルミ缶' })],
    });
    await act(async () => {
      fireEvent.click(screen.getByText('商売はどうか'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('銅線'));
    });
    expect(onFacetChange).toHaveBeenCalledWith({ kind: 'item', value: '銅線', slipIds: [201, 202] });
  });

  it('品目別集計（後端）が読み込めない間は、件数のみのフォールバックから絞込みできる', async () => {
    getLedgerProductSummary.mockRejectedValue(new Error('network error'));
    const { onFacetChange } = await renderPanel({
      ledger: [entry({ id: 1, slipId: 201, itemSummary: '銅線' }), entry({ id: 2, slipId: 202, itemSummary: '銅線、アルミ缶' })],
    });
    await act(async () => {
      fireEvent.click(screen.getByText('商売はどうか'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('銅線'));
    });
    expect(onFacetChange).toHaveBeenCalledWith({ kind: 'item', value: '銅線', slipIds: [201, 202] });
  });
});

describe('★配線: 空データは「データなし」であって ¥0 の羅列ではない', () => {
  it('明細が0件のとき、顧客一覧・支払方法ともに「データなし」が出る', async () => {
    await renderPanel({ ledger: [] });
    await act(async () => {
      fireEvent.click(screen.getByText('現金は足りているか'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('商売はどうか'));
    });
    expect(screen.getAllByText('データなし').length).toBeGreaterThan(0);
  });
});

/**
 * 売りが出納帳に混ざっている、という事実の表示。
 *
 * <p>読み側が仕入だけを返すようになった代わりに、外れた行は<b>ここでしか見えない</b>。
 * 数えずに隠すのは元のバグより悪いので、この配線が生きていることを固定する。</p>
 */
describe('要確認: 売りが出納帳に入っている', () => {
  it('0 件のときは何も出さない（常時「0件」と書くと有る日の重さが消える）', async () => {
    await renderPanel();
    expect(screen.queryByText(/売りが出納帳に入っています/)).toBeNull();
  });

  it('件数と合計を出し、統計を開かなくても見える', async () => {
    getLedgerMisfiled.mockResolvedValue({ data: [misfiledRow()] } as never);
    await renderPanel();
    expect(screen.getByText(/売りが出納帳に入っています/)).toBeTruthy();
    expect(screen.getByText(/1件/)).toBeTruthy();
    expect(screen.getByText('富山繫')).toBeTruthy();
  });

  it('ADMIN 以外には「これは売り」を押させない', async () => {
    getLedgerMisfiled.mockResolvedValue({ data: [misfiledRow()] } as never);
    await renderPanel({ role: 'OPERATOR' });
    // 一覧そのものは見える（読みは不分人）— 押せないだけ
    expect(screen.getByText('富山繫')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'これは売り' })).toHaveProperty('disabled', true);
  });

  it('月結・振込は押させない — 後端が必ず 409 にするボタンを出さない', async () => {
    getLedgerMisfiled.mockResolvedValue({ data: [misfiledRow({ paymentMethod: 'MONTHLY' })] } as never);
    await renderPanel();
    expect(screen.getByRole('button', { name: 'これは売り' })).toHaveProperty('disabled', true);
  });

  it('確認してから 1 本の API を呼び、片付いたら呼び出し元へ知らせる', async () => {
    getLedgerMisfiled.mockResolvedValue({ data: [misfiledRow()] } as never);
    const { onLedgerChanged } = await renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'これは売り' }));
    // 取り消せない操作なので、何が動くかを確認ダイアログに全部出す
    expect(screen.getByText(/出納帳からこの記録を外します/)).toBeTruthy();
    expect(screen.getByText(/既に売上として数えられています/)).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '売りにする' }));
    });

    // ⚠️ 前端から 3 回叩かない（途中で失敗すると帳簿のどこにも居ない伝票が残る）
    expect(reclassifyAsSale).toHaveBeenCalledTimes(1);
    // ⚠️ 版数を必ず載せる。省くと後端が照合をスキップし、一覧を開いたあとに
    //    VBA が書き換えた新しい記録を、古い値を見せたまま不可逆に訂正してしまう
    expect(reclassifyAsSale).toHaveBeenCalledWith(7, 3, 'makoto');
    expect(onLedgerChanged).toHaveBeenCalled();
  });

  /**
   * 出納帳の表と要確認の一覧は別々に取得している。片方だけ取り直すと、
   * 片付けた行が帯に残り、もう一度押されて「出納帳に記録されていません」の 409 になる
   * ——「直したのに失敗した」ように見える。
   */
  it('片付けたら要確認の一覧も取り直す（帯に残して二度押しさせない）', async () => {
    getLedgerMisfiled.mockResolvedValue({ data: [misfiledRow()] } as never);
    await renderPanel();
    expect(getLedgerMisfiled).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'これは売り' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '売りにする' }));
    });

    expect(getLedgerMisfiled).toHaveBeenCalledTimes(2);
  });
});

/**
 * まだ出納帳に届いていない・届いたら上の「要確認」と同じ形の事故になる伝票の帯
 * （2026-08-22）。大王が本番の「印刷済み・日をまたいで未記入」で実際に見つけた
 * 実例（北村金属・115日放置）を先出しする窓の配線を固定する。
 */
describe('未記入の先出し: 印刷済み・相手は売り先', () => {
  it('0 件のときは何も出さない', async () => {
    await renderPanel();
    expect(screen.queryByText(/印刷済み・相手は売り先・まだ買いのまま/)).toBeNull();
  });

  it('件数と合計を出し、統計を開かなくても見える', async () => {
    getUnconfirmedSalesPartnerPurchases.mockResolvedValue({ data: [unconfirmedRow()] } as never);
    await renderPanel();
    expect(screen.getByText(/印刷済み・相手は売り先・まだ買いのまま/)).toBeTruthy();
    expect(screen.getByText(/1件/)).toBeTruthy();
    expect(screen.getByText('北村金属')).toBeTruthy();
  });

  it('ADMIN 以外には「これは売り」を押させない', async () => {
    getUnconfirmedSalesPartnerPurchases.mockResolvedValue({ data: [unconfirmedRow()] } as never);
    await renderPanel({ role: 'OPERATOR' });
    expect(screen.getByText('北村金属')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'これは売り' })).toHaveProperty('disabled', true);
  });

  it('月結・振込は押させない — 後端 correctSlipType が必ず断る', async () => {
    getUnconfirmedSalesPartnerPurchases.mockResolvedValue({
      data: [unconfirmedRow({ paymentMethod: 'MONTHLY' })],
    } as never);
    await renderPanel();
    expect(screen.getByRole('button', { name: 'これは売り' })).toHaveProperty('disabled', true);
  });

  /**
   * ここが misfiled と一番違うところ。この伝票はまだ出納帳にも在庫にも買掛金にも
   * 触れていないので、確認ダイアログにそれらの取消文言が出てはいけない
   * （出れば嘘になる）。呼ぶ API も reclassifyAsSale ではなく correctSlipType 1本だけ。
   */
  it('確認ダイアログは出納帳・在庫・買掛金に触れず、correctSlipType だけを呼ぶ', async () => {
    getUnconfirmedSalesPartnerPurchases.mockResolvedValue({ data: [unconfirmedRow()] } as never);
    await renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'これは売り' }));
    expect(screen.getByText(/まだ売上には計上しません/)).toBeTruthy();
    expect(screen.queryByText(/出納帳から/)).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '売りにする' }));
    });

    expect(correctSlipType).toHaveBeenCalledTimes(1);
    // ⚠️ 版数を必ず載せる。省くと後端が照合をスキップし、一覧を開いたあとに
    //    VBA が書き換えた新しい記録を、古い値を見せたまま不可逆に訂正してしまう
    expect(correctSlipType).toHaveBeenCalledWith(7, 'SALE', 2, 'makoto');
    expect(reclassifyAsSale).not.toHaveBeenCalled();
  });

  it('片付けたら一覧も取り直す（帯に残して二度押しさせない）', async () => {
    getUnconfirmedSalesPartnerPurchases.mockResolvedValue({ data: [unconfirmedRow()] } as never);
    await renderPanel();
    expect(getUnconfirmedSalesPartnerPurchases).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'これは売り' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '売りにする' }));
    });

    expect(getUnconfirmedSalesPartnerPurchases).toHaveBeenCalledTimes(2);
  });

  /**
   * Codex 査読 P2（2026-08-22）: 同じ伝票が「印刷済み・日をまたいで未記入」帯にも
   * 居ることがある。pending はマウント時に一度取得したきりなので、こちらも取り直さないと
   * 訂正済みの伝票が古い区分（PURCHASE）のスナップショットのまま下の帯に残り続け、
   * 「直したのに別の帯にはまだ残っている」ように見える。
   */
  it('片付けたら「未記入」帯（pending）も取り直す — 同じ伝票が両方の帯に居るため', async () => {
    getUnconfirmedSalesPartnerPurchases.mockResolvedValue({ data: [unconfirmedRow()] } as never);
    await renderPanel();
    // pending のデータ源は 2026-09-01 から専用端点 getLedgerPending（旧 slipApi.searchPaged）
    expect(getLedgerPending).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'これは売り' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '売りにする' }));
    });

    expect(getLedgerPending).toHaveBeenCalledTimes(2);
  });
});
