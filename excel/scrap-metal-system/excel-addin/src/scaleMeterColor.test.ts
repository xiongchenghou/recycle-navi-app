import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SCALE_METER_COLOR_KEY, SCALE_METER_PALETTES, applyScaleMeterColor, readScaleMeterColor, writeScaleMeterColor } from './scaleMeterColor';

const mem = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => (m.has(k) ? m.get(k)! : null), setItem: (k: string, v: string) => void m.set(k, v), m };
};
const lin = (c: number) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const L = (h: string) => { const n = parseInt(h.slice(1), 16); return 0.2126 * lin(n >> 16 & 255) + 0.7152 * lin(n >> 8 & 255) + 0.0722 * lin(n & 255); };
const cr = (a: string, b: string) => { const x = L(a), y = L(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

describe('大秤の色・6 档（大王 11-19「每台电脑记住」「6 档里挑」「Excel 也能挑」）', () => {
  it('Web scaleMeterColor.ts と同じ値（順: bgTop,bgBottom,line,lineStrong,window,windowLine,track,text,dim）', () => {
    const want: Record<string, string> = {
      charcoal: '#383d47 #262b34 #4d525a #62676e #13161b #0f1215 #40464f #d5d6d8 #999ca1',
      navy: '#141e30 #0b1220 #243350 #33435f #060b14 #0b111c #1b2740 #c6d0de #707e94',
      gray: '#464b54 #333840 #5a5f66 #6d7278 #1a1d21 #15171a #4e535b #d8d9db #a8abaf',
      green: '#2c463b #1b3328 #435a4f #596d64 #0e1a15 #0b1511 #354e43 #d2d8d5 #93a09b',
      blue: '#2c3b5a #1a2946 #42506b #59657d #0e1524 #0b111c #354461 #d2d5dc #939bab',
      wine: '#492f35 #361e23 #5c454a #6f5b60 #1b0f12 #160c0e #50383e #d8d3d4 #a29598',
    };
    expect(SCALE_METER_PALETTES.map((p) => p.id)).toEqual(Object.keys(want));
    for (const p of SCALE_METER_PALETTES) expect(p.colors.join(' ')).toBe(want[p.id]);
  });
  it('どの色でも小字は面（下端）に対して 4.5 以上・白い数字も 4.5 以上', () => {
    for (const p of SCALE_METER_PALETTES) {
      expect(cr(p.colors[8], p.colors[1])).toBeGreaterThanOrEqual(4.5);
      expect(cr('#f4f7fa', p.colors[0])).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('この PC に 1 つ（人で分けない）。読めない・壊れた値は黙って炭灰', () => {
    expect(SCALE_METER_COLOR_KEY).toBe('jinwa:scale-meter-color');
    expect(readScaleMeterColor(mem())).toBe('charcoal');
    expect(readScaleMeterColor(mem({ [SCALE_METER_COLOR_KEY]: 'pink' }))).toBe('charcoal');
    expect(readScaleMeterColor({ getItem: () => { throw new Error('blocked'); } })).toBe('charcoal');
    const s = mem(); writeScaleMeterColor(s, 'wine'); expect(readScaleMeterColor(s)).toBe('wine');
    expect(() => writeScaleMeterColor({ getItem: () => null, setItem: () => { throw new Error('full'); } }, 'gray')).not.toThrow();
  });
  it('9 つの変数だけ替える（状態の色・大きさは触らない）', () => {
    const set: Record<string, string> = {};
    applyScaleMeterColor({ style: { setProperty: (k: string, v: string) => void (set[k] = v) } }, 'green');
    expect(Object.keys(set).sort()).toEqual(['--scale-meter-bg-bottom', '--scale-meter-bg-top', '--scale-meter-dim', '--scale-meter-line',
      '--scale-meter-line-strong', '--scale-meter-text', '--scale-meter-track', '--scale-meter-window', '--scale-meter-window-line']);
    expect(set['--scale-meter-bg-top']).toBe('#2c463b');
  });
  it('入口は面板（6 つの色の札）・大窓は開くときと保存が変わったときに読む', () => {
    const html = readFileSync(resolve(__dirname, '..', 'taskpane.html'), 'utf8');
    const main = readFileSync(resolve(__dirname, 'main.ts'), 'utf8');
    const dlg = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
    expect(html).toMatch(/id="meter-colors"/);
    expect(main).toMatch(/writeScaleMeterColor\(/);
    expect(dlg).toMatch(/applyScaleMeterColor\(document\.documentElement, readScaleMeterColor\(localStorage\)\)/);
    expect(dlg).toMatch(/addEventListener\('storage'/);
  });
});
