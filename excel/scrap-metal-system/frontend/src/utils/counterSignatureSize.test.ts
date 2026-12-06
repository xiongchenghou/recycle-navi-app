import { describe, expect, it } from 'vitest';
import { isSignatureSmall, isSignatureUsable, summarizeSignature, type SignatureStroke } from './counterFlow';

/*
 * 🔴 草稿 v3.2 M2（大王 10-10 で署名に「一画戻す」を足した便）: 署名がとても小さいときは<b>一行の灰色の案内だけ</b>出し、
 * 「同意して送信」は止めない（老人・手の震える客を拦めない）。「小さい」は 700×240 の論理座標で外接箱が 60×30 未満。
 */
const stroke = (points: Array<[number, number]>): SignatureStroke => points.map(([x, y], i) => ({ x, y, t: i * 10, p: 0.5 }));

describe('isSignatureSmall', () => {
  it('何も書いていなければ小さいとは言わない（案内は書いた後だけ）', () => {
    expect(isSignatureSmall([])).toBe(false);
  });
  it('点や短い一画は小さい', () => {
    expect(isSignatureSmall([stroke([[330, 120], [338, 116], [352, 122]])])).toBe(true);
  });
  it('普通の大きさの署名は小さくない', () => {
    expect(isSignatureSmall([stroke([[60, 170], [200, 80], [400, 150], [620, 110]])])).toBe(false);
  });
  it('一画ずつは小さくても全体が広ければ小さくない（外接箱は全画で見る）', () => {
    expect(isSignatureSmall([stroke([[100, 100], [110, 105]]), stroke([[400, 160], [410, 165]])])).toBe(false);
  });
  it('小さくても送信できる（usable は変えない）', () => {
    const small = [stroke([[330, 120], [338, 116]])];
    expect(isSignatureUsable(summarizeSignature(small, 'touch'))).toBe(true);
  });
});
