import { describe, expect, it } from 'vitest';
import { curveShape, curveTop } from './scaleCurve';

const at = (s: number) => `2026-12-21T10:12:${String(s).padStart(2, '0')}`;
const curve = (points: [number, number][], extra = {}) => ({ startedAt: at(0), endedAt: at(28), points, holds: [{ fromMs: 4000, toMs: 24000 }], atMs: 4000, ...extra });

describe('重さの動きの絵', () => {
  it('目盛りの上は切りのよい数で、一番重い所を切らない', () => {
    expect([0, 10, 30, 6750, 8000, 8010, 25000].map(curveTop)).toEqual([10, 10, 40, 8000, 8000, 10000, 40000]);
  });
  it('止まっていた間は水平のまま、変わる直前だけ斜めにする', () => {
    const s = curveShape(curve([[0, 4000], [4000, 8000], [24000, 0]]), 8000);
    expect(s.line).toBe('40,85 75,85 80,20 275,20 280,150 320,150');
  });
  it('青い帯＝止まっていた間・丸＝記録した時点・字は帯の真ん中', () => {
    const s = curveShape(curve([[0, 4000], [4000, 8000], [24000, 0]]), 8000);
    expect(s.bands).toEqual([{ x: 80, w: 200 }]);
    expect(s.dot).toEqual({ x: 80, y: 20 });
    expect(s.label).toEqual({ x: 180, y: 12 });
  });
  it('端の字は枠の中へ寄せる・長さ 0 でも割れない', () => {
    expect(curveShape(curve([[0, 8000]], { holds: [], atMs: 0 }), 8000).label.x).toBe(70);
    const zero = curveShape({ startedAt: at(0), endedAt: at(0), points: [[0, 30]], atMs: 0 }, 30);
    expect(zero.line).not.toMatch(/NaN|Infinity/);
  });
});
