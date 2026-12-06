// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import postcss from 'postcss';
import tokensCss from '../styles/tokens.css?raw';
import {
  contrastRatio, DEFAULT_SCALE_METER_COLOR, deriveScaleMeterFace, hexHueLightness, hslHex, mixHex, nextScaleMeterColor, readScaleMeterColor,
  readScaleMeterCustomHex, safeScaleMeterBase, sanitizeScaleMeterColor, SCALE_METER_COLOR_KEY, SCALE_METER_COLORS, SCALE_METER_CUSTOM_KEY,
  SCALE_METER_DARK_COLORS, SCALE_METER_LIGHT_BASES, SCALE_METER_LIGHT_COLORS, SCALE_METER_MIGRATED_KEY, SCALE_METER_PALETTES, SCALE_METER_PICK_PRESETS,
  SCALE_METER_LINE_FACE, SCALE_METER_VAR_NAMES, scaleMeterColorVars, scaleMeterCustom, scaleMeterFace, scaleMeterFaceKind, scaleMeterSwatch, writeScaleMeterColor,
  type ScaleMeterColor, type ScaleMeterFace,
} from './scaleMeterColor';

// 大秤メーターの色（端末ごと）。11-19 大王「每台电脑记住」「6 档里挑」→ 11-22 D 草稿 v4 の裁定①〜④（既定は白・深い色は一度だけ白へ・自選）
function tokenValues(selector: ':root' | '.dark'): Record<string, string> {
  const out: Record<string, string> = {};
  postcss.parse(tokensCss).walkRules(rule => {
    if (rule.selector !== selector) return;
    rule.walkDecls(d => { if (d.prop.startsWith('--scale-meter-')) out[d.prop] = d.value.trim().toLowerCase(); });
  });
  return out;
}

/** 字が読めるかの全部（菜単の 9 色と、自選の見本に同じ物差しを当てる） */
function expectReadable(face: ScaleMeterFace, name: string, legacyDimTones = false) {
  for (const bg of [face.bgTop, face.bgBottom]) {
    expect(contrastRatio(face.text, bg), `${name} 字`).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(face.strong, bg), `${name} 強い字`).toBeGreaterThanOrEqual(4.5);
  }
  expect(contrastRatio(face.dim, face.bgBottom), `${name} 小字`).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(face.btnFg, face.btnBg), `${name} 入れる釦`).toBeGreaterThanOrEqual(4.5);
  // 数字は読数窓（状態の色を 7% 混ぜた地）の上で読む
  (['ready', 'moving', 'left', 'taken'] as const).forEach(k => {
    expect(contrastRatio(face[k], mixHex(face.window, face[k], 0.07)), `${name} ${k}`).toBeGreaterThanOrEqual(4.5);
  });
  // 「0 kg」「未接続」の淡い字。深い 6 色は今の本番の値をそのまま使う（わざと沈めてある・この便では触らない）
  if (legacyDimTones) return;
  (['zero', 'off'] as const).forEach(k => {
    expect(contrastRatio(face[k], mixHex(face.window, face[k], 0.07)), `${name} ${k}`).toBeGreaterThanOrEqual(3);
  });
}

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

describe('scaleMeterColor: 読む・書く', () => {
  it('選んだことの無い端末・知らない値・壊れた値は黙って白（11-22 から既定は白）', () => {
    expect(DEFAULT_SCALE_METER_COLOR).toBe('white');
    expect(readScaleMeterColor()).toBe('white');
    for (const bad of ['purple', '', 'custom:#zzzzzz', 'custom:#12345', 'custom:red', 'custom:#E3EFE6', '#e3efe6']) {
      localStorage.setItem(SCALE_METER_COLOR_KEY, bad);
      expect(readScaleMeterColor(), bad).toBe('white');
    }
    expect(sanitizeScaleMeterColor(null)).toBe('white');
    expect(sanitizeScaleMeterColor(3)).toBe('white');
  });

  it('localStorage が使えない環境でも投げない（読めなければ白・書けなければ諦める）', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    expect(readScaleMeterColor()).toBe('white');
    expect(readScaleMeterCustomHex()).toBeNull();
    expect(() => writeScaleMeterColor('green')).not.toThrow();
  });

  it('9 色と自選を端末の鍵に保存して読み戻す（人の id を鍵に入れない・もとの 6 色の名前もそのまま読める）', () => {
    const all: ScaleMeterColor[] = [...SCALE_METER_COLORS, 'custom:#e3efe6'];
    all.forEach(c => {
      writeScaleMeterColor(c);
      expect(readScaleMeterColor()).toBe(c);
    });
    expect(readScaleMeterCustomHex()).toBe('#e3efe6');
    expect(Object.keys(localStorage).sort()).toEqual([SCALE_METER_COLOR_KEY, SCALE_METER_CUSTOM_KEY, SCALE_METER_MIGRATED_KEY].sort());
    expect(SCALE_METER_COLOR_KEY).toBe('jinwa:scale-meter-color');
  });

  it('自選の値は #RRGGBB を小文字にして持つ・形が違えば作らない', () => {
    expect(scaleMeterCustom('#E3EFE6')).toBe('custom:#e3efe6');
    expect(scaleMeterCustom(' #2e2540 ')).toBe('custom:#2e2540');
    expect(scaleMeterCustom('#fff')).toBeNull();
    expect(scaleMeterCustom('red')).toBeNull();
  });
});

