import { describe, it, expect, beforeEach } from 'vitest';
import type { CustomerHistorySlip, CustomerHistoryItem } from '../types';
import { snapshotUnit } from './slipItemSummary';

/**
 * このリポジトリの Vitest は既定で node 環境（純関数のため）。
 * `draftStorage.test.ts` と同じく localStorage の最小実装を先に置いてから
 * 動的 import する —— 立てる前に評価されると読み書きが落ちる。
 */
const store = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => { store.clear(); },
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
} as Storage;

const {
  HISTORY_VIEW_EPOCH,
  MAX_EXPANDED,
  MAX_REMEMBERED_CUSTOMERS,
  VIEW_INDEX_KEY,
  VIEW_KEY_PREFIX,
  PANEL_LAYOUT_KEY,
  defaultViewState,
  defaultPanelLayout,
  applyFilters,
  sortSlips,
  rankProducts,
  sortProductRows,
  summarize,
  slipDigest,
  slipDigestParts,
  slipWeight,
  isVoidSlip,
  toggleExpanded,
  loadViewState,
  saveViewState,
  loadPanelLayout,
  savePanelLayout,
  clampToViewport,
  slipPriceChips,
  slipWeightsByUnit,
} = await import('./customerHistoryView');

const TODAY = '2026-09-16';

function item(partial: Partial<CustomerHistoryItem> & { productName: string }): CustomerHistoryItem {
  return { lineNo: 1, amount: 0, ...partial };
}

function slip(partial: Partial<CustomerHistorySlip> & { key: string }): CustomerHistorySlip {
  return {
    source: 'PUBLIC',
    id: 1,
    slipNo: 90001,
    transactionDate: '2026-09-01',
    slipType: 'PURCHASE',
    totalAmount: 0,
    items: [],
    ...partial,
  };
}

/* ══════════ 絞り込み ══════════ */

