// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { isBetterMatch, matchProduct, matchScore, rankProductMatches } from './productSearch';
import { idOf, PRODUCTS } from './productSearch.fixture';
import { LEARN_CHANGED_EVENT, appendLearn, learnedBoost, writeLearnLog, parseLearnLog, learnKey, normalizeLearnQuery, type LearnEntry } from './productQueryLearn';
import { normalizeRomaji, stripTones } from './productSearchRomaji';

const rank = (q: string, learned?: ReadonlyMap<number, number>) =>
  rankProductMatches(PRODUCTS, q, undefined, { learned }).map((p) => p.name);
const top3 = (q: string, learned?: ReadonlyMap<number, number>) => rank(q, learned).slice(0, 3);
const NOW = Date.UTC(2026, 9, 18);

/** 「この人は tie で 鉄くず を 3 回選んだ」型の学習記録 */
function history(query: string, name: string, times = 3): LearnEntry[] {
  let e: LearnEntry[] = [];
  const p = PRODUCTS.find((x) => x.name === name)!;
  for (let i = 0; i < times; i++) e = appendLearn(e, query, p, NOW - i * 1000);
  return e;
}

describe('大王の例 — 鉄くず（目標が前 3 に入る）', () => {
  for (const q of ['ti', 'tie', 'tetsukuzu']) {
    it(`「${q}」`, () => expect(top3(q)).toContain('鉄くず'));
  }
  it('「t」は鉄・銅・タンクなど t で始まる品が多く、その人の選択履歴で 1 位になる', () => {
    const learned = learnedBoost(history('tie', '鉄くず'), 't', NOW);
    expect(rank('t', learned)[0]).toBe('鉄くず');
  });
});

describe('大王の例 — 上雑品', () => {
  for (const q of ['shangzapin', 'szp', 'jyouzapin', 'jyozapin', 'jzp', 'jouzappin']) {
    it(`「${q}」`, () => expect(top3(q)).toContain('上雑品'));
  }
  it('🔴 真ん中から打つ `zapin` は従来どおり当たる（全件に含まれる）', () => {
    expect(rank('zapin')).toContain('上雑品');
    expect(rank('zappin')).toContain('上雑品');
  });
  it('工業上雑品より上雑品が先（前方一致が部分一致の上）', () => {
    expect(rank('shangzapin').indexOf('上雑品')).toBeLessThan(rank('shangzapin').indexOf('工業上雑品'));
  });
});

describe('大王の例 — 給湯器', () => {
  for (const q of ['ge', 'gei', 'geitangqi', 'gtq', 'ky', 'kyu', 'kyuu', 'kyuutouki', 'kyutoki', 'ktk']) {
    it(`「${q}」`, () => expect(top3(q)).toContain('給湯器'));
  }
  for (const q of ['g', 'k']) {
    it(`「${q}」は上位 4 件に入る`, () => expect(rank(q).slice(0, 4)).toContain('給湯器'));
  }
});

describe('英語・越南語', () => {
  it('アルミ缶: 完全・前方・声調つき/なし・訳語', () => {
    for (const q of ['aluminum', 'alumin', 'nhom', 'nhôm', 'lon']) {
      expect(rank(q), q).toContain('アルミ缶');
    }
    expect(top3('can')).toContain('アルミ缶');
  });
  it('給湯器: 英語・越南語の完全・前方・首字母・声調なし', () => {
    for (const q of ['water heater', 'waterheater', 'water', 'wh', 'may nuoc nong', 'máy nước nóng', 'mnn']) {
      expect(top3(q), q).toContain('給湯器');
    }
  });
  it('基板: 英語・越南語', () => {
    for (const q of ['circuit board', 'circuit', 'cb', 'bo mach', 'bomach', 'bm', 'bo mạch']) {
      expect(top3(q), q).toContain('基板A');
    }
  });
  it('銅: dong と đồng は同じ結果（声調を落として当てる）', () => {
    expect(rank('dong')).toEqual(rank('đồng'));
    expect(rank('dong')).toContain('ピカ銅');
    expect(rank('copper')[0]).toBe('ピカ銅');
  });
  it('matchProduct: 越南語の声調なしでも当たる', () => {
    expect(matchProduct('アルミ缶', 'nhom')).toBe(true);
    expect(matchProduct('アルミ缶', 'xyz')).toBe(false);
  });
});

describe('ゆれ吸収は索引と検索語の両側で同じ形にそろえる', () => {
  it('normalizeRomaji', () => {
    expect(normalizeRomaji('jyouzapin')).toBe(normalizeRomaji('jozapin'));
    expect(normalizeRomaji('tsu')).toBe(normalizeRomaji('tu'));
    expect(normalizeRomaji('shi')).toBe(normalizeRomaji('si'));
    expect(normalizeRomaji('chi')).toBe(normalizeRomaji('ti'));
    expect(normalizeRomaji('fu')).toBe(normalizeRomaji('hu'));
    expect(normalizeRomaji('kyuu')).toBe(normalizeRomaji('kyu'));
    expect(normalizeRomaji('ou')).toBe(normalizeRomaji('oo'));
  });
  it('stripTones', () => {
    expect(stripTones('đồng')).toBe('dong');
    expect(stripTones('Đồng Hồ')).toBe('Dong Ho');
    expect(stripTones('abc')).toBe('abc');
  });
});

