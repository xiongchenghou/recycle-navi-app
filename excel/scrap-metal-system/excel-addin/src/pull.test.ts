import { describe, expect, it } from 'vitest';
import { MemoryBook } from './book';
import { pullOnce, type PullApi } from './pull';
import { webSlipRows, VOIDED, type WebSlip } from './webPull';
import { SYNCED } from './ledger';

/** 拉回の一回分（游標・全量・作廃・顧客品目）。① #1689「Web → Excel 拉回の対照表」に合わせる */
const slip = (no: number, o: Partial<WebSlip> = {}): WebSlip => ({
  id: no, slipNo: no, version: 1, status: 'SAVED', transactionDate: '2026-11-18T10:00:00', customerName: '高橋', plateNo: '5678',
  slipType: 'PURCHASE', paymentMethod: 'CASH', totalAmount: 1800,
  items: [{ productName: 'アルミ缶', grossWeight: 30, emptyWeight: 20, unitPrice: 180, amount: 1800 }], ...o,
});
const NOW = new Date('2026-11-18T11:42:05+09:00');

function fakeApi(o: Partial<PullApi> & { server?: Map<number, WebSlip> } = {}) {
  const calls: string[] = [];
  const server = o.server ?? new Map<number, WebSlip>();
  const api: PullApi = {
    changes: o.changes ?? (async (c) => { calls.push(`changes:${c}`); return { changes: [], cursor: c ?? 'c0', hasMore: false, resetRequired: false }; }),
    lookup: async (nos) => { calls.push(`lookup:${nos.join(',')}`); return { slips: nos.flatMap((n) => (server.has(n) ? [server.get(n)!] : [])), missing: [] }; },
    snapshot: o.snapshot ?? (async (from, to) => { calls.push(`snapshot:${from}..${to}`); return { cursor: 's1', slips: [...server.values()], truncated: false }; }),
  };
  return { api, calls, server };
}