describe('applyFilters', () => {
  const base = defaultViewState().filters;

  it('作廃は既定で消える。「作廃を表示」を入れると戻る', () => {
    const slips = [
      slip({ key: 'P:1' }),
      slip({ key: 'P:2', id: 2, status: 'VOID' }),
    ];
    expect(applyFilters(slips, base, TODAY).map(s => s.key)).toEqual(['P:1']);
    expect(applyFilters(slips, { ...base, showVoid: true }, TODAY).map(s => s.key))
      .toEqual(['P:1', 'P:2']);
  });

  it('3M は今日から3か月前まで、1Y は1年前まで', () => {
    const slips = [
      slip({ key: 'P:1', transactionDate: '2026-09-10' }),
      slip({ key: 'P:2', id: 2, transactionDate: '2026-07-01' }),
      slip({ key: 'A:3', id: 3, source: 'ARCHIVE', transactionDate: '2025-12-01' }),
      slip({ key: 'A:4', id: 4, source: 'ARCHIVE', transactionDate: '2024-01-05' }),
    ];
    expect(applyFilters(slips, { ...base, period: '3m' }, TODAY).map(s => s.key))
      .toEqual(['P:1', 'P:2']);
    expect(applyFilters(slips, { ...base, period: '1y' }, TODAY).map(s => s.key))
      .toEqual(['P:1', 'P:2', 'A:3']);
    expect(applyFilters(slips, { ...base, period: 'all' }, TODAY)).toHaveLength(4);
  });

  it('月末の日付でも3か月前が壊れない（6/31 を作らない）', () => {
    const slips = [slip({ key: 'P:1', transactionDate: '2026-05-31' })];
    // 2026-08-31 の3か月前は 2026-05-31
    expect(applyFilters(slips, { ...base, period: '3m' }, '2026-08-31')).toHaveLength(1);
    expect(applyFilters(slips, { ...base, period: '3m' }, '2026-09-01')).toHaveLength(0);
  });

  it('custom は from / to をそのまま使う。時刻付きの取引日も日付だけで見る', () => {
    const slips = [
      slip({ key: 'P:1', transactionDate: '2026-03-01T23:30:00' }),
      slip({ key: 'P:2', id: 2, transactionDate: '2026-05-20' }),
    ];
    const f = { ...base, period: 'custom' as const, from: '2026-04-01', to: '2026-06-30' };
    expect(applyFilters(slips, f, TODAY).map(s => s.key)).toEqual(['P:2']);
    expect(applyFilters(slips, { ...f, from: '2026-03-01' }, TODAY)).toHaveLength(2);
  });

  it('品目の多選は「どれか1つでも入っている伝票」を残す', () => {
    const slips = [
      slip({ key: 'P:1', items: [item({ productName: '鉄くず' })] }),
      slip({ key: 'P:2', id: 2, items: [item({ productName: '銅線' })] }),
      slip({ key: 'P:3', id: 3, items: [item({ productName: 'アルミ' })] }),
    ];
    expect(applyFilters(slips, { ...base, products: ['鉄くず', '銅線'] }, TODAY).map(s => s.key))
      .toEqual(['P:1', 'P:2']);
  });

  it('金額の区間は税込合計で見る（負の伝票も落とさない）', () => {
    const slips = [
      slip({ key: 'P:1', totalAmount: -5000 }),
      slip({ key: 'P:2', id: 2, totalAmount: 10000 }),
      slip({ key: 'P:3', id: 3, totalAmount: 50000 }),
    ];
    expect(applyFilters(slips, { ...base, amountMin: 10000 }, TODAY).map(s => s.key))
      .toEqual(['P:2', 'P:3']);
    expect(applyFilters(slips, { ...base, amountMax: 10000 }, TODAY).map(s => s.key))
      .toEqual(['P:1', 'P:2']);
    expect(applyFilters(slips, { ...base, amountMin: -6000, amountMax: 0 }, TODAY).map(s => s.key))
      .toEqual(['P:1']);
  });

  it('キーワードは伝票番号・品名・備考・担当に当たり、大文字小文字を問わない', () => {
    const slips = [
      slip({ key: 'P:1', slipNo: 91234 }),
      slip({ key: 'P:2', id: 2, items: [item({ productName: '銅線' })] }),
      slip({ key: 'P:3', id: 3, remarks: '雨天' }),
      slip({ key: 'P:4', id: 4, operatorName: 'Makoto' }),
    ];
    expect(applyFilters(slips, { ...base, keyword: '1234' }, TODAY).map(s => s.key)).toEqual(['P:1']);
    expect(applyFilters(slips, { ...base, keyword: '銅' }, TODAY).map(s => s.key)).toEqual(['P:2']);
    expect(applyFilters(slips, { ...base, keyword: '雨天' }, TODAY).map(s => s.key)).toEqual(['P:3']);
    expect(applyFilters(slips, { ...base, keyword: 'makoto' }, TODAY).map(s => s.key)).toEqual(['P:4']);
    expect(applyFilters(slips, { ...base, keyword: '  ' }, TODAY)).toHaveLength(4);
  });

  it('元の配列を書き換えない', () => {
    const slips = [slip({ key: 'P:1', status: 'VOID' }), slip({ key: 'P:2', id: 2 })];
    applyFilters(slips, base, TODAY);
    expect(slips).toHaveLength(2);
  });
});

/* ══════════ 並び替え ══════════ */

