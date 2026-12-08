import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import { MemoryBook } from './book';
import { PENDING, SYNCED } from './ledger';
import { emptyLine, newDraft, type Draft } from './model';
import { openSlip } from './openSlip';
import { deviceMark } from './provisional';
import { resync } from './sync';
import { continuationSizes } from './continuation';

/** 大王 11-18「断网一律仮番」: 有網は slipNo 空で送り番号を待つ／送れない・時間切れは仮番／号池なし */

const DEV = '3f2a9c1e-0000-4000-8000-000000000001';
const MARK = deviceMark(DEV);

function draftOf(lines: number, cid = 'cid-open'): Draft {
  const d = newDraft(cid);
  d.customerName = 'テスト商店';
  d.plateNo = '500あ00-01';
  d.lines = Array.from({ length: lines }, (_, i) => ({ ...emptyLine(), productName: 'アルミサッシ', productId: 7, gross: 100 + i, tare: 0, unitPrice: 400 }));
  return d;
}

/**
 * 後端の代わり（① b11ddee9b の約束）: slipNo 空・仮番なし → Web の序列から枚ごとに次の番号。
 * 仮番つき → 同じく振る（excelProvisionalNo を残す）。同じ clientId はもう在る伝票を返す（duplicate）。
 * mode 'lost': 受け取って作るが返事が来ない（呼んだ側の待ち切れで止まる）
 */
function server(first = 38960) {
  const bodies: any[] = [];
  const byKey = new Map<string, any>();
  let next = first;
  let mode: 'ok' | 'down' | 'lost' | 400 | 404 | 503 = 'ok';
  const make = (clientId: string, s: any, prov?: string) => {
    const sizes = continuationSizes(s.items.length);
    let at = 0;
    const group = sizes.map((n, k) => {
      const items = s.items.slice(at, at + n).map((i: any) => ({ amount: Math.floor((i.grossWeight * i.unitPrice) / 5) * 5, netWeight: i.grossWeight, dustDeduction: 0 }));
      at += n;
      const total = items.reduce((a: number, x: any) => a + x.amount, 0);
      return { id: 100000 + next, slipNo: next++, version: 1, totalAmount: total, taxAmount: 0, totalNetWeight: 0, items, excelProvisionalNo: k === 0 ? prov ?? null : null };
    });
    const r = { slip: group[0], slips: group, duplicate: false };
    byKey.set(clientId, r);
    return r;
  };
  const api = {
    createSlip: async (clientId: string, s: any, slipNos?: number[], prov?: { provisionalNo: string; deviceId?: string }, _local?: unknown, signal?: AbortSignal) => {
      bodies.push({ clientId, slip: s, slipNos, prov });
      if (mode === 'down') throw new TypeError('Failed to fetch');
      if (typeof mode === 'number') throw new ApiError(mode, `HTTP ${mode}`);
      if (slipNos) throw new ApiError(400, 'SLIP_NOS_MISMATCH');
      if (byKey.has(clientId)) return { ...byKey.get(clientId), duplicate: true };
      const r = make(clientId, s, prov?.provisionalNo);
      if (mode === 'lost') {
        return new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
      }
      return r;
    },
  };
  return { api, bodies, set: (m: typeof mode) => { mode = m; }, byKey };
}

function book() {
  const b = new MemoryBook();
  b.deviceId = DEV;
  b.products = [{ name: 'アルミサッシ', id: 7, unitPrice: 400, dustRate: 0 }];
  return b;
}

const deps = (b: MemoryBook, s: ReturnType<typeof server>, online = true) =>
  ({ book: b, api: s.api, deviceId: async () => DEV, online, date: '2026-11-18', timeoutMs: 30 });

describe('有網の開単: slipNo 空で送り、サーバーの番号を待ってから台帳へ', () => {
  it('1 枚: 番号を送らない・台帳はサーバーの番号で同期済・仮番列は空', async () => {
    const b = book();
    const s = server();
    const r = await openSlip(deps(b, s), draftOf(2));
    expect(r.kind).toBe('online');
    expect(s.bodies).toHaveLength(1);
    expect(s.bodies[0].slip.slipNo).toBeNull();
    expect(s.bodies[0].slipNos).toBeUndefined();
    expect(s.bodies[0].prov).toBeUndefined();
    const rows = await b.readLedger();
    expect(rows.map((x) => x.伝票番号)).toEqual([38960, 38960]);
    expect(rows.map((x) => x.状態)).toEqual([SYNCED, SYNCED]);
    expect(rows.map((x) => x.仮番)).toEqual(['', '']);
    expect(rows[0].系統合計).toBe(rows[0].伝票合計);
    expect(r.draft.slipNo).toBe(38960);
  });

  it('続き伝票（9 行 → 2 枚）: 枚ごとにサーバーの番号', async () => {
    const b = book();
    const s = server();
    const r = await openSlip(deps(b, s), draftOf(9));
    const sizes = continuationSizes(9);
    expect(r.kind === 'online' && r.nos).toEqual([38960, 38961]);
    const rows = await b.readLedger();
    expect(rows.map((x) => x.伝票番号)).toEqual([...Array(sizes[0]).fill(38960), ...Array(sizes[1]).fill(38961)]);
    expect(rows.every((x) => x.状態 === SYNCED)).toBe(true);
  });

  it('台帳に前の行があっても、今の伝票の行だけを書き戻す', async () => {
    const b = book();
    const s = server();
    await openSlip(deps(b, s), draftOf(1, 'cid-1'));
    await openSlip(deps(b, s), draftOf(2, 'cid-2'));
    const rows = await b.readLedger();
    expect(rows.map((x) => x.伝票番号)).toEqual([38960, 38961, 38961]);
    expect(rows.map((x) => x.clientId)).toEqual(['cid-1', 'cid-2', 'cid-2']);
  });

  it('中身の問題（400）: 台帳に書かずに止める', async () => {
    const b = book();
    const s = server();
    s.set(400);
    await expect(openSlip(deps(b, s), draftOf(1))).rejects.toBeInstanceOf(ApiError);
    expect(b.rows).toHaveLength(0);
  });

  it('401: ログインし直し（台帳に書かない・仮番にしない）', async () => {
    const b = book();
    const s = server();
    s.set(401 as any);
    await expect(openSlip(deps(b, s), draftOf(1))).rejects.toMatchObject({ status: 401 });
    expect(b.rows).toHaveLength(0);
  });
});

