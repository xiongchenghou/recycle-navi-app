import { describe, expect, it } from 'vitest';
import { calcDustDeduction, calcDustRateFromDeduction } from '../utils/calculation';
import { PAD_PARTS_MAX, dustBase, fullPadKeys, padProcessText, dustKgText, dustRateFromKg, isKgDustRate, padCommitValue, padPlusAllowed, padStartValue, padTotal, pressWeightKey } from './fieldWeightPad';

describe('重量の画面鍵盤', () => {
  it('押した直後の最初の数字は前の値を置き換え、続けて打つと足していく', () => {
    expect(pressWeightKey('120.0', '1', true)).toBe('1');
    expect(pressWeightKey('1', '2', false)).toBe('12');
  });
  it('小数点は 1 つだけ・先頭の「.」は「0.」・「0」の後の数字は置き換え', () => {
    expect(pressWeightKey('12.5', '.', false)).toBe('12.5');
    expect(pressWeightKey('', '.', false)).toBe('0.');
    expect(pressWeightKey('99', '.', true)).toBe('0.');
    expect(pressWeightKey('0', '5', false)).toBe('5');
  });
  it('⌫ は 1 字消す（押した直後は全部消す）・クリアは空', () => {
    expect(pressWeightKey('123', '⌫', false)).toBe('12');
    expect(pressWeightKey('123', '⌫', true)).toBe('');
    expect(pressWeightKey('123', 'clear', false)).toBe('');
  });
  it('9 字で止まる', () => {
    expect(pressWeightKey('123456789', '1', false)).toBe('123456789');
  });
  it('0 は空で見せ、離れるとき総重量以外の空は 0・末尾の「.」は落とす', () => {
    expect(padStartValue('0')).toBe('');
    expect(padStartValue('120.0')).toBe('120.0');
    expect(padCommitValue('tare', '')).toBe('0');
    expect(padCommitValue('gross', '')).toBe('');
    expect(padCommitValue('gross', '12.')).toBe('12');
  });
});

describe('「.5」の鍵（C 版・大王 10-23）', () => {
  it('小数が無ければ .5 を足す・空なら 0.5', () => {
    expect(pressWeightKey('12', '.5', false)).toBe('12.5');
    expect(pressWeightKey('', '.5', false)).toBe('0.5');
  });
  it('もう小数があればその小数を .5 に替える（12.3 → 12.5・12. → 12.5）', () => {
    expect(pressWeightKey('12.3', '.5', false)).toBe('12.5');
    expect(pressWeightKey('67.25', '.5', false)).toBe('67.5');
    expect(pressWeightKey('12.', '.5', false)).toBe('12.5');
  });
  it('押した直後（fresh）は前の値を捨てて 0.5', () => {
    expect(pressWeightKey('120.0', '.5', true)).toBe('0.5');
  });
});

describe('ダストを kg で打つ（PC 開単と同じ換算）', () => {
  it('打った kg を率（小数 4 桁）へ。その率で計算し直すと打った kg に戻る', () => {
    for (const [base, kg] of [[900, '100'], [83, '3'], [1234.5, '50.25'], [1000, '50']] as const) {
      const rate = dustRateFromKg(base, kg);
      expect(calcDustDeduction(base, Number(rate), 0)).toBe(Number(kg));
    }
    expect(dustRateFromKg(900, '100')).toBe('11.1111');
  });
  it('🔴 率は小数 4 桁まで（仮計量票の後端が 5 桁以上を 400 で拒否・#1047 A 審査）。PC と同じ値になる', () => {
    for (let base = 1; base <= 30000; base += 997) {
      for (const kg of ['0.01', '3', '50.25', '100', '1234.56']) {
        const rate = dustRateFromKg(base, kg);
        expect(rate.split('.')[1]?.length ?? 0).toBeLessThanOrEqual(4);
        expect(rate).toBe(String(calcDustRateFromDeduction(base, Number(kg))));
      }
    }
    // 1 万 kg 超は ±0.01 ずれ得る（PC と同じ）。格にはこの率が実際に引く kg を出す
    expect(dustRateFromKg(15000, '100')).toBe('0.6667');
    expect(dustKgText(15000, '0.6667')).toBe('100.01');
  });
  it('基礎重量が無い・kg が空なら率 0。基礎重量を超える kg は 100%', () => {
    expect(dustRateFromKg(0, '5')).toBe('0');
    expect(dustRateFromKg(100, '')).toBe('0');
    expect(dustRateFromKg(100, '150')).toBe('100');
  });
  it('切替で見せる kg はいまの率が引いている kg（0 は空）', () => {
    expect(dustKgText(1000, '5')).toBe('50');
    expect(dustKgText(1000, '0')).toBe('');
    expect(dustKgText(0, '5')).toBe('');
    expect(dustBase('1250', '250')).toBe(1000);
  });
  it('小数 3 桁以上の率は kg で打ったもの（kg で見せる）・2 桁までは %', () => {
    expect(isKgDustRate('3.6145')).toBe(true);
    expect(isKgDustRate('11.1111')).toBe(true);
    expect(isKgDustRate('5')).toBe(false);
    expect(isKgDustRate('5.00')).toBe(false);
    expect(isKgDustRate('5.2500')).toBe(false);
  });
});

