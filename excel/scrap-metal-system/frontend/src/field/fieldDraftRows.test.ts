import { describe, expect, it } from 'vitest';
import { freshDraftRows, keepDraftRows, localFieldDraftRows } from './fieldDraftRows';

const row = { key: 'local:1', readingId: null, lineId: null, productId: null, productName: '', gross: '125', tare: '0', dustRate: '', deduction: '' };
const now = 1_000_000_000_000;

describe('freshDraftRows（端末に覚えた品名待ちの行を読む）', () => {
  it('1 日以内・品名待ちの行だけ残し、画面キーは振り直す', () => {
    const out = freshDraftRows({ 'w:A': { at: now - 1000, rows: [row] } }, now);
    expect(out['w:A']).toHaveLength(1);
    expect(out['w:A'][0]).toMatchObject({ gross: '125', readingId: null, productId: null });
    expect(out['w:A'][0].key).not.toBe('local:1');
  });
  it('1 日を過ぎた分・形の合わない行・重量の無い行は捨てる', () => {
    const out = freshDraftRows({
      'w:old': { at: now - 24 * 3600_000, rows: [row] },
      'w:bad': { at: now, rows: [{ key: 1 }, { ...row, gross: '', tare: '0', dustRate: '', deduction: '' }] },
      'w:junk': 'x',
    }, now);
    expect(out).toEqual({});
  });
  it('その他（productId ""）の書けていない行は、その他のまま読み戻す（null＝品名待ちへ化けない・11-08 卡答の「その他」只称重）', () => {
    const out = freshDraftRows({ 'w:A': { at: now - 1000, rows: [{ ...row, productId: '', gross: '80' }] } }, now);
    expect(out['w:A']).toHaveLength(1);
    expect(out['w:A'][0]).toMatchObject({ productId: '', gross: '80' });
  });
  it('壊れた値でも落ちない', () => {
    expect(freshDraftRows(null, now)).toEqual({});
    expect(freshDraftRows([1, 2], now)).toEqual({});
    // 配列は形が違う —— 中に正しい形の値があっても 0 番のタブとして読まない
    expect(freshDraftRows([{ at: now - 1000, rows: [row] }], now)).toEqual({});
  });
});

describe('localFieldDraftRows（端末の置き場）', () => {
  it('置き場が壊れていても・読めなくても落ちずに空で始める（/field を白くしない・A RETURN ③）', () => {
    const broken = { getItem: () => '{壊れた', setItem: () => undefined, removeItem: () => undefined };
    expect(localFieldDraftRows(broken).load(now)).toEqual({});
    const denied = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => undefined, removeItem: () => undefined };
    expect(localFieldDraftRows(denied).load(now)).toEqual({});
  });
});

describe('🔴 品名まで選んで後端へ書けなかった行も端末に残す（切れても・再読み込みでも消さない・A 10-25）', () => {
  const unsaved = { ...row, key: 'n:3', productId: '3', productName: 'アルミ缶', gross: '5.5', attempt: 'R-1' };
  it('切れた時に残す（品名待ちの行と同じく）。重量の無い品名だけの行・後端の行は残さない', () => {
    const kept = keepDraftRows({ 'w:A': [unsaved, { ...unsaved, key: 'n:4', gross: '' }, { ...unsaved, key: 'r:x', readingId: 'x' }] }, null);
    expect(kept['w:A'].map((r) => r.key)).toEqual(['n:3']);
  });
  it('読み直しても品名と試した読取を持って戻る（試した読取に後端が記録していれば結ぶ）', () => {
    const out = freshDraftRows({ 'w:A': { at: now - 1000, rows: [unsaved] } }, now);
    expect(out['w:A'][0]).toMatchObject({ productId: '3', productName: 'アルミ缶', gross: '5.5', attempt: 'R-1', readingId: null, lineId: null });
  });
  it('置き場へ書いて読み直せる。書けて画面から消えたら置き場からも消える', () => {
    const m = new Map<string, string>();
    const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    const d = localFieldDraftRows(s);
    d.save({ 'w:A': [unsaved] }, now);
    expect(d.load(now)['w:A'][0]).toMatchObject({ productId: '3', attempt: 'R-1' });
    d.save({ 'w:A': [] }, now);
    expect(m.size).toBe(0);
  });
});

describe('変異検査で見つかった抜け（11-18）', () => {
  const mem = () => {
    const m = new Map<string, string>();
    return { m, s: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } };
  };
  it('後端の行（readingId あり）は品名が無くても端末に残さない（切れた時も・置き場へも）', () => {
    const server = { ...row, key: 'r:1', readingId: 'R-9', productId: null, gross: '125' };
    expect(keepDraftRows({ 'w:A': [server] }, null)).toEqual({});
    const { m, s } = mem();
    localFieldDraftRows(s).save({ 'w:A': [server, row] }, now);
    const stored = JSON.parse(m.get('field-draft-rows/1')!);
    expect(stored['w:A'].rows.map((r: { key: string }) => r.key)).toEqual(['local:1']);
  });
  it('鍵盤を開いていた行は開く前の形で残し、開いて足したばかりの行は残さない', () => {
    const typing = { ...row, gross: '999' };
    expect(keepDraftRows({ 'w:A': [typing] }, { row, created: false })['w:A']).toEqual([row]);
    expect(keepDraftRows({ 'w:A': [typing] }, { row, created: true })).toEqual({});
    // 開いていない別の行はそのまま
    const other = { ...row, key: 'local:2', gross: '50' };
    expect(keepDraftRows({ 'w:A': [typing, other] }, { row, created: true })['w:A']).toEqual([other]);
  });
  it('覚えた時刻が数でなければ捨てる（文字の時刻を引き算で通さない）', () => {
    expect(freshDraftRows({ 'w:A': { at: String(now), rows: [row] } }, now)).toEqual({});
  });
  it('覚えた値に readingId が混じっていても、読み戻した行は後端の行として扱わない（null に戻す）', () => {
    const out = freshDraftRows({ 'w:A': { at: now - 1000, rows: [{ ...row, readingId: 'R-old', lineId: 'L-old' }] } }, now);
    expect(out['w:A']).toHaveLength(1);
    expect(out['w:A'][0]).toMatchObject({ readingId: null, lineId: null, gross: '125' });
  });
});
