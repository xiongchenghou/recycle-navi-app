import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import { MemoryBook } from './book';
import { CHECK, PENDING, SYNCED, collectPending, draftToRows, parseDate } from './ledger';
import { emptyLine, newDraft } from './model';
import { remapRows, resync } from './sync';
import { sentSig } from './sentSnapshot';
import { calculateLine, calcSlipTotals } from '@calc';
import { continuationSizes } from './continuation';

/**
 * 後端の代わり: clientId で 1 組にまとめ、押さえていない番号は 409。
 * 7 行超は ① 定稿の接口: slipNos（組の番号・先頭＝slip.slipNo）で続き伝票に切る。無ければ 400 SLIP_NOS_REQUIRED
 */
function fakeServer(held: number[]) {
  const slips = new Map<string, any>();
  const bodies: any[] = [];
  let calls = 0;
  let down: boolean | number = false;
  const used = () => [...slips.values()].flatMap((g) => g.slips.map((x: any) => x.slipNo));
  const api = {
    createSlip: async (clientId: string, s: any, slipNos?: number[], prov?: { provisionalNo: string }, local?: { localPrintedAt: string }) => {
      calls++;
      bodies.push({ clientId, slip: s, slipNos, local });
      if (typeof down === 'number') throw new ApiError(down, `HTTP ${down}`);
      if (down) throw new TypeError('Failed to fetch');
      if (slips.has(clientId)) return { ...slips.get(clientId), duplicate: true };
      const sizes = continuationSizes(s.items.length);
      // ① 53aa2faea: 番号はサーバーだけが振る（slipNo=null か provisionalNo）。番号を送ると 400（ここでは held の未使用から順に）
      if (s.slipNo != null) throw new ApiError(400, 'SLIP_NO_NOT_ALLOWED');
      if (slipNos) throw new ApiError(400, 'SLIP_NOS_NOT_ALLOWED');
      const nos = held.filter((x) => !used().includes(x)).slice(0, sizes.length);
      s = { ...s, slipNo: nos[0] };
      if (nos.length !== sizes.length) throw new ApiError(400, 'SLIP_NOS_COUNT');
      for (const no of nos) {
        if (!held.includes(no) || used().includes(no)) throw new ApiError(409, `番号 ${no} は押さえていません`);
      }
      let at = 0;
      const group = nos.map((no, k) => {
        const part = s.items.slice(at, at + sizes[k]);
        at += sizes[k];
        // 後端 6c107a0a6: 買取は行ごとに 5 円切下、販売はしない。合計は 1 枚ずつ
        const items = part.map((i: any) => calculateLine(i.grossWeight, i.emptyWeight, i.dustRate, i.weightDeduction, i.unitPrice, s.slipType !== 'SALE'));
        const t = calcSlipTotals(s.slipType, items.reduce((a: number, x: any) => a + x.amount, 0), s.taxRate);
        return { id: 1000 + used().length + k, slipNo: no, seq: k + 1, version: 1, ...t, items, customerName: s.customerName, customerId: s.customerId, slipType: s.slipType, paymentMethod: s.paymentMethod };
      });
      slips.set(clientId, { slip: group[0], slips: group });
      return { slip: group[0], slips: group, duplicate: false };
    },
  };
  const confirms: Array<{ slipId: number; confirmedAt?: string }> = [];
  let confirmErr: Error | undefined;
  (api as any).confirmLedger = async (slipId: number, confirmedAt?: string) => {
    if (confirmErr) throw confirmErr;
    confirms.push({ slipId, confirmedAt });
    return { entry: {}, warning: null };
  };
  return { api, slips, bodies, confirms, set confirmErr(e: Error | undefined) { confirmErr = e; }, get calls() { return calls; }, set down(v: boolean | number) { down = v; } };
}

/** 手書きの仮番（台帳 A1 の式が出す形・provisional.ts nextHandKey） */
const H = (n: number) => `仮-ABCDEF-H261117-${String(n).padStart(2, '0')}`;

let seq = 0;
const newId = () => `cid-${++seq}`;

function bookWithCaches() {
  const b = new MemoryBook();
  b.products = [{ name: 'アルミサッシ', id: 7, unitPrice: 400, salePrice: 450, dustRate: 0 }, { name: '雑線', id: 9, unitPrice: 300, dustRate: 5 }];
  b.productsAt = '11/17 8:30';
  b.customers = [{ plateNo: '300さ12-34', name: 'サンプル工業', id: 51 }, { plateNo: '1111', name: '甲', id: 61 }, { plateNo: '1111', name: '乙', id: 62 }];
  return b;
}

function panelSlip(no: number, name = 'サンプル工業') {
  const d = newDraft(newId());
  d.customerName = name;
  d.customerId = 51;
  d.plateNo = '300さ12-34';
  d.lines = [{ ...emptyLine(), productName: 'アルミサッシ', productId: 7, gross: 85, unitPrice: 400 }];
  return draftToRows(d, no, '2026-11-17');
}