describe('游標', () => {
  it('游標が無い（初めて）: 全量を取り、その游標を残す', async () => {
    const book = new MemoryBook();
    const f = fakeApi({ server: new Map([[39273, slip(39273)]]) });
    const r = await pullOnce(book, f.api, NOW);
    expect(f.calls[0]).toBe('snapshot:2026-11-18..2026-11-18'); // 大王 11-17: 手元は今日の伝票だけ
    expect((await book.readPull()).cursor).toBe('s1');
    expect(book.rows.map((x) => x.伝票番号)).toEqual([39273]);
    expect(r).toMatchObject({ ok: true, snapshot: true, slips: 1 });
  });
  it('游標あり: changes を hasMore=false まで → 伝票は lookup で一度に', async () => {
    const book = new MemoryBook();
    await book.writePull({ cursor: 'c5' });
    const pages = [
      { changes: [{ seq: 6, entity: 'SLIP', entityId: 1, slipNo: 39273, version: 1, op: 'INSERT', source: 'WEB', changedAt: '' }], cursor: 'c6', hasMore: true, resetRequired: false },
      { changes: [{ seq: 9, entity: 'SLIP', entityId: 2, slipNo: 39274, version: 1, op: 'INSERT', source: 'WEB', changedAt: '' }], cursor: 'c9', hasMore: false, resetRequired: false },
    ];
    const f = fakeApi({ server: new Map([[39273, slip(39273)], [39274, slip(39274)]]), changes: async () => pages.shift()! });
    const r = await pullOnce(book, f.api, NOW);
    expect(f.calls).toEqual(['lookup:39273,39274']);
    expect((await book.readPull()).cursor).toBe('c9');
    expect(book.rows).toHaveLength(2);
    expect(r.slips).toBe(2);
  });
  it('resetRequired: 全量を取り直す（今日の分だけ）', async () => {
    const book = new MemoryBook();
    await book.writePull({ cursor: 'old' });
    const f = fakeApi({ changes: async () => ({ changes: [], cursor: 'old', hasMore: false, resetRequired: true }) });
    const r = await pullOnce(book, f.api, NOW);
    expect(f.calls[0]).toBe('snapshot:2026-11-18..2026-11-18');
    expect(r.snapshot).toBe(true);
  });
  it('全量は今日だけ: 台帳に前の日の同期済が残っていても、その日まで遡らない（11-23 Mac: 新しい簿に 4141 行入って固まった）', async () => {
    const book = new MemoryBook();
    await book.appendRows(webSlipRows(slip(1, { transactionDate: '2026-11-10T09:00:00' }), ''));
    const f = fakeApi();
    await pullOnce(book, f.api, NOW);
    expect(f.calls[0]).toBe('snapshot:2026-11-18..2026-11-18');
  });
  it('全量に前の日の伝票が混じって届いても足さない（後端の版が古い・日付の境目）', async () => {
    const book = new MemoryBook();
    const f = fakeApi({ server: new Map([[1, slip(1, { transactionDate: '2026-11-17T23:50:00' })], [2, slip(2)]]) });
    await pullOnce(book, f.api, NOW);
    expect(book.rows.map((x) => x.伝票番号)).toEqual([2]);
  });
  it('changes で届いた前の日の伝票: 台帳に無ければ足さない・有れば直す', async () => {
    const book = new MemoryBook();
    await book.appendRows(webSlipRows(slip(5, { transactionDate: '2026-11-10T09:00:00' }), ''));
    await book.writePull({ cursor: 'c5' });
    const server = new Map([
      [5, slip(5, { transactionDate: '2026-11-10T09:00:00', version: 2, status: 'VOID' })],
      [6, slip(6, { transactionDate: '2026-11-09T09:00:00' })],
      [7, slip(7)],
    ]);
    const ch = (n: number, seq: number) => ({ seq, entity: 'SLIP', entityId: n, slipNo: n, version: 1, op: 'UPDATE', source: 'WEB', changedAt: '' });
    const f = fakeApi({ server, changes: async () => ({ changes: [ch(5, 6), ch(6, 7), ch(7, 8)], cursor: 'c8', hasMore: false, resetRequired: false }) });
    await pullOnce(book, f.api, NOW);
    expect(book.rows.map((x) => x.伝票番号)).toEqual([5, 7]);
    expect(book.rows[0].状態).toBe(VOIDED);
  });
  it('取れなかった: 游標は動かさない・台帳も触らない・ok=false（開単は止めない）', async () => {
    const book = new MemoryBook();
    await book.writePull({ cursor: 'c5', okAt: '11:40' });
    const f = fakeApi({ changes: async () => { throw new TypeError('Failed to fetch'); } });
    const r = await pullOnce(book, f.api, NOW);
    expect(r.ok).toBe(false);
    expect(await book.readPull()).toEqual({ cursor: 'c5', okAt: '11:40' });
  });
  it('取れた・游標が進んだ: okAt に時刻（面板「最後 11:42」）', async () => {
    const book = new MemoryBook();
    await book.writePull({ cursor: 'c5' });
    const r = await pullOnce(book, fakeApi({ changes: async () => ({ changes: [], cursor: 'c6', hasMore: false, resetRequired: false }) }).api, NOW);
    expect((await book.readPull())).toEqual({ cursor: 'c6', okAt: '11:42' });
    expect(r.okAt).toBe('11:42');
  });
  it('何も変わらない回: 台帳も _端末 も書かない（11-19 jinwa-pc: 5 秒ごとの書き込みで「ファイル→印刷」が閉じた）・時刻は返す', async () => {
    const book = new MemoryBook();
    await book.writePull({ cursor: 'c5', okAt: '11:00' });
    const writes: string[] = [];
    for (const k of ['appendRows', 'applyChanges', 'replaceSlipRows', 'writePull', 'readLedger'] as const) {
      const f = (book as any)[k].bind(book);
      (book as any)[k] = (...a: unknown[]) => { writes.push(k); return f(...a); };
    }
    const r = await pullOnce(book, fakeApi().api, NOW);
    expect(r.ok).toBe(true);
    expect(r.slips).toBe(0);
    expect(r.okAt).toBe('11:42');
    expect(writes).toEqual([]);
    expect(await book.readPull()).toEqual({ cursor: 'c5', okAt: '11:00' });
  });
});

