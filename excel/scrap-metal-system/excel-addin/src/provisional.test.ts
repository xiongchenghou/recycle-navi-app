import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MemoryBook } from './book';
import { CHECK, PENDING, SYNCED, collectPending, draftToRows } from './ledger';
import { emptyLine, newDraft, type Draft } from './model';
import { resync } from './sync';
import { continuationSizes } from './continuation';
import { deviceMark, isHandKey, isProvisionalKey, nextHandKey, nextProvisional, provisionalKeys } from './provisional';
import { DEVICE_MARK_CELL, F_NEXT_HAND } from './formulas';

/** 仮番（統括窗 11-17: 「仮-XXXXXX-001」・副本の間は確率で撞かない・撞いたら両方収めて要確認） */

const DEV_A = '3f2a9c1e-0000-4000-8000-000000000001';
const DEV_B = '9b8c7d6e-0000-4000-8000-000000000002';

function draftOf(lines: number): Draft {
  const d = newDraft('cid-prov');
  d.customerName = 'テスト商店';
  d.plateNo = '500あ00-01';
  d.lines = Array.from({ length: lines }, (_, i) => ({ ...emptyLine(), productName: 'アルミサッシ', gross: 100 + i, tare: 0, unitPrice: 400 }));
  return d;
}

/** 後端の代わり（ExcelSyncService.createProvisional と同じ約束）: 仮番なら slipNo は null・slipNos は無し・番号はサーバーが振る */
function provServer() {
  const bodies: any[] = [];
  const byKey = new Map<string, any>();
  const byProv = new Map<string, string[]>();
  let next = 9001;
  const api = {
    createSlip: async (clientId: string, s: any, slipNos?: number[], opt?: { provisionalNo?: string; deviceId?: string }) => {
      bodies.push({ clientId, slip: s, slipNos, ...opt });
      if (opt?.provisionalNo && (s.slipNo != null || slipNos)) throw new Error('PROVISIONAL_NO_WITH_SLIP_NO');
      if (byKey.has(clientId)) return { ...byKey.get(clientId), duplicate: true };
      const sizes = continuationSizes(s.items.length);
      let at = 0;
      const group = sizes.map((n, k) => {
        const items = s.items.slice(at, at + n).map((i: any) => ({ amount: Math.floor((i.grossWeight * i.unitPrice) / 5) * 5, netWeight: i.grossWeight, dustDeduction: 0 }));
        at += n;
        const total = items.reduce((a: number, x: any) => a + x.amount, 0);
        return { id: 500 + next, slipNo: next++, seq: k + 1, version: 1, totalAmount: total, taxAmount: 0, totalNetWeight: 0, items, excelProvisionalNo: k === 0 ? opt?.provisionalNo : null };
      });
      const prev = byProv.get(opt!.provisionalNo!) ?? [];
      byProv.set(opt!.provisionalNo!, [...prev, clientId]);
      const r: any = { slip: group[0], slips: group, duplicate: false };
      if (prev.length) r.provisionalConflict = prev.map((c) => ({ slipNo: byKey.get(c).slip.slipNo, deviceId: 'dev-x' }));
      byKey.set(clientId, r);
      return r;
    },
  };
  return { api, bodies };
}

function bookWith(rows: ReturnType<typeof draftToRows>) {
  const b = new MemoryBook();
  b.deviceId = DEV_A;
  b.products = [{ name: 'アルミサッシ', id: 7, unitPrice: 400, dustRate: 0 }];
  b.rows = rows;
  return b;
}

