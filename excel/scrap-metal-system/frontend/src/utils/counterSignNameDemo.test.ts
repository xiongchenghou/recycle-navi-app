import { describe, expect, it } from 'vitest';
import {
  SIGN_NAME_H, SIGN_NAME_STROKES, SIGN_NAME_W,
  buildSignNameGeometry, sampleStrokePath, signNameEase, signNameFrameAt, signNameSchedule, signNameWidthAt,
} from './counterSignNameDemo';
import { SIGN_MINI_WRITE } from './counterSignMiniDemo';

/* 署名の見本「佐藤 金属」（D 草稿 5T2UXFzWBYiw6eSKhe4dWc・大王 2026-10-26。10-27 から小窓で書く） */
describe('counterSignNameDemo', () => {
  const geo = buildSignNameGeometry();
  const tm = { writeMs: 9000, gapMs: [70, 200, 350] as const, strokeBaseMs: 40 };

  it('佐 7・藤 18・金 8・属 12 の 45 画', () => {
    expect(SIGN_NAME_STROKES.map(c => c.length)).toEqual([7, 18, 8, 12]);
    expect(geo).toHaveLength(45);
    expect(geo.map(s => s.char)).toEqual([...Array(7).fill(0), ...Array(18).fill(1), ...Array(8).fill(2), ...Array(12).fill(3)]);
  });

  it.each([['長め', tm], ['小窓', SIGN_MINI_WRITE]] as const)('%s: 最初の画は 0 から・最後の画がちょうど書く時間で終わる・画は重ならない', (_l, timing) => {
    const sch = signNameSchedule(geo, timing);
    expect(sch[0].startMs).toBe(0);
    const last = sch[sch.length - 1];
    expect(last.startMs + last.durMs).toBeCloseTo(timing.writeMs, 6);
    for (let i = 1; i < sch.length; i++) expect(sch[i].startMs).toBeGreaterThan(sch[i - 1].startMs + sch[i - 1].durMs);
  });

  it('間は 画と画 < 字と字 < 姓と名、長い画ほど時間を使う', () => {
    const sch = signNameSchedule(geo, tm);
    const gap = (i: number) => sch[i].startMs - (sch[i - 1].startMs + sch[i - 1].durMs);
    expect(gap(1)).toBeCloseTo(tm.gapMs[0], 6);        // 佐の中
    expect(gap(7)).toBeCloseTo(tm.gapMs[1], 6);        // 佐 → 藤
    expect(gap(25)).toBeCloseTo(tm.gapMs[2], 6);       // 藤 → 金（姓と名の間）
    expect(gap(33)).toBeCloseTo(tm.gapMs[1], 6);       // 金 → 属
    const longest = geo.reduce((a, s, i) => (s.len > geo[a].len ? i : a), 0);
    const shortest = geo.reduce((a, s, i) => (s.len < geo[a].len ? i : a), 0);
    expect(sch[longest].durMs).toBeGreaterThan(sch[shortest].durMs);
  });

  it('一画の中は 遅い → 速い → 遅い', () => {
    expect(signNameEase(0)).toBe(0);
    expect(signNameEase(1)).toBe(1);
    expect(signNameEase(0.5)).toBeCloseTo(0.5, 9);
    expect(signNameEase(0.1)).toBeLessThan(0.1);
    expect(signNameEase(0.9)).toBeGreaterThan(0.9);
    expect(signNameEase(0.55) - signNameEase(0.45)).toBeGreaterThan(0.1);
  });

  it('ペンは起筆で太り収筆で細る・指はほぼ一定', () => {
    expect(signNameWidthAt('pen', 0)).toBeLessThan(0.4);
    expect(signNameWidthAt('pen', 0.5)).toBe(1);
    expect(signNameWidthAt('pen', 1)).toBeLessThan(0.3);
    expect(signNameWidthAt('finger', 0)).toBeGreaterThan(0.9);
    expect(signNameWidthAt('finger', 1)).toBeGreaterThan(0.9);
  });

  it('時刻ごとの絵: 頭は 1 画目の起筆・画の間は浮かせて次の起筆へ・書き終えたら全画が終点まで', () => {
    const sch = signNameSchedule(geo, SIGN_MINI_WRITE);
    const head = signNameFrameAt(geo, sch, 0);
    expect(head.cursor).toEqual({ x: geo[0].pts[0][0], y: geo[0].pts[0][1], lifted: false });
    const between = signNameFrameAt(geo, sch, sch[0].durMs + 1);
    expect(between.cursor?.lifted).toBe(true);
    expect(between.reached[0]).toBe(geo[0].pts.length - 1);
    expect(between.reached[1]).toBe(-1);
    const done = signNameFrameAt(geo, sch, SIGN_MINI_WRITE.writeMs);
    expect(done.cursor).toBeNull();
    expect(done.reached).toEqual(geo.map(s => s.pts.length - 1));
  });

  it('名前は 700×240 の面の中・左右の余白は等しい', () => {
    const xs = geo.flatMap(s => s.pts.map(p => p[0]));
    const ys = geo.flatMap(s => s.pts.map(p => p[1]));
    const left = Math.min(...xs), right = SIGN_NAME_W - Math.max(...xs);
    expect(left).toBeGreaterThan(0);
    expect(Math.abs(left - right)).toBeLessThan(0.001);
    expect(Math.min(...ys)).toBeGreaterThan(0);
    expect(Math.max(...ys)).toBeLessThan(SIGN_NAME_H);
  });

  it('道は M / L / Q だけ（知らない命令は通さない）', () => {
    expect(sampleStrokePath('M0 0 L10 0')).toHaveLength(11);
    expect(() => sampleStrokePath('M0 0 C1 1 2 2 3 3')).toThrow();
  });
});
