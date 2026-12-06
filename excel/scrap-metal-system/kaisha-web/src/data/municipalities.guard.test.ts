import { describe, expect, it } from 'vitest';
import { MUNICIPALITIES } from './municipalities.generated';

/**
 * 生成物の形を機械で固定する。数え方は「対象が N 件あって、そのうち壊れた物が 0」——
 * 0 件と「1 つも数えなかった」を区別するために母数も断言する。
 */
describe('municipalities.generated（総務省 R6.1.1 → 5 桁）', () => {
  const prefs = Object.keys(MUNICIPALITIES);
  const all = prefs.flatMap((p) => MUNICIPALITIES[p].map((m) => ({ ...m, pref: p })));

  it('47 都道府県ぶんあり、全体で 1,700〜2,100 件（市区町村 + 政令市の区）', () => {
    expect(prefs).toHaveLength(47);
    expect(all.length).toBeGreaterThan(1700);
    expect(all.length).toBeLessThan(2100);
  });

  it('code は 5 桁で、先頭 2 桁が所属の都道府県と一致し、重複しない', () => {
    for (const m of all) {
      expect(m.code, m.name).toMatch(/^\d{5}$/);
      expect(m.code.slice(0, 2), m.name).toBe(m.pref);
    }
    expect(new Set(all.map((m) => m.code)).size).toBe(all.length);
  });

  it('政令指定都市の区は wardOf を持ち、その市が同じ都道府県の直前に居る', () => {
    const wards = all.filter((m) => m.wardOf);
    expect(wards.length).toBeGreaterThan(150);
    for (const w of wards) {
      const list = MUNICIPALITIES[w.pref];
      const city = list.find((m) => m.code === w.wardOf);
      expect(city, `${w.name} の親 ${w.wardOf}`).toBeDefined();
      expect(city!.wardOf).toBeUndefined();
      expect(list.indexOf(city!)).toBeLessThan(list.indexOf(list.find((m) => m.code === w.code)!));
    }
  });

  it('【陽性対照】平塚市 14203 / 横浜市西区 14103（wardOf 14100）/ 千代田区 13101（区だが特別区なので親なし）', () => {
    const kanagawa = MUNICIPALITIES['14'];
    expect(kanagawa.find((m) => m.code === '14203')).toMatchObject({ name: '平塚市', kana: 'ヒラツカシ' });
    expect(kanagawa.find((m) => m.code === '14103')).toMatchObject({ name: '横浜市西区', wardOf: '14100' });
    expect(kanagawa.find((m) => m.code === '14100')).toMatchObject({ name: '横浜市' });
    const tokyo = MUNICIPALITIES['13'];
    expect(tokyo.find((m) => m.code === '13101')).toMatchObject({ name: '千代田区' });
    expect(tokyo.find((m) => m.code === '13101')!.wardOf).toBeUndefined();
  });

  it('kana は全角カタカナ（半角カナが残っていない）', () => {
    for (const m of all) {
      expect(m.kana, m.name).not.toMatch(/[｡-ﾟ]/);
      expect(m.kana, m.name).toMatch(/^[ァ-ヶー・]+$/);
    }
  });
});