describe('仮番の形', () => {
  it('「仮-」＋端末記号 6 字（0/O/1/I を使わない）＋連番 3 桁。正式番号（整数）とは絶対に重ならない', () => {
    const p = nextProvisional(DEV_A, []);
    expect(p).toMatch(/^仮-[2-9A-HJ-NP-Z]{6}-001$/);
    expect(p.slice(2, 8)).toBe(deviceMark(DEV_A));
    expect(isProvisionalKey(p)).toBe(true);
    expect(isProvisionalKey(9001)).toBe(false);
    expect(isProvisionalKey('9001')).toBe(false);
    expect(Number.isNaN(Number(p))).toBe(true);
  });

  it('連番は台帳に残っている同じ端末の仮番の次（同期して伝票番号が正式に変わっても「仮番」列から数える）', () => {
    const base = nextProvisional(DEV_A, []);
    const rows = [
      { 伝票番号: 9001, 仮番: base },
      { 伝票番号: `仮-${deviceMark(DEV_A)}-002`, 仮番: `仮-${deviceMark(DEV_A)}-002` },
      { 伝票番号: `仮-${deviceMark(DEV_B)}-007`, 仮番: `仮-${deviceMark(DEV_B)}-007` },
    ];
    expect(nextProvisional(DEV_A, rows)).toBe(`仮-${deviceMark(DEV_A)}-003`);
  });

  it('副本（端末ID が新しい）は自分の記号で 001 から', () => {
    const rows = [{ 伝票番号: 9001, 仮番: `仮-${deviceMark(DEV_A)}-005` }];
    expect(deviceMark(DEV_B)).not.toBe(deviceMark(DEV_A));
    expect(nextProvisional(DEV_B, rows)).toBe(`仮-${deviceMark(DEV_B)}-001`);
  });

  it('続き伝票は 1 枚目が仮番そのもの・2 枚目から「-2」「-3」', () => {
    expect(provisionalKeys('仮-ABCDEF-004', 3)).toEqual(['仮-ABCDEF-004', '仮-ABCDEF-004-2', '仮-ABCDEF-004-3']);
    expect(isProvisionalKey('仮-ABCDEF-004-2')).toBe(true);
  });
});

describe('仮番の台帳', () => {
  it('台帳の行: 伝票番号に仮番、「仮番」列にも仮番（同期後も残る）', () => {
    const rows = draftToRows(draftOf(2), ['仮-ABCDEF-001'], '2026-11-18');
    expect(rows.map((r) => r.伝票番号)).toEqual(['仮-ABCDEF-001', '仮-ABCDEF-001']);
    expect(rows.map((r) => r.仮番)).toEqual(['仮-ABCDEF-001', '仮-ABCDEF-001']);
    expect(rows[0].状態).toBe(PENDING);
  });

  it('正式番号の行には「仮番」列を書かない', () => {
    expect(draftToRows(draftOf(1), [8001], '2026-11-18')[0].仮番).toBe('');
  });

  it('補発の束: 仮番の伝票は 1 つにまとまり provisionalNo を持つ（番号が数字でなくても要確認にしない）', () => {
    const p = collectPending(draftToRows(draftOf(9), provisionalKeys('仮-ABCDEF-001', 2), '2026-11-18'), [], []);
    expect(p).toHaveLength(1);
    expect(p[0].problem).toBeUndefined();
    expect(p[0].provisionalNo).toBe('仮-ABCDEF-001');
    expect(p[0].sheetRows.map((r) => r.length)).toEqual(continuationSizes(9));
  });

  it('仮番でも正式番号でもない文字は今までどおり要確認', () => {
    const rows = draftToRows(draftOf(1), [8001], '2026-11-18').map((r) => ({ ...r, 伝票番号: 'あ-12' }));
    expect(collectPending(rows, [], [])[0].problem).toBe('伝票番号が数字ではありません');
  });
});

