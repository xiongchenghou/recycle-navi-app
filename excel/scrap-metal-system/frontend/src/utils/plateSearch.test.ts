import { describe, expect, it } from 'vitest';
import { FREQUENT_REGIONS, PLATE_REGIONS, VALID_PLATE_KANA } from './plateValidation';
import { KANA_FLAT } from './kanaTable';
import { FALLBACK_PLATE_CLASSES, PLATE_ENTRY_SUGGESTION_LIMITS, REGION_PINYIN, REGION_READINGS, SUGGESTED_CLASS_LIMIT, SUGGESTED_REGION_LIMIT, matchKanaRomaji, rankPlateSuggestions, searchRegions, toHiraganaKana } from './plateSearch';

const ALL_REGIONS = PLATE_REGIONS.flatMap((g) => g.regions);

/**
 * 国土交通省の地名表示（2025-05 の十勝・日光・江戸川・安曇野・南信州、彦根まで）。
 * 大王 2026-10-14「袖ケ浦が選べない」—— 表が 121 件で 18 件欠けていた。
 */
const MLIT_REGIONS_ADDED_2026_10_14 = ['苫小牧', '知床', '十勝', '弘前', '白河', '日光', '袖ヶ浦', '市原', '江戸川',
  '上越', '安曇野', '南信州', '伊勢志摩', '彦根', '飛鳥', '出雲', '高松', '奄美'];

describe('PLATE_REGIONS —— 国交省の地名を欠かさない', () => {
  it('現行の地名表示 139 件がすべて在り、重複が無い', () => {
    expect(MLIT_REGIONS_ADDED_2026_10_14.filter((r) => !ALL_REGIONS.includes(r))).toEqual([]);
    expect(new Set(ALL_REGIONS).size).toBe(ALL_REGIONS.length);
    expect(ALL_REGIONS.length).toBe(139);
  });

  it('袖ヶ浦は 大ケ・小ヶ・読み・ローマ字のどれで打っても出る', () => {
    for (const q of ['袖ケ浦', '袖ヶ浦', '袖', 'そでがうら', 'ソデ', 'sodegaura']) {
      expect(searchRegions(q), q).toContain('袖ヶ浦');
    }
  });
});

describe('REGION_READINGS —— 地名の読み（検索の唯一の出どころ）', () => {
  it('地名表の全部に読みがある（母数 139・欠けたら検索から漏れる）', () => {
    expect(ALL_REGIONS.length).toBeGreaterThanOrEqual(139);
    const missing = ALL_REGIONS.filter((r) => !REGION_READINGS[r]);
    expect(missing).toEqual([]);
  });
});

describe('searchRegions —— 漢字・ひらがな・カタカナ・ローマ字', () => {
  it.each([
    ['横', '横浜'], ['よこ', '横浜'], ['ヨコ', '横浜'], ['yoko', '横浜'], ['yok', '横浜'],
    ['sag', '相模'], ['sagami', '相模'], ['shou', '湘南'], ['syou', '湘南'], ['tsuku', 'つくば'],
    ['nari', '成田'], ['hachio', '八王子'],
  ])('%s → %s を含む', (q, expected) => {
    expect(searchRegions(q)).toContain(expected);
  });

  it('空なら全部（表の順）', () => {
    expect(searchRegions('')).toEqual(ALL_REGIONS);
  });

  it('当たらなければ空', () => {
    expect(searchRegions('xyzq')).toEqual([]);
  });

  it('前方一致だけ（途中の字では拾わない）—— 「浜」で横浜を拾わないのは漢字の部分一致のほう', () => {
    expect(searchRegions('hama')).toContain('浜松');
    expect(searchRegions('hama')).not.toContain('横浜');
  });
});

