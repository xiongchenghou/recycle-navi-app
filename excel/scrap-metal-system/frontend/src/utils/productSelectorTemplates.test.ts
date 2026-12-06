import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  browserLabelOf, contentKeyOf, hasImported, importedKey, legacyImportPlan, markImported, normalizeTemplate, normalizeTemplates,
  openingPrefs, parseSlots, readSlotsCache, readTemplateCache, saveMetaOf, slotViews, slotsAfterImport, slotsWire, snapshotOf, templateFailureOf,
  upsertTemplate, withSlot, writeSlotsCache, writeTemplateCache, type ServerTemplate,
} from './productSelectorTemplates';
import { DEFAULT_PREFS, type PrefTemplate, type TemplateData } from './productSelectorPrefs';

const data = (over: Partial<TemplateData> = {}): TemplateData => ({
  headerColors: {}, showFav: false, showFreq: false, favSide: 'L', layout: null, ...over,
});
const tpl = (id: number, over: Partial<ServerTemplate> = {}): ServerTemplate => ({
  id, name: `T${id}`, locked: false, deleted: false, versionNo: 1, data: data(), viewportW: null, savedAt: null, signedName: null, ...over,
});

describe('サーバーの模板を読む（Jackson non_null で欄が消えて届く）', () => {
  it('id の無い物は捨て、欄が欠けても既定で読む。回収箱は deletedAt で分かる', () => {
    const list = normalizeTemplates([
      { id: 1, name: '朝', locked: true, current: { versionNo: 3, snapshot: { showFav: true, headerColors: { 鉄類: 'blue' } }, viewportW: 1920, signedName: '太郎' } },
      { name: 'id なし' },
      { id: 2, deletedAt: '2026-11-12T10:00:00' },
    ]);
    expect(list.map((t) => t.id)).toEqual([1, 2]);
    expect(list[0]).toMatchObject({ name: '朝', locked: true, deleted: false, versionNo: 3, viewportW: 1920, signedName: '太郎' });
    expect(list[0].data).toMatchObject({ showFav: true, headerColors: { 鉄類: 'blue' }, favSide: 'L', layout: null });
    expect(list[1]).toMatchObject({ name: '', locked: false, deleted: true, versionNo: 0, data: null });
  });

  it('中身が object でなければ当てられない（data=null）', () => {
    expect(normalizeTemplate({ id: 5, current: { snapshot: [1, 2] } })!.data).toBeNull();
    expect(normalizeTemplate({ id: 0 })).toBeNull();
  });

  it('upsert は同じ id を差し替え、無ければ足す', () => {
    const a = [tpl(1), tpl(2)];
    expect(upsertTemplate(a, tpl(2, { name: 'x' })).map((t) => t.name)).toEqual(['T1', 'x']);
    expect(upsertTemplate(a, tpl(3)).map((t) => t.id)).toEqual([1, 2, 3]);
    expect(a.map((t) => t.name)).toEqual(['T1', 'T2']); // 元は変えない
  });
});

describe('同じ中身の鍵（後端の contentHash と同じ考え）', () => {
  it('鍵の順が違っても同じ。🔴 layout.cats だけ違うのは同じ（主档で分類を変えただけで変わったにしない）', () => {
    const a = data({ headerColors: { 鉄類: 'blue', 銅類: 'red' }, layout: { cols: [[1, 2], [3]], cats: { 1: '鉄類' } } });
    const b = data({ headerColors: { 銅類: 'red', 鉄類: 'blue' }, layout: { cols: [[1, 2], [3]], cats: { 1: '銅類', 2: '鉄類' } } });
    expect(contentKeyOf(a)).toBe(contentKeyOf(b));
  });
  it('並び・表示・色が違えば違う', () => {
    const a = data({ layout: { cols: [[1, 2], [3]] } });
    expect(contentKeyOf(a)).not.toBe(contentKeyOf(data({ layout: { cols: [[2, 1], [3]] } })));
    expect(contentKeyOf(a)).not.toBe(contentKeyOf({ ...a, showFav: true }));
    expect(contentKeyOf(a)).not.toBe(contentKeyOf({ ...a, headerColors: { 鉄類: 'red' } }));
  });
  it('送る中身は名前・枠を持たず、cats は写しとして送る（深い写し）', () => {
    const d = data({ layout: { cols: [[1]], cats: { 1: '鉄類' } } });
    const s = snapshotOf(d) as { layout: { cols: number[][]; cats: Record<number, string> } };
    expect(Object.keys(s).sort()).toEqual(['favSide', 'headerColors', 'layout', 'showFav', 'showFreq']);
    expect(s.layout.cats).toEqual({ 1: '鉄類' });
    s.layout.cols[0].push(9);
    expect(d.layout!.cols[0]).toEqual([1]);
  });
});

