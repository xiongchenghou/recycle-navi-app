import { describe, expect, it, vi } from 'vitest';
import type { FieldCatalogItem, FieldUsualProductsResult } from './fieldPort';
import {
  FIELD_CATEGORY_PALETTE, UNCATEGORIZED, catGrid, categoryOfItem, fmt, listColumns, majorGroups, pickerRowNo, readMasterCategories, sortForList, stableUsualTiles, usualGridView, usualKey, usualNameFontPx, usualView, vehicleCounts,
  USUAL_GRID, USUAL_VEHICLE_MAX, type FieldUsualTile,
} from './fieldUsualPicker';

const item = (id: string, name: string, category: string | null): FieldCatalogItem =>
  ({ id, name, category, unit: 'kg', defaultDustRate: '0', defaultDeduction: null });
const ids = (xs: readonly { id: string }[]) => xs.map((x) => x.id);
const ok = (vehicle: [string, number][], shop: [string, number][]): FieldUsualProductsResult =>
  ({ ok: true, number: '887', vehicle: vehicle.map(([productId, count]) => ({ productId, count })), shop: shop.map(([productId, count]) => ({ productId, count })) });

const unitItem = (id: string, name: string, category: string | null, unit: string): FieldCatalogItem => ({ ...item(id, name, category), unit });
const mc = (name: string, color = '') => ({ name, color });

describe('大分類は PC の商品管理のまま（大王 11-01・裁定 162 の「12 分類を書き込み」を覆す）', () => {
  // 2026-11-05 本番只読：有効な分類（display_order 順）と有効な商品の数。★お気に入り・未分類は主档に無い分類名
  const PROD_MASTER = [
    mc('鉄類', '#475569'), mc('雑品類', '#b45309'), mc('銅類', '#c2410c'), mc('線類', '#a16207'), mc('真鍮・砲金', '#047857'), mc('アルミ', '#0369a1'),
    mc('ステンレス', '#4338ca'), mc('モーター', '#6d28d9'), mc('バッテリー', '#b91c1c'), mc('パイプ管類', '#be185d'), mc('タイヤ', '#52525b'), mc('雑貨類', '#dc2626'),
  ];
  const n = (pre: string, k: number, category: string, unit = 'kg') => Array.from({ length: k }, (_, i) => unitItem(`${pre}${i + 1}`, `${category}${i + 1}`, category, unit));
  const PROD_CATALOG = [
    ...n('i', 6, '鉄類'), ...n('m', 7, '雑品類'), ...n('c', 6, '銅類'), ...n('w', 8, '線類'), ...n('b', 5, '真鍮・砲金'), ...n('a', 6, 'アルミ'),
    ...n('s', 3, 'ステンレス'), ...n('o', 3, 'モーター'), ...n('v', 2, 'バッテリー'), ...n('z', 7, '雑貨類'), ...n('u', 1, '未分類'), ...n('f', 1, '★お気に入り'), ...n('t', 4, 'タイヤ', '本'),
  ];
  it('🔴 本番の分類名: PC の並び・品数のとおり 11 枡・色も PC のまま・雑品類へ他の分類の品目が 1 つも入らない', () => {
    const g = majorGroups(PROD_CATALOG, PROD_MASTER);
    expect(g.map((x) => `${x.key}:${x.items.length}`)).toEqual(['鉄類:6', '雑品類:7', '銅類:6', '線類:8', '真鍮・砲金:5', 'アルミ:6', 'ステンレス:3', 'モーター:3', 'バッテリー:2', '雑貨類:7', '未分類:2']);
    expect(g.find((x) => x.key === '雑品類')!.items.every((p) => p.category === '雑品類')).toBe(true);
    expect(g.find((x) => x.key === '鉄類')!.color).toBe('#475569');
  });
  it('🔴 品の無い枡は出さない（パイプ管類は 0 品・タイヤは 本 だけ＝外場に出ない）', () => {
    const g = majorGroups(PROD_CATALOG, PROD_MASTER);
    expect(g.every((x) => x.items.length > 0)).toBe(true);
    expect(g.some((x) => x.key === 'タイヤ' || x.key === 'パイプ管類')).toBe(false);
  });
  it('🔴 「★お気に入り」は主档に無いので 1 枡にしない・未分類へ入る', () => {
    const g = majorGroups(PROD_CATALOG, PROD_MASTER);
    expect(g.some((x) => x.key === '★お気に入り')).toBe(false);
    expect(ids(g.find((x) => x.key === '未分類')!.items).sort()).toEqual(['f1', 'u1']);
  });
  it('PC の分類に当たらない品目（分類なし・知らない分類）は「未分類」へ（在ればそこの末尾・無ければ最後に 1 枡）・ゴミは出さない', () => {
    const cat = [item('1', '鉄A', '鉄類'), item('2', '謎', null), item('3', '新種', '停止した分類'), item('4', '空白', '  '), item('5', 'ゴミ', '鉄類'), item('6', '鉄B', ' 鉄類 '), item('7', '未A', '未分類')];
    const withU = majorGroups(cat, [mc('未分類'), mc('鉄類')]);
    expect(withU.map((x) => [x.key, ids(x.items)])).toEqual([['未分類', ['7', '2', '3', '4']], ['鉄類', ['1', '6']]]);
    const noU = majorGroups(cat.filter((p) => p.id !== '7'), [mc('鉄類')]);
    expect(noU.map((x) => [x.key, ids(x.items)])).toEqual([['鉄類', ['1', '6']], [UNCATEGORIZED, ['2', '3', '4']]]);
    expect(noU.flatMap((x) => ids(x.items)).sort()).toEqual(['1', '2', '3', '4', '6']);
  });
  it('PC の分類名の前後の空白は落として品目の分類に当てる（変異 P2）', () => {
    const g = majorGroups([item('1', 'a', '銅類')], [mc(' 銅類 ')]);
    expect(g.map((x) => [x.key, ids(x.items)])).toEqual([['銅類', ['1']]]);
  });
  it('色は PC の色（#rrggbb）・無ければ色板を並び順に回す', () => {
    const g = majorGroups([item('1', 'a', 'A'), item('2', 'b', 'B'), item('3', 'c', 'C')], [mc('A', '#123abc'), mc('B'), mc('C', 'red')]);
    expect(g.map((x) => x.color)).toEqual(['#123abc', FIELD_CATEGORY_PALETTE[1], FIELD_CATEGORY_PALETTE[2]]);
  });
  it('PC の分類が読めない（null）ときは品目の分類名を出てきた順に（営業を止めない）', () => {
    const g = majorGroups([item('1', 'a', '銅類'), item('2', 'b', '鉄類'), item('3', 'c', '銅類'), item('4', 'd', null)], null);
    expect(g.map((x) => [x.key, ids(x.items)])).toEqual([['銅類', ['1', '3']], ['鉄類', ['2']], [UNCATEGORIZED, ['4']]]);
  });
  it('枡の並べ方: 12 までは 4×3・13〜15 は 5×3・16 から 6 列で段を足す', () => {
    expect([0, 5, 12, 13, 15, 16, 18, 19, 25].map((k) => { const x = catGrid(k); return `${x.cols}x${x.rows}`; }))
      .toEqual(['4x3', '4x3', '4x3', '5x3', '5x3', '6x3', '6x3', '6x4', '6x5']);
  });
});

