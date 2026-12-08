import { describe, expect, it } from 'vitest';
import { createApi } from './api';
import { MemoryBook } from './book';
import { candView } from './candRow';
import { CUSTOMER_COLUMNS, LEDGER_COLUMNS } from './formulas';
import { collectPending, draftToRows, ID_MISSING } from './ledger';
import { emptyLine, newDraft } from './model';
import { openSlip } from './openSlip';
import { buildRoster } from './roster';
import { nextProvisional } from './provisional';

/**
 * 11-17 裁定「断網時も一様に先に開単、来網後 Web で補う（「証件未登録」を付ける）」・統括窓 11-19 の撤回（107 で外さない）。
 * 断網の候補には証件の無い個人も並べ、行に「証件未登録」。その客の伝票は台帳と補発に「証件未登録」を持つ。
 * 有網は変えない（後端が 107 で外す）。後端は伝票の証件を証件の写しから実時間で判定する（SlipIdEvidenceSql: ON_FILE / NONE）
 * ので、来網後に Web で写しを登録すれば、その伝票は Web の一覧で「なし」から外れる＝後端へ新しい口は要らない。
 */
describe('証件未登録（断網の候補・台帳・補発）', () => {
  const list = [
    { id: 1, name: '個人あり', plateNo: '1111' },
    { id: 2, name: '個人なし', plateNo: '2222' },
    { id: 3, name: '法人', plateNo: '3333', corporate: true },
    { id: 4, name: '売り先', plateNo: '4444', isSalesPartner: true },
    { id: 5, name: '販売あり', plateNo: '5555', hasSales: true },
  ];
  it('名簿: 写しの無い個人だけに印（法人・売り先・販売のある客は 107 と同じく対象外）', () => {
    const r = buildRoster(list, [{ plateNo: '2229', customerId: 2 }], new Set([2, 3, 4, 5]));
    expect(r.filter((c) => c.idMissing).map((c) => `${c.id}:${c.plateNo}`)).toEqual(['2:2222', '2:2229']);
  });
  it('名簿: 写しの有無が取れなかった時は前の名簿の印を引き継ぐ（わからないのに「あり」と言わない・消さない）', () => {
    const prev = buildRoster(list, [], new Set([2]));
    const r = buildRoster(list, [], null, prev);
    expect(r.find((c) => c.id === 2)?.idMissing).toBe(true);
    expect(r.find((c) => c.id === 1)?.idMissing).toBeFalsy();
  });
  it('_顧客 と 台帳 に「証件」列（後ろに足す＝前からある工作簿の列がずれない）', () => {
    expect(CUSTOMER_COLUMNS.at(-1)).toBe('証件');
    // 証件の後ろに「送った中身」を足した（後から足す列は常に後ろ・sentSnapshot.test.ts）
    expect(LEDGER_COLUMNS.slice(-2)).toEqual(['証件', '送った中身']);
    expect(ID_MISSING).toBe('未登録');
  });
  it('断網の候補の行に「証件未登録」・有網の行には付けない（有網は後端が外す）', () => {
    const hit = { id: 2, name: '個人なし', idMissing: true };
    expect(candView(hit, { local: true, typedPlate: '2222' }).chips.map((c) => c.t)).toContain('証件未登録');
    expect(candView(hit, { local: false, typedPlate: '2222' }).chips.map((c) => c.t)).not.toContain('証件未登録');
    expect(candView({ id: 1, name: '個人あり' }, { local: true, typedPlate: '1111' }).chips.map((c) => c.t)).not.toContain('証件未登録');
  });

  const draft = (customerId: number | null, slipType: 'PURCHASE' | 'SALE' = 'PURCHASE') => {
    const d = newDraft(`cid-${customerId}-${slipType}`);
    d.customerName = 'テスト'; d.plateNo = '2222'; d.customerId = customerId ?? undefined; d.slipType = slipType;
    d.lines = [{ ...emptyLine(), productName: 'アルミ', productId: 7, gross: 100, tare: 0, unitPrice: 400 }];
    return d;
  };
  const deps = (b: MemoryBook, online = false) => ({
    book: b, deviceId: async () => '3f2a9c1e-0000-4000-8000-000000000001', online, date: '2026-11-19', timeoutMs: 30,
    idMissing: (id: number) => id === 2,
    api: { createSlip: async () => { throw new TypeError('Failed to fetch'); } },
  });
  it('断網で開いた伝票: その客なら台帳の全行に「未登録」・他の客と販売には付けない', async () => {
    const b = new MemoryBook();
    await openSlip(deps(b) as any, draft(2));
    await openSlip(deps(b) as any, draft(1));
    await openSlip(deps(b) as any, draft(2, 'SALE'));
    const rows = await b.readLedger();
    expect(rows.map((r) => r.証件)).toEqual(['未登録', '', '']);
  });
  it('有網から時間切れで仮番に落ちた時も同じ（台帳に書くのは仮番の道）', async () => {
    const b = new MemoryBook();
    await openSlip(deps(b, true) as any, draft(2));
    expect((await b.readLedger()).map((r) => r.証件)).toEqual(['未登録']);
  });
  it('補発: 印のある伝票は送る組に idMissing・送る中身（後端へ）には入れない', async () => {
    const dev = '3f2a9c1e-0000-4000-8000-000000000001';
    const a = draftToRows(draft(2), nextProvisional(dev, []), '2026-11-19', { idMissing: true });
    const rows = [...a, ...draftToRows(draft(1), nextProvisional(dev, a), '2026-11-19')];
    const p = collectPending(rows, [], [{ name: 'アルミ', id: 7 }]);
    expect(p.map((x) => x.problem)).toEqual([undefined, undefined]);
    expect(p.map((x) => !!x.idMissing)).toEqual([true, false]);
    expect(JSON.stringify(p[0].draft)).not.toMatch(/idMissing|証件|未登録/);
  });
  it('写しの無い客の一覧は顧客管理と同じ口（/customers/search・statusIdImage=MISSING・500 件ずつ全頁）', async () => {
    const counts = { idImage: { has: 4, missing: 3 } };
    const pages = [{ list: [{ id: 2 }, { id: 9 }], totalPages: 2, total: 3, statusCounts: counts }, { list: [{ id: 11 }], totalPages: 2, total: 3 }];
    const urls: string[] = [];
    const f = async (u: string) => { urls.push(u); const p = pages[Number(new URL(u).searchParams.get('page')) - 1]; return new Response(JSON.stringify(p), { status: 200, headers: { 'Content-Type': 'application/json' } }); };
    const api = createApi('http://h/api', () => 'T', f as unknown as typeof fetch);
    expect([...(await api.customersIdImageMissing())].sort((a, b) => a - b)).toEqual([2, 9, 11]);
    // 2026-11-19 実後端で判明: GET /customers は statusIdImage を黙って無視し全員を返す（絞り込みは /customers/search だけ）
    expect(urls.map((u) => new URL(u).pathname)).toEqual(['/api/customers/search', '/api/customers/search']);
    expect(urls.map((u) => new URL(u).search)).toEqual(['?page=1&size=500&statusIdImage=MISSING&statusCounts=true', '?page=2&size=500&statusIdImage=MISSING']);
  });
  it('後端が絞り込みを効かせていない（件数≠写し無しの人数）なら使わない＝全員に印を付けない', async () => {
    const body = { list: [{ id: 1 }, { id: 2 }, { id: 3 }], totalPages: 1, total: 3, statusCounts: { idImage: { has: 2, missing: 1 } } };
    const f = async () => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const api = createApi('http://h/api', () => 'T', f as unknown as typeof fetch);
    await expect(api.customersIdImageMissing()).rejects.toThrow(/絞り込み/);
    const noCounts = { list: [{ id: 1 }], totalPages: 1, total: 1 };
    const g = async () => new Response(JSON.stringify(noCounts), { status: 200, headers: { 'Content-Type': 'application/json' } });
    await expect(createApi('http://h/api', () => 'T', g as unknown as typeof fetch).customersIdImageMissing()).rejects.toThrow(/絞り込み/);
  });
});
