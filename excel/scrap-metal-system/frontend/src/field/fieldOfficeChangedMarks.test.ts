import { describe, expect, it } from 'vitest';
import { ackOfficeMarks, stickOfficeMarks, type OfficeChangedMarks } from './fieldOfficeChangedMarks';
import type { FieldRow } from './fieldModel';

const row = (key: string, readingId: string | null): FieldRow => ({
  key, readingId, lineId: readingId ? `l-${readingId}` : null, productId: 'p1', productName: '架空の品', gross: '1230', tare: '0', dustRate: '0', deduction: '0',
});

describe('🔴「内場が変更」の札（裁定 278〔仮番〕）: 外場が「決定」を押すまで残る', () => {
  it('🔴 次の読み直しで変化が無くても札は残る（光るのは 1 回・札は残る）', () => {
    const m: OfficeChangedMarks = new Map();
    const rows = [row('a', 'rd-1'), row('b', 'rd-2')];
    expect(stickOfficeMarks(m, 'w1', rows, ['a:gross'])).toEqual(['a:gross']);
    expect(stickOfficeMarks(m, 'w1', rows, [])).toEqual(['a:gross']);
  });
  it('🔴 その格で「決定」を押せば消え、ほかの格の札は残る', () => {
    const m: OfficeChangedMarks = new Map();
    const rows = [row('a', 'rd-1')];
    stickOfficeMarks(m, 'w1', rows, ['a:gross', 'a:product']);
    expect(ackOfficeMarks(m, 'w1', rows, 'rd-1', ['gross', 'tare', 'dust', 'deduction'])).toEqual(['a:product']);
    expect(stickOfficeMarks(m, 'w1', rows, [])).toEqual(['a:product']);
  });
  it('🔴 消した後に内場がまた変えたら、また付く', () => {
    const m: OfficeChangedMarks = new Map();
    const rows = [row('a', 'rd-1')];
    stickOfficeMarks(m, 'w1', rows, ['a:gross']);
    ackOfficeMarks(m, 'w1', rows, 'rd-1', ['gross']);
    expect(stickOfficeMarks(m, 'w1', rows, [])).toEqual([]);
    expect(stickOfficeMarks(m, 'w1', rows, ['a:gross'])).toEqual(['a:gross']);
  });
  it('🔴 車ごとに覚える（別の車の読み直し・決定では消えない）', () => {
    const m: OfficeChangedMarks = new Map();
    stickOfficeMarks(m, 'w1', [row('a', 'rd-1')], ['a:gross']);
    stickOfficeMarks(m, 'w2', [row('a', 'rd-9')], []);
    ackOfficeMarks(m, 'w2', [row('a', 'rd-9')], 'rd-9', ['gross']);
    expect(stickOfficeMarks(m, 'w1', [row('a', 'rd-1')], [])).toEqual(['a:gross']);
  });
  it('行のキーが変わっても（仮キー→読取）札は付いてくる・行が消えたら札も消える', () => {
    const m: OfficeChangedMarks = new Map();
    stickOfficeMarks(m, 'w1', [row('tmp-1', 'rd-1')], ['tmp-1:tare']);
    expect(stickOfficeMarks(m, 'w1', [row('rd-1', 'rd-1')], [])).toEqual(['rd-1:tare']);
    expect(stickOfficeMarks(m, 'w1', [], [])).toEqual([]);
    expect(m.has('w1')).toBe(false);
  });
  it('読取の無い行（まだ後端に無い）には付けない', () => {
    const m: OfficeChangedMarks = new Map();
    expect(stickOfficeMarks(m, 'w1', [row('x', null)], ['x:gross'])).toEqual([]);
  });
});

describe('🔴 札の置き方（裁定 111 不挤动・手袋版の字 16px 以上）', () => {
  it('.fm-chg は浮かせて置く（absolute・押しても下へ抜ける）・字は 16px 以上・折り返さない', async () => {
    const css = (await import('./field.css?raw')).default as string;
    const rule = css.match(/(?:^|\n)\.fm-chg\{([^}]*)\}/)?.[1] ?? '';
    expect(rule).toContain('position:absolute');
    expect(rule).toContain('pointer-events:none');
    expect(rule).toContain('white-space:nowrap');
    expect(Number(rule.match(/font-size:(\d+)px/)?.[1] ?? 0)).toBeGreaterThanOrEqual(16);
    expect(css).toMatch(/\.fm-table td\{position:relative;/); // 札の基準は格（行を押し広げない）
  });
});