describe('「＋」で足していく総重量（手套版・同じ品目を何回かに分けて量る）', () => {
  const type = (keys: string[], start = '', fresh = true) => {
    let v = start; let f = fresh;
    for (const k of keys) { v = pressWeightKey(v, k, f); f = false; }
    return v;
  };
  it('🔴 120 ＋ 85 ＋ 60 → 書くのは合計 265 だけ（分けた回数は残さない・2.0 11-10）', () => {
    const v = type(['1', '2', '0', '+', '8', '5', '+', '6', '0']);
    expect(v).toBe('120+85+60');
    expect(padTotal(v)).toBe('265');
    expect(padCommitValue('gross', v)).toBe('265');
  });
  it('🔴 小数の合計に誤差を出さない（0.1＋0.2＝0.3・32.5＋10.25＝42.75）・末尾の 0 は落とす', () => {
    expect(padTotal('0.1+0.2')).toBe('0.3');
    expect(padTotal('32.5+10.25')).toBe('42.75');
    expect(padTotal('12.5+7.5')).toBe('20');
    expect(padTotal('1000.05+0.05')).toBe('1000.1');
  });
  it('🔴 入っている値を押した直後の「＋」は消さずに足し始める（120.0 → 120.0+ → 205）', () => {
    expect(pressWeightKey('120.0', '+', true)).toBe('120.0+');
    expect(padCommitValue('gross', type(['+', '8', '5'], '120.0'))).toBe('205');
  });
  it('足す物が無い「＋」は効かない（空・0・「＋」の直後）・末尾の「.」は落として足す', () => {
    expect(pressWeightKey('', '+', true)).toBe('');
    expect(pressWeightKey('0', '+', false)).toBe('0');
    expect(pressWeightKey('0.', '+', false)).toBe('0.');
    expect(pressWeightKey('120+', '+', false)).toBe('120+');
    expect(pressWeightKey('12.', '+', false)).toBe('12+');
  });
  it('数字・小数点・.5 は最後の 1 回分だけに効く', () => {
    expect(pressWeightKey('120+8', '.', false)).toBe('120+8.');
    expect(pressWeightKey('12.5+8', '.', false)).toBe('12.5+8.');
    expect(pressWeightKey('12.5+8.5', '.', false)).toBe('12.5+8.5');
    expect(pressWeightKey('120+', '.', false)).toBe('120+0.');
    expect(pressWeightKey('120+8.3', '.5', false)).toBe('120+8.5');
    expect(pressWeightKey('120+0', '5', false)).toBe('120+5');
    expect(pressWeightKey('120+123456789', '1', false)).toBe('120+123456789');
  });
  it('⌫ は 1 字ずつ戻る（「＋」も 1 字・前の回の数字へ戻れる）・クリアは全部', () => {
    expect(type(['⌫', '⌫', '⌫'], '120+85', false)).toBe('120');
    expect(pressWeightKey('120+85', 'clear', false)).toBe('');
  });
  it('打ちかけの「＋」で決定しても合計は崩れない（120+ → 120・120+85. → 205）', () => {
    expect(padCommitValue('gross', '120+')).toBe('120');
    expect(padCommitValue('gross', '120+85.')).toBe('205');
    expect(padTotal('')).toBe('');
    expect(padTotal('12.50')).toBe('12.50');
  });
  it(`回数は ${PAD_PARTS_MAX} 回まで（決定してからまた「＋」で続けられる）`, () => {
    const full = Array.from({ length: PAD_PARTS_MAX }, () => '10').join('+');
    expect(pressWeightKey(full, '+', false)).toBe(full);
    expect(pressWeightKey(full, '5', false)).toBe(`${full}5`);
    expect(padCommitValue('gross', full)).toBe(String(10 * PAD_PARTS_MAX));
  });
  it('「＋」は総重量だけ（皮重・ダスト・重量引には出さない）', () => {
    expect((['gross', 'tare', 'dustRate', 'deduction'] as const).map(padPlusAllowed)).toEqual([true, false, false, false]);
  });
});

describe('全画面の電卓（手套版 PR4）', () => {
  it('電卓の並び: 7 8 9 が上・「.5」は無い・「.」がある', () => {
    const keys = fullPadKeys(true).map((x) => x.k);
    expect(keys.slice(0, 3)).toEqual(['7', '8', '9']);
    expect(keys).not.toContain('.5');
    expect(keys).toContain('.');
    expect(keys).toContain('+');
  });
  it('「＋」が出ない欄でも枡の数と位置は同じ（111: 欄を替えても鍵が動かない）', () => {
    const on = fullPadKeys(true);
    const off = fullPadKeys(false);
    expect(off.length).toBe(on.length);
    expect(off.map((x) => x.cls)).toEqual(on.map((x) => x.cls));
    expect(off.find((x) => x.cls === 'plus')?.k).toBeNull();
    expect(off.filter((x) => x.k !== null).map((x) => x.k)).toEqual(on.filter((x) => x.k !== '+').map((x) => x.k));
  });
  it('足している途中の字は「120 + 85 + 60」・「＋」が無ければ出さない', () => {
    expect(padProcessText('120+85+60')).toBe('120 + 85 + 60');
    expect(padProcessText('120+')).toBe('120 +');
    expect(padProcessText('120')).toBeNull();
    expect(padTotal('120+85+60')).toBe('265');
  });
});