describe('顶の 3 枠（账号ごと・ui-prefs product.selector）', () => {
  it('無い・壊れている＝まだ決めていない(null)。0・負・小数・文字は空の枠', () => {
    expect(parseSlots(null)).toBeNull();
    expect(parseSlots({})).toBeNull();
    expect(parseSlots([1, 2, 3])).toBeNull();
    expect(parseSlots({ slots: [5, 0, 'x'] })).toEqual([5, null, null]);
    expect(parseSlots({ slots: [-1, 2.5, 7, 8] })).toEqual([null, null, 7]);
  });
  it('🔴 送るときは空を 0 にする（Jackson が null の要素を落とすと枠の位置がずれる）', () => {
    expect(slotsWire([null, 4, null])).toEqual({ slots: [0, 4, 0] });
    expect(parseSlots(slotsWire([null, 4, null]))).toEqual([null, 4, null]);
  });
  it('枠の見え方: 空／中身あり／回収箱。一覧に無い id は空', () => {
    const v = slotViews([1, 2, 99], [tpl(1), tpl(2, { deleted: true })]);
    expect(v.map((x) => x.kind)).toEqual(['ok', 'deleted', 'empty']);
    expect(withSlot([1, 2, 3], 1, null)).toEqual([1, null, 3]);
    expect(withSlot([1, 2, 3], 5, 9)).toEqual([1, 2, 3]);
  });
});

describe('⑫ 旧い模板の取り込み', () => {
  const legacy = (name: string, over: Partial<TemplateData> = {}): PrefTemplate => ({ name, ...data(over) });

  it('空の枠は飛ばし、同じ中身は 1 つにまとめる（どの枠にあったかは全部覚える）。名前の無い物は呼び名を名前に', () => {
    const plan = legacyImportPlan([legacy('朝', { showFav: true }), null, legacy('', { showFav: true }), legacy('', { showFreq: true })]);
    expect(plan.map((p) => [p.name, p.slots])).toEqual([['朝', [0, 2]]]);
    const plan2 = legacyImportPlan([null, legacy('', { showFreq: true }), legacy('夕', { favSide: 'R' })]);
    expect(plan2.map((p) => [p.name, p.slots])).toEqual([['テンプレート2', [1]], ['夕', [2]]]);
    expect(legacyImportPlan([null, null, null])).toEqual([]);
  });

  it('🔴 その账号の枠がまだ無いときだけ、旧い枠の位置へ置く。もう在れば変えない（他の電脳の 3 枠を動かさない）', () => {
    expect(slotsAfterImport(null, [{ slots: [0, 2], id: 11 }, { slots: [1], id: 12 }])).toEqual({ slots: [11, 12, 11], decided: true });
    expect(slotsAfterImport([5, null, null], [{ slots: [0], id: 11 }])).toEqual({ slots: [5, null, null], decided: false });
    expect(slotsAfterImport(null, [])).toEqual({ slots: [null, null, null], decided: false });
  });
});

describe('断られたときの言い分け', () => {
  it('409 code・通信の失敗・その他', () => {
    expect(templateFailureOf({ response: { status: 409, data: { code: 'TEMPLATE_LOCKED' } } })).toBe('locked');
    expect(templateFailureOf({ response: { status: 409, data: { code: 'TEMPLATE_DELETED' } } })).toBe('deleted');
    expect(templateFailureOf({ message: 'Network Error' })).toBe('offline');
    expect(templateFailureOf({ response: { status: 500, data: {} } })).toBe('other');
    expect(templateFailureOf(null)).toBe('offline');
  });
});