describe('送れない・時間切れ: その場で仮番（未同期）', () => {
  it('断網（後端から返事が無い状態）: 送らずに仮番・続き伝票は -2', async () => {
    const b = book();
    const s = server();
    const r = await openSlip(deps(b, s, false), draftOf(9));
    expect(s.bodies).toHaveLength(0);
    expect(r.kind).toBe('provisional');
    const rows = await b.readLedger();
    expect([...new Set(rows.map((x) => x.伝票番号))]).toEqual([`仮-${MARK}-001`, `仮-${MARK}-001-2`]);
    expect(rows.every((x) => x.状態 === PENDING && x.仮番 === `仮-${MARK}-001`)).toBe(true);
  });

  it('有網のはずが送る途中で切れた（fetch 失敗）・503・404（口がまだ無い＝後端が古い）: 仮番に倒す（サーバー側として区別・11-18 文言）', async () => {
    for (const [m, why] of [['down', 'unreachable'], [503, 'server'], [404, 'server']] as const) {
      const b = book();
      const s = server();
      s.set(m);
      const r = await openSlip(deps(b, s), draftOf(1));
      expect(r.kind === 'provisional' && r.why).toBe(why);
      expect((await b.readLedger())[0].伝票番号).toBe(`仮-${MARK}-001`);
    }
  });

  it('時間切れ・実は届いていた: 仮番で残し、補発（同じ clientId＋仮番）で先の伝票の正式番号になる・仮番列は残る', async () => {
    const b = book();
    const s = server();
    s.set('lost');
    const r = await openSlip(deps(b, s), draftOf(2));
    expect(r.kind === 'provisional' && r.why).toBe('timeout');
    expect(s.byKey.get('cid-open').slip.slipNo).toBe(38960); // サーバーには入っている
    let rows = await b.readLedger();
    expect(rows.map((x) => x.伝票番号)).toEqual([`仮-${MARK}-001`, `仮-${MARK}-001`]);
    s.set('ok');
    const sync = await resync(b, s.api, () => 'unused');
    expect(sync.sent).toBe(1);
    expect(s.bodies[1].clientId).toBe('cid-open');
    expect(s.bodies[1].prov.provisionalNo).toBe(`仮-${MARK}-001`);
    rows = await b.readLedger();
    expect(rows.map((x) => x.伝票番号)).toEqual([38960, 38960]);
    expect(rows.map((x) => x.仮番)).toEqual([`仮-${MARK}-001`, `仮-${MARK}-001`]);
    expect(rows.map((x) => x.状態)).toEqual([SYNCED, SYNCED]);
    expect(s.byKey.size).toBe(1); // 2 枚にならない
  });

  it('時間切れ・本当に届いていなかった: 補発で新しく入る（仮番つき）', async () => {
    const b = book();
    const s = server();
    s.set('down');
    await openSlip(deps(b, s), draftOf(1));
    s.set('ok');
    await resync(b, s.api, () => 'unused');
    const rows = await b.readLedger();
    expect(rows[0].伝票番号).toBe(38960);
    expect(rows[0].仮番).toBe(`仮-${MARK}-001`);
    expect(s.byKey.get('cid-open').slip.excelProvisionalNo).toBe(`仮-${MARK}-001`);
  });

  it('仮番は同期済になった後も次へ進む（台帳の仮番列から数える）', async () => {
    const b = book();
    const s = server();
    s.set('down');
    await openSlip(deps(b, s), draftOf(1, 'c1'));
    s.set('ok');
    await resync(b, s.api, () => 'unused');
    s.set('down');
    await openSlip(deps(b, s), draftOf(1, 'c2'));
    expect((await b.readLedger())[1].伝票番号).toBe(`仮-${MARK}-002`);
  });
});

describe('前日までの伝票を外した後の仮番（rollOff.ts）', () => {
  it('台帳から外した仮番（_端末 の keepNos）の続きを出す・同じ番号を二度出さない', async () => {
    const b = book();
    b.pull = { cursor: 'c1', serverDay: '2026-11-18', keepNos: [`仮-${MARK}-007`] };
    const r = await openSlip(deps(b, server(), false), draftOf(1));
    expect(r.kind).toBe('provisional');
    expect((await b.readLedger())[0].伝票番号).toBe(`仮-${MARK}-008`);
  });
});
