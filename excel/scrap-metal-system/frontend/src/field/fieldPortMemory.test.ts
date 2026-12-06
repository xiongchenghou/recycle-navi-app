import { describe, expect, it } from 'vitest';
import { freshFieldPortMemory, localFieldPortMemory } from './fieldPortMemory';

const NOW = Date.parse('2026-10-19T03:00:00Z');
const DAY = 24 * 3600_000;

function fakeStorage() {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

describe('外場の端末に覚えておくこと（#960 Codex P1）', () => {
  it('1 日を過ぎた分・形の合わない分は読むときに捨てる', () => {
    const got = freshFieldPortMemory({
      tracked: [{ workId: 'a', vehicleNo: '1', unsent: 0, at: NOW - DAY + 1 }, { workId: 'old', vehicleNo: '2', unsent: 0, at: NOW - DAY }, { workId: 3 }],
      notices: [{ workId: 'n', vehicleNo: '9', unsent: 1, printedAt: null, at: NOW }, { workId: 'bad', vehicleNo: '9', unsent: 1, printedAt: 'x', at: NOW }],
    }, NOW);
    expect(got.tracked.map((t) => t.workId)).toEqual(['a']);
    expect(got.notices.map((n) => n.workId)).toEqual(['n']);
    expect(freshFieldPortMemory(null, NOW)).toEqual({ tracked: [], notices: [] });
  });

  it('強制印刷の知らせの伝票番号（小札「№N 印刷済み」）は形が合えば残し、合わなければ番号だけ捨てる（知らせは残す）', () => {
    const base = { vehicleNo: '9', unsent: 0, printedAt: null, at: NOW };
    const got = freshFieldPortMemory({
      tracked: [],
      notices: [{ workId: 'num', ...base, slipNo: 101500 }, { workId: 'nul', ...base, slipNo: null }, { workId: 'old', ...base }, { workId: 'bad', ...base, slipNo: '101500' }],
    }, NOW);
    expect(got.notices).toEqual([
      { workId: 'num', ...base, slipNo: 101500 }, { workId: 'nul', ...base, slipNo: null }, { workId: 'old', ...base }, { workId: 'bad', ...base },
    ]);
  });

  it('直した所ごとの位置（V164）は形が合えば残し、合わなければその 2 つだけ捨てる（来場は残す）', () => {
    const base = { vehicleNo: '1', unsent: 2, at: NOW };
    const got = freshFieldPortMemory({
      tracked: [
        { workId: 'ok', ...base, returnId: 'r1', edits: { a: { epoch: 1, seq: 5 }, b: null } },
        { workId: 'badSeq', ...base, returnId: 'r1', edits: { a: { epoch: 1, seq: 'x' } } },
        { workId: 'noReturn', ...base, edits: { a: { epoch: 1, seq: 5 } } },
        { workId: 'arr', ...base, returnId: 'r1', edits: [] },
        { workId: 'old', ...base },
      ],
      notices: [],
    }, NOW);
    expect(got.tracked).toEqual([
      { workId: 'ok', ...base, returnId: 'r1', edits: { a: { epoch: 1, seq: 5 }, b: null } },
      { workId: 'badSeq', ...base }, { workId: 'noReturn', ...base }, { workId: 'arr', ...base }, { workId: 'old', ...base },
    ]);
  });

  it('置いて読み直せる。空になったら消す', () => {
    const st = fakeStorage();
    const mem = localFieldPortMemory(st);
    mem.save({ tracked: [{ workId: 'a', vehicleNo: '1', unsent: 2, at: NOW }], notices: [] });
    expect(mem.load(NOW).tracked).toEqual([{ workId: 'a', vehicleNo: '1', unsent: 2, at: NOW }]);
    mem.save({ tracked: [], notices: [] });
    expect(st.m.size).toBe(0);
  });

  it('置き場が壊れている・使えなくても投げない（外場の操作を止めない）', () => {
    const broken = { getItem: () => '{not json', setItem: () => { throw new Error('quota'); }, removeItem: () => { throw new Error('denied'); } };
    const mem = localFieldPortMemory(broken);
    expect(mem.load(NOW)).toEqual({ tracked: [], notices: [] });
    expect(() => mem.save({ tracked: [{ workId: 'a', vehicleNo: '1', unsent: 0, at: NOW }], notices: [] })).not.toThrow();
    expect(() => mem.save({ tracked: [], notices: [] })).not.toThrow();
  });
});