describe('補発', () => {
  it('後端が止まって前の関所が 502/503/504 を返す: つながらない扱い（失敗でも要確認でもない）', async () => {
    for (const code of [502, 503, 504]) {
      const b = bookWithCaches();
      const srv = fakeServer([38851, 38852]);
      srv.down = code;
      for (const no of [38851, 38852]) await b.appendRows(panelSlip(no));
      const r = await resync(b, srv.api, newId);
      expect(r.offline).toBe(true);
      expect(r.check).toBe(0);
      expect(srv.calls).toBe(1);
      expect((await b.readLedger()).every((x) => x.状態 === PENDING)).toBe(true);
    }
  });

  it('送れない間の 20 秒ごとの補発: 同じ失敗は 2 回目から台帳に書かない（書く→自動保存で「ファイル→印刷」が閉じた・11-19 jinwa-pc）', async () => {
    for (const down of [true, 503, 500] as const) {
      const b = bookWithCaches();
      const srv = fakeServer([38851]);
      srv.down = down;
      await b.appendRows(panelSlip(38851));
      await resync(b, srv.api, newId); // 1 回目: 最後エラーを書く
      const first = (await b.readLedger())[0].最後エラー;
      expect(String(first)).not.toBe('');
      const writes: unknown[] = [];
      const f = b.applyChanges.bind(b);
      b.applyChanges = async (ch) => { if (ch.length) writes.push(ch); return f(ch); };
      await resync(b, srv.api, newId);
      await resync(b, srv.api, newId);
      expect(srv.calls).toBe(3);
      expect(writes).toEqual([]);
      expect((await b.readLedger())[0].最後エラー).toBe(first);
    }
  });

  it('断網で開いた 3 枚: 来網後に全部送られ、もう一度走らせても増えない', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38851, 38852, 38853]);
    srv.down = true;
    for (const no of [38851, 38852, 38853]) await b.appendRows(panelSlip(no));
    const off = await resync(b, srv.api, newId);
    expect(off.offline).toBe(true);
    expect(off.sent).toBe(0);
    expect((await b.readLedger()).every((r) => r.状態 === PENDING)).toBe(true);
    expect(srv.calls).toBe(1); // つながらないとわかったら残りは待たない

    srv.down = false;
    const on = await resync(b, srv.api, newId);
    expect(on.sent).toBe(3);
    expect(srv.slips.size).toBe(3);
    const rows = await b.readLedger();
    expect(rows.map((r) => r.状態)).toEqual([SYNCED, SYNCED, SYNCED]);
    expect(rows[0].系統金額).toBe(34000);
    expect(rows[0].version).toBe(1);

    const again = await resync(b, srv.api, newId);
    expect(again.sent).toBe(0);
    expect(srv.slips.size).toBe(3);
  });

  it('送れたが返事が届かなかった伝票は、同じ clientId で送り直して 1 枚のまま', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([500]);
    await b.appendRows(panelSlip(500));
    const cid = (await b.readLedger())[0].clientId as string;
    await srv.api.createSlip(cid, { items: [{ grossWeight: 85, emptyWeight: 0, dustRate: 0, weightDeduction: 0, unitPrice: 400 }] });
    const r = await resync(b, srv.api, newId);
    expect(r.sent).toBe(1);
    expect(srv.slips.size).toBe(1);
  });

  it('手で足した行（状態も clientId も空）: 送る前に clientId を台帳に書く・車号 1 人なら顧客 ID も付く', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([700]);
    await b.appendRows([
      { 伝票番号: H(1), 日付: 46343, 車号: '300さ12-34', 品名: '雑線', 総重量: 12.35, 皮重: 0 },
      { 伝票番号: H(1), 日付: 46343, 車号: '300さ12-34', 品名: 'アルミサッシ', 総重量: 10, 皮重: 0 },
    ]);
    const before = await b.readLedger();
    expect(before[0].顧客).toBe('サンプル工業');
    expect(before[0].単価).toBe(300);
    expect(before[0].単価時点).toBe('単価は11/17 8:30時点');
    let seenIdBeforeSend: unknown;
    const api = { createSlip: async (cid: string, s: any, nos?: number[], prov?: { provisionalNo: string }) => { seenIdBeforeSend = b.rows[0].clientId; expect(cid).toBe(seenIdBeforeSend); expect(prov?.provisionalNo).toBe(H(1)); return srv.api.createSlip(cid, s, nos, prov); } };
    const r = await resync(b, api, newId);
    expect(r.sent).toBe(1);
    const slip = [...srv.slips.values()][0].slip;
    expect(slip.customerId).toBe(51);
    expect(slip.items.length).toBe(2);
    expect(b.rows[1].clientId).toBe(seenIdBeforeSend);
    expect(slip.totalAmount).toBe((await b.readLedger())[0].伝票合計);
  });

  it('4xx（後端が受け付けない）は要確認・断網は未同期のまま', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([1]);
    srv.down = 409;
    await b.appendRows(panelSlip(999));
    const r = await resync(b, srv.api, newId);
    srv.down = false;
    expect(r.check).toBe(1);
    expect(b.rows[0].状態).toBe(CHECK);
    expect(String(b.rows[0].最後エラー)).toContain('409');
    const r2 = await resync(b, srv.api, newId);
    expect(r2.sent + r2.check + r2.failed).toBe(0); // 要確認は勝手に送り直さない
  });

  it('系統の金額が台帳と違えば赤にして書き添える（台帳の式は直さない）', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([800]);
    const orig = srv.api.createSlip;
    srv.api.createSlip = async (c, s) => { const r = await orig(c, s); r.slip.items[0].amount -= 5; r.slip.totalAmount -= 5; return r; };
    await b.appendRows(panelSlip(800));
    await resync(b, srv.api, newId);
    const row = (await b.readLedger())[0];
    expect(row.状態).toBe(SYNCED);
    expect(row.金額).toBe(34000);
    expect(row.系統金額).toBe(33995);
    expect(b.red.has('0:系統金額')).toBe(true);
    expect(b.red.has('0:系統合計')).toBe(true);
    expect(String(row.最後エラー)).toContain('系統と金額が違います');
  });

  it('送れない形の伝票は送らずに要確認（理由つき）', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([1, 2, 3, 4]);
    await b.appendRows([
      { 伝票番号: H(1), 日付: '', 車号: '300さ12-34', 品名: '雑線', 総重量: 5 },
      { 伝票番号: H(2), 日付: '2026/11/17', 車号: '1111', 品名: '雑線', 総重量: 5 },
      { 伝票番号: H(3), 日付: '2026/11/17', 顧客入力: '丙', 品名: '雑線', 総重量: 5, 皮重: 9 },
      { 伝票番号: 'abc', 日付: '2026/11/17', 顧客入力: '丙', 品名: '雑線', 総重量: 5 },
    ]);
    expect((await b.readLedger())[1].顧客).toBe('※2人該当・名前を入れて');
    const r = await resync(b, srv.api, newId);
    expect(r.check).toBe(4);
    expect(srv.calls).toBe(0);
    expect(b.rows.map((x) => x.最後エラー)).toEqual([
      '日付がありません', '車号に客が複数います（名前を入れてください）', '1 行目: 皮重が総重量より大きい', '伝票番号が数字ではありません',
    ]);
  });

  it('同期済の伝票に手で行を足したら送らない', () => {
    const rows = [
      { 伝票番号: 5, 状態: SYNCED, 品名: 'a', 日付: '2026-11-17', 顧客: 'x' },
      { 伝票番号: 5, 品名: 'b', 日付: '2026-11-17', 顧客: 'x' },
    ];
    expect(collectPending(rows as any, [], [])[0].problem).toContain('同期済');
  });
});

