import { describe, expect, it } from 'vitest';
import { once, serial } from './once';

describe('once', () => {
  it('🔴 同時に 3 本来ても中身は 1 回（起動直後の 品目・名簿・未同期）', async () => {
    let n = 0;
    const go = once(async () => { n++; await new Promise((r) => setTimeout(r, 5)); });
    await Promise.all([go(), go(), go()]);
    await go();
    expect(n).toBe(1);
  });
  it('失敗したら次でやり直す・待っていた呼び出しにも失敗が届く', async () => {
    let n = 0;
    const go = once(async () => { n++; if (n === 1) throw new Error('x'); });
    const r = await Promise.allSettled([go(), go()]);
    expect(r.map((x) => x.status)).toEqual(['rejected', 'rejected']);
    await go();
    expect(n).toBe(2);
  });
});

describe('serial（同じ表への書き込みを重ねない）', () => {
  it('🔴 走っている間に来た呼び出しは重ねず、終わってから 1 回だけ最新でやり直す（11-18 新しいブック: 起動と初回取り込みが同時に名簿を書いて「同じ名前…既に存在」）', async () => {
    let live = 0, most = 0, n = 0;
    const go = serial(async () => { n++; live++; most = Math.max(most, live); await new Promise((r) => setTimeout(r, 5)); live--; });
    await Promise.all([go(), go(), go()]);
    expect(most).toBe(1);
    expect(n).toBe(2);
    await go();
    expect(n).toBe(3);
  });
});