describe('仮番の補発', () => {
  it('provisionalNo を送り slipNo は空・slipNos は送らない。返ってきた正式番号へ伝票番号を書き換え、「仮番」列は残す', async () => {
    const b = bookWith(draftToRows(draftOf(2), ['仮-ABCDEF-001'], '2026-11-18'));
    const s = provServer();
    const r = await resync(b, s.api, () => 'unused');
    expect(r.sent).toBe(1);
    expect(s.bodies[0].provisionalNo).toBe('仮-ABCDEF-001');
    expect(s.bodies[0].deviceId).toBe(DEV_A);
    expect(s.bodies[0].slip.slipNo).toBeNull();
    expect(s.bodies[0].slipNos).toBeUndefined();
    const rows = await b.readLedger();
    expect(rows.map((x) => x.伝票番号)).toEqual([9001, 9001]);
    expect(rows.map((x) => x.仮番)).toEqual(['仮-ABCDEF-001', '仮-ABCDEF-001']);
    expect(rows.map((x) => x.状態)).toEqual([SYNCED, SYNCED]);
    expect(rows[0].系統合計).toBe(rows[0].伝票合計);
  });

  it('続き伝票の仮番: 枚ごとに正式番号（サーバーの振った順）', async () => {
    const b = bookWith(draftToRows(draftOf(9), provisionalKeys('仮-ABCDEF-001', 2), '2026-11-18'));
    const s = provServer();
    await resync(b, s.api, () => 'unused');
    const rows = await b.readLedger();
    const sizes = continuationSizes(9);
    expect(rows.map((x) => x.伝票番号)).toEqual([...Array(sizes[0]).fill(9001), ...Array(sizes[1]).fill(9002)]);
    expect(new Set(rows.map((x) => x.仮番))).toEqual(new Set(['仮-ABCDEF-001']));
    expect(rows.every((x) => x.状態 === SYNCED)).toBe(true);
  });

  it('同じ仮番が別の伝票と撞いた: 伝票は入った（同期済）が、最後エラーに撞いた番号を書き、伝票番号を赤に', async () => {
    const s = provServer();
    await s.api.createSlip('other-cid', { slipNo: null, items: [{ grossWeight: 1, unitPrice: 1 }] }, undefined, { provisionalNo: '仮-ABCDEF-001' });
    const b = bookWith(draftToRows(draftOf(1), ['仮-ABCDEF-001'], '2026-11-18'));
    await resync(b, s.api, () => 'unused');
    const rows = await b.readLedger();
    expect(rows[0].状態).toBe(SYNCED);
    expect(String(rows[0].最後エラー)).toContain('仮番が他の伝票と重なりました');
    expect(String(rows[0].最後エラー)).toContain('No.9001');
    expect(b.red.has('0:伝票番号')).toBe(true);
    expect(rows[0].状態).not.toBe(CHECK);
  });
});

describe('仮番の画面と紙', () => {
  it('面板と大きい窓の両方に黄色い帯の札がある（文言は PROVISIONAL_BAR と同じ）', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const { PROVISIONAL_BAR } = await import('./provisional');
    for (const f of ['taskpane.html', 'dialog.html']) {
      const html = readFileSync(resolve(__dirname, '..', f), 'utf8');
      const m = /<(p|span) id="prov-bar"[^>]*hidden>(.*?)<\/\1>/.exec(html);
      expect(m, f).not.toBeNull();
      expect(m![2].replace(/<[^>]+>/g, ''), f).toBe(PROVISIONAL_BAR);
    }
  });

  it('印刷シート: 台帳に在る仮番の伝票だけ「仮番 …」の行（未同期は「正式番号は後日」・同期済は正式番号も）', async () => {
    const { provisionalPaperFormula, PROVISIONAL_PAPER_CELL } = await import('./printSheet');
    expect(PROVISIONAL_PAPER_CELL).toBe('A7');
    const f = provisionalPaperFormula('伝票台帳');
    expect(f).toMatch(/（正式番号は後日）/);
    expect(f).toMatch(/"（No\."&r&"）"/);
    expect(f).toMatch(/XMATCH\(r&"",v&""\)/); // 台帳に無い番号を打っても仮番の行は出さない
  });
});