describe('sortSlips', () => {
  const slips = [
    slip({ key: 'P:1', slipNo: 3, transactionDate: '2026-05-01', totalAmount: 300, totalNetWeight: 10, items: [item({ productName: '銅線' })] }),
    slip({ key: 'P:2', id: 2, slipNo: 1, transactionDate: '2026-09-01', totalAmount: 100, items: [item({ productName: 'アルミ', netWeight: 5 }), item({ productName: '鉄くず', netWeight: 2, lineNo: 2 })] }),
    slip({ key: 'P:3', id: 3, slipNo: 2, transactionDate: '2026-07-01', totalAmount: 900, totalNetWeight: 1, items: [item({ productName: '鉄くず' })] }),
  ];

  it('日付の降順・昇順', () => {
    expect(sortSlips(slips, { key: 'date', dir: 'desc' }).map(s => s.key)).toEqual(['P:2', 'P:3', 'P:1']);
    expect(sortSlips(slips, { key: 'date', dir: 'asc' }).map(s => s.key)).toEqual(['P:1', 'P:3', 'P:2']);
  });

  it('金額', () => {
    expect(sortSlips(slips, { key: 'amount', dir: 'desc' }).map(s => s.key)).toEqual(['P:3', 'P:1', 'P:2']);
  });

  it('重量は totalNetWeight、無ければ明細の正味の和', () => {
    expect(slipWeight(slips[1])).toBe(7);
    expect(sortSlips(slips, { key: 'weight', dir: 'desc' }).map(s => s.key)).toEqual(['P:1', 'P:2', 'P:3']);
  });

  // 並び順は **符号位置の単純比較**（localeCompare を使わない）。
  // Node の ICU の有無で並びが変わると「同じコードなのに環境で結果が違う」になる。
  it('品目は先頭品名', () => {
    expect(sortSlips(slips, { key: 'product', dir: 'asc' }).map(s => s.key)).toEqual(['P:2', 'P:3', 'P:1']);
  });

  it('元の配列を並べ替えない', () => {
    const before = slips.map(s => s.key);
    sortSlips(slips, { key: 'amount', dir: 'asc' });
    expect(slips.map(s => s.key)).toEqual(before);
  });
});

/* ══════════ 品目別ランキング ══════════ */

describe('rankProducts', () => {
  const slips = [
    slip({
      key: 'P:1', transactionDate: '2026-09-01',
      items: [
        item({ productName: '鉄くず', netWeight: 100, unit: 'kg', unitPrice: 30, amount: 3000 }),
        item({ productName: 'タイヤ', netWeight: 4, unit: '本', unitPrice: 50, amount: 200, lineNo: 2 }),
      ],
    }),
    slip({
      key: 'P:2', id: 2, transactionDate: '2026-08-01',
      items: [
        item({ productName: '鉄くず', netWeight: 50, unit: 'kg', unitPrice: 28, amount: 1400 }),
        item({ productName: '鉄くず', netWeight: 50, unit: 'kg', unitPrice: 28, amount: 1400, lineNo: 2 }),
      ],
    }),
    slip({
      key: 'P:3', id: 3, transactionDate: '2026-09-10', status: 'VOID',
      items: [item({ productName: '鉄くず', netWeight: 999, unit: 'kg', unitPrice: 99, amount: 99999 })],
    }),
  ];

  it('作廃は1行も数えない', () => {
    const iron = rankProducts(slips).find(r => r.productName === '鉄くず')!;
    expect(iron.slipCount).toBe(2);
    expect(iron.lineCount).toBe(3);
    expect(iron.totalAmount).toBe(5800);
    expect(iron.weights).toEqual([{ unit: 'kg', weight: 200 }]);
  });

  it('平均単価は総額÷総重量。単位が混ざる品目は出さない', () => {
    const iron = rankProducts(slips).find(r => r.productName === '鉄くず')!;
    expect(iron.avgUnitPrice).toBe(29);
    expect(iron.unitMixed).toBe(false);

    const mixed = rankProducts([
      slip({ key: 'P:9', items: [
        item({ productName: '混在', netWeight: 10, unit: 'kg', amount: 100 }),
        item({ productName: '混在', netWeight: 2, unit: '本', amount: 100, lineNo: 2 }),
      ] }),
    ])[0];
    expect(mixed.unitMixed).toBe(true);
    expect(mixed.avgUnitPrice).toBeNull();
    expect(mixed.weights).toEqual([{ unit: 'kg', weight: 10 }, { unit: '本', weight: 2 }]);
  });

  it('最終単価と最近日は「いちばん新しい成立伝票」から取る', () => {
    const iron = rankProducts(slips).find(r => r.productName === '鉄くず')!;
    expect(iron.lastDate).toBe('2026-09-01');
    expect(iron.lastUnitPrice).toBe(30);
  });

  // 🔴 旧口径（単位が無ければ「単位なし」のまま出す）は 2026-09-18 に大王が差し替えた。
  // 画面に ¥950 と ¥770/kg が混在し、重量も「19・38.5kg」と割れて読めなかったため。
  it('単位が記録されていない明細は kg として扱う（裁定 2026-09-18）', () => {
    const rows = rankProducts([
      slip({ key: 'P:1', items: [item({ productName: '不明', netWeight: 3, amount: 30 })] }),
    ]);
    expect(rows[0].weights).toEqual([{ unit: 'kg', weight: 3 }]);
  });

  // 「揃える」は「全部 kg にする」ではない。本と kg を足した数字は意味を持たない
  it('単位が無くてもタイヤは本のまま、kg とは別に数える', () => {
    const rows = rankProducts([
      slip({
        key: 'P:2',
        items: [item({ productName: 'タイヤ小（14-15インチ）', netWeight: 4, amount: 5200 })],
      }),
    ]);
    expect(rows[0].weights).toEqual([{ unit: '本', weight: 4 }]);
  });

  it('既定は金額の多い順', () => {
    expect(rankProducts(slips).map(r => r.productName)).toEqual(['鉄くず', 'タイヤ']);
  });

  it('列の並び替えができる', () => {
    const rows = rankProducts(slips);
    expect(sortProductRows(rows, { key: 'slipCount', dir: 'asc' })[0].productName).toBe('タイヤ');
    expect(sortProductRows(rows, { key: 'slipCount', dir: 'desc' })[0].productName).toBe('鉄くず');
    expect(sortProductRows(rows, { key: 'product', dir: 'asc' }).map(r => r.productName))
      .toEqual(['タイヤ', '鉄くず']);
  });
});

