import { describe, expect, it } from 'vitest';
import { CURVE_BOX, curveShape, curveTop } from './scaleCurve';

const at = (s: number) => `2026-12-21T10:12:${String(s).padStart(2, '0')}`;
const curve = (points: [number, number][], extra = {}) => ({ startedAt: at(0), endedAt: at(28), points, holds: [{ fromMs: 4000, toMs: 24000 }], atMs: 4000, ...extra });

describe('重さの動きの絵', () => {
  it('目盛りの上は切りのよい数で、一番重い所を切らない', () => {
    expect([0, 10, 30, 6750, 8000, 8010, 25000].map(curveTop)).toEqual([10, 10, 40, 8000, 8000, 10000, 40000]);
  });
  it('止まっていた間は水平のまま、変わる直前だけ斜めにする', () => {
    const s = curveShape(curve([[0, 4000], [4000, 8000], [24000, 0]]), 8000);
    expect(s.line).toBe('56,85 89,85 93.7,20 277.6,20 282.3,150 320,150');
  });
  it('青い帯＝止まっていた間・丸＝記録した時点・字は帯の真ん中', () => {
    const s = curveShape(curve([[0, 4000], [4000, 8000], [24000, 0]]), 8000);
    expect(s.bands).toEqual([{ x: 93.7, w: 188.6 }]);
    expect(s.dot).toEqual({ x: 93.7, y: 20 });
    expect(s.label).toEqual({ x: 188, y: 12 });
  });
  it('重さの字は目盛りの線と重ならない（重なる高さなら線の下へ）', () => {
    const { top, bottom } = CURVE_BOX;
    for (let kg = 10; kg <= 40000; kg += 10) {
      const { label } = curveShape(curve([[0, kg]]), kg);
      for (const grid of [top, (top + bottom) / 2, bottom]) expect(grid <= label.y - 11 || grid >= label.y + 2, `${kg} kg`).toBe(true);
    }
  });
  it('五桁の目盛り（40,000）が左で切れない幅がある', () => {
    expect(CURVE_BOX.left - 6).toBeGreaterThanOrEqual(6 * 7.5); // 11px の数字は画面が広いと 1 字 7.5 まで
  });
  it('端の字は枠の中へ寄せる・長さ 0 でも割れない', () => {
    expect(curveShape(curve([[0, 8000]], { holds: [], atMs: 0 }), 8000).label.x).toBe(86);
    const zero = curveShape({ startedAt: at(0), endedAt: at(0), points: [[0, 30]], atMs: 0 }, 30);
    expect(zero.line).not.toMatch(/NaN|Infinity/);
  });
});
