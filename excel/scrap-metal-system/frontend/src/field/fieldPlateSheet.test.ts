import { describe, expect, it } from 'vitest';
import { VALID_PLATE_KANA } from '../utils/plateValidation';
import {
  FIELD_KANA_COLUMNS, FIELD_PLATE_CLASSES, FIELD_REGION_AREAS, FREQUENT_AREA, initialRegionArea, initialTypedClass,
  plateClassKeyEnabled, platePreview, plateKanaText, plateSkipAction, typePlateClass,
} from './fieldPlateSheet';

describe('車両の見せ方', () => {
  const v = { region: '姫路', plateClass: '400', kana: 'あ' };
  it('日本語は原文・他の言語は地名もかなも読み', () => {
    expect(platePreview('ja', v)).toBe('姫路 400 あ');
    expect(platePreview('en', v)).toBe('Himeji 400 a');
    expect(platePreview('vi', v)).toBe('Himeji 400 a');
    expect(platePreview('zh', v)).toBe('姬路 400 a');
  });
  it('読みの無いかなは原文のまま・空は「＿」', () => {
    expect(plateKanaText('en', 'ゑ')).toBe('ゑ');
    expect(platePreview('en', { region: '', plateClass: '', kana: '' })).toBe('＿ ＿ ＿');
  });
});


describe('かなの五十音表 10×5（大王 10-21 ①）', () => {
  it('10 列×5 段・使える字は全部ちょうど 1 回ずつ', () => {
    expect(FIELD_KANA_COLUMNS.length).toBe(10);
    expect(FIELD_KANA_COLUMNS.every((c) => c.length === 5)).toBe(true);
    const chars = FIELD_KANA_COLUMNS.flat().filter((c): c is string => c !== null);
    expect([...chars].sort()).toEqual([...VALID_PLATE_KANA].sort());
  });
  it('段は母音で揃う（ね＝な列の 4 段目・ゆ＝や列の 3 段目）・使えない字は空き', () => {
    expect(FIELD_KANA_COLUMNS[4][3]).toBe('ね');
    expect(FIELD_KANA_COLUMNS[7]).toEqual(['や', null, 'ゆ', null, 'よ']);
    expect(FIELD_KANA_COLUMNS[0][4]).toBeNull(); // お
    expect(FIELD_KANA_COLUMNS[9]).toEqual(['わ', null, null, null, 'を']);
  });
});

describe('地名は地方から', () => {
  it('先頭は「よく使う」・あとは 13 の地方', () => {
    expect(FIELD_REGION_AREAS[0].area).toBe(FREQUENT_AREA);
    expect(FIELD_REGION_AREAS.length).toBe(14);
  });
  it('開いたときの地方：未選択・よく使う地名は「よく使う」、ほかはその地方', () => {
    expect(initialRegionArea('')).toBe(FREQUENT_AREA);
    expect(initialRegionArea('相模')).toBe(FREQUENT_AREA);
    expect(initialRegionArea('姫路')).toBe('近畿');
  });
});

describe('分類番号「その他」の鍵', () => {
  it('1 桁目は数字だけ・2〜3 桁目は数字か許された英字・3 桁で止まる', () => {
    expect(plateClassKeyEnabled('', 'A')).toBe(false);
    expect(plateClassKeyEnabled('', '5')).toBe(true);
    expect(plateClassKeyEnabled('5', 'A')).toBe(true);
    expect(plateClassKeyEnabled('5', 'B')).toBe(false);
    expect(plateClassKeyEnabled('50A', '1')).toBe(false);
  });
});

describe('plateSkipAction（「あとで」1 回で明細へ・大王 10-23）', () => {
  const e = { region: '', plateClass: '', kana: '' };
  it('何も変えていなければ書かずに閉じる・途中まで選んだら保存して閉じる', () => {
    expect(plateSkipAction(e, e)).toBe('close');
    expect(plateSkipAction(e, { ...e, region: '姫路' })).toBe('save');
    expect(plateSkipAction({ region: '姫路', plateClass: '400', kana: 'あ' }, { region: '姫路', plateClass: '400', kana: 'あ' })).toBe('close');
  });
});

describe('分類番号の常駐鍵盤（10-26 裁定 134）', () => {
  it('3 桁になった瞬間に done・2 桁までは done でない・規則外の字は増えない', () => {
    expect(typePlateClass('', '3')).toEqual({ typed: '3', done: false });
    expect(typePlateClass('3', 'A')).toEqual({ typed: '3A', done: false });
    expect(typePlateClass('3A', '5')).toEqual({ typed: '3A5', done: true });
    expect(typePlateClass('', 'A')).toEqual({ typed: '', done: false });
  });

  it('枠の初期値：25 個に無い番号だけ出す', () => {
    expect(initialTypedClass('')).toBe('');
    expect(initialTypedClass('400')).toBe('');
    expect(initialTypedClass('3A5')).toBe('3A5');
  });
});

describe('変異検査で見つかった抜け（11-18）', () => {
  const init = { region: '姫路', plateClass: '400', kana: 'あ' };
  it('「あとで」: 分類番号だけ・かなだけ変えても保存する（何も変えなければ閉じるだけ）', () => {
    expect(plateSkipAction(init, { ...init })).toBe('close');
    expect(plateSkipAction(init, { ...init, plateClass: '401' })).toBe('save');
    expect(plateSkipAction(init, { ...init, kana: 'い' })).toBe('save');
    expect(plateSkipAction(init, { ...init, region: '神戸' })).toBe('save');
  });
  it('表に無い地名で開いたら「よく使う」から（先頭の地方へ飛ばさない）', () => {
    expect(initialRegionArea('存在しない地名')).toBe(FREQUENT_AREA);
  });
  it('分類番号の固定は 25 個（大王 10-12 v19）・重なりなし', () => {
    expect(FIELD_PLATE_CLASSES).toHaveLength(25);
    expect(new Set(FIELD_PLATE_CLASSES).size).toBe(25);
    expect(FIELD_PLATE_CLASSES[0]).toBe('100');
    expect(FIELD_PLATE_CLASSES[24]).toBe('584');
  });
});