describe('scaleMeterColor: 深い色を選んでいた端末は一度だけ白へ（大王 11-22 裁定②）', () => {
  it.each(SCALE_METER_DARK_COLORS.map(c => [c]))('%s を選んでいた端末は白になり、印が残る', c => {
    localStorage.setItem(SCALE_METER_COLOR_KEY, c);
    expect(readScaleMeterColor()).toBe('white');
    expect(localStorage.getItem(SCALE_METER_COLOR_KEY)).toBe('white');
    expect(localStorage.getItem(SCALE_METER_MIGRATED_KEY)).toBe('1');
  });

  it('移した後にまた深い色を選んだら、そのまま憶える（二度と白へ戻さない）', () => {
    localStorage.setItem(SCALE_METER_COLOR_KEY, 'wine');
    expect(readScaleMeterColor()).toBe('white');
    writeScaleMeterColor('wine');
    expect(readScaleMeterColor()).toBe('wine');
    expect(readScaleMeterColor()).toBe('wine');
  });

  it('読む前に選び直した端末（印がまだ無い）も、選んだ時点で印が付き、読み直しても白へ戻さない', () => {
    writeScaleMeterColor('navy');
    expect(localStorage.getItem(SCALE_METER_MIGRATED_KEY)).toBe('1');
    expect(readScaleMeterColor()).toBe('navy');
  });

  it('明るい色・自選・何も無い端末は変えずに印だけ残す', () => {
    for (const c of ['lightblue', 'beige', 'custom:#e3efe6']) {
      localStorage.clear();
      localStorage.setItem(SCALE_METER_COLOR_KEY, c);
      expect(readScaleMeterColor(), c).toBe(c);
      expect(localStorage.getItem(SCALE_METER_MIGRATED_KEY)).toBe('1');
    }
    localStorage.clear();
    expect(readScaleMeterColor()).toBe('white');
    expect(localStorage.getItem(SCALE_METER_MIGRATED_KEY)).toBe('1');
    expect(localStorage.getItem(SCALE_METER_COLOR_KEY)).toBeNull();
  });

  it('印を書けない環境でも、深い色はこの画面の間は白で描く', () => {
    localStorage.setItem(SCALE_METER_COLOR_KEY, 'navy');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    expect(readScaleMeterColor()).toBe('white');
  });
});

describe('scaleMeterColor: 並びと快捷键', () => {
  it('明るい 3 → 深い 6 の順（深い 6 色はもとの順のまま）', () => {
    expect(SCALE_METER_LIGHT_COLORS).toEqual(['white', 'lightblue', 'beige']);
    expect(SCALE_METER_DARK_COLORS).toEqual(['charcoal', 'navy', 'gray', 'green', 'blue', 'wine']);
    expect(SCALE_METER_COLORS).toEqual([...SCALE_METER_LIGHT_COLORS, ...SCALE_METER_DARK_COLORS]);
  });

  it('自選が無ければ 9 色を回して最後の次は最初', () => {
    let c: ScaleMeterColor = SCALE_METER_COLORS[0];
    const seen: string[] = [];
    for (let i = 0; i < 9; i++) { seen.push(c); c = nextScaleMeterColor(c); }
    expect(seen).toEqual([...SCALE_METER_COLORS]);
    expect(c).toBe('white');
  });

  it('自選を一度でも選んでいれば、ワインの次に自選・自選の次は白', () => {
    expect(nextScaleMeterColor('wine', '#e3efe6')).toBe('custom:#e3efe6');
    expect(nextScaleMeterColor('custom:#e3efe6', '#e3efe6')).toBe('white');
    expect(nextScaleMeterColor('custom:#2e2540', null)).toBe('white');
    expect(nextScaleMeterColor('white', '#e3efe6')).toBe('lightblue');
  });
});

