import { describe, expect, it } from 'vitest';
import {
  diffCount, fitStateOf, formatSavedAt, movedIds, revertedFromOf, templateDiffs, templateStatusOf, versionsOf, type DiffContext,
} from './productSelectorTemplateDiff';
import { DEFAULT_PREFS, type TemplateData } from './productSelectorPrefs';
import type { ServerTemplate, SlotView } from './productSelectorTemplates';

const data = (over: Partial<TemplateData> = {}): TemplateData => ({
  headerColors: {}, showFav: false, showFreq: false, favSide: 'L', layout: null, ...over,
});
const cat: Record<number, string> = { 1: 'A', 2: 'A', 3: 'A', 4: 'B', 5: 'B', 6: 'B' };
const ctx: DiffContext = { ids: [1, 2, 3, 4, 5, 6], catOf: (id) => cat[id], auto: { cols: [[1, 2, 3], [4, 5, 6]] } };
const tpl = (id: number, over: Partial<ServerTemplate> = {}): ServerTemplate => ({
  id, name: `T${id}`, locked: false, deleted: false, versionNo: 1, data: data(), viewportW: 1920, savedAt: null, signedName: null, ...over,
});

describe('movedIds（扁平にした並びの最長共通部分列の外＝最少の移動）', () => {
  it('1 枚を別の列へ移しただけなら 1 枚', () => {
    expect(movedIds([[1, 2, 3], [4, 5, 6]], [[2, 3], [4, 1, 5, 6]])).toEqual([1]);
  });
  it('同じ並びなら 0・列の区切りが違うだけでも 0（区切りは別に数える）', () => {
    expect(movedIds([[1, 2, 3], [4, 5, 6]], [[1, 2, 3], [4, 5, 6]])).toEqual([]);
    expect(movedIds([[1, 2, 3], [4, 5, 6]], [[1, 2], [3, 4, 5, 6]])).toEqual([]);
  });
  it('2 枚を入れ替えたら 1 枚（もう 1 枚は動いていない扱い）', () => {
    expect(movedIds([[1, 2, 3]], [[2, 1, 3]])).toHaveLength(1);
  });
});

describe('templateDiffs', () => {
  it('🔴 並べ替えた品目を 1 枚ずつ、元の位置→今の位置（列・番目は 1 始まり）で返す', () => {
    const base = data({ layout: { cols: [[1, 2, 3], [4, 5, 6]] } });
    const cur = data({ layout: { cols: [[2, 3], [4, 1, 5, 6]] } });
    expect(templateDiffs(base, cur, ctx)).toEqual([{ kind: 'move', id: 1, from: [1, 1], to: [2, 2] }]);
  });
  it('🔴 放回原位すると 0（印は自動で消える）', () => {
    const base = data({ layout: { cols: [[1, 2, 3], [4, 5, 6]] } });
    expect(templateDiffs(base, data({ layout: { cols: [[1, 2, 3], [4, 5, 6]] } }), ctx)).toEqual([]);
  });
  it('🔴 layout.cats（主档の分類の写し）が違うだけなら変わっていない', () => {
    const base = data({ layout: { cols: [[1, 2, 3], [4, 5, 6]], cats: { 1: 'A' } } });
    const cur = data({ layout: { cols: [[1, 2, 3], [4, 5, 6]], cats: { 1: 'A', 2: 'A', 4: 'B' } } });
    expect(templateDiffs(base, cur, ctx)).toEqual([]);
  });
  it('🔴 主档から消えた品目・増えた品目は両方とも reconcileLayout を通してから比べる（主档の話で「変わった」にしない）', () => {
    const base = data({ layout: { cols: [[1, 2, 3, 99], [4, 5, 6]] } }); // 99 は主档から消えた
    const cur = data({ layout: { cols: [[1, 2, 3], [4, 5, 6]] } });
    expect(templateDiffs(base, cur, ctx)).toEqual([]);
  });
  it('末尾の空の列は数えない（自動配置から作った配置は空の列で幅を揃えている）', () => {
    const base = data({ layout: { cols: [[1, 2, 3], [4, 5, 6]] } });
    const cur = data({ layout: { cols: [[1, 2, 3], [4, 5, 6], [], []] } });
    expect(templateDiffs(base, cur, ctx)).toEqual([]);
  });
  it('列の区切りだけ変わったら「区切り」1 件', () => {
    const base = data({ layout: { cols: [[1, 2, 3], [4, 5, 6]] } });
    const cur = data({ layout: { cols: [[1, 2], [3, 4, 5, 6]] } });
    expect(templateDiffs(base, cur, ctx)).toEqual([{ kind: 'cols' }]);
  });
  it('🔴 模板が自動（layout null）で今が手で並べた配置なら、自動の並びと比べる', () => {
    const cur = data({ layout: { cols: [[2, 1, 3], [4, 5, 6]] } });
    expect(diffCount(templateDiffs(data(), cur, ctx))).toBe(1);
    expect(templateDiffs(data(), data({ layout: { cols: [[1, 2, 3], [4, 5, 6]] } }), ctx)).toEqual([]);
  });
  it('自動の並びが分からないときは「並べ方が違う」1 件にまとめる', () => {
    const cur = data({ layout: { cols: [[2, 1, 3], [4, 5, 6]] } });
    expect(templateDiffs(data(), cur, { ...ctx, auto: null })).toEqual([{ kind: 'layout' }]);
  });
  it('見出しの色・★列・よく使う列・左右も 1 件ずつ', () => {
    const d = templateDiffs(
      data({ headerColors: { A: 'blue' } }),
      data({ headerColors: { B: 'red' }, showFav: true, showFreq: true, favSide: 'R' }),
      ctx,
    );
    expect(d).toEqual([
      { kind: 'color', cat: 'A', from: 'blue', to: 'def' },
      { kind: 'color', cat: 'B', from: 'def', to: 'red' },
      { kind: 'fav', to: true },
      { kind: 'freq', to: true },
      { kind: 'side', to: 'R' },
    ]);
  });
});