describe('台帳へ', () => {
  it('同期済の伝票が Web で直され・別の伝票は作廃: 差し替えと作廃が同じ回で（行番号がずれない）', async () => {
    const book = new MemoryBook();
    await book.appendRows(webSlipRows(slip(1), ''));
    await book.appendRows(webSlipRows(slip(2, { items: [slip(2).items![0], slip(2).items![0]] }), ''));
    await book.appendRows(webSlipRows(slip(3), ''));
    await book.writePull({ cursor: 'c0' });
    const server = new Map([
      [1, slip(1, { version: 2, items: [slip(1).items![0], { ...slip(1).items![0], productName: '銅' }] })],
      [3, slip(3, { version: 2, status: 'VOID' })],
    ]);
    const f = fakeApi({ server, changes: async () => ({ changes: [1, 3].map((n) => ({ seq: n, entity: 'SLIP', entityId: n, slipNo: n, version: 2, op: 'UPDATE', source: 'WEB', changedAt: '' })), cursor: 'c1', hasMore: false, resetRequired: false }) });
    await pullOnce(book, f.api, NOW);
    expect(book.rows.map((r) => `${r.伝票番号}:${r.品名}:${r.状態}`)).toEqual([
      `1:アルミ缶:${SYNCED}`, `1:銅:${SYNCED}`, `2:アルミ缶:${SYNCED}`, `2:アルミ缶:${SYNCED}`, `3:アルミ缶:${VOIDED}`,
    ]);
    expect(book.rows[1].最後の変更).toBe('11:42 Web 行') // 1 行目の品名は同じ・行が増えただけ;
  });
  it('別の Excel（source=EXCEL）の変更は「別の Excel」と書く', async () => {
    const book = new MemoryBook();
    await book.writePull({ cursor: 'c0' });
    const f = fakeApi({ server: new Map([[7, slip(7)]]), changes: async () => ({ changes: [{ seq: 1, entity: 'SLIP', entityId: 7, slipNo: 7, version: 1, op: 'INSERT', source: 'EXCEL', changedAt: '' }], cursor: 'c1', hasMore: false, resetRequired: false }) });
    const r = await pullOnce(book, f.api, NOW);
    expect(book.rows[0].最後の変更).toBe('11:42 別の Excel で新規');
    // 大窓で開いている標签へ知らせる分（webWatch.ts）
    expect(r.fresh?.map((x) => [x.slip.slipNo, x.who])).toEqual([[7, '別の Excel']]);
    expect(r.at).toBe('11:42');
  });
  it('lookup の lastChanged（①）: 誰が・何時を帯へ渡す。来源は changedVia を優先。番号が無ければ名前なし（エラーにしない）', async () => {
    const book = new MemoryBook();
    await book.writePull({ cursor: 'c0' });
    const ch = (no: number) => ({ seq: no, entity: 'SLIP', entityId: no, slipNo: no, version: 1, op: 'UPDATE', source: 'EXCEL', changedAt: '' });
    const f = fakeApi({ server: new Map([[7, slip(7)], [8, slip(8)]]), changes: async () => ({ changes: [ch(7), ch(8)], cursor: 'c1', hasMore: false, resetRequired: false }) });
    f.api.lookup = async (nos) => ({ slips: nos.map((n) => slip(n)), missing: [], lastChanged: { '7': { changedBy: '山田', changedAt: '2026-11-18T15:20:05', changedVia: 'WEB' } } });
    const r = await pullOnce(book, f.api, NOW);
    expect(r.fresh?.map((x) => [x.slip.slipNo, x.who, x.by])).toEqual([[7, 'Web', '15:20 山田'], [8, '別の Excel', undefined]]);
  });
  it('顧客・品目の変化は数えて返す（名簿・品目は呼び手が取り直す）', async () => {
    const book = new MemoryBook();
    await book.writePull({ cursor: 'c0' });
    const f = fakeApi({ changes: async () => ({ changes: [
      { seq: 1, entity: 'CUSTOMER', entityId: 5, slipNo: null, version: null, op: 'INSERT', source: 'WEB', changedAt: '' },
      { seq: 2, entity: 'PRODUCT', entityId: 8, slipNo: null, version: null, op: 'UPDATE', source: 'WEB', changedAt: '' },
    ], cursor: 'c2', hasMore: false, resetRequired: false }) });
    const r = await pullOnce(book, f.api, NOW);
    expect(r).toMatchObject({ customers: 1, products: 1, slips: 0 });
    expect(f.calls).toEqual([]);
  });
});