/* ══════════ 摘要 ══════════ */

describe('summarize', () => {
  it('成立数・移行前・金額・初回と最終', () => {
    const s = summarize([
      slip({ key: 'A:1', source: 'ARCHIVE', transactionDate: '2024-04-01', totalAmount: 1000 }),
      slip({ key: 'P:2', id: 2, transactionDate: '2026-09-01', totalAmount: 2000 }),
      slip({ key: 'P:3', id: 3, transactionDate: '2026-09-05', totalAmount: 900000, status: 'VOID' }),
    ]);
    expect(s.settledCount).toBe(2);
    expect(s.voidCount).toBe(1);
    expect(s.archivedCount).toBe(1);
    expect(s.totalAmount).toBe(3000);
    expect(s.firstDate).toBe('2024-04-01');
    expect(s.lastDate).toBe('2026-09-01');
  });

  it('いつもの品目は「成立伝票の半分より多く出た」ものだけ', () => {
    const many = summarize([
      slip({ key: 'P:1', items: [item({ productName: '鉄くず' })] }),
      slip({ key: 'P:2', id: 2, items: [item({ productName: '鉄くず' })] }),
      slip({ key: 'P:3', id: 3, items: [item({ productName: '銅線' })] }),
    ]);
    expect(many.usualProduct).toBe('鉄くず');

    // ちょうど半分は「いつも」ではない
    const half = summarize([
      slip({ key: 'P:1', items: [item({ productName: '鉄くず' })] }),
      slip({ key: 'P:2', id: 2, items: [item({ productName: '銅線' })] }),
    ]);
    expect(half.usualProduct).toBeNull();
  });

  it('作廃だけの客・空の客でも落ちない', () => {
    expect(summarize([]).usualProduct).toBeNull();
    expect(summarize([]).settledCount).toBe(0);
    expect(summarize([slip({ key: 'P:1', status: 'VOID' })]).usualProduct).toBeNull();
  });
});

/* ══════════ 摘要文字列 ══════════ */

describe('slipDigest', () => {
  it('先頭2品名と「他N」', () => {
    const s = slip({ key: 'P:1', items: [
      item({ productName: '鉄くず' }),
      item({ productName: '銅線', lineNo: 2 }),
      item({ productName: 'アルミ', lineNo: 3 }),
      item({ productName: '真鍮', lineNo: 4 }),
    ] });
    expect(slipDigestParts(s)).toEqual({ names: ['鉄くず', '銅線'], more: 2 });
    expect(slipDigest(s)).toBe('鉄くず・銅線 他2');
  });

  it('2件以下なら「他」は出ない。空行は数えない', () => {
    const s = slip({ key: 'P:1', items: [item({ productName: '鉄くず' }), item({ productName: '', lineNo: 2 })] });
    expect(slipDigestParts(s)).toEqual({ names: ['鉄くず'], more: 0 });
    expect(slipDigest(s)).toBe('鉄くず');
    expect(slipDigest(slip({ key: 'P:2' }))).toBe('');
  });
});