describe('まとめ方の守り', () => {
  const base = { 日付: '2026-11-17', 品名: 'a', 総重量: 1, 単価入力: 100 };
  it('撞号の車号では顧客 ID を当て推量しない（名前だけ送り、名寄せは後端）', () => {
    const cs = [{ plateNo: '1111', name: '甲', id: 61 }, { plateNo: '1111', name: '乙', id: 62 }];
    const p = collectPending([{ ...base, 伝票番号: H(9), 車号: '1111', 顧客: '甲' }] as any, cs, [])[0];
    expect(p.problem).toBeUndefined();
    expect(p.draft!.customerId).toBeUndefined();
  });
  it('同じ番号に別の clientId が混ざったら送らない', () => {
    const p = collectPending([
      { ...base, 伝票番号: 9, 顧客: 'x', clientId: 'a', 状態: PENDING },
      { ...base, 伝票番号: 9, 顧客: 'x', clientId: 'b', 状態: PENDING },
    ] as any, [], [])[0];
    expect(p.problem).toContain('clientId');
  });
});

describe('番号と日付', () => {
  it('Excel の日付通し番号と文字の日付', () => {
    expect(parseDate(46343)).toBe('2026-11-17');
    expect(parseDate('2026/1/5')).toBe('2026-01-05');
    expect(parseDate('')).toBeUndefined();
  });
});

describe('区分と支払', () => {
  const base = { 日付: '2026-11-17', 品名: 'アルミサッシ', 総重量: 10, 単価入力: 400, 顧客: 'サンプル工業', 車号: '300さ12-34' };
  it('手で 販売・振込 と書いた行はそのまま SALE・TRANSFER で送る', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38870]);
    await b.appendRows([{ ...base, 伝票番号: H(10), 区分: '販売', 支払: '振込' }] as any);
    const r = await resync(b, srv.api, newId);
    expect(r.sent).toBe(1);
    const sent = [...srv.slips.values()][0].slip;
    expect(sent.slipType).toBe('SALE');
    expect(sent.paymentMethod).toBe('TRANSFER');
    expect(sent.totalAmount).toBe(4400);
  });
  it('販売で単価を書かなければ 品目の売値で送る（買値ではない）', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38874]);
    const { 単価入力: _, ...noPrice } = base;
    await b.appendRows([{ ...noPrice, 伝票番号: H(14), 区分: '販売' }] as any);
    await resync(b, srv.api, newId);
    const sent = [...srv.slips.values()][0].slip;
    expect(sent.items[0].amount).toBe(4500);
    expect(sent.totalAmount).toBe(4950);
  });
  it('売値の無い品目を販売に書いたら送らず要確認（0 円で売らない）', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38875]);
    await b.appendRows([{ 日付: '2026-11-17', 顧客入力: 'x', 品名: '雑線', 総重量: 10, 伝票番号: H(15), 区分: '販売' }] as any);
    const r = await resync(b, srv.api, newId);
    expect(r.sent).toBe(0);
    expect((await b.readLedger())[0].最後エラー).toContain('売値');
  });
  it('空欄は 買取・現金', () => {
    const p = collectPending([{ ...base, 伝票番号: H(11) }] as any, bookWithCaches().customers, [])[0];
    expect(p.draft!.slipType).toBe('PURCHASE');
    expect(p.draft!.paymentMethod).toBe('CASH');
  });
  it('読めない支払は送らず要確認', () => {
    const p = collectPending([{ ...base, 伝票番号: H(12), 支払: '後払' }] as any, [], [])[0];
    expect(p.problem).toContain('支払「後払」が読めません');
  });
  it('読めない区分は送らず要確認', () => {
    const p = collectPending([{ ...base, 伝票番号: H(13), 区分: '買' }] as any, [], [])[0];
    expect(p.problem).toContain('区分「買」が読めません');
  });
});

