import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFS, HEADER_SWATCHES, TEMPLATE_NAME_MAX, applyTemplate, clearTemplate, parseProductSelectorPrefs,
  productSelectorPrefsKey, renameTemplate, resolveHeaderStyle, saveTemplate, serializeProductSelectorPrefs,
  type ProductSelectorPrefs,
} from './productSelectorPrefs';

const lin = (v: number) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = (h: string) => { const [r, g, b] = rgb(h); return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); };
const ratio = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

const CATEGORY_COLORS = ['#475569', '#c2410c', '#0369a1', '#a16207', '#047857', '#0f766e', '#4338ca', '#6d28d9', '#b91c1c', '#be185d', '#b45309', '#64748b'];

describe('見出しの色', () => {
  it('🔴 12 色（既定を含む）。選べる色は 12 個ちょうど', () => {
    expect(HEADER_SWATCHES).toHaveLength(12);
    expect(new Set(HEADER_SWATCHES.map((s) => s.id)).size).toBe(12);
  });
  it('選べる色は明色・暗色とも文字との対比 4.5:1 以上', () => {
    for (const s of HEADER_SWATCHES.filter((x) => x.id !== 'def')) {
      expect(ratio(s.lightBg, s.lightFg), `${s.id} light`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(s.darkBg, s.darkFg), `${s.id} dark`).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('既定（分類色の淡い地）は全部の分類色で、明色・暗色とも 4.5:1 以上', () => {
    for (const c of CATEGORY_COLORS) {
      const l = resolveHeaderStyle(c, undefined, false);
      const d = resolveHeaderStyle(c, undefined, true);
      expect(ratio(l.bg, l.fg), `${c} light`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(d.bg, d.fg), `${c} dark`).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('既定は旧「白地＋青文字」ではない（分類色が地に乗る）。選んだ色が既定に勝つ。壊れた分類色でも落ちない', () => {
    const def = resolveHeaderStyle('#c2410c', undefined, false);
    expect(def.bg).not.toBe('#ffffff');
    expect(def.bg).not.toBe(resolveHeaderStyle('#0369a1', undefined, false).bg); // 分類ごとに違う
    expect(resolveHeaderStyle('#c2410c', 'green', false).bg).toBe('#d6f0dd');
    expect(resolveHeaderStyle('#c2410c', 'def', false)).toEqual(def); // 「既定」を選ぶ＝分類色に戻る
    expect(resolveHeaderStyle('red', undefined, false).bg).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('保存と読み込み（壊れた値は既定へ）', () => {
  it('🔴 ★お気に入り・よく使うは既定で出さない（大王 10-09）', () => {
    expect(DEFAULT_PREFS.showFav).toBe(false);
    expect(DEFAULT_PREFS.showFreq).toBe(false);
    expect(parseProductSelectorPrefs(null)).toEqual(DEFAULT_PREFS);
  });
  it('往復で同じ。壊れた JSON・型違い・未知の色・範囲外の active は黙って落とす', () => {
    const p: ProductSelectorPrefs = {
      ...DEFAULT_PREFS, headerColors: { 鉄類: 'blue' }, showFav: true, favSide: 'R',
      templates: [{ name: '朝', headerColors: { 銅類: 'red' }, showFav: true, showFreq: false, favSide: 'L', layout: { cols: [[1, 2], [3]] } }, null, null],
      activeTemplate: 0,
    };
    expect(parseProductSelectorPrefs(serializeProductSelectorPrefs(p))).toEqual(p);
    expect(parseProductSelectorPrefs('{oops')).toEqual(DEFAULT_PREFS);
    expect(parseProductSelectorPrefs('"x"')).toEqual(DEFAULT_PREFS);
    expect(parseProductSelectorPrefs('{"headerColors":{"鉄類":"nope","銅類":"def","線類":"red"}}').headerColors).toEqual({ 線類: 'red' });
    expect(parseProductSelectorPrefs('{"activeTemplate":2,"templates":[]}').activeTemplate).toBeNull(); // 空の枠は選べない
    expect(parseProductSelectorPrefs('{"activeTemplate":9}').activeTemplate).toBeNull();
    expect(parseProductSelectorPrefs(serializeProductSelectorPrefs({ ...p, activeTemplateId: 12 })).activeTemplateId).toBe(12); // サーバーの模板の id
    for (const bad of ['0', '-3', '1.5', '"7"', 'null']) expect(parseProductSelectorPrefs(`{"activeTemplateId":${bad}}`).activeTemplateId).toBeNull();
  });
  it('キーは人ごと（ログインID＞操作員 id＞anon）', () => {
    expect(productSelectorPrefsKey('kuma', 7)).not.toBe(productSelectorPrefsKey('tsuka', 7));
    expect(productSelectorPrefsKey(' kuma ', null)).toBe(productSelectorPrefsKey('kuma', 9));
    expect(productSelectorPrefsKey('', 7)).toContain('id7');
    expect(productSelectorPrefsKey(null, null)).toContain('anon');
  });
});

describe('模板 1/2/3', () => {
  const base: ProductSelectorPrefs = { ...DEFAULT_PREFS, headerColors: { 鉄類: 'blue' }, showFav: true };
  it('保存→別の見た目に変える→適用で戻る。保存した枠が「いまの枠」になる', () => {
    const saved = saveTemplate(base, 1);
    expect(saved.activeTemplate).toBe(1);
    const changed = { ...saved, headerColors: { 銅類: 'red' as const }, showFav: false, showFreq: true, favSide: 'R' as const };
    const back = applyTemplate(changed, 1);
    expect(back.headerColors).toEqual({ 鉄類: 'blue' });
    expect(back.showFav).toBe(true);
    expect(back.showFreq).toBe(false);
    expect(back.favSide).toBe('L');
  });
  it('枠は互いに独立（保存後に元を変えても枠は動かない）。空の枠への適用は何もしない', () => {
    const saved = saveTemplate(base, 0);
    base.headerColors['銅類'] = 'red';
    expect(saved.templates[0]!.headerColors).toEqual({ 鉄類: 'blue' });
    expect(applyTemplate(DEFAULT_PREFS, 2)).toBe(DEFAULT_PREFS);
  });
  it('名前を付けられる（上限で切る・空白だけは空へ）。保存し直しても名前は残る', () => {
    let p = saveTemplate(base, 0);
    p = renameTemplate(p, 0, '  朝の仕入れ  ');
    expect(p.templates[0]!.name).toBe('朝の仕入れ');
    expect(renameTemplate(p, 0, 'あ'.repeat(40)).templates[0]!.name).toHaveLength(TEMPLATE_NAME_MAX);
    expect(renameTemplate(p, 0, '   ').templates[0]!.name).toBe('');
    expect(saveTemplate({ ...p, showFav: false }, 0).templates[0]!.name).toBe('朝の仕入れ');
    expect(renameTemplate(DEFAULT_PREFS, 1, 'x')).toBe(DEFAULT_PREFS); // 空の枠は名前だけ付けられない
  });
  it('消すと空に戻り、選択中だったら選択も外れる', () => {
    const p = clearTemplate(saveTemplate(base, 2), 2);
    expect(p.templates[2]).toBeNull();
    expect(p.activeTemplate).toBeNull();
  });
});

describe('配置（品目の位置）', () => {
  it('🔴 往復で同じ。壊れた配置（型違い・二重登場・空）は黙って捨てて自動へ', () => {
    const p: ProductSelectorPrefs = { ...DEFAULT_PREFS, layout: { cols: [[1, 2], [3], []] } };
    expect(parseProductSelectorPrefs(serializeProductSelectorPrefs(p)).layout).toEqual({ cols: [[1, 2], [3], []] });
    for (const bad of ['{"layout":{"cols":[[1,"x"]]}}', '{"layout":{"cols":[[1,2],[2]]}}', '{"layout":{"cols":[]}}', '{"layout":{"cols":"a"}}', '{"layout":5}']) {
      expect(parseProductSelectorPrefs(bad).layout, bad).toBeNull();
    }
  });
  it('🔴 テンプレートは配置も持つ。保存後に元を変えても枠は動かず、適用で配置が戻る', () => {
    let p: ProductSelectorPrefs = { ...DEFAULT_PREFS, layout: { cols: [[1, 2], [3]] } };
    p = saveTemplate(p, 0);
    p = { ...p, layout: { cols: [[3], [2, 1]] } };
    expect(p.templates[0]!.layout).toEqual({ cols: [[1, 2], [3]] });
    expect(applyTemplate(p, 0).layout).toEqual({ cols: [[1, 2], [3]] });
    // 自動（null）のテンプレートを当てると配置が外れて自動へ戻る
    const auto = saveTemplate({ ...DEFAULT_PREFS }, 1);
    const mixed = { ...p, templates: [p.templates[0], auto.templates[1], null], layout: { cols: [[9]] } };
    expect(applyTemplate(mixed, 1).layout).toBeNull();
  });
});

describe('配置の cats（保存時の分類）', () => {
  it('往復で残る。壊れた項目だけ落とし、配置は捨てない', () => {
    const p: ProductSelectorPrefs = { ...DEFAULT_PREFS, layout: { cols: [[1, 2], [3]], cats: { 1: '鉄類', 2: '銅類', 3: '鉄類' } } };
    expect(parseProductSelectorPrefs(serializeProductSelectorPrefs(p)).layout).toEqual(p.layout);
    const l = parseProductSelectorPrefs('{"layout":{"cols":[[1,2]],"cats":{"1":"鉄類","x":"y","2":5}}}').layout!;
    expect(l.cols).toEqual([[1, 2]]);
    expect(l.cats).toEqual({ 1: '鉄類' });
    expect(parseProductSelectorPrefs('{"layout":{"cols":[[1]]}}').layout!.cats).toBeUndefined(); // 古い保存
  });
});
