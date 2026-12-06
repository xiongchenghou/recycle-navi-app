import { describe, expect, it } from 'vitest';
import { printCue, printCueBadge, printSessionOfType, printWaitingF8Target, saleConfirmedDetailsRevision } from './printCue';

const sale = (details: Record<string, unknown>, status = 'IN_PROGRESS') =>
  ({ id: 's1', mode: 'SALE', status, details } as never);
const purchase = (details: Record<string, unknown>, status = 'COMPLETED') =>
  ({ id: 'p1', mode: 'PURCHASE', status, detailsConfirmedAt: '2026-10-14T10:00:00', details } as never);
const ok = { rev: 'r1', total: 100, confirmedRev: 'r1', confirmedTotal: 100 };
const base = { currentRevision: 'r1', printed: false, managementOnly: false, autoPrint: false, waitedFor: null };

describe('確認後の印刷の合図（大王 2026-10-13 方案 B・RULINGS 92 ④）', () => {
  it('販売: 客が今の版で確認した → 印刷待ち（鍵は受付＋版）', () => {
    expect(printCue({ ...base, slipType: 'SALE', session: sale(ok) })).toEqual({ kind: 'waiting', key: 's1:r1', auto: false });
  });
  it('買取: 確認済み（COMPLETED）→ 印刷待ち。自動印刷の PC なら auto（手は出さない）', () => {
    expect(printCue({ ...base, slipType: 'PURCHASE', session: purchase(ok), autoPrint: true })).toEqual({ kind: 'waiting', key: 'p1:r1', auto: true });
  });
  it('🔴 販売も客が確認・署名したら自動で刷る（大王 2026-11-25）→ auto。自動印刷が OFF の PC は従来どおり人が押す', () => {
    expect(printCue({ ...base, slipType: 'SALE', session: sale(ok), autoPrint: true })).toEqual({ kind: 'waiting', key: 's1:r1', auto: true });
    expect(printCue({ ...base, slipType: 'SALE', session: sale(ok) })).toMatchObject({ auto: false });
  });
  it('まだ確認していない／明細を送っていない → 何も出さない', () => {
    expect(printCue({ ...base, slipType: 'SALE', session: sale({ rev: 'r1', total: 100 }) }).kind).toBe('none');
    expect(printCue({ ...base, slipType: 'SALE', session: null }).kind).toBe('none');
  });
  it('🔴 確認の後に明細を直した → 合図は外して「もう一度送る」へ（客の見ていない金額を催促しない）', () => {
    expect(printCue({ ...base, slipType: 'SALE', session: sale(ok), currentRevision: 'r2' }).kind).toBe('revoked');
    // 送り直した（rev=r2）が客は未確認
    expect(printCue({ ...base, slipType: 'SALE', session: sale({ ...ok, rev: 'r2', total: 120 }), currentRevision: 'r2' }).kind).toBe('revoked');
  });
  it('合計がずれた確認は数えない', () => {
    expect(printCue({ ...base, slipType: 'SALE', session: sale({ ...ok, confirmedTotal: 99 }) }).kind).toBe('revoked');
  });
  it('印刷待ちを出していて押して印刷した（③）→ 何も出さない', () => {
    expect(printCue({ ...base, slipType: 'SALE', session: sale(ok), printed: true, waitedFor: 's1' }).kind).toBe('none');
    expect(printCue({ ...base, slipType: 'PURCHASE', session: purchase(ok), printed: true }).kind).toBe('none');
  });
  it('🔴 販売で先に印刷し、後から客が確認した（⑤）→ 鳴らさず「印刷済み・操作不要」だけ', () => {
    expect(printCue({ ...base, slipType: 'SALE', session: sale(ok), printed: true }).kind).toBe('printedConfirmed');
  });
  it('印刷済みで確認の後に直した → 何も出さない（橙で催促しない）', () => {
    expect(printCue({ ...base, slipType: 'SALE', session: sale(ok), printed: true, currentRevision: 'r2' }).kind).toBe('none');
  });
  it('管理だけの受付・取り消した受付・伝票の種別と受付の種別が違う → 出さない', () => {
    expect(printCue({ ...base, slipType: 'SALE', session: sale(ok), managementOnly: true }).kind).toBe('none');
    expect(printCue({ ...base, slipType: 'SALE', session: sale(ok, 'CANCELLED') }).kind).toBe('none');
    expect(printCue({ ...base, slipType: 'PURCHASE', session: sale(ok) }).kind).toBe('none');
  });
  it('mode の無い受付は買取として読む（後端の既定）', () => {
    const noMode = { id: 'p2', status: 'COMPLETED', detailsConfirmedAt: '2026-10-14T10:00:00', details: ok } as never;
    expect(printCue({ ...base, slipType: 'PURCHASE', session: noMode }).kind).toBe('waiting');
    expect(printCue({ ...base, slipType: 'SALE', session: noMode }).kind).toBe('none');
  });
  it('買取は COMPLETED と確認時刻が要る（途中の版の印だけでは待たせない）', () => {
    expect(printCue({ ...base, slipType: 'PURCHASE', session: purchase(ok, 'IN_PROGRESS') }).kind).not.toBe('waiting');
  });
  it('標签の小牌: 印刷待ち＝waiting、販売の印刷済み確認＝printedConfirmed、他は無し', () => {
    expect(printCueBadge({ kind: 'waiting', key: 'k', auto: false })).toBe('waiting');
    expect(printCueBadge({ kind: 'printedConfirmed' })).toBe('printedConfirmed');
    expect(printCueBadge({ kind: 'revoked' })).toBeNull();
    expect(printCueBadge({ kind: 'none' })).toBeNull();
  });
  it('販売の確認版: 版・合計が一致するときだけ', () => {
    expect(saleConfirmedDetailsRevision(sale(ok))).toBe('r1');
    expect(saleConfirmedDetailsRevision(sale({ ...ok, confirmedRev: 'r0' }))).toBeNull();
  });
});