describe('単価未入力の行は台帳にも書かない（Web と同じ・断網でも同じ）', () => {
  it('8 行のうち 1 行が単価なし → 台帳は 7 行・1 枚（番号 1 つで足りる）', () => {
    const d = newDraft('cid-unpriced');
    d.customerName = '甲';
    d.lines = Array.from({ length: 8 }, (_, k) => ({ ...emptyLine(), productId: 1, productName: '雑線', gross: 10 + k, unitPrice: k === 3 ? 0 : 300 }));
    const rows = draftToRows(d, 9200, '2026-11-18');
    expect(rows.length).toBe(7);
    expect(rows.map((r: any) => r.単価)).not.toContain(0);
  });
});

describe('備考（伝票の紙に出る）', () => {
  it('台帳の行に書き、未同期の補発でも同じ備考で送る', () => {
    const d = newDraft('cid-remarks');
    d.customerName = '甲';
    d.remarks = '  雨で濡れ・後で再計量  ';
    d.lines = [{ ...emptyLine(), productName: '雑線', gross: 100, unitPrice: 300 }, { ...emptyLine(), productName: 'アルミサッシ', gross: 50, unitPrice: 400 }];
    const rows = draftToRows(d, 9100, '2026-11-17');
    expect(rows[0].備考).toBe('雨で濡れ・後で再計量');
    const p = collectPending(rows as any, [], [])[0];
    expect(p.draft?.remarks).toBe('雨で濡れ・後で再計量');
  });
  it('備考なしなら空・送る形にも載らない', () => {
    const d = newDraft('cid-noremarks');
    d.customerName = '甲';
    d.lines = [{ ...emptyLine(), productName: '雑線', gross: 1, unitPrice: 1 }];
    expect(draftToRows(d, 9101, '2026-11-17')[0].備考).toBe('');
  });
});

describe('販売の税率列', () => {
  it('面板の販売は客の率を台帳の税率列へ、買取は空', () => {
    const d = { ...newDraft('c'), slipType: 'SALE' as const, taxRate: 8, customerName: '甲', lines: [{ ...emptyLine(), productName: '鉄', gross: 10, unitPrice: 40 }] };
    expect(draftToRows(d, 7, '2026-11-17')[0].税率).toBe(8);
    expect(draftToRows({ ...d, slipType: 'PURCHASE' }, 7, '2026-11-17')[0].税率).toBe('');
  });
  it('手で書いた税率は送る・空なら送らない・数字でなければ要確認', () => {
    const base = { 日付: '2026-11-17', 品名: '鉄', 総重量: 10, 単価入力: 40, 顧客: '甲', 区分: '販売', 伝票番号: H(9) };
    expect(collectPending([{ ...base, 税率: 8 }] as any, [], [])[0].draft!.taxRate).toBe(8);
    expect(collectPending([{ ...base, 税率: '' }] as any, [], [])[0].draft!.taxRate).toBeUndefined();
    expect(collectPending([{ ...base, 税率: 'x' }] as any, [], [])[0].problem).toContain('税率');
  });
});

describe('7 行を超えた伝票（続き伝票・統括窗裁定 2・① 定稿の接口）', () => {
  function bigDraft(rows: number) {
    const d = newDraft(newId());
    d.customerName = 'サンプル工業';
    d.customerId = 51;
    d.plateNo = '300さ12-34';
    d.lines = Array.from({ length: rows }, (_, i) => ({ ...emptyLine(), productName: '雑線', productId: 9, gross: 116.85 + i, unitPrice: 33 }));
    return d;
  }

  it('台帳: 15 行は 3 つの番号に 5＋5＋5 行で書く（clientId は組で 1 つ）', () => {
    const d = bigDraft(15);
    const rows = draftToRows(d, [38901, 38902, 38903], '2026-11-18');
    expect(rows.map((r) => r.伝票番号)).toEqual([...Array(5).fill(38901), ...Array(5).fill(38902), ...Array(5).fill(38903)]);
    expect(new Set(rows.map((r) => r.clientId))).toEqual(new Set([d.clientId]));
  });

  it('番号の数が切り方と合わなければ書かない（黙って 1 枚に詰めない）', () => {
    expect(() => draftToRows(bigDraft(15), [38901, 38902], '2026-11-18')).toThrow(/3 枚/);
  });

  it('補発: 組を 1 回で送り（番号は送らない・① 53aa2faea）、行ごとに自分の番号の系統金額が入る', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38901, 38902, 38903]);
    await b.appendRows(draftToRows(bigDraft(15), [38901, 38902, 38903], '2026-11-18'));
    const r = await resync(b, srv.api, newId);
    expect(r.sent).toBe(1);
    expect(srv.calls).toBe(1);
    expect(srv.bodies[0].slipNos).toBeUndefined();
    expect(srv.bodies[0].slip.slipNo ?? null).toBeNull();
    expect(srv.bodies[0].slip.items).toHaveLength(15);
    const led = await b.readLedger();
    expect(led.every((x) => x.状態 === SYNCED)).toBe(true);
    expect(led.every((x) => !x.最後エラー)).toBe(true); // 台帳の式と系統が一致（1 枚ずつ合計）
    const group = [...srv.slips.values()][0].slips;
    for (const [k, no] of [38901, 38902, 38903].entries()) {
      const mine = led.filter((x) => x.伝票番号 === no);
      expect(mine).toHaveLength(5);
      expect(mine.every((x) => x.系統合計 === group[k].totalAmount)).toBe(true);
      expect(mine.map((x) => x.系統金額)).toEqual(group[k].items.map((i: any) => i.amount));
    }
    const again = await resync(b, srv.api, newId);
    expect(again.sent).toBe(0);
    expect(srv.slips.size).toBe(1);
  });

  it('断網で書いた組は、来網後も 1 組（3 枚）で送られる', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38901, 38902]);
    srv.down = true;
    await b.appendRows(draftToRows(bigDraft(8), [38901, 38902], '2026-11-18'));
    expect((await resync(b, srv.api, newId)).offline).toBe(true);
    srv.down = false;
    const r = await resync(b, srv.api, newId);
    expect(r.sent).toBe(1);
    expect([...srv.slips.values()][0].slips.map((x: any) => x.slipNo)).toEqual([38901, 38902]);
  });

  it('手で行を足して切り方（5＋3）と合わなくなった組は送らず要確認', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38901, 38902]);
    const rows = draftToRows(bigDraft(8), [38901, 38902], '2026-11-18');
    rows.push({ ...rows[0] }); // 1 枚目に 1 行足す → 6＋3（9 行の切り方は 5＋4）
    await b.appendRows(rows);
    const r = await resync(b, srv.api, newId);
    expect(r.check).toBe(1);
    expect(srv.calls).toBe(0);
    expect((await b.readLedger())[0].最後エラー).toMatch(/切り方/);
  });

  it('手で 1 つの番号に 8 行書いた: 送らず要確認（1 枚は 7 行まで）', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38870]);
    const hand = { 日付: '2026-11-17', 品名: 'アルミサッシ', 総重量: 10, 単価入力: 400, 顧客: 'サンプル工業', 車号: '300さ12-34', 伝票番号: H(10) };
    await b.appendRows(Array.from({ length: 8 }, () => ({ ...hand })) as any);
    const r = await resync(b, srv.api, newId);
    expect(r.check).toBe(1);
    expect(srv.calls).toBe(0);
    expect((await b.readLedger())[0].最後エラー).toMatch(/7 行まで/);
  });
});