describe('searchRegions —— 拼音（中文の操作員向け・Q-10 追加 2026-09-26）', () => {
  it.each([
    ['hengbang', '横浜'], ['hengb', '横浜'], ['hb', '横浜'], ['xiangmo', '相模'], ['xm', '相模'],
    ['bawangzi', '八王子'], ['bwz', '八王子'], ['jingdu', '京都'], ['qianye', '千葉'], ['bai', '柏'],
    ['sanchong', '三重'], ['zhahuang', '札幌'],
    // あいまい音: 顧客検索と同じ折り畳み（zh→z・sh→s・ing→in）
    ['zahuang', '札幌'], ['xiangnan', '湘南'],
  ])('%s → %s を含む', (q, expected) => {
    expect(searchRegions(q)).toContain(expected);
  });

  it('ローマ字は今までどおり（yokohama・yoko）', () => {
    expect(searchRegions('yokohama')).toContain('横浜');
    expect(searchRegions('yoko')).toContain('横浜');
  });

  it('拼音の首字母で余計な地名を拾いすぎない（hb は横浜のほか数件まで）', () => {
    expect(searchRegions('hb').length).toBeLessThanOrEqual(5);
  });

  it('漢字の地名は全部拼音を持つ（ひらがなの 4 つだけ例外）・表に無い地名を載せない', () => {
    const regions = Object.keys(REGION_READINGS);
    const missing = regions.filter((r) => /[\u4e00-\u9fff]/.test(r) && !REGION_PINYIN[r]);
    expect(missing).toEqual([]);
    expect(Object.keys(REGION_PINYIN).filter((r) => !regions.includes(r))).toEqual([]);
    expect(regions.filter((r) => !REGION_PINYIN[r]).sort()).toEqual(['いわき', 'つくば', 'とちぎ', 'なにわ'].sort());
  });
});

describe('matchKanaRomaji —— ローマ字 → 車牌のかな（表で全行）', () => {
  // [入力, 確定するかな（無ければ null）, 候補（ハイライトする字）]
  it.each([
    // あ行（お は車牌に無い）
    ['a', 'あ', ['あ']], ['i', 'い', ['い']], ['u', 'う', ['う']], ['e', 'え', ['え']], ['o', null, []],
    // か行
    ['k', null, ['か', 'き', 'く', 'け', 'こ']], ['ka', 'か', ['か']], ['ki', 'き', ['き']], ['ku', 'く', ['く']], ['ke', 'け', ['け']], ['ko', 'こ', ['こ']],
    // さ行（し は車牌に無い）
    ['s', null, ['さ', 'す', 'せ', 'そ']], ['sa', 'さ', ['さ']], ['su', 'す', ['す']], ['se', 'せ', ['せ']], ['so', 'そ', ['そ']], ['shi', null, []], ['si', null, []],
    // た行（chi/ti・tsu/tu）
    ['t', null, ['た', 'ち', 'つ', 'て', 'と']], ['ta', 'た', ['た']], ['chi', 'ち', ['ち']], ['ti', 'ち', ['ち']], ['tsu', 'つ', ['つ']], ['tu', 'つ', ['つ']], ['te', 'て', ['て']], ['to', 'と', ['と']],
    ['ts', 'つ', ['つ']], ['ch', 'ち', ['ち']],
    // な行（ん は車牌に無い）
    ['n', null, ['な', 'に', 'ぬ', 'ね', 'の']], ['na', 'な', ['な']], ['ni', 'に', ['に']], ['nu', 'ぬ', ['ぬ']], ['ne', 'ね', ['ね']], ['no', 'の', ['の']], ['nn', null, []],
    // は行（fu/hu）
    // は行（fu/hu）。へ は車牌に使わない（2026-09-26）
    ['h', null, ['は', 'ひ', 'ふ', 'ほ']], ['ha', 'は', ['は']], ['hi', 'ひ', ['ひ']], ['fu', 'ふ', ['ふ']], ['hu', 'ふ', ['ふ']], ['he', null, []], ['ho', 'ほ', ['ほ']], ['f', 'ふ', ['ふ']],
    // ま行
    ['m', null, ['ま', 'み', 'む', 'め', 'も']], ['ma', 'ま', ['ま']], ['mi', 'み', ['み']], ['mu', 'む', ['む']], ['me', 'め', ['め']], ['mo', 'も', ['も']],
    // や行
    ['y', null, ['や', 'ゆ', 'よ']], ['ya', 'や', ['や']], ['yu', 'ゆ', ['ゆ']], ['yo', 'よ', ['よ']],
    // ら行（大王の例）
    ['r', null, ['ら', 'り', 'る', 'れ', 'ろ']], ['ra', 'ら', ['ら']], ['ri', 'り', ['り']], ['ru', 'る', ['る']], ['re', 'れ', ['れ']], ['ro', 'ろ', ['ろ']],
    // わ行
    ['w', null, ['わ', 'を']], ['wa', 'わ', ['わ']], ['wo', 'を', ['を']],
    // 車牌に無い・形が違う
    ['ji', null, []], ['q', null, []], ['', null, []],
  ] as const)('%s → %s', (input, determined, candidates) => {
    const m = matchKanaRomaji(input);
    expect(m.determined).toBe(determined);
    expect([...m.candidates].sort()).toEqual([...candidates].sort());
  });

  it('大文字でも同じ', () => {
    expect(matchKanaRomaji('RE').determined).toBe('れ');
  });

  it('🔴 候補は車牌に使えるかなの中からしか出ない（お・し・へ・ん を選ばせない）', () => {
    for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
      for (const second of ['', ...'aiueo']) {
        const m = matchKanaRomaji(letter + second);
        m.candidates.forEach((k) => expect(VALID_PLATE_KANA).toContain(k));
        if (m.determined) expect(KANA_FLAT).toContain(m.determined);
      }
    }
  });

  it('車牌に使えるかなは全部、どれかのローマ字で確定できる', () => {
    const reachable = new Set<string>();
    for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
      for (const rest of ['', ...'aiueo', 'hi', 'su', 'u']) {
        const d = matchKanaRomaji(letter + rest).determined;
        if (d) reachable.add(d);
      }
    }
    expect(KANA_FLAT.filter((k) => !reachable.has(k))).toEqual([]);
  });
});

