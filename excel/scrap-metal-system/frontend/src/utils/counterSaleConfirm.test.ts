import { describe, expect, it } from 'vitest';
import { canConfirmSale, confirmBarState, confirmChipFace, confirmClock, ipadResident, ipadSlotState, saleConfirmState, slotClock } from './counterSaleConfirm';
import { parseCounterDisplay } from './counterTablet';
import type { CounterDetailConfirmation } from '../api/counter';

const sale = (details: Record<string, unknown>, items = [{ productName: 'a' }]) =>
  ({ mode: 'SALE' as const, items, details: details as never });
const view = (patch: Partial<CounterDetailConfirmation> = {}): CounterDetailConfirmation => ({
  kind: 'SALE', confirmedAt: '2026-10-06T10:12:33', confirmedTotal: 65562, hasSignature: true, ipadShowing: true, stale: false, ...patch });

describe('販売の確認は「同じ版・同じ合計」でだけ有効', () => {
  it('後端の印（confirmedRev・confirmedTotal が rev・total と一致）で確認済み', () => {
    expect(saleConfirmState(sale({ rev: 'r1', total: 100, confirmedRev: 'r1', confirmedTotal: 100 }), null).confirmed).toBe(true);
  });
  it('PC が直して版が変われば未確認へ戻る（旧い確認は数えない）', () => {
    expect(saleConfirmState(sale({ rev: 'r2', total: 120, confirmedRev: 'r1', confirmedTotal: 100 }), null).confirmed).toBe(false);
  });
  it('版が同じでも合計が違えば未確認（金額のずれを通さない）', () => {
    expect(saleConfirmState(sale({ rev: 'r1', total: 120, confirmedRev: 'r1', confirmedTotal: 100 }), null).confirmed).toBe(false);
  });
  it('送った直後の一瞬は画面の印を使う。ただし版が変われば効かない', () => {
    expect(saleConfirmState(sale({ rev: 'r1', total: 100 }), 'r1').confirmed).toBe(true);
    expect(saleConfirmState(sale({ rev: 'r2', total: 100 }), 'r1').confirmed).toBe(false);
  });
  it('明細が届いていない・未確認のときだけ確認を始められる', () => {
    expect(canConfirmSale(sale({ rev: 'r1', total: 100 }), saleConfirmState(sale({ rev: 'r1', total: 100 })))).toBe(true);
    expect(canConfirmSale(sale({ rev: 'r1', total: 100 }, []), saleConfirmState(sale({ rev: 'r1', total: 100 }, [])))).toBe(false);
    expect(canConfirmSale(sale({}), saleConfirmState(sale({})))).toBe(false);
    const done = sale({ rev: 'r1', total: 100, confirmedRev: 'r1', confirmedTotal: 100 });
    expect(canConfirmSale(done, saleConfirmState(done))).toBe(false);
  });
  it('iPad が読む表示（detailsSync）を白名単で拾う。知らない鍵・壊れた値は落とす', () => {
    const d = parseCounterDisplay(JSON.stringify({ mode: 'SALE', detailsSync: { rev: 'r9', total: 5, confirmedRev: 'r9', confirmedTotal: 5, secret: 'x' } }));
    expect(d.details).toEqual({ rev: 'r9', total: 5, confirmedRev: 'r9', confirmedTotal: 5 });
    expect(parseCounterDisplay(JSON.stringify({ mode: 'SALE', detailsSync: 'bad' })).details).toBeUndefined();
    // 買取も読む（iPad の再読込・再接続で確認済みの常駐へ戻す根拠）
    expect(parseCounterDisplay(JSON.stringify({ mode: 'PURCHASE', detailsSync: { rev: 'r', confirmedRev: 'r' } })).details)
      .toEqual({ rev: 'r', total: undefined, confirmedRev: 'r', confirmedTotal: undefined });
  });
});