/**
 * 統括窗 11-18: 断網中に台帳で単価を 0 にされた行。後端は 400 で拒むので、そのままだと払った伝票が永遠に入らない。
 * 補発の前に Web と同じ「単価未入力の行は入れない」を当て、外した行を最後エラーに書いて要確認。全部 0 なら送らない
 */
describe('補発: 台帳で単価を 0 にされた行', () => {
  function slipRows(no: number | number[], n: number) {
    const d = newDraft(newId());
    d.customerName = 'サンプル工業';
    d.customerId = 51;
    d.lines = Array.from({ length: n }, (_, i) => ({ ...emptyLine(), productName: 'アルミサッシ', productId: 7, gross: 10 + i, unitPrice: 400 }));
    return draftToRows(d, no, '2026-11-18');
  }

  it('0 の行を外して送る。伝票は入る（系統金額あり）が要確認で、最後エラーに何行目を外したか', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38861]);
    const rows = slipRows(38861, 3);
    rows[1].単価入力 = 0;
    await b.appendRows(rows);
    const r = await resync(b, srv.api, newId);
    expect(r.sent).toBe(1);
    expect(srv.bodies[0].slip.items).toHaveLength(2);
    expect(srv.bodies[0].slip.items.map((i: any) => i.grossWeight)).toEqual([10, 12]);
    const out = await b.readLedger();
    expect(out.map((x) => x.状態)).toEqual([CHECK, CHECK, CHECK]);
    expect(out[0].系統金額).toBe(4000);
    expect(out[2].系統金額).toBe(4800);
    expect(String(out[0].最後エラー)).toContain('2 行目');
    expect(String(out[0].最後エラー)).toContain('No.38861');
    expect(String(out[1].最後エラー)).toContain('単価 0');
    expect(out[1].系統金額 ?? '').toBe('');
    // もう一度走らせても送らない（要確認は補発の対象外）
    await resync(b, srv.api, newId);
    expect(srv.calls).toBe(1);
  });

  it('外した伝票が後端に拒まれた（409 等）: 外した行も同じ要確認（1 枚が「未同期 1・要確認 1」に割れない）', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([]); // 押さえていない番号 → 409
    const rows = slipRows(38863, 3);
    rows[1].単価入力 = 0;
    await b.appendRows(rows);
    await resync(b, srv.api, newId);
    expect((await b.readLedger()).map((x) => x.状態)).toEqual([CHECK, CHECK, CHECK]);
  });

  it('全部 0: 送らない。全行を要確認', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38862]);
    const rows = slipRows(38862, 2).map((x) => ({ ...x, 単価入力: 0 }));
    await b.appendRows(rows);
    const r = await resync(b, srv.api, newId);
    expect(srv.calls).toBe(0);
    expect(r.check).toBe(1);
    const out = await b.readLedger();
    expect(out.map((x) => x.状態)).toEqual([CHECK, CHECK]);
    expect(String(out[0].最後エラー)).toContain('単価がすべて 0');
  });

  it('続き伝票（9 行・2 枚）で 2 行を外して 7 行 → 1 枚で送る。番号は先頭、残った行の伝票番号もそれに揃える', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38871, 38872]);
    const rows = slipRows([38871, 38872], 9);
    rows[3].単価入力 = 0;
    rows[8].単価入力 = 0;
    await b.appendRows(rows);
    const r = await resync(b, srv.api, newId);
    expect(r.sent).toBe(1);
    expect(srv.bodies[0].slip.slipNo ?? null).toBeNull(); // 番号はサーバーが振る（台帳はその番号に揃う）
    expect(srv.bodies[0].slipNos).toBeUndefined();
    expect(srv.bodies[0].slip.items).toHaveLength(7);
    const out = await b.readLedger();
    const kept = out.filter((_, i) => i !== 3 && i !== 8);
    expect(new Set(kept.map((x) => x.伝票番号))).toEqual(new Set([38871]));
    expect(kept.every((x) => Number(x.系統金額) > 0)).toBe(true);
    expect(out.every((x) => x.状態 === CHECK)).toBe(true);
    expect(String(out[0].最後エラー)).toContain('4・9 行目');
  });
});