describe('学習ランキング', () => {
  const t = PRODUCTS.find((p) => p.name === '鉄くず（コイル）')!;

  it('同じ人・同じ入力で選んだ商品が上がる', () => {
    const before = rank('tie');
    expect(before[0]).not.toBe('鉄くず（コイル）');
    const learned = learnedBoost(appendLearn([], 'tie', t, NOW), 'tie', NOW);
    expect(rank('tie', learned)[0]).toBe('鉄くず（コイル）');
  });
  it('延長した語の記録は短い入力にも効く（tie で選ぶ人は t でも上がる）', () => {
    const learned = learnedBoost(appendLearn([], 'tie', t, NOW), 't', NOW);
    expect(rank('t', learned)[0]).toBe('鉄くず（コイル）');
  });
  it('別の人（記録なし）は影響を受けない', () => {
    const other = learnedBoost([], 'tie', NOW);
    expect(rank('tie', other)).toEqual(rank('tie'));
    expect(learnKey('jinwa:product-selector:prefs:aaa')).not.toBe(learnKey('jinwa:product-selector:prefs:bbb'));
    expect(learnKey('jinwa:product-selector:prefs:aaa')).toContain(':qpicks:');
  });
  it('記録が壊れている・空・null のときは従来の並び（例外なし）', () => {
    for (const raw of [null, '', '{bad', '{}', '[1,2]', '[["x","y","z"]]', '[["tie",1.5,1]]']) {
      const entries = parseLearnLog(raw, NOW);
      expect(entries).toEqual([]);
      expect(rank('tie', learnedBoost(entries, 'tie', NOW))).toEqual(rank('tie'));
    }
  });
  it('🔴 品名と完全に同じ入力は、学習で押し下げられない', () => {
    const learned = learnedBoost(history('鉄くず', '鉄くず（コイル）', 20), '鉄くず', NOW);
    // 学習の記録は「入力語 → 選んだ商品」。完全一致 100 は別の档なので追い越されない
    const learnedViaLongQuery = new Map<number, number>([[t.id, 99]]);
    expect(rank('鉄くず', learnedViaLongQuery)[0]).toBe('鉄くず');
    expect(rank('鉄くず', learned)[0]).toBe('鉄くず');
  });
  it('🔴 前方一致 90 を、部分一致 80 の学習が追い越さない', () => {
    const boostSub = new Map<number, number>([[idOf('工業雑品A'), 50]]);
    // 「雑品」: アルミ雑品(部分一致 80) より前方一致の候補が無いので、前方一致する名前で確かめる
    const r = rankProductMatches(
      [{ id: 1, name: '雑線A' }, { id: 2, name: 'アルミ雑線' }],
      '雑線',
      undefined,
      { learned: new Map([[2, 50]]) },
    );
    expect(r.map((x) => x.name)).toEqual(['雑線A', 'アルミ雑線']);
    expect(boostSub.size).toBe(1);
  });
  it('入力が品名そのものなら記録しない・入力語の畳み込みは大小全半角声調ゆれを吸収', () => {
    expect(appendLearn([], '鉄くず', { id: 1, name: '鉄くず' }, NOW)).toEqual([]);
    expect(appendLearn([], '  ', { id: 1, name: '鉄くず' }, NOW)).toEqual([]);
    expect(normalizeLearnQuery('ＴＩＥ')).toBe(normalizeLearnQuery('tie'));
    expect(normalizeLearnQuery('Jyouzapin')).toBe(normalizeLearnQuery('jozapin'));
  });
  it('古い記録（窓の外）は数えない', () => {
    const old = appendLearn([], 'tie', t, NOW - 200 * 86400000);
    expect(learnedBoost(old, 'tie', NOW).size).toBe(0);
  });
});

describe('レビュー指摘の修正（#912）', () => {
  it('複合語の読みを足しても、字ごとの従来の綴り（zatsuhin）は残る', () => {
    for (const q of ['zatsuhin', 'jouzatsuhin']) {
      expect(rank(q), q).toContain('上雑品');
    }
    expect(top3('jouzappin')).toContain('上雑品');
  });

  it('isBetterMatch は rankProductMatches と同じ口径（学習は同档だけ・完全一致は追い越されない）', () => {
    expect(isBetterMatch({ score: 70, learn: 2 }, { score: 75, learn: 0 })).toBe(true); // 同じ 70 档
    expect(isBetterMatch({ score: 60, learn: 9 }, { score: 70, learn: 0 })).toBe(false); // 档が違う
    expect(isBetterMatch({ score: 90, learn: 0 }, { score: 100, learn: 9 })).toBe(false); // 完全一致は独立の档
    expect(isBetterMatch({ score: 70, learn: 1 }, { score: 70, learn: 1 })).toBe(false);
  });

  it('分類をまたぐ Enter の的: 全体の最良は rankProductMatches の先頭と一致する', () => {
    const q = 'ti';
    const learned = learnedBoost(history('ti', '鉄くず'), q, NOW);
    const head = rankProductMatches(PRODUCTS, q, undefined, { learned })[0];
    let best: { p: (typeof PRODUCTS)[number]; score: number; learn: number } | null = null;
    for (const p of PRODUCTS) {
      if (!matchProduct(p.name, q)) continue;
      const cand = { p, score: matchScore(p.name, q), learn: learned.get(p.id) ?? 0 };
      if (!best || isBetterMatch(cand, best)) best = cand;
    }
    expect(best!.p.name).toBe(head.name);
  });

  it('学習を書くと変更通知が出る（開単の品名欄が弾窓の学習を拾う）', async () => {
    const seen: string[] = [];
    const on = (e: Event) => seen.push((e as CustomEvent<string>).detail);
    window.addEventListener(LEARN_CHANGED_EVENT, on);
    writeLearnLog('k:qpicks:x', []);
    await Promise.resolve();
    window.removeEventListener(LEARN_CHANGED_EVENT, on);
    expect(seen).toEqual(['k:qpicks:x']);
  });
});