/* ══════════ 展開の上限 ══════════ */

describe('toggleExpanded', () => {
  it('同じ鍵を押すと閉じる', () => {
    expect(toggleExpanded(['A:1'], 'A:1')).toEqual([]);
    expect(toggleExpanded([], 'A:1')).toEqual(['A:1']);
  });

  it('上限を超えたら古いものから落とす', () => {
    const many = Array.from({ length: MAX_EXPANDED }, (_, i) => `P:${i}`);
    const next = toggleExpanded(many, 'P:new');
    expect(next).toHaveLength(MAX_EXPANDED);
    expect(next).toContain('P:new');
    expect(next).not.toContain('P:0');
  });
});

/* ══════════ 記憶 ══════════ */

describe('視図状態の記憶', () => {
  beforeEach(() => localStorage.clear());

  it('保存したものを読み戻せる', () => {
    const state = defaultViewState();
    state.view = 'products';
    state.sort = { key: 'amount', dir: 'asc' };
    state.filters.period = '3m';
    state.filters.products = ['鉄くず'];
    state.filters.keyword = '銅';
    state.filters.showVoid = true;
    state.expanded = ['A:12'];
    saveViewState(7, state);
    expect(loadViewState(7)).toEqual(state);
  });

  it('顧客ごとに別の鍵。他の客の記憶に混ざらない', () => {
    const a = defaultViewState(); a.view = 'products';
    saveViewState(1, a);
    expect(loadViewState(2)).toEqual(defaultViewState());
    expect(localStorage.getItem(`${VIEW_KEY_PREFIX}1`)).not.toBeNull();
  });

  it('世代が違う記憶は捨てる', () => {
    // ⚠️ 固定データを既定と同じにしてはいけない —— 世代の判定を外しても
    // 「既定と同じ」が返るので、この断言が反証不能になる（実際に一度そう書いていた）。
    const stored = defaultViewState();
    stored.view = 'products';
    stored.sort = { key: 'weight', dir: 'asc' };
    stored.filters.keyword = '前の世代の記憶';
    saveViewState(7, stored);
    const raw = JSON.parse(localStorage.getItem(`${VIEW_KEY_PREFIX}7`)!);
    expect(raw.epoch).toBe(HISTORY_VIEW_EPOCH);
    expect(loadViewState(7)).toEqual(stored); // 同じ世代なら生き残ることを先に見る

    localStorage.setItem(`${VIEW_KEY_PREFIX}7`, JSON.stringify({ ...raw, epoch: HISTORY_VIEW_EPOCH + 1 }));
    expect(loadViewState(7)).toEqual(defaultViewState());
  });

  it('壊れた JSON・型違いの欄は既定へ倒す（画面は出る）', () => {
    localStorage.setItem(`${VIEW_KEY_PREFIX}7`, '{{{');
    expect(loadViewState(7)).toEqual(defaultViewState());

    localStorage.setItem(`${VIEW_KEY_PREFIX}8`, JSON.stringify({
      epoch: HISTORY_VIEW_EPOCH,
      view: 'nonsense',
      sort: { key: 'nonsense', dir: 'sideways' },
      filters: { period: 'yesterday', products: [1, '鉄くず'], amountMin: 'abc', keyword: 42, showVoid: 'yes', from: 'not-a-date' },
      expanded: ['A:1', 5, null],
    }));
    const back = loadViewState(8);
    expect(back.view).toBe('slips');
    expect(back.sort).toEqual({ key: 'date', dir: 'desc' });
    expect(back.filters.period).toBe(defaultViewState().filters.period);
    expect(back.filters.products).toEqual(['鉄くず']);
    expect(back.filters.amountMin).toBeUndefined();
    expect(back.filters.from).toBeUndefined();
    expect(back.filters.keyword).toBe('');
    expect(back.filters.showVoid).toBe(false);
    expect(back.expanded).toEqual(['A:1']);
  });

  it('展開の記憶は上限で切る', () => {
    const state = defaultViewState();
    state.expanded = Array.from({ length: MAX_EXPANDED + 10 }, (_, i) => `P:${i}`);
    saveViewState(7, state);
    expect(loadViewState(7).expanded).toHaveLength(MAX_EXPANDED);
  });

  it('記憶する顧客は LRU で上限まで。溢れた客の鍵は消す', () => {
    for (let i = 1; i <= MAX_REMEMBERED_CUSTOMERS; i++) saveViewState(i, defaultViewState());
    expect(JSON.parse(localStorage.getItem(VIEW_INDEX_KEY)!)).toHaveLength(MAX_REMEMBERED_CUSTOMERS);

    saveViewState(1, defaultViewState()); // 1 番を最近に押し上げる
    saveViewState(999, defaultViewState());

    const index = JSON.parse(localStorage.getItem(VIEW_INDEX_KEY)!) as number[];
    expect(index).toHaveLength(MAX_REMEMBERED_CUSTOMERS);
    expect(index[0]).toBe(999);
    expect(index).toContain(1);
    expect(index).not.toContain(2);
    expect(localStorage.getItem(`${VIEW_KEY_PREFIX}2`)).toBeNull();
    expect(localStorage.getItem(`${VIEW_KEY_PREFIX}1`)).not.toBeNull();
  });

  it('壊れた索引でも保存が止まらない', () => {
    localStorage.setItem(VIEW_INDEX_KEY, 'not json');
    saveViewState(7, defaultViewState());
    expect(loadViewState(7)).toEqual(defaultViewState());
    expect(JSON.parse(localStorage.getItem(VIEW_INDEX_KEY)!)).toEqual([7]);
  });
});