describe('PC の「お客様確認」表示（印刷は止めない・表示だけ）', () => {
  const s = (status: string, details: unknown) => ({ status, mode: 'SALE', details } as never);
  it('明細をまだ送っていなければ何も言わない', () => {
    expect(confirmBarState(s('IN_PROGRESS', {}), null).kind).toBe('hidden');
    expect(confirmBarState(null, null).kind).toBe('hidden');
    expect(confirmBarState(s('CANCELLED', { rev: 'r' }), view()).kind).toBe('hidden');
  });
  it('送ったが未確認・確認が古くなった → 未', () => {
    expect(confirmBarState(s('IN_PROGRESS', { rev: 'r' }), null).kind).toBe('pending');
    expect(confirmBarState(s('IN_PROGRESS', { rev: 'r' }), view({ stale: true, ipadShowing: false })).kind).toBe('pending');
  });
  it('確認済みで iPad に出たまま → showing（閉じる釦・署名の有無を持つ）', () => {
    expect(confirmBarState(s('IN_PROGRESS', { rev: 'r' }), view())).toEqual({ kind: 'showing', confirmedAt: '2026-10-06T10:12:33', hasSignature: true });
  });
  it('閉じた後 → closed（閉じる釦は出ない）', () => {
    expect(confirmBarState(s('EXPIRED', { rev: 'r' }), view({ ipadShowing: false, closedAt: '2026-10-06T10:30:00' })).kind).toBe('closed');
  });
  it('閉じた後も署名の有無を持つ（印刷後も客名の行で署名を見られる・大王 2026-10-14）', () => {
    expect(confirmBarState(s('COMPLETED', { rev: 'r' }), view({ ipadShowing: false, closedAt: '2026-10-06T10:30:00' })))
      .toEqual({ kind: 'closed', confirmedAt: '2026-10-06T10:12:33', hasSignature: true });
  });
  it('時刻は HH:mm', () => { expect(confirmClock('2026-10-06T10:12:33')).toBe('10:12'); expect(confirmClock('x')).toBe(''); });
  it('PC 側の常駐判定: IN_PROGRESS／COMPLETED の確認済みだけ', () => {
    const ok = { rev: 'r', total: 1, confirmedRev: 'r', confirmedTotal: 1 };
    expect(ipadResident({ status: 'IN_PROGRESS', details: ok } as never)).toBe(true);
    expect(ipadResident({ status: 'COMPLETED', details: ok } as never)).toBe(true);
    expect(ipadResident({ status: 'CANCELLED', details: ok } as never)).toBe(false);
    expect(ipadResident({ status: 'IN_PROGRESS', details: { ...ok, confirmedTotal: 2 } } as never)).toBe(false);
  });
});

describe('客名の行の小札（大王 2026-10-14・RULINGS 92 ③）', () => {
  it('明細を送る前は出さない', () => { expect(confirmChipFace({ kind: 'hidden' })).toBeNull(); });
  it('未確認は橙の「未確認」だけ', () => {
    expect(confirmChipFace({ kind: 'pending' })).toEqual({ tone: 'pending', textKey: 'counter.confirm.chipPending', time: null, signed: false, showing: false });
  });
  it('確認・署名済みで OCR に出たまま → 緑・時刻・署名・表示中', () => {
    expect(confirmChipFace({ kind: 'showing', confirmedAt: '2026-10-06T10:12:33', hasSignature: true }))
      .toEqual({ tone: 'done', textKey: 'counter.confirm.chipSigned', time: '10:12', signed: true, showing: true });
  });
  it('印刷して閉じた後も緑のまま残る（消えない）', () => {
    expect(confirmChipFace({ kind: 'closed', confirmedAt: '2026-10-06T10:12:33', hasSignature: true }))
      .toEqual({ tone: 'done', textKey: 'counter.confirm.chipSigned', time: '10:12', signed: true, showing: false });
  });
  it('署名が無い確認は「確認済」だけ（署名の小窓を出さない）', () => {
    expect(confirmChipFace({ kind: 'closed', confirmedAt: '2026-10-06T10:12:33', hasSignature: false }))
      .toMatchObject({ textKey: 'counter.confirm.chipConfirmed', signed: false });
  });
});

describe('PC の 64×20 の枠（裁定 253〔仮番〕）', () => {
  const showing = { kind: 'showing', confirmedAt: 'x', hasSignature: true } as const;
  const closed = { kind: 'closed', confirmedAt: 'x', hasSignature: true } as const;
  it('未確認・明細なしは空', () => {
    expect(ipadSlotState({ kind: 'hidden' }, null, null)).toEqual({ kind: 'none' });
    expect(ipadSlotState({ kind: 'pending' }, view({ stale: true, reshowable: true }), 5_000)).toEqual({ kind: 'none' });
  });
  it('iPad 表示中: 印刷前は点だけ・印刷を出したら秒読み（切り上げ）', () => {
    expect(ipadSlotState(showing, view(), null)).toEqual({ kind: 'showing' });
    expect(ipadSlotState(showing, view(), 23_100)).toEqual({ kind: 'countdown', seconds: 24 });
    expect(ipadSlotState(showing, view(), -200)).toEqual({ kind: 'countdown', seconds: 0 });
  });
  it('閉じた後: 再表示できれば「再表示」・iPad が塞がっていれば「接客中」・できなければ空', () => {
    expect(ipadSlotState(closed, view({ ipadShowing: false, reshowable: true }), null)).toEqual({ kind: 'reshow' });
    expect(ipadSlotState(closed, view({ ipadShowing: false, reshowable: true, ipadBusy: true }), null)).toEqual({ kind: 'busy' });
    expect(ipadSlotState(closed, view({ ipadShowing: false }), null)).toEqual({ kind: 'none' });
    expect(ipadSlotState(closed, view({ ipadShowing: false, reshowable: false, ipadBusy: true }), null)).toEqual({ kind: 'none' });
  });
  it('秒読みの字は 0:24', () => {
    expect(slotClock(24)).toBe('0:24');
    expect(slotClock(30)).toBe('0:30');
    expect(slotClock(5)).toBe('0:05');
    expect(slotClock(75)).toBe('1:15');
    expect(slotClock(-3)).toBe('0:00');
  });
});