describe('scaleMeterColor: メーターに載せる変数', () => {
  it('何も載せないのは「炭灰」と「既定の白のまま頁が暗い」の 2 つだけ（tokens.css の炭灰が効く）', () => {
    expect(scaleMeterColorVars('charcoal', 'light')).toBeUndefined();
    expect(scaleMeterColorVars('charcoal', 'dark')).toBeUndefined();
    expect(scaleMeterColorVars('white', 'dark')).toBeUndefined();
    expect(scaleMeterColorVars('white', 'light')).toBeDefined();
  });

  it('選んだ色は明暗どちらの頁でも同じ値を全部載せる', () => {
    const all: ScaleMeterColor[] = [...SCALE_METER_COLORS.filter(c => c !== 'charcoal' && c !== 'white'), 'custom:#e3efe6', 'custom:#2e2540'];
    all.forEach(c => {
      const light = scaleMeterColorVars(c, 'light')!;
      expect(Object.keys(light).sort(), c).toEqual(Object.values(SCALE_METER_VAR_NAMES).sort());
      expect(scaleMeterColorVars(c, 'dark'), c).toEqual(light);
    });
  });

  it('既定の白＝純白＋LINE 緑（大王 11-24「① LINE 绿＋白字」「取代默认白」）: 地は #ffffff・字と釦は #111111・安定は #06c755', () => {
    const v = scaleMeterColorVars('white', 'light')!;
    expect(v['--scale-meter-bg-bottom']).toBe('#ffffff');
    expect(v['--scale-meter-bg-top']).toBe('#ffffff');
    expect(v['--scale-meter-text']).toBe('#111111');
    expect(v['--scale-meter-btn-bg']).toBe('#111111');
    expect(v['--scale-meter-ready']).toBe('#06c755');
    expect(v['--scale-meter-moving']).toBe('#ffb300');
    expect(v['--scale-meter-glow']).toBe('0%');
    expect(v['--scale-meter-led']).toBe('0px');
    expect(Object.keys(v).sort()).toEqual(Object.values(SCALE_METER_VAR_NAMES).sort());
    expect(contrastRatio(v['--scale-meter-text'], '#ffffff')).toBeGreaterThanOrEqual(7);
    // 鮮やかな緑は安定だけ（他の状態の数字の色に緑を使わない）
    (['moving', 'taken', 'left', 'zero', 'off'] as const).forEach(k => expect(SCALE_METER_LINE_FACE[k], k).not.toBe('#06c755'));
  });

  it('窓を緑に塗る顔（line）は既定の白を明るい頁で使うときだけ', () => {
    expect(scaleMeterFaceKind('white', 'light')).toBe('line');
    expect(scaleMeterFaceKind('white', 'dark')).toBe('standard');
    const others: ScaleMeterColor[] = [...SCALE_METER_COLORS.filter(c => c !== 'white'), 'custom:#ffffff', 'custom:#e3efe6'];
    others.forEach(c => {
      expect(scaleMeterFaceKind(c, 'light'), c).toBe('standard');
      expect(scaleMeterFaceKind(c, 'dark'), c).toBe('standard');
    });
  });

  it('明るい 2 色（水色・ベージュ）は従来の式のまま（白の置き換えに巻き込まない）', () => {
    expect(SCALE_METER_LIGHT_BASES.lightblue).toBe('#e4edf8');
    expect(SCALE_METER_LIGHT_BASES.beige).toBe('#f2ece0');
    expect(scaleMeterFace('lightblue')).toEqual(deriveScaleMeterFace('#e4edf8'));
    expect(scaleMeterFace('beige')).toEqual(deriveScaleMeterFace('#f2ece0'));
  });

  it('炭灰の全部は tokens.css の値と一字も違わない・変数名も全部 tokens.css に在る', () => {
    const root = tokenValues(':root');
    const dark = tokenValues('.dark');
    const face = scaleMeterFace('charcoal');
    expect(Object.keys(root).length).toBeGreaterThanOrEqual(21);
    (Object.keys(SCALE_METER_VAR_NAMES) as (keyof ScaleMeterFace)[]).forEach(k => {
      const name = SCALE_METER_VAR_NAMES[k];
      expect(root[name], name).toBe(face[k].toLowerCase());
      // .dark は上書きしない（明暗とも同じ値）。上書きするなら同じ値であること
      if (dark[name] !== undefined) expect(dark[name], name).toBe(face[k].toLowerCase());
    });
  });

  it('もとの深い 6 色の 9 個は一つも変えない（大王 v4「原 6 档深色值一个不改」）', () => {
    expect(SCALE_METER_PALETTES).toEqual({
      charcoal: { bgTop: '#383d47', bgBottom: '#262b34', line: '#4d525a', lineStrong: '#62676e', window: '#13161b', windowLine: '#0f1215', track: '#40464f', text: '#d5d6d8', dim: '#999ca1' },
      navy: { bgTop: '#141e30', bgBottom: '#0b1220', line: '#243350', lineStrong: '#33435f', window: '#060b14', windowLine: '#0b111c', track: '#1b2740', text: '#c6d0de', dim: '#707e94' },
      gray: { bgTop: '#464b54', bgBottom: '#333840', line: '#5a5f66', lineStrong: '#6d7278', window: '#1a1d21', windowLine: '#15171a', track: '#4e535b', text: '#d8d9db', dim: '#a8abaf' },
      green: { bgTop: '#2c463b', bgBottom: '#1b3328', line: '#435a4f', lineStrong: '#596d64', window: '#0e1a15', windowLine: '#0b1511', track: '#354e43', text: '#d2d8d5', dim: '#93a09b' },
      blue: { bgTop: '#2c3b5a', bgBottom: '#1a2946', line: '#42506b', lineStrong: '#59657d', window: '#0e1524', windowLine: '#0b111c', track: '#354461', text: '#d2d5dc', dim: '#939bab' },
      wine: { bgTop: '#492f35', bgBottom: '#361e23', line: '#5c454a', lineStrong: '#6f5b60', window: '#1b0f12', windowLine: '#160c0e', track: '#50383e', text: '#d8d3d4', dim: '#a29598' },
    });
    SCALE_METER_DARK_COLORS.forEach(c => expect(scaleMeterFace(c)).toMatchObject(SCALE_METER_PALETTES[c]));
  });

  it('菜単の色見本は板のいちばん広い色（明るい 3 色は元の色そのもの）', () => {
    SCALE_METER_LIGHT_COLORS.forEach(c => expect(scaleMeterSwatch(c)).toBe(SCALE_METER_LIGHT_BASES[c]));
    SCALE_METER_DARK_COLORS.forEach(c => expect(scaleMeterSwatch(c)).toBe(SCALE_METER_PALETTES[c].bgBottom));
  });
});