describe('toHiraganaKana —— カタカナで打っても同じ', () => {
  it.each([['レ', 'れ'], ['ワ', 'わ'], ['ヲ', 'を'], ['れ', 'れ'], ['a', 'a']])('%s → %s', (input, expected) => {
    expect(toHiraganaKana(input)).toBe(expected);
  });
});

describe('rankPlateSuggestions —— 「よく使う」＝ 真のデータ → 足りなければ穴埋め（BOARD #45）', () => {
  it('答えが無い（通信前・失敗）でも穴埋めだけで出る —— 空の欄を作らない', () => {
    const s = rankPlateSuggestions(null);
    expect(s.classes).toEqual(FALLBACK_PLATE_CLASSES.slice(0, SUGGESTED_CLASS_LIMIT));
    expect(s.regions).toEqual([...FREQUENT_REGIONS]);
  });

  it('🔴 穴埋めは今よく使う値を持つ（580 が常用に出ない件・大王 2026-10-11）', () => {
    expect(FALLBACK_PLATE_CLASSES).toContain('580');
    expect(FALLBACK_PLATE_CLASSES).toHaveLength(PLATE_ENTRY_SUGGESTION_LIMITS.classes);
    expect(new Set(FALLBACK_PLATE_CLASSES).size).toBe(FALLBACK_PLATE_CLASSES.length);
  });

  it('🔴 開単の車牌詳細は枠が多い: 分類 18・地域 20（真のデータがあればその数まで出る）', () => {
    const classes = Array.from({ length: 25 }, (_, i) => String(100 + i));
    const regions = ['湘南', '相模', '横浜', '川崎', '多摩', '品川', '八王子', '千葉', '成田', '川口', '沼津', '名古屋',
      '足立', '富士山', '和泉', '高知', '春日部', '大宮', '江東', '滋賀', '札幌'];
    const wide = rankPlateSuggestions({ classes, regions }, PLATE_ENTRY_SUGGESTION_LIMITS);
    expect(wide.classes).toEqual(classes.slice(0, 18));
    expect(wide.regions).toEqual(regions.slice(0, 20));
    // 既定（他の小さな選択欄）は従来どおり 12／16
    const narrow = rankPlateSuggestions({ classes, regions });
    expect(narrow.classes).toHaveLength(12);
    expect(narrow.regions).toHaveLength(16);
  });

  it('真のデータが先、穴埋めは重複を除いて後ろへ。分類は 12・地域は 16 まで', () => {
    const s = rankPlateSuggestions({ classes: ['480', '300', '222'], regions: ['八王子', '相模'] });
    expect(s.classes.slice(0, 3)).toEqual(['480', '300', '222']);
    expect(s.classes).toHaveLength(SUGGESTED_CLASS_LIMIT);
    expect(new Set(s.classes).size).toBe(s.classes.length);
    expect(s.regions.slice(0, 2)).toEqual(['八王子', '相模']);
    expect(s.regions).toHaveLength(SUGGESTED_REGION_LIMIT);
  });

  it('車牌に使えない値（地名表に無い・分類の形が違う）は捨てる', () => {
    const s = rankPlateSuggestions({ classes: ['ABC', '0'], regions: ['どこか'] });
    expect(s.classes).not.toContain('ABC');
    expect(s.regions).not.toContain('どこか');
  });
});