describe('面板の位置と大きさの記憶', () => {
  beforeEach(() => localStorage.clear());

  it('保存して読み戻す', () => {
    savePanelLayout({ x: 10, y: 20, w: 600, h: 500 });
    expect(loadPanelLayout()).toEqual({ x: 10, y: 20, w: 600, h: 500 });
    expect(localStorage.getItem(PANEL_LAYOUT_KEY)).not.toBeNull();
  });

  it('壊れた記憶は null（既定の置き場所へ戻す）', () => {
    localStorage.setItem(PANEL_LAYOUT_KEY, '{{{');
    expect(loadPanelLayout()).toBeNull();
    localStorage.setItem(PANEL_LAYOUT_KEY, JSON.stringify({ x: 'a', y: 0, w: 600, h: 500 }));
    expect(loadPanelLayout()).toBeNull();
    localStorage.setItem(PANEL_LAYOUT_KEY, JSON.stringify({ x: 0, y: 0, w: 0, h: 500 }));
    expect(loadPanelLayout()).toBeNull();
  });
});

describe('clampToViewport', () => {
  it('画面の中に押し戻す', () => {
    expect(clampToViewport({ x: 5000, y: 5000, w: 560, h: 640 }, 1280, 800))
      .toEqual({ x: 1280 - 560 - 8, y: 800 - 640 - 8, w: 560, h: 640 });
    expect(clampToViewport({ x: -300, y: -300, w: 560, h: 640 }, 1280, 800))
      .toEqual({ x: 8, y: 8, w: 560, h: 640 });
  });

  it('画面より大きい面板は縮む', () => {
    const out = clampToViewport({ x: 0, y: 0, w: 1000, h: 1000 }, 400, 500);
    expect(out.w).toBe(400 - 16);
    expect(out.h).toBe(500 - 16);
    expect(out.x).toBe(8);
    expect(out.y).toBe(8);
  });

  it('既定は右下', () => {
    const d = defaultPanelLayout(1280, 800);
    expect(d.w).toBe(560);
    expect(d.h).toBe(640);
    expect(d.x).toBe(1280 - 560 - 8);
    expect(d.y).toBe(800 - 640 - 8);
  });
});