describe('手で書いた台帳の仮番（大王 11-18: 面板が開けなくても式で出す・面板の仮番と撞かない）', () => {
  const mark = deviceMark(DEV_A);
  const hand = (rows: Array<{ 伝票番号?: unknown; 仮番?: unknown }>, date = '2026-11-18') => nextHandKey(mark, rows, date);

  it('形: 仮-端末記号-H年月日-連番2桁。その日の最大の次（同期して仮番列に移っても数える）', () => {
    expect(hand([])).toBe(`仮-${mark}-H261118-01`);
    expect(hand([{ 伝票番号: `仮-${mark}-H261118-01` }, { 伝票番号: 9001, 仮番: `仮-${mark}-H261118-02` }])).toBe(`仮-${mark}-H261118-03`);
    expect(hand([{ 伝票番号: `仮-${mark}-H261117-05` }])).toBe(`仮-${mark}-H261118-01`); // 前の日は数えない
    expect(hand([{ 伝票番号: `仮-ZZZZZZ-H261118-07` }])).toBe(`仮-${mark}-H261118-01`); // 別の端末は数えない
  });

  it('面板の仮番とは別の列: 互いに相手の連番を進めない・同じ文字にならない', () => {
    expect(hand([{ 伝票番号: `仮-${mark}-001` }, { 伝票番号: `仮-${mark}-002-2` }])).toBe(`仮-${mark}-H261118-01`);
    expect(nextProvisional(DEV_A, [{ 伝票番号: `仮-${mark}-H261118-09` }])).toBe(`仮-${mark}-001`);
    expect(isHandKey(`仮-${mark}-001`)).toBe(false);
    expect(isHandKey(`仮-${mark}-H261118-01`)).toBe(true);
  });

  it('手書きの仮番の行は仮番の伝票として送れる（後端の約束: 仮- で始まり 40 字以内）', () => {
    const key = hand([]);
    expect(key.length).toBeLessThanOrEqual(40);
    expect(isProvisionalKey(key)).toBe(true);
    const rows = draftToRows(draftOf(2), [8001], '2026-11-18').map((r) => ({ ...r, 伝票番号: key, clientId: '', 状態: '' }));
    const p = collectPending(rows, [], []);
    expect(p[0].problem).toBeUndefined();
    expect(p[0].provisionalNo).toBe(key);
  });

  it('手で書いた行に数字の番号（号池は撤去・正式番号はサーバーだけが振る）: 送らずに要確認', () => {
    const rows = draftToRows(draftOf(1), [8001], '2026-11-18').map((r) => ({ ...r, clientId: '', 状態: '' }));
    expect(collectPending(rows, [], [])[0].problem).toContain('次の手書き仮番');
  });

  it('台帳の式（F_NEXT_HAND）は面板と同じ形を作る: 端末記号のセル・H・yymmdd・2 桁・伝票番号と仮番の両列を数える', () => {
    expect(F_NEXT_HAND).toContain(`"仮-"&${DEVICE_MARK_CELL}&"-H"&TEXT(TODAY(),"yymmdd")&"-"`);
    expect(F_NEXT_HAND).toContain('VSTACK(tblLedger[伝票番号],tblLedger[仮番])');
    expect(F_NEXT_HAND).toContain('TEXT(n+1,"00")');
  });
});

describe('仮番で残したときの言い方（11-18 統括: 500 なのに「ネットにつながらない」は嘘）', () => {
  it('真の断網・時間切れはネット、サーバーの不具合はシステム', async () => {
    const { keptLead } = await import('./provisional');
    for (const w of ['offline', 'unreachable', 'timeout', undefined] as const) {
      expect(keptLead(w)).toEqual({ why: 'ネットにつながらないので', back: 'ネットが戻ると自動で送ります。' });
    }
    expect(keptLead('server')).toEqual({ why: 'システムに届かないので', back: 'システムが直ると自動で送ります。' });
  });
  it('面板の文言はこの関数から作る（直書きの「ネットにつながらないので」を残さない）', () => {
    const main = readFileSync(resolve(__dirname, 'main.ts'), 'utf8');
    expect(main).toMatch(/keptLead\(/);
    expect(main).not.toMatch(/`ネットにつながらないので/);
  });
});