describe('fitStateOf（放不下時は真話を言う・⑨）', () => {
  const base = { hasLayout: true, searching: false, measuring: false, width: 1500, forcedOk: true, plan: { overflowing: false, unmeasured: false } };
  it('配置が無ければいつも入る', () => expect(fitStateOf({ ...base, hasLayout: false, forcedOk: false, plan: null })).toBe('fits'));
  it('入る', () => expect(fitStateOf(base)).toBe('fits'));
  it('🔴 列が細くなりすぎる（forcedOk=false）・最小の段でも溢れる は入らない', () => {
    expect(fitStateOf({ ...base, forcedOk: false, plan: null })).toBe('noFit');
    expect(fitStateOf({ ...base, plan: { overflowing: true, unmeasured: false } })).toBe('noFit');
  });
  it('🔴 測る前・測っている間・検索中・幅 0（jsdom）は分からない（入らないと言わない）', () => {
    expect(fitStateOf({ ...base, width: 0, forcedOk: false, plan: null })).toBe('unknown');
    expect(fitStateOf({ ...base, measuring: true })).toBe('unknown');
    expect(fitStateOf({ ...base, searching: true })).toBe('unknown');
    expect(fitStateOf({ ...base, plan: { overflowing: false, unmeasured: true } })).toBe('unknown');
    expect(fitStateOf({ ...base, plan: null })).toBe('unknown');
  });
});

describe('templateStatusOf（底の帯に何を出すか）', () => {
  const views = (t: ServerTemplate): SlotView[] => [{ kind: 'ok', t }, { kind: 'empty' }, { kind: 'empty' }];
  const prefs = { ...DEFAULT_PREFS, activeTemplate: 0, activeTemplateId: 1 };
  it('当てていなければ none', () => {
    expect(templateStatusOf({ ...DEFAULT_PREFS }, views(tpl(1)), 'fits', ctx).kind).toBe('none');
  });
  it('同じなら clean・変えたら dirty（何か所かを持つ）', () => {
    expect(templateStatusOf(prefs, views(tpl(1)), 'fits', ctx).kind).toBe('clean');
    const s = templateStatusOf({ ...prefs, showFav: true }, views(tpl(1)), 'fits', ctx);
    expect(s.kind === 'dirty' && s.diffs.length).toBe(1);
  });
  it('🔴 入らないときは差を数えず noFit（保存した幅を持つ）', () => {
    const s = templateStatusOf({ ...prefs, showFav: true }, views(tpl(1, { viewportW: 2133 })), 'noFit', ctx);
    expect(s).toMatchObject({ kind: 'noFit', savedW: 2133 });
  });
  it('🔴 枠の模板が別の id に替わっていたら（庫で入れ替えた）印として扱わない', () => {
    expect(templateStatusOf({ ...prefs, activeTemplateId: 7 }, views(tpl(1)), 'fits', ctx).kind).toBe('none');
  });
  it('中身が読めない・削除済の模板は none', () => {
    expect(templateStatusOf(prefs, views(tpl(1, { data: null })), 'fits', ctx).kind).toBe('none');
    expect(templateStatusOf(prefs, [{ kind: 'deleted', t: tpl(1) }, { kind: 'empty' }, { kind: 'empty' }], 'fits', ctx).kind).toBe('none');
  });
});

describe('versionsOf / formatSavedAt', () => {
  it('新しい版が上・壊れた行は捨てる', () => {
    const v = versionsOf([
      { versionNo: 1, snapshot: { showFav: true }, savedAt: '2026-11-01T09:12:00', signedName: '太郎', savedBrowser: 'Chrome / Windows', viewportW: 2133 },
      { versionNo: 3, snapshot: {}, note: 'v1 へ戻す' },
      { snapshot: {} },
      { versionNo: 2, snapshot: 'x' },
    ]);
    expect(v.map((x) => x.versionNo)).toEqual([3, 2, 1]);
    expect(v[2]).toMatchObject({ signedName: '太郎', browser: 'Chrome / Windows', viewportW: 2133 });
    expect(v[1].data).toBeNull();
  });
  it('日時は「11/05 10:36」', () => {
    expect(formatSavedAt('2026-11-05T10:36:12.123')).toBe('11/05 10:36');
    expect(formatSavedAt(null)).toBe('');
    expect(formatSavedAt('壊れた')).toBe('');
  });
});

describe('revertedFromOf（後端の「v{n} へ戻す」を画面の言語で出し直す）', () => {
  it('後端の定型だけ読む・人の備考は null', () => {
    expect(revertedFromOf('v12 へ戻す')).toBe(12);
    expect(revertedFromOf('朝用に v1 へ戻す')).toBeNull();
    expect(revertedFromOf('')).toBeNull();
  });
});