describe('PC の分類を読む（readMasterCategories）', () => {
  it('読めたら並びのまま・口が無い／失敗／取り消し／投げたは null', async () => {
    expect(await readMasterCategories({ productCategories: async () => ({ ok: true, categories: [mc('B'), mc('A')] }) })).toEqual([mc('B'), mc('A')]);
    expect(await readMasterCategories({})).toBeNull();
    expect(await readMasterCategories({ productCategories: async () => ({ ok: false, status: 404 }) })).toBeNull();
    expect(await readMasterCategories({ productCategories: async () => ({ aborted: true }) })).toBeNull();
    expect(await readMasterCategories({ productCategories: async () => { throw new Error('x'); } })).toBeNull();
  });
  it('答えが来なければ上限で取り消して null（品目の分類名で並べる）', async () => {
    vi.useFakeTimers();
    try {
      let seen: AbortSignal | undefined;
      const p = readMasterCategories({ productCategories: ({ signal }) => new Promise((res) => { seen = signal; signal.addEventListener('abort', () => res({ aborted: true })); }) }, 4000);
      await vi.advanceTimersByTimeAsync(3999);
      expect(seen!.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await p).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('上段「この車のいつもの」6 釦', () => {
  const cat = ['1', '2', '3', '4', '5', '6', '7', '8'].map((i) => item(i, `品${i}`, '銅類')).concat(item('9', 'ゴミ', '雑品類'));
  it('読む前は loading・読めない／取り消しは failed', () => {
    expect(usualView(null, cat)).toEqual({ kind: 'loading' });
    expect(usualView({ ok: false, status: 500 }, cat)).toEqual({ kind: 'failed' });
    expect(usualView({ aborted: true }, cat)).toEqual({ kind: 'failed' });
  });
  it('この車の品目が先（後端の順・回数）→ 足りなければ全店で補う（重なる物は飛ばす・順位は全店の並びの何番目）', () => {
    const v = usualView(ok([['3', 5], ['1', 2]], [['1', 90], ['4', 80], ['3', 70], ['5', 60], ['6', 50], ['7', 40]]), cat);
    expect(v.kind).toBe('vehicle');
    if (v.kind !== 'vehicle') return;
    expect(v.tiles.map((t) => (t.source === 'vehicle' ? `${t.item.id}:v${t.count}` : `${t.item.id}:#${t.rank}`)))
      .toEqual(['3:v5', '1:v2', '4:#2', '5:#4', '6:#5', '7:#6']);
  });
  it('最大 6・catalog に無い id とゴミは出さない', () => {
    const v = usualView(ok([['99', 5], ['9', 4], ['1', 3]], [['2', 9], ['3', 8], ['4', 7], ['5', 6], ['6', 5], ['7', 4]]), cat);
    if (v.kind !== 'vehicle') throw new Error(v.kind);
    expect(v.tiles.map((t) => t.item.id)).toEqual(['1', '2', '3', '4', '5', '6']);
  });
  it('この車の品目が 1 つも無い（車番なし・履歴なし・全部 catalog 外）なら灰の「よく出る品目」', () => {
    expect(usualView(ok([], [['2', 9]]), cat).kind).toBe('shop');
    expect(usualView(ok([['99', 3]], [['2', 9]]), cat).kind).toBe('shop');
    const v = usualView(ok([], []), cat);
    expect(v).toEqual({ kind: 'shop', tiles: [] });
  });
  it('一覧の 🚚 回数はこの車の品目だけ', () => {
    const m = vehicleCounts(usualView(ok([['3', 5]], [['4', 80]]), cat));
    expect([...m]).toEqual([['3', 5]]);
    expect(vehicleCounts({ kind: 'loading' }).size).toBe(0);
  });
});

describe('一覧', () => {
  it('この車の品目が先（回数の多い順）→ 残りは主档の順', () => {
    const items = ['a', 'b', 'c', 'd', 'e'].map((i) => item(i, i, '銅類'));
    expect(ids(sortForList(items, new Map([['d', 2], ['b', 5], ['e', 2]])))).toEqual(['b', 'd', 'e', 'a', 'c']);
    expect(ids(sortForList(items, new Map()))).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
  it('列数: 4 品まで 2・9 品まで 3・12 品まで 4・それより多ければ 5', () => {
    expect([0, 1, 4, 5, 9, 10, 12, 13, 40].map(listColumns)).toEqual([2, 2, 2, 3, 3, 4, 4, 5, 5]);
  });
  it('いまの品目の大分類（青枠）・無ければ null', () => {
    const g = majorGroups([item('1', '鉄A', '鉄類'), item('2', '謎', null)], [mc('鉄類')]);
    expect(categoryOfItem(g, '1')).toBe('鉄類');
    expect(categoryOfItem(g, '2')).toBe(UNCATEGORIZED);
    expect(categoryOfItem(g, null)).toBeNull();
    expect(categoryOfItem(g, 'x')).toBeNull();
  });
});

describe('頭と小物', () => {
  it('N 行目: 並びの何番目・無ければ末尾の次', () => {
    expect(pickerRowNo(['a', 'b', 'c'], 'b')).toBe(2);
    expect(pickerRowNo(['a', 'b', 'c'], null)).toBe(4);
    expect(pickerRowNo([], 'x')).toBe(1);
  });
  it('聞く車番: 1〜4 桁で全部 0 でない物だけ（前ゼロは残す）', () => {
    expect(['887', '0887', '0', '0000', '', '12345', 'abc'].map(usualKey)).toEqual(['887', '0887', '', '', '', '', '']);
  });
  it('文言の差し込み・知らない鍵は残す', () => {
    expect(fmt('{n} 行目　いま {x}', { n: 3, x: '新断' })).toBe('3 行目　いま 新断');
    expect(fmt('{n} {y}', { n: 1 })).toBe('1 {y}');
  });
  it('上段の品名の字: 短い名前は 30px・長いほど小さく', () => {
    expect(['新断', 'ヘビー', 'アルミサッシ', '雑線（被覆線）', 'Mixed copper (top)'].map(usualNameFontPx)).toEqual([30, 30, 26, 22, 18]);
  });
});

describe('手套版の 12 格（大王 11-10 Q1「本車優先」・D 草稿 KhBhxsTwDTxJV5ApcJZmxm）', () => {
  const cat = Array.from({ length: 30 }, (_, i) => item(String(i + 1), `品${i + 1}`, '鉄類'));
  const seq = (from: number, n: number): [string, number][] => Array.from({ length: n }, (_, i) => [String(from + i), 100 - i]);
  it('枡は 12・この車は 6 まで', () => {
    expect([USUAL_GRID, USUAL_VEHICLE_MAX]).toEqual([12, 6]);
  });
  it('🔴 この車の品目を先に最大 6、残りを全店（近 8 週の小秤）で 12 まで埋める・重なりは飛ばす', () => {
    // 後端が約束（6）より多く返しても 6 で切る。全店の 1〜3 は車と重なるので飛ばし、順位は後端の並びのまま
    const v = usualGridView(ok(seq(1, 8), seq(1, 24)), cat);
    expect(v.kind).toBe('vehicle');
    if (v.kind !== 'vehicle') return;
    expect(v.tiles.map((x) => `${x.source[0]}${x.item.id}`)).toEqual(['v1', 'v2', 'v3', 'v4', 'v5', 'v6', 's7', 's8', 's9', 's10', 's11', 's12']);
    expect(v.tiles[6]).toMatchObject({ source: 'shop', rank: 7 });
  });
  it('🔴 この車が 2 品目なら全店が 10 入る（合わせて 12）', () => {
    const v = usualGridView(ok([['20', 4], ['21', 1]], seq(1, 24)), cat);
    expect(v.kind === 'vehicle' && v.tiles.length).toBe(12);
    expect(v.kind === 'vehicle' && v.tiles.filter((x) => x.source === 'shop').length).toBe(10);
  });
  it('車番なし・履歴なしは全店だけで 12（灰の帯）・全店が 6 しか無い旧い返事（/1）は 6 のまま', () => {
    const v = usualGridView(ok([], seq(1, 24)), cat);
    expect(v).toMatchObject({ kind: 'shop' });
    expect(v.kind === 'shop' && ids(v.tiles.map((x) => x.item))).toEqual(seq(1, 12).map(([id]) => id));
    const old = usualGridView(ok([], seq(1, 6)), cat);
    expect(old.kind === 'shop' && old.tiles.length).toBe(6);
  });
  it('選べない品目（主档に無い・ゴミ）は枡を使わない・読んでいる／読めないは従来どおり', () => {
    const v = usualGridView(ok([['99', 5], ['1', 3]], seq(2, 5)), [...cat, item('99x', 'ゴミ', '鉄類')]);
    expect(v.kind === 'vehicle' && ids(v.tiles.map((x) => x.item))).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(usualGridView(null, cat)).toEqual({ kind: 'loading' });
    expect(usualGridView({ ok: false, status: 500 }, cat)).toEqual({ kind: 'failed' });
  });
  it('今の 6 釦（usualView）は変えない', () => {
    const v = usualView(ok(seq(1, 8), seq(1, 24)), cat);
    expect(v.kind === 'vehicle' && v.tiles.length).toBe(6);
  });
});

describe('同じ車の間は枡を動かさない（Q1「車を替えた時だけ並べ直す」・裁定 111）', () => {
  const t = (id: string, source: 'vehicle' | 'shop' = 'shop', n = 1): FieldUsualTile =>
    source === 'vehicle' ? { item: item(id, `品${id}`, '鉄類'), source, count: n } : { item: item(id, `品${id}`, '鉄類'), source, rank: n };
  const idsOf = (xs: readonly FieldUsualTile[]) => xs.map((x) => x.item.id);
  it('初めて・車を替えたら新しい並びのまま', () => {
    const next = [t('3'), t('1'), t('2')];
    expect(stableUsualTiles(null, '887', next)).toBe(next);
    expect(stableUsualTiles({ key: '12', tiles: [t('1'), t('2'), t('3')] }, '887', next)).toBe(next);
    expect(stableUsualTiles({ key: '', tiles: [t('1'), t('2'), t('3')] }, '887', next)).toBe(next);
  });
  it('🔴 同じ車で読み直して順位が入れ替わっても、出ている枡の場所は変えない（中身＝回数は新しい方）', () => {
    const shown = { key: '887', tiles: [t('1', 'vehicle', 3), t('2', 'vehicle', 2), t('3'), t('4')] };
    const out = stableUsualTiles(shown, '887', [t('2', 'vehicle', 4), t('1', 'vehicle', 3), t('4', 'shop', 1), t('3', 'shop', 2)]);
    expect(idsOf(out)).toEqual(['1', '2', '3', '4']);
    expect(out[1]).toMatchObject({ source: 'vehicle', count: 4 });
  });
  it('🔴 消えた品目の枡へ新しい品目が入る（他の枡はそのまま）・増えた分は後ろへ', () => {
    const shown = { key: '887', tiles: [t('1'), t('2'), t('3')] };
    expect(idsOf(stableUsualTiles(shown, '887', [t('9'), t('3'), t('1')]))).toEqual(['1', '9', '3']);
    expect(idsOf(stableUsualTiles(shown, '887', [t('8'), t('3'), t('2'), t('1'), t('9')]))).toEqual(['1', '2', '3', '8', '9']);
    expect(idsOf(stableUsualTiles(shown, '887', [t('3')]))).toEqual(['3']);
  });
});