describe('作廃の判定', () => {
  it('status が VOID のときだけ', () => {
    expect(isVoidSlip(slip({ key: 'P:1', status: 'VOID' }))).toBe(true);
    expect(isVoidSlip(slip({ key: 'P:2' }))).toBe(false);
    expect(isVoidSlip(slip({ key: 'P:3', status: 'SAVED' }))).toBe(false);
  });
});

/* ══════════ 一覧 2 行目の「品目 ＋ 単価」（大王裁定 2026-09-18・改法 2） ══════════ */

describe('slipPriceChips', () => {
  it('品目ごとに単価の札を、伝票に書かれた順のまま出す', () => {
    const s = slip({
      key: 'P:1',
      items: [
        item({ lineNo: 1, productName: '雑線（銅率：50%）', netWeight: 11.5, unitPrice: 930, amount: 10695, unit: 'kg' }),
        item({ lineNo: 2, productName: 'ピカ銅', netWeight: 21, unitPrice: 2100, amount: 44100, unit: 'kg' }),
      ],
    });
    expect(slipPriceChips(s)).toEqual([
      { kind: 'unitPrice', lineNo: 1, productName: '雑線（銅率：50%）', unitPrice: 930, unit: 'kg' },
      { kind: 'unitPrice', lineNo: 2, productName: 'ピカ銅', unitPrice: 2100, unit: 'kg' },
    ]);
  });

  // ¥0 の単価として出すと「単価 0 で買った」に見える。控除行は別の種別にする
  it('調整行（運賃・ダスト費の控除）は単価の札にしない', () => {
    const s = slip({
      key: 'P:2',
      items: [
        item({ lineNo: 1, productName: '鉄くず', netWeight: 100, unitPrice: 38, amount: 3800, unit: 'kg' }),
        item({ lineNo: 2, productName: '運賃', netWeight: 0, unitPrice: 0, amount: -1000 }),
      ],
    });
    expect(slipPriceChips(s)).toEqual([
      { kind: 'unitPrice', lineNo: 1, productName: '鉄くず', unitPrice: 38, unit: 'kg' },
      { kind: 'adjustment', lineNo: 2, productName: '運賃', amount: -1000 },
    ]);
  });

  it('単価を持たない行は札にしない（明細では見える）', () => {
    const s = slip({
      key: 'P:3',
      items: [item({ lineNo: 1, productName: '旧表記の品目', netWeight: 5, amount: 0 })],
    });
    expect(slipPriceChips(s)).toEqual([]);
  });

  it('品名が空の行は出さない', () => {
    const s = slip({
      key: 'P:4',
      items: [
        item({ lineNo: 1, productName: '   ', netWeight: 1, unitPrice: 100, amount: 100 }),
        item({ lineNo: 2, productName: '銅A', netWeight: 1, unitPrice: 2050, amount: 2050, unit: 'kg' }),
      ],
    });
    expect(slipPriceChips(s).map(c => c.productName)).toEqual(['銅A']);
  });

  // 同じ品目が 2 行に分かれて単価が違うことは実際に起きる。まとめると片方が消える
  it('同じ品名でも行ごとに出す（まとめない）', () => {
    const s = slip({
      key: 'P:5',
      items: [
        item({ lineNo: 1, productName: '雑線（銅率：70%）', netWeight: 8.5, unitPrice: 1220, amount: 10370, unit: 'kg' }),
        item({ lineNo: 2, productName: '雑線（銅率：70%）', netWeight: 3, unitPrice: 1180, amount: 3540, unit: 'kg' }),
      ],
    });
    expect(slipPriceChips(s).map(c => (c.kind === 'unitPrice' ? c.unitPrice : 0))).toEqual([1220, 1180]);
  });

  it('負の単価（値引き行）はそのまま単価として出す', () => {
    const s = slip({
      key: 'P:6',
      items: [item({ lineNo: 1, productName: 'ダスト費', netWeight: 10, unitPrice: -50, amount: -500, unit: 'kg' })],
    });
    expect(slipPriceChips(s)).toEqual([
      { kind: 'unitPrice', lineNo: 1, productName: 'ダスト費', unitPrice: -50, unit: 'kg' },
    ]);
  });

  it('明細が無い伝票は空', () => {
    expect(slipPriceChips(slip({ key: 'P:7' }))).toEqual([]);
  });
});