describe('scaleMeterColor: どの色でも字が読める', () => {
  it.each(SCALE_METER_COLORS.filter(c => c !== 'white').map(c => [c]))('菜単の %s', c => expectReadable(scaleMeterFace(c), c, (SCALE_METER_DARK_COLORS as readonly string[]).includes(c)));

  // 既定の白（LINE 緑）は数字を「塗った窓」の上で読む（styles/entry-compact.css の [data-meter-face='line']）。
  // 安定の白い字は大王が承知で選んだ（11-24「① LINE 绿＋白字」・草稿に「远看会糊」と書いて見せた）＝ 2.2 を下限に釘を刺す
  it('菜単の white（純白＋LINE 緑）: 塗った窓の上の字', () => {
    const f = SCALE_METER_LINE_FACE;
    expect(contrastRatio(f.text, f.bgBottom)).toBeGreaterThanOrEqual(7);
    expect(contrastRatio(f.dim, f.bgBottom)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(f.btnFg, f.btnBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#ffffff', f.ready)).toBeGreaterThanOrEqual(2.2);
    expect(contrastRatio('#2a1a00', f.moving)).toBeGreaterThanOrEqual(7);
    expect(contrastRatio(f.taken, f.window)).toBeGreaterThanOrEqual(7);
    expect(contrastRatio(f.left, f.window)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#03843a', '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  // 草稿 v4 の見本（淡緑・深紫）と、中くらいの色（地を寄せる側）・端の色
  it.each(['#e3efe6', '#2e2540', '#c0504d', '#808080', '#3fa7d6', '#ffff00', '#00ff00', '#ff00ff', '#000000', '#ffffff'].map(c => [c]))('自選 %s', hex => {
    expectReadable(deriveScaleMeterFace(hex), hex);
  });

  it.each(SCALE_METER_PICK_PRESETS.map(c => [c]))('色板のよく使う色 %s', hex => expectReadable(deriveScaleMeterFace(hex), hex));

  it('中くらいの色は地だけ寄せる・十分明るい／暗い色はそのまま', () => {
    expect(safeScaleMeterBase('#e3efe6')).toBe('#e3efe6');
    expect(safeScaleMeterBase('#2e2540')).toBe('#2e2540');
    expect(safeScaleMeterBase('#c0504d')).not.toBe('#c0504d');
  });
});

describe('scaleMeterColor: 色板', () => {
  it('よく使う色は 27 個・重なりなし', () => {
    expect(SCALE_METER_PICK_PRESETS).toHaveLength(27);
    expect(new Set(SCALE_METER_PICK_PRESETS).size).toBe(27);
    SCALE_METER_PICK_PRESETS.forEach(c => expect(c).toMatch(/^#[0-9a-f]{6}$/));
  });

  it('色あい・明るさは HSL と行き来できる（2 本の位置が選んだ色に戻る）', () => {
    expect(hslHex(0, 0, 100)).toBe('#ffffff');
    expect(hslHex(0, 100, 50)).toBe('#ff0000');
    expect(hslHex(120, 100, 25)).toBe('#008000');
    const [h, l] = hexHueLightness(hslHex(210, 40, 60));
    expect(Math.abs(h - 210)).toBeLessThanOrEqual(1);
    expect(Math.abs(l - 60)).toBeLessThanOrEqual(1);
  });
});