describe('断網中に印刷・出納帳へ記入した伝票（① d5cfe736b: printedLocally・/cash/ledger/confirm）', () => {
  function stamped(no: number | number[], n: number, printed?: string, ledger?: string) {
    const d = newDraft(newId());
    d.customerName = 'サンプル工業';
    d.customerId = 51;
    d.plateNo = '300さ12-34';
    d.lines = Array.from({ length: n }, (_, i) => ({ ...emptyLine(), productName: 'アルミサッシ', productId: 7, gross: 50 + i, unitPrice: 400 }));
    return draftToRows(d, no, '2026-11-18').map((r) => ({ ...r, 印刷時刻: printed ?? '', 記入時刻: ledger ?? '' }));
  }

  it('印刷時刻のある伝票は printedLocally と localPrintedAt を付けて送る', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38871]);
    await b.appendRows(stamped(38871, 1, '2026-11-18 09:05:07'));
    await resync(b, srv.api, newId);
    expect(srv.bodies[0].local).toEqual({ localPrintedAt: '2026-11-18T09:05:07' });
  });

  it('印刷時刻が無ければ付けない（SAVED のまま入る）・記入もしない', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38872]);
    await b.appendRows(stamped(38872, 1));
    await resync(b, srv.api, newId);
    expect(srv.bodies[0].local).toBeUndefined();
    expect(srv.confirms).toEqual([]);
  });

  it('記入時刻のある伝票: 入った後に全枚を出納帳へ（confirmedAt＝本地で押した時刻）', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38873, 38874]);
    await b.appendRows(stamped([38873, 38874], 9, '2026-11-18 09:05:07', '2026-11-18 09:06:00'));
    await resync(b, srv.api, newId);
    const ids = srv.slips.values().next().value.slips.map((x: any) => x.id);
    expect(srv.confirms).toEqual(ids.map((id: number) => ({ slipId: id, confirmedAt: '2026-11-18T09:06:00' })));
    const rows = await b.readLedger();
    expect(rows.map((r) => r.状態)).toEqual(Array(9).fill(SYNCED));
    expect(rows.every((r) => !r.最後エラー)).toBe(true);
  });

  it('もう記入済みと言われた（再送）: 成功と同じ', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38875]);
    srv.confirmErr = new ApiError(400, 'この伝票は既に出納帳へ記入済みです');
    await b.appendRows(stamped(38875, 1, '2026-11-18 09:05:07', '2026-11-18 09:06:00'));
    await resync(b, srv.api, newId);
    const [r] = await b.readLedger();
    expect(r.状態).toBe(SYNCED);
    expect(r.最後エラー).toBe('');
  });

  it('記入が送れなかった: 伝票は同期済のまま、最後エラーに Web で記入と書き、記入時刻を赤', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38876]);
    srv.confirmErr = new ApiError(500, 'HTTP 500');
    await b.appendRows(stamped(38876, 1, '2026-11-18 09:05:07', '2026-11-18 09:06:00'));
    await resync(b, srv.api, newId);
    const [r] = await b.readLedger();
    expect(r.状態).toBe(SYNCED);
    expect(String(r.最後エラー)).toContain('出納帳への記入を送れませんでした');
    expect(String(r.最後エラー)).toContain('Web');
    expect(b.red.has('0:記入時刻')).toBe(true);
  });
});

describe('補発と台帳の書き込みを重ねない（exclusive）', () => {
  it('補発の最中に頼んだ書き込みは補発の後・その後に頼んだ補発は書き込みの後（止まらない）', async () => {
    const { exclusive } = await import('./sync');
    const b = bookWithCaches();
    const order: string[] = [];
    let release!: () => void;
    const hold = new Promise<void>((r) => { release = r; });
    const api = {
      createSlip: async (clientId: string, s: any) => { order.push('send'); await hold; order.push('sent'); return { slip: { id: 1, slipNo: s.slipNo, version: 1, totalAmount: 0, items: [] }, duplicate: false }; },
    };
    await b.appendRows(panelSlip(38881));
    const r1 = resync(b, api as any, newId);
    await new Promise((r) => setTimeout(r, 0));
    const w = exclusive(async () => { order.push('write'); });
    const r2 = resync(b, api as any, newId);
    release();
    await Promise.all([r1, w, r2]);
    expect(order.slice(0, 3)).toEqual(['send', 'sent', 'write']);
  });
});