describe('開単を待たせない', () => {
  it('通信は gate（補発・開単と同じ順番待ち）の外・台帳を読み書きするところだけ gate の中', async () => {
    const book = new MemoryBook();
    await book.writePull({ cursor: 'c0' });
    const f = fakeApi({ server: new Map([[9, slip(9)]]), changes: async () => { f.calls.push('changes'); return { changes: [{ seq: 1, entity: 'SLIP', entityId: 9, slipNo: 9, version: 1, op: 'INSERT', source: 'WEB', changedAt: '' }], cursor: 'c1', hasMore: false, resetRequired: false }; } });
    let inGate = 0;
    const gate = async <T,>(fn: () => Promise<T>) => { f.calls.push('gate'); inGate++; try { return await fn(); } finally { inGate--; } };
    const api: PullApi = { ...f.api, lookup: async (n) => { expect(inGate).toBe(0); return f.api.lookup(n); } };
    const r = await pullOnce(book, api, NOW, gate);
    expect(r.ok).toBe(true);
    expect(f.calls).toEqual(['changes', 'lookup:9', 'gate']);
    expect(book.rows).toHaveLength(1);
  });
});

describe('新しい簿は名簿を先に書いてから台帳へ（11-23 Mac 254 秒の件）', () => {
  it('游標なし: rosterFirst を待ってから台帳に行を足す', async () => {
    const book = new MemoryBook();
    const order: string[] = [];
    const append = book.appendRows.bind(book);
    book.appendRows = async (rows) => { order.push('ledger'); await append(rows); };
    const f = fakeApi({ server: new Map([[39273, slip(39273)]]) });
    await pullOnce(book, f.api, NOW, undefined, { rosterFirst: async () => { await new Promise((r) => setTimeout(r, 5)); order.push('roster'); } });
    expect(order).toEqual(['roster', 'ledger']);
  });

  it('游標あり（前からの簿）: 名簿を待たない', async () => {
    const book = new MemoryBook();
    book.pull = { cursor: 'c0' };
    let waited = false;
    const f = fakeApi({ server: new Map([[1, slip(1)]]), changes: async () => ({ changes: [{ seq: 1, entity: 'SLIP', entityId: 1, slipNo: 1, version: 1, op: 'INSERT', source: 'WEB', changedAt: '2026-11-18T11:40:00' }], cursor: 'c1', hasMore: false, resetRequired: false }) });
    await pullOnce(book, f.api, NOW, undefined, { rosterFirst: async () => { waited = true; } });
    expect(waited).toBe(false);
  });

  it('名簿が書けなくても台帳は書く（宁可记错，也不能挡营业）', async () => {
    const book = new MemoryBook();
    const f = fakeApi({ server: new Map([[39273, slip(39273)]]) });
    const r = await pullOnce(book, f.api, NOW, undefined, { rosterFirst: async () => { throw new Error('x'); } });
    expect(r.ok).toBe(true);
    expect(book.rows).toHaveLength(1);
  });
});

describe('サーバーの日付（前日分を外す切れ目・rollOff.ts）', () => {
  it('届いた変更の時刻から _端末 に残す。伝票が無い回でも日付が進めば書く', async () => {
    const book = new MemoryBook();
    book.pull = { cursor: 'c0', okAt: '08:00', serverDay: '2026-11-17', keepNos: ['仮-ABCDEF-004'] };
    const f = fakeApi({ changes: async () => ({ changes: [{ seq: 2, entity: 'CUSTOMER', entityId: 5, slipNo: null, version: null, op: 'UPDATE', source: 'WEB', changedAt: '2026-11-18T07:59:00' }], cursor: 'c0', hasMore: false, resetRequired: false }) });
    const r = await pullOnce(book, f.api, NOW);
    expect(r.serverDay).toBe('2026-11-18');
    expect(book.pull).toMatchObject({ serverDay: '2026-11-18', keepNos: ['仮-ABCDEF-004'] });
  });

  it('変更が無い回は前の日付のまま（PC の時計では進めない）', async () => {
    const book = new MemoryBook();
    book.pull = { cursor: 'c0', serverDay: '2026-11-17' };
    const r = await pullOnce(book, fakeApi().api, NOW);
    expect(r.serverDay).toBe('2026-11-17');
    expect(book.pull.serverDay).toBe('2026-11-17');
  });
});