/* ══════════ 見せる単位（大王裁定 2026-09-18「旧数据一律当kg」＋タイヤ例外） ══════════ */

describe('snapshotUnit（単位の見せ方・一本化後）', () => {
  it('控えが在るならそれを使う', () => {
    expect(snapshotUnit({ unit: 'kg', productName: '鉄くず' })).toBe('kg');
    expect(snapshotUnit({ unit: '本', productName: 'タイヤ小（15インチ以下）' })).toBe('本');
  });

  // V40 以前の 9,751 行。単位が無いだけで、中身は kg
  it('控えが無ければ kg として見せる', () => {
    expect(snapshotUnit({ productName: '鉄くず' })).toBe('kg');
    expect(snapshotUnit({ unit: '', productName: 'F線（VA線）' })).toBe('kg');
    expect(snapshotUnit({ unit: '   ', productName: '銅A' })).toBe('kg');
  });

  // 本番実測: 本の 232 行は全部タイヤ・NULL のタイヤ 43 行は同じ品名が本側にも居る＝付け忘れ。
  // ここで kg と言うと ¥1,300/kg と出るが、実際は 1 本 1,300 円で桁が違う
  it('控えが無くてもタイヤは本として見せる', () => {
    expect(snapshotUnit({ productName: 'タイヤ小（14-15インチ）' })).toBe('本');
    expect(snapshotUnit({ productName: 'タイヤ大（16-17インチ）' })).toBe('本');
    expect(snapshotUnit({ productName: 'タイヤ15' })).toBe('本');
  });

  it('品名が無い行でも落ちない', () => {
    expect(snapshotUnit({})).toBe('kg');
  });
});

describe('単位を揃えた後の重量合計', () => {
  // 以前は「19・38.5kg」のように割れて読めなかった
  it('単位なしと kg は 1 つに足す', () => {
    const s = slip({
      key: 'P:10',
      items: [
        item({ lineNo: 1, productName: '一本線', netWeight: 19, amount: 18050 }),
        item({ lineNo: 2, productName: '雑線（銅率：70%）', netWeight: 38.5, unit: 'kg', amount: 29645 }),
      ],
    });
    expect(slipWeightsByUnit(s)).toEqual([{ unit: 'kg', weight: 57.5 }]);
  });

  // 足したら意味を持たない数字になる
  it('タイヤ（本）は kg と混ぜない', () => {
    const s = slip({
      key: 'P:11',
      items: [
        item({ lineNo: 1, productName: '鉄くず', netWeight: 100, unit: 'kg', amount: 3800 }),
        item({ lineNo: 2, productName: 'タイヤ小（14-15インチ）', netWeight: 8, amount: 10400 }),
      ],
    });
    expect(slipWeightsByUnit(s)).toEqual([
      { unit: 'kg', weight: 100 },
      { unit: '本', weight: 8 },
    ]);
  });
});

describe('単価の札の単位', () => {
  it('控えが無い行にも kg が付く', () => {
    const s = slip({
      key: 'P:12',
      items: [item({ lineNo: 1, productName: '一本線', netWeight: 19, unitPrice: 950, amount: 18050 })],
    });
    expect(slipPriceChips(s)).toEqual([
      { kind: 'unitPrice', lineNo: 1, productName: '一本線', unitPrice: 950, unit: 'kg' },
    ]);
  });

  it('タイヤは本が付く', () => {
    const s = slip({
      key: 'P:13',
      items: [item({ lineNo: 1, productName: 'タイヤ小（14-15インチ）', netWeight: 8, unitPrice: 1300, amount: 10400 })],
    });
    expect(slipPriceChips(s)).toEqual([
      { kind: 'unitPrice', lineNo: 1, productName: 'タイヤ小（14-15インチ）', unitPrice: 1300, unit: '本' },
    ]);
  });
});