describe('補発の最中に人が台帳を触る・後端が返事をしない（A 予審①③）', () => {
  const foreign = { 伝票番号: 12345, clientId: 'someone-else', 日付: 46343, 車号: '1111', 品名: '雑線', 総重量: 1, 皮重: 0, 状態: '同期済' };
  it('送っている間に上へ行が挿入された: 返ってきた番号は元の伝票の行へ・挿入された行は触らない', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38851]);
    await b.appendRows(panelSlip(38851));
    const api = { createSlip: async (...a: Parameters<typeof srv.api.createSlip>) => { b.rows.unshift({ ...foreign }); return srv.api.createSlip(...a); } };
    const r = await resync(b, api, newId);
    expect(r.sent).toBe(1);
    expect(b.rows[0]).toEqual(foreign); // 別の伝票は 1 字も変わらない
    expect(b.rows[1]).toMatchObject({ 伝票番号: 38851, 状態: SYNCED, 系統金額: 34000 });
  });
  it('手で足した行（clientId を送る前に付ける）でも、付けた後・返事の後に行が動いたら引き直す', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([700]);
    await b.appendRows([
      { 伝票番号: H(1), 日付: 46343, 車号: '300さ12-34', 品名: '雑線', 総重量: 12.35, 皮重: 0 },
      { 伝票番号: H(1), 日付: 46343, 車号: '300さ12-34', 品名: 'アルミサッシ', 総重量: 10, 皮重: 0 },
    ]);
    const api = { createSlip: async (...a: Parameters<typeof srv.api.createSlip>) => { b.rows.splice(1, 0, { ...foreign }); return srv.api.createSlip(...a); } };
    await resync(b, api, newId);
    expect(b.rows[1]).toEqual(foreign);
    expect([b.rows[0].伝票番号, b.rows[2].伝票番号]).toEqual([700, 700]);
    expect(b.rows[0].clientId).toBe(b.rows[2].clientId);
  });
  it('送っている間にその伝票の行が消された: 別の行へは書かない', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([700]);
    await b.appendRows(panelSlip(38851));
    await b.appendRows([{ ...foreign }]);
    const api = { createSlip: async (...a: Parameters<typeof srv.api.createSlip>) => { b.rows.splice(0, 1); return srv.api.createSlip(...a); } };
    await resync(b, api, newId);
    expect(b.rows).toHaveLength(1);
    expect(b.rows[0]).toEqual(foreign);
  });
  it('🔴 A 正式審査: 3 行の伝票の真ん中が送っている間に消えた → どの行にも金額を書かず、全行「要確認」と理由', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38851]);
    const d = newDraft(newId());
    d.customerName = 'サンプル工業'; d.customerId = 51; d.plateNo = '300さ12-34';
    d.lines = [
      { ...emptyLine(), productName: '雑線', productId: 3, gross: 10, unitPrice: 300 },
      { ...emptyLine(), productName: 'アルミサッシ', productId: 7, gross: 20, unitPrice: 400 },
      { ...emptyLine(), productName: '銅', productId: 9, gross: 19, unitPrice: 450 },
    ];
    await b.appendRows(draftToRows(d, 38851, '2026-11-17'));
    const before = b.rows.map((r) => ({ ...r }));
    const api = { createSlip: async (...a: Parameters<typeof srv.api.createSlip>) => { b.rows.splice(1, 1); return srv.api.createSlip(...a); } };
    await resync(b, api, newId);
    expect(b.rows).toHaveLength(2);
    expect(b.rows.map((r) => r.系統金額)).toEqual([before[0].系統金額, before[2].系統金額]); // 8000 を 8550 の行へ書かない
    for (const r of b.rows) {
      expect(r.状態).toBe('要確認');
      expect(String(r.最後エラー)).toMatch(/3 行 → 2 行/);
    }
  });
  it('🔴 A 復審の注記: 2 行の伝票の順番が送っている間に入れ替わった → 金額を入れ違えて書かず、全行「要確認」', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38851]);
    const d = newDraft(newId());
    d.customerName = 'サンプル工業'; d.customerId = 51; d.plateNo = '300さ12-34';
    d.lines = [
      { ...emptyLine(), productName: '雑線', productId: 3, gross: 10, unitPrice: 300 },
      { ...emptyLine(), productName: '銅', productId: 9, gross: 10, unitPrice: 450 }, // 重さは同じ＝品名で見分ける
    ];
    await b.appendRows(draftToRows(d, 38851, '2026-11-17'));
    const before = b.rows.map((r) => ({ ...r }));
    const api = { createSlip: async (...a: Parameters<typeof srv.api.createSlip>) => { b.rows.reverse(); return srv.api.createSlip(...a); } };
    await resync(b, api, newId);
    expect(b.rows.map((r) => [r.品名, r.系統金額])).toEqual([['銅', before[1].系統金額], ['雑線', before[0].系統金額]]); // 3000 を銅の行へ書かない
    for (const r of b.rows) {
      expect(r.状態).toBe('要確認');
      expect(String(r.最後エラー)).toContain('送っている間に行の順番が変わりました');
    }
  });
  it('🔴 A 探針: 品名・総重量が同じで皮重だけ違う 2 行（雑線 10kg 皮重 0／3）が入れ替わった → 書かずに全行「要確認」', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38851]);
    const d = newDraft(newId());
    d.customerName = 'サンプル工業'; d.customerId = 51; d.plateNo = '300さ12-34';
    d.lines = [
      { ...emptyLine(), productName: '雑線', productId: 3, gross: 10, tare: 0, unitPrice: 300 },
      { ...emptyLine(), productName: '雑線', productId: 3, gross: 10, tare: 3, unitPrice: 300 },
    ];
    await b.appendRows(draftToRows(d, 38851, '2026-11-17'));
    const before = b.rows.map((r) => ({ ...r }));
    expect(before.map((r) => r.皮重)).toEqual([0, 3]);
    const api = { createSlip: async (...a: Parameters<typeof srv.api.createSlip>) => { b.rows.reverse(); return srv.api.createSlip(...a); } };
    await resync(b, api, newId);
    expect(b.rows.map((r) => [r.皮重, r.系統金額])).toEqual([[3, before[1].系統金額], [0, before[0].系統金額]]);
    for (const r of b.rows) {
      expect(r.状態).toBe('要確認');
      expect(String(r.最後エラー)).toContain('送っている間に行の順番が変わりました');
    }
  });
  it('remapRows: 比べるのは品名・総重量・皮重・重量引・単価入力・ダスト率入力・金額（どれか 1 つ違えば対応させない）', () => {
    const base = { clientId: 'a', 品名: '雑線', 総重量: 10, 皮重: 0, 重量引: 0, 単価入力: 300, ダスト率入力: 0, 金額: 3000 };
    for (const [k, v] of [['皮重', 3], ['重量引', 1], ['単価入力', 310], ['ダスト率入力', 2], ['金額', 2990], ['品名', '銅'], ['総重量', 11]] as const) {
      const before = [base, { ...base, [k]: v }];
      expect(remapRows(before, [before[1], before[0]], [0, 1]).at.size, k).toBe(0);
    }
  });
  it('remapRows: 行数が同じ鍵は順番で対応・行数が変わった鍵は 1 行も対応させない・鍵の無い行と消えた行は書かない', () => {
    const before = [{ clientId: 'a' }, { clientId: 'a' }, { 伝票番号: 'H1' }, {}, { clientId: 'b' }, { clientId: 'c' }, { clientId: 'c' }];
    const now = [{ clientId: 'x' }, { clientId: 'a' }, { 伝票番号: 'H1' }, { clientId: 'a' }, { clientId: 'c' }];
    const r = remapRows(before, now, [0, 1, 2, 3, 4, 5, 6]);
    expect([...r.at]).toEqual([[0, 1], [1, 3], [2, 2]]);
    expect([...r.changed]).toEqual([['c:c', { was: 2, now: [4] }]]);
  });
  it('remapRows: 品名が同じで総重量だけ違う 2 行が入れ替わっても見抜く（対応させない）', () => {
    const before = [{ clientId: 'a', 品名: '雑線', 総重量: 10 }, { clientId: 'a', 品名: '雑線', 総重量: 19 }];
    const now = [before[1], before[0]];
    const r = remapRows(before, now, [0, 1]);
    expect(r.at.size).toBe(0);
    expect(r.changed.get('c:a')).toMatchObject({ reordered: true });
    expect(remapRows(before, [...before], [0, 1]).at.size).toBe(2); // 動いていなければ対応する
  });
  it('後端が返事をしない（半開きの接続）: 待ち時間で切って「つながらない」・未同期のまま次の機会に', async () => {
    const b = bookWithCaches();
    await b.appendRows(panelSlip(38851));
    let aborted = false;
    const api = {
      createSlip: (_c: string, _s: unknown, _n?: undefined, _p?: unknown, _l?: unknown, signal?: AbortSignal) => new Promise<never>((_, no) => {
        signal?.addEventListener('abort', () => { aborted = true; no(new DOMException('aborted', 'AbortError')); });
      }),
    };
    const r = await resync(b, api as any, newId, { timeoutMs: 30 });
    expect(aborted).toBe(true);
    expect(r.offline).toBe(true);
    expect(b.rows[0].状態).toBe(PENDING);
  }, 2_000);
});

