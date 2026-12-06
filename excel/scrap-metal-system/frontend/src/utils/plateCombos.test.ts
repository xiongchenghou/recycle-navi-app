import { describe, expect, it } from 'vitest';
import { currentPlateField, formatPlateNumber, historyItems, isApplicableCombo, plateFieldStatus, shortComboDate, HISTORY_LIMIT } from './plateCombos';

const v = (region = '', plateClass = '', kana = '') => ({ region, plateClass, kana });

describe('plateCombos', () => {
  it('次に埋める欄: 焦点の欄が空ならそこ、無ければ 地域→分類→かな の最初の空き', () => {
    expect(currentPlateField(v(), null)).toBe('region');
    expect(currentPlateField(v('相模'), null)).toBe('plateClass');
    expect(currentPlateField(v('相模'), 'kana')).toBe('kana');
    expect(currentPlateField(v('相模', '100'), 'region')).toBe('kana');
    expect(currentPlateField(v('相模', '100', 'さ'), null)).toBeNull();
    expect(plateFieldStatus('region', v('相模'), null)).toBe('done');
    expect(plateFieldStatus('kana', v('相模'), null)).toBe('empty');
  });

  it('車牌の番号: 4 桁は 12-34、3 桁以下は頭を・で埋める', () => {
    expect(formatPlateNumber('1234')).toBe('12-34');
    expect(formatPlateNumber('123')).toBe('・123');
    expect(formatPlateNumber('7')).toBe('・・・7');
    expect(formatPlateNumber('')).toBe('');
    expect(formatPlateNumber(undefined)).toBe('');
  });

  it('カメラの組は先頭・同じ組の記録は重ねない・3 つまで', () => {
    const combos = [
      { region: '相模', plateClass: '100', kana: 'さ', uses: 3 },
      { region: '多摩', plateClass: '300', kana: 'ね', uses: 2 },
      { region: '品川', plateClass: '500', kana: 'あ', uses: 1 },
      { region: '横浜', plateClass: '330', kana: 'ふ', uses: 1 },
      { region: '湘南', plateClass: '400', kana: 'め', uses: 1 },
    ];
    const items = historyItems(combos, { region: '多摩', plateClass: '300', kana: 'ね' });
    expect(items.map(i => `${i.kind}:${i.region}`)).toEqual(['camera:多摩', 'record:相模', 'record:品川']);
    expect(items).toHaveLength(HISTORY_LIMIT);
    // カメラが 3 つ揃わなければ並べない（半端な組で欄を埋めない）
    expect(historyItems([], { region: '多摩', plateClass: '', kana: 'ね' })).toEqual([]);
  });

  it('今の検査を通らない組は出さない（外れたかな「へ」・字の分類・知らない地域）——押すと混ざった組になるため（#1763）', () => {
    expect(isApplicableCombo(v('相模', '100', 'さ'))).toBe(true);
    expect(isApplicableCombo(v('相模', '100', 'へ'))).toBe(false);
    expect(isApplicableCombo(v('相模', 'A00', 'さ'))).toBe(false);
    expect(isApplicableCombo(v('相模', '1000', 'さ'))).toBe(false);
    expect(isApplicableCombo(v('どこか', '100', 'さ'))).toBe(false);
    const combos = [
      { region: '相模', plateClass: '100', kana: 'へ', uses: 9 },
      { region: '多摩', plateClass: '300', kana: 'ね', uses: 2 },
    ];
    expect(historyItems(combos, { region: '相模', plateClass: '100', kana: 'へ' }).map(i => `${i.kind}:${i.kana}`)).toEqual(['record:ね']);
  });

  it('日付: 今年は月/日、それ以外は年/月', () => {
    const today = new Date(2026, 10, 19);
    expect(shortComboDate('2026-11-02', today)).toBe('11/02');
    expect(shortComboDate('2025-08-30', today)).toBe('2025/08');
    expect(shortComboDate(null, today)).toBe('');
  });
});
