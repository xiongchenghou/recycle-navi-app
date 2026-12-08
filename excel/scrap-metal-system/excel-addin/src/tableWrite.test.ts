/**
 * 名簿（9000 行）の書き直しで Mac の Excel が固まる件（11-23 Mac 実測: 客 1 人の updated_at が変わっただけで
 * 5 秒の拉回が 9007 行を全部消して足し直し・3.5 秒 CPU 97%・3 台とも）。
 * 守ること: 中身が同じなら 1 セルも書かない／変わった行だけ 1 回で書く／書く間は再計算を止める／最後の中身は必ず rows と同じ。
 */
import { describe, expect, it } from 'vitest';
import { replaceTableRows, watchTable, type Cell, type Memo } from './tableWrite';

/** Office.js の表を真似る最小の偽物（命令は sync で順に効く・load した値は sync 時点のもの） */
function fakeBook(initial: Cell[][], width: number, opts: { failSync?: number; failAfterApply?: number } = {}) {
  let rows: string[][] = (initial.length ? initial : [Array(width).fill('')]).map((r) => r.map((v) => String(v)));
  const q: (() => void)[] = [];
  const st = { cellsWritten: 0, deletedRows: 0, addedRows: 0, syncs: 0, suspends: 0, suspendedAtWrite: 0, loadedValues: 0 };
  let suspended = false;
  const range = (start: number, count: number) => ({
    getResizedRange: (dr: number) => range(start, count + dr),
    delete: () => { q.push(() => { rows.splice(start, count); st.deletedRows += count; }); },
    set values(v: Cell[][]) {
      const s = suspended;
      q.push(() => { if (v.length !== count) throw new Error('size'); v.forEach((r, i) => { rows[start + i] = r.map(String); }); st.cellsWritten += v.length * width; if (s) st.suspendedAtWrite++; });
    },
  });
  const body = () => {
    const b: { rowCount?: number; values?: string[][]; wants: string[]; load: (p: string | string[]) => void; getRow: (i: number) => ReturnType<typeof range> } = {
      wants: [],
      load: (p) => { b.wants = Array.isArray(p) ? p : [p]; q.push(() => { b.rowCount = rows.length; if (b.wants.includes('values')) { b.values = rows.map((r) => [...r]); st.loadedValues++; } }); },
      getRow: (i) => range(i, 1),
    };
    return b;
  };
  const handlers: Array<() => unknown> = [];
  const table = { onChanged: { add: (h: () => unknown) => { handlers.push(h); return {}; } }, getDataBodyRange: body, rows: { add: (_i: unknown, v: Cell[][]) => { const s = suspended; q.push(() => { rows.push(...v.map((r) => r.map(String))); st.addedRows += v.length; st.cellsWritten += v.length * width; if (s) st.suspendedAtWrite++; }); } } };
  const ctx = {
    workbook: { tables: { getItem: () => table } },
    application: { suspendApiCalculationUntilNextSync: () => { suspended = true; st.suspends++; } },
    sync: async () => {
      st.syncs++;
      if (opts.failSync === st.syncs) { q.length = 0; suspended = false; throw new Error('sync failed'); }
      while (q.length) q.shift()!();
      if (opts.failAfterApply === st.syncs) { suspended = false; throw new Error('sync reported failure after writing'); }
      suspended = false;
    },
  } as unknown as Excel.RequestContext;
  /** 人が表を触った（Excel の onChanged） */
  const touch = async () => { for (const h of handlers) await h(); };
  return { ctx, st, rows: () => rows, touch, handlers };
}

const W = 6;
const roster = (n: number, tweak: (i: number) => string = () => '') =>
  Array.from({ length: n }, (_, i): Cell[] => [String(1000 + i), `仮名${i}${tweak(i)}`, i + 1, '練馬', '', '']);
const asText = (r: Cell[][]) => r.map((x) => x.map(String));