describe('本機の写し', () => {
  let storage: Map<string, string>;
  beforeEach(() => {
    storage = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('全店の模板の写しは书いた物を読み戻せる・壊れていれば null', () => {
    expect(readTemplateCache()).toBeNull();
    writeTemplateCache([tpl(1, { locked: true, data: data({ showFav: true }) })]);
    expect(readTemplateCache()).toEqual([tpl(1, { locked: true, data: data({ showFav: true }) })]);
    storage.set('jinwa:product-selector:templates:v1', '{');
    expect(readTemplateCache()).toBeNull();
  });
  it('枠の写し・取り込み済みの印は账号ごと', () => {
    writeSlotsCache('jinwa:product-selector:prefs:kuma', [3, null, 4]);
    expect(readSlotsCache('jinwa:product-selector:prefs:kuma')).toEqual([3, null, 4]);
    expect(readSlotsCache('jinwa:product-selector:prefs:tsuka')).toBeNull();
    expect(hasImported('jinwa:product-selector:prefs:kuma')).toBe(false);
    markImported('jinwa:product-selector:prefs:kuma');
    expect(hasImported('jinwa:product-selector:prefs:kuma')).toBe(true);
    expect(hasImported('jinwa:product-selector:prefs:tsuka')).toBe(false);
    expect(importedKey('jinwa:product-selector:prefs:kuma')).toBe('jinwa:product-selector:tpl-imported:kuma');
  });
});

describe('保存の付帯情報', () => {
  it('名乗りは空なら送らない・画面の大きさとブラウザの短い呼び名', () => {
    const win = { innerWidth: 1920.4, innerHeight: 1009, navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130 Safari/537' } };
    expect(saveMetaOf('  ', win)).toEqual({ viewportW: 1920, viewportH: 1009, browser: 'Chrome / Windows' });
    expect(saveMetaOf(' 太郎 ', win).signedName).toBe('太郎');
    expect(browserLabelOf('Mozilla/5.0 (Macintosh; Intel Mac OS X) Version/17 Safari/605')).toBe('Safari / Mac');
    expect(browserLabelOf('Mozilla/5.0 (Windows NT 10.0) Chrome/130 Edg/130')).toBe('Edge / Windows');
  });
});

describe('開くときの見た目（印の付け直し・錠の模板は元どおり）', () => {
  const data = (cols: number[][]): TemplateData => ({ headerColors: {}, showFav: true, showFreq: false, favSide: 'L', layout: { cols } });
  const moved = { ...DEFAULT_PREFS, layout: { cols: [[2, 1], [3]] }, activeTemplate: null, activeTemplateId: 5 };
  it('🔴 錠の模板なら中身を模板どおりへ戻し、印をその枠へ付ける', () => {
    const p = openingPrefs(moved, [null, 5, null], [{ ...tpl(5), locked: true, data: data([[1, 2], [3]]) }]);
    expect(p.layout).toEqual({ cols: [[1, 2], [3]] });
    expect(p.showFav).toBe(true);
    expect(p.activeTemplate).toBe(1);
  });
  it('錠の無い模板は並びをそのまま・印だけ付ける', () => {
    const p = openingPrefs(moved, [5, null, null], [{ ...tpl(5), data: data([[1, 2], [3]]) }]);
    expect(p.layout).toEqual({ cols: [[2, 1], [3]] });
    expect(p.activeTemplate).toBe(0);
  });
  it('枠に無い・回収箱・一覧に無いなら印だけ外す（並びは変えない）', () => {
    for (const [slots, list] of [
      [[null, null, null], [{ ...tpl(5), locked: true, data: data([[1]]) }]],
      [[5, null, null], [{ ...tpl(5), locked: true, deleted: true, data: data([[1]]) }]],
      [[5, null, null], []],
    ] as const) {
      const p = openingPrefs(moved, slots, list);
      expect(p.activeTemplate).toBeNull();
      expect(p.activeTemplateId).toBeNull();
      expect(p.layout).toEqual(moved.layout);
    }
  });
  it('写しが読めない・当てた模板が無いときは何も変えない', () => {
    expect(openingPrefs(moved, null, [])).toBe(moved);
    expect(openingPrefs(moved, [5, null, null], null)).toBe(moved);
    const legacy = { ...DEFAULT_PREFS, activeTemplate: 2 };
    expect(openingPrefs(legacy, [5, null, null], [tpl(5)])).toBe(legacy);
  });
});