describe('F8 の行き先（印刷待ち）', () => {
  it('今のタブが印刷待ちなら跳ばずに今のタブ（印刷釦へ焦点）', () => {
    expect(printWaitingF8Target({ waitingTabIds: ['a', 'b'], openTabIds: ['a', 'b'], currentTabId: 'b' })).toBe('b');
  });
  it('他のタブが印刷待ち → そのタブ。閉じたタブは数えない', () => {
    expect(printWaitingF8Target({ waitingTabIds: ['x', 'a'], openTabIds: ['a', 'c'], currentTabId: 'c' })).toBe('a');
  });
  it('印刷待ちが無ければ null（F8 の既定を奪わない）', () => {
    expect(printWaitingF8Target({ waitingTabIds: [], openTabIds: ['a'], currentTabId: 'a' })).toBeNull();
  });
});

describe('署名し直し中（D 草稿 2026-10-15 ①・#853 の続き）', () => {
  const voided = { id: 'p1', mode: 'PURCHASE', status: 'IN_PROGRESS', details: ok, signatureRevision: { previousName: '合成 太郎', voidedAt: '2026-10-15T01:00:00' } } as never;
  it('買取: 前の署名を無効にし、まだ署名し直していない → resigning（刷ると署名欄が空のまま）', () => {
    expect(printCue({ ...base, slipType: 'PURCHASE', session: voided }).kind).toBe('resigning');
    expect(printCueBadge({ kind: 'resigning' })).toBeNull();
  });
  it('署名し直した・印が無い・販売では出さない', () => {
    expect(printCue({ ...base, slipType: 'PURCHASE', session: { ...(voided as object), signedAt: '2026-10-15T01:05:00' } as never }).kind).not.toBe('resigning');
    expect(printCue({ ...base, slipType: 'PURCHASE', session: { ...(voided as object), signatureRevision: null } as never }).kind).not.toBe('resigning');
    expect(printCue({ ...base, slipType: 'SALE', session: voided }).kind).not.toBe('resigning');
  });
});

describe('伝票の種別と同じ受付だけを印刷の判断に使う', () => {
  const details = { rev: 'r1', total: 100, confirmedRev: 'r1', confirmedTotal: 100 };
  it('種別が同じ受付はそのまま・違えば使わない', () => {
    const s = sale(details);
    expect(printSessionOfType(s, 'SALE')).toBe(s);
    expect(printSessionOfType(s, 'PURCHASE')).toBeNull();
    expect(printSessionOfType(purchase(details), 'SALE')).toBeNull();
  });
  it('mode の無い控え（保存後に読む details-receipt）は伝票の種別として読む', () => {
    expect(printSessionOfType({ id: 'x' } as never, 'SALE')).toEqual({ id: 'x', mode: 'SALE' });
    expect(printSessionOfType({ id: 'x' } as never, 'PURCHASE')).toEqual({ id: 'x', mode: 'PURCHASE' });
  });
  it('受付が無い・種別が決まっていない → 無し', () => {
    expect(printSessionOfType(null, 'SALE')).toBeNull();
    expect(printSessionOfType({ id: 'x' } as never, undefined)).toBeNull();
  });
});