describe('replaceTableRows — 名簿の書き直しで Excel を固めない', () => {
  it('新しいセッション: 工作簿に同じ 9000 行が入っていれば 1 セルも書かない（開き直し・拉回の CUSTOMER 変更）', async () => {
    const want = roster(9000);
    const b = fakeBook(want, W);
    const n = await replaceTableRows(b.ctx, 'tblCustomers', want, W, new Map());
    expect(n).toBe(0);
    expect(b.st).toMatchObject({ cellsWritten: 0, deletedRows: 0, addedRows: 0 });
  });

  it('同じセッションで 2 回目: 前に書いた中身と同じなら Excel に何も送らない', async () => {
    const memo: Memo = new Map();
    const want = roster(9000);
    const b = fakeBook([], W);
    await replaceTableRows(b.ctx, 'tblCustomers', want, W, memo);
    const loads = b.st.loadedValues, cells = b.st.cellsWritten, syncs = b.st.syncs;
    expect(await replaceTableRows(b.ctx, 'tblCustomers', roster(9000), W, memo)).toBe(0);
    expect(b.st.syncs).toBe(syncs); // Excel に 1 命令も送らない（5 秒ごとの拉回が Excel を起こさない）
    expect(b.st.loadedValues).toBe(loads);
    expect(b.st.cellsWritten).toBe(cells);
  });

  it('1 人の名前が変わった: その 1 行だけ書く（消して足し直さない）', async () => {
    const memo: Memo = new Map();
    const b = fakeBook(roster(9000), W);
    const want = roster(9000, (i) => (i === 4321 ? '改' : ''));
    expect(await replaceTableRows(b.ctx, 'tblCustomers', want, W, memo)).toBe(1);
    expect(b.st).toMatchObject({ cellsWritten: W, deletedRows: 0, addedRows: 0 });
    expect(b.rows()).toEqual(asText(want));
  });

  it('書くときは再計算を止めてから 1 回の sync で書く', async () => {
    const b = fakeBook(roster(10), W);
    await replaceTableRows(b.ctx, 'tblCustomers', roster(10, (i) => (i % 2 ? 'x' : '')), W, new Map());
    expect(b.st.suspends).toBe(1);
    expect(b.st.suspendedAtWrite).toBeGreaterThan(0);
    expect(b.st.syncs).toBe(2); // 読む 1 回 + 書く 1 回
  });

  it('行が増えた・減った・空になった: 最後の中身はいつも rows と同じ', async () => {
    for (const [from, to] of [[100, 103], [103, 100], [5, 0], [0, 5], [1, 9000]] as const) {
      const memo: Memo = new Map();
      const b = fakeBook(roster(from), W);
      const want = roster(to, (i) => (i === 2 ? 'y' : ''));
      await replaceTableRows(b.ctx, 'tblCustomers', want, W, memo);
      expect(b.rows()).toEqual(to ? asText(want) : [Array(W).fill('')]);
      // 同じ memo でもう一度 → 何も書かない
      const c = b.st.cellsWritten;
      expect(await replaceTableRows(b.ctx, 'tblCustomers', want, W, memo)).toBe(0);
      expect(b.st.cellsWritten).toBe(c);
    }
  });

  it('末尾に 3 人増えた: 足すのは 3 行だけ', async () => {
    const b = fakeBook(roster(9000), W);
    await replaceTableRows(b.ctx, 'tblCustomers', roster(9003), W, new Map());
    expect(b.st).toMatchObject({ addedRows: 3, deletedRows: 0, cellsWritten: 3 * W });
  });

  it('書く sync が落ちたら覚えを捨てる（次は工作簿を読み直して書き直す）', async () => {
    const memo: Memo = new Map();
    const b = fakeBook(roster(10), W, { failSync: 2 });
    const want = roster(10, () => '改');
    await expect(replaceTableRows(b.ctx, 'tblCustomers', want, W, memo)).rejects.toThrow();
    expect(memo.has('tblCustomers')).toBe(false);
    await replaceTableRows(b.ctx, 'tblCustomers', want, W, memo);
    expect(b.rows()).toEqual(asText(want));
  });
});