describe('手書きは 30 秒たった伝票だけ送る（A 差し戻し①）', () => {
  it('hold に入っている手書きの伝票は送らない・触らない（clientId も要確認も書かない）', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38861, 38862]);
    await b.appendRows([
      { 伝票番号: H(21), 日付: 46343, 車号: '300さ12-34', 品名: 'アルミサッシ', 総重量: 10, 皮重: 0 },
      { 伝票番号: H(22), 日付: 46343, 車号: '', 品名: 'アルミサッシ', 総重量: 5, 皮重: 0 }, // 書きかけ（客も無い）
    ] as any);
    const r = await resync(b, srv.api, newId, { hold: new Set([H(22)]) });
    expect(r.sent).toBe(1);
    expect(r.check).toBe(0);
    expect(srv.bodies.map((x) => x.slip.items[0].grossWeight)).toEqual([10]);
    const rows = await b.readLedger();
    expect(rows[0].状態).toBe(SYNCED);
    expect(String(rows[1].状態 ?? '')).toBe('');
    expect(String(rows[1].clientId ?? '')).toBe('');
  });
});

describe('送った中身を覚える（大王 11-24「车号客户另补」）', () => {
  it('手書きの伝票を新しく送れたら、送った時の人が書く欄の指紋を隠し列に書く', async () => {
    const b = bookWithCaches();
    const srv = fakeServer([38871]);
    await b.appendRows([{ 伝票番号: H(31), 日付: 46343, 車号: '300さ12-34', 品名: 'アルミサッシ', 総重量: 10, 皮重: 0, 備考: '皮重あとで' }] as any);
    await resync(b, srv.api, newId);
    const rows = await b.readLedger();
    expect(rows[0].状態).toBe(SYNCED);
    expect(rows[0].送った中身).toBeTruthy();
    expect(rows[0].送った中身).toBe(sentSig(rows[0]));
  });
});