describe('replaceTableRows — 覚え（memo）が工作簿とずれたとき（#1690 後の追加）', () => {
  it('① 覚えた後に人が 1 行消した（行数が違う）: 覚えで比べず、最後の中身は rows と同じ', async () => {
    const memo: Memo = new Map();
    const b = fakeBook([], W);
    await replaceTableRows(b.ctx, 'tblCustomers', roster(10), W, memo);
    b.rows().splice(3, 1); // 9 行になった・覚えは 10 行のまま
    const want = roster(10, (i) => (i === 7 ? '改' : ''));
    await replaceTableRows(b.ctx, 'tblCustomers', want, W, memo);
    expect(b.rows()).toEqual(asText(want));
  });

  it('② 覚えの 9000 行と頭が同じで 3 行増えた: 「同じ」と見て飛ばさず 3 行足す', async () => {
    const memo: Memo = new Map();
    const b = fakeBook([], W);
    await replaceTableRows(b.ctx, 'tblCustomers', roster(9000), W, memo);
    const added = b.st.addedRows;
    expect(await replaceTableRows(b.ctx, 'tblCustomers', roster(9003), W, memo)).toBe(3);
    expect(b.st.addedRows - added).toBe(3);
    expect(b.rows()).toEqual(asText(roster(9003)));
  });

  it('③ 書き込みは効いたのに sync が失敗を返した: 覚えを捨てるので、次に前の中身へ戻すとき飛ばさない', async () => {
    const memo: Memo = new Map();
    const v1 = roster(10), v2 = roster(10, () => '改');
    const b = fakeBook(v1, W, { failAfterApply: 3 }); // sync 1 読む・2 読む・3 書く
    await replaceTableRows(b.ctx, 'tblCustomers', v1, W, memo);
    await expect(replaceTableRows(b.ctx, 'tblCustomers', v2, W, memo)).rejects.toThrow(); // 表は v2 になった
    expect(b.rows()).toEqual(asText(v2));
    await replaceTableRows(b.ctx, 'tblCustomers', v1, W, memo);
    expect(b.rows()).toEqual(asText(v1));
  });

  it('④ 開いている間に人が _顧客 の 1 セルを手で直した: 表が変わったら覚えを捨て、次の書き込みで直し戻す', async () => {
    const memo: Memo = new Map();
    const want = roster(50);
    const b = fakeBook([], W);
    await watchTable(b.ctx, 'tblCustomers', memo);
    await replaceTableRows(b.ctx, 'tblCustomers', want, W, memo);
    b.rows()[20][1] = '手で書いた名前';
    await b.touch();
    await replaceTableRows(b.ctx, 'tblCustomers', want, W, memo);
    expect(b.rows()).toEqual(asText(want));
  });

  it('⑤ 品目の取得時刻だけ違う: 比べない列（ignore）なので 1 セルも書かない。単価が変わった行だけ書く', async () => {
    const PW = 6;
    const prod = (at: string, tweak = -1) => Array.from({ length: 64 }, (_, i): Cell[] => [`品${i}`, i === tweak ? 999 : 100 + i, 0, i + 1, at, '']);
    const b = fakeBook(prod('2026/11/24 01:00'), PW);
    const memo: Memo = new Map();
    expect(await replaceTableRows(b.ctx, 'tblProducts', prod('2026/11/24 01:05'), PW, memo, [4])).toBe(0);
    expect(b.st.cellsWritten).toBe(0);
    expect(await replaceTableRows(b.ctx, 'tblProducts', prod('2026/11/24 01:10'), PW, memo, [4])).toBe(0);
    expect(await replaceTableRows(b.ctx, 'tblProducts', prod('2026/11/24 01:15', 9), PW, memo, [4])).toBe(1);
    expect(b.st.cellsWritten).toBe(PW);
    expect(b.rows()[9][1]).toBe('999');
  });
});
