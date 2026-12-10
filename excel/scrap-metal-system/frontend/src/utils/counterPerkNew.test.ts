import { describe, expect, it } from 'vitest';
import {
  PERK_NEW_IDLE_CLOSE_MS, PERK_NEW_START, perkDisplayMode, perkNewIdleChoice, perkNewIdleDeadline, perkNewIgnoreIdleClosed, perkNewShowKey, perkNewTouch, perkNewAutoCloseDeadline, perkNewBackToPick, perkNewCardLook, perkNewCards, perkNewChoose,
  perkNewEligible, perkNewSheet, perkNewShowReview, perkNewVideoMuted,
} from './counterPerkNew';
import { splitVisitTotalYen } from './slipSplitTurn';

const buy = (total: number, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ mode: 'PURCHASE', summary: { slipType: 'PURCHASE' }, total: `¥${total.toLocaleString('en-US')}`, ...extra });
const ok = (displayJson: string, specialMinYen = 50_000) => perkNewEligible({ displayJson, corporateQuick: false, specialMinYen });

describe('後台の表示（新版／旧版／関）', () => {
  it('NEW・OFF はそのまま・無い／知らない値／盆が取れない は旧版', () => {
    expect(perkDisplayMode({ displayMode: 'NEW' })).toBe('NEW');
    expect(perkDisplayMode({ displayMode: 'OFF' })).toBe('OFF');
    expect(perkDisplayMode({ displayMode: 'CLASSIC' })).toBe('CLASSIC');
    expect(perkDisplayMode({})).toBe('CLASSIC');
    expect(perkDisplayMode(null)).toBe('CLASSIC');
    expect(perkDisplayMode({ displayMode: 'X' as never })).toBe('CLASSIC');
  });
});

describe('🔴 出す客（⑩⑪）', () => {
  it('買取で下限ちょうど以上は出す・下は出さない', () => {
    expect(ok(buy(50_000))).toBe(true);
    expect(ok(buy(49_999))).toBe(false);
  });
  it('販売は出さない', () => {
    expect(ok(JSON.stringify({ mode: 'SALE', summary: { slipType: 'SALE' }, total: '¥900,000' }))).toBe(false);
  });
  it('🔴 月結の客は出さない（現金・振込・後払いは出す）', () => {
    expect(ok(buy(80_000, { paymentMethod: 'MONTHLY' }))).toBe(false);
    expect(ok(buy(80_000, { paymentMethod: 'CASH' }))).toBe(true);
    expect(ok(buy(80_000, { paymentMethod: 'TRANSFER' }))).toBe(true);
    expect(ok(buy(80_000, { paymentMethod: 'PAY_LATER' }))).toBe(true);
  });
  it('🔴 拆単: 最後の 1 人だけ・来店の合計で測る', () => {
    const split = (no: number, own: number, visit?: number) =>
      buy(own, { splitTurn: { no, of: 3 }, ...(visit != null ? { splitVisitTotalYen: visit } : {}) });
    expect(ok(split(1, 60_000, 90_000)), '1 人目は自分が下限以上でも出さない').toBe(false);
    expect(ok(split(2, 60_000, 90_000))).toBe(false);
    expect(ok(split(3, 20_000, 90_000)), '最後の人は来店の合計で出す').toBe(true);
    expect(ok(split(3, 20_000, 40_000)), '来店の合計が下限より下').toBe(false);
    expect(ok(split(3, 60_000)), '来店の合計が来ない古い PC はその人の合計で測る').toBe(true);
    expect(ok(split(3, 20_000)), '同上・下なら出さない（出し過ぎない）').toBe(false);
  });
  it('合計が読めない便は出さない', () => {
    expect(ok(JSON.stringify({ mode: 'PURCHASE', summary: { slipType: 'PURCHASE' } }))).toBe(false);
  });
});

describe('拆単の来店の合計（PC 側）', () => {
  it('まとまりの全員のタブの税込合計を足す・見つからないタブは足さない・まとまりが無ければ null', () => {
    const group = { originId: 'a', members: [{ tabId: 'a', no: 1 }, { tabId: 'b', no: 2 }, { tabId: 'z', no: 3 }], slips: 3 };
    const tabs = [{ id: 'a', totalAmount: 30_000 }, { id: 'b', totalAmount: 25_500 }, { id: 'c', totalAmount: 99_999 }];
    expect(splitVisitTotalYen(group, tabs)).toBe(55_500);
    expect(splitVisitTotalYen(null, tabs)).toBeNull();
  });
});

describe('並べる札（⑫）', () => {
  const item = (id: number) => ({ id, nameJa: `見本${id}`, drink: true });
  it('先頭 2 本だけ・2 本は寄せない', () => {
    expect(perkNewCards({ items: [item(1), item(2), item(3)] })).toEqual({ items: [item(1), item(2)], centered: false });
  });
  it('🔴 1 本だけ（品切れで閉じた）なら真ん中へ寄せる', () => {
    expect(perkNewCards({ items: [item(7)] })).toEqual({ items: [item(7)], centered: true });
  });
  it('盆が無い・空は 0 本', () => {
    expect(perkNewCards(null).items).toEqual([]);
    expect(perkNewCards({ items: [] }).centered).toBe(false);
  });
});

describe('選ぶ・選び直す（④⑤）', () => {
  it('選ぶと時刻が付き、口コミの面へは同じ選びのときだけ替わる', () => {
    const a = perkNewChoose(PERK_NEW_START, 5, 1_000);
    expect(a).toMatchObject({ choice: 5, chosenAt: 1_000, review: false });
    expect(perkNewShowReview(a, 5).review).toBe(true);
    const b = perkNewChoose(a, 'DECLINED', 1_300);
    expect(perkNewShowReview(b, 5), '0.7 秒の間に選び直した古い時計は何もしない').toBe(b);
  });
  it('「選び直す」で札へ戻る・選びは残る・選び直すと時計は数え直す', () => {
    const r = perkNewShowReview(perkNewChoose(PERK_NEW_START, 5, 1_000), 5);
    const back = perkNewBackToPick(r);
    expect(back).toMatchObject({ choice: 5, review: false });
    expect(perkNewChoose(back, 6, 9_000)).toMatchObject({ choice: 6, chosenAt: 9_000 });
    expect(perkNewBackToPick(back)).toBe(back);
  });
  it('札の見え方: 選ぶ前は全部ふつう・選んだ物は大きく・他は淡く', () => {
    expect(perkNewCardLook(PERK_NEW_START, 5)).toBe('idle');
    const s = perkNewChoose(PERK_NEW_START, 'DECLINED', 1);
    expect(perkNewCardLook(s, 'DECLINED')).toBe('selected');
    expect(perkNewCardLook(s, 5)).toBe('dim');
  });
  it('明細を重ねる・外す（同じなら同じ物）', () => {
    const open = perkNewSheet(PERK_NEW_START, true);
    expect(open.sheet).toBe(true);
    expect(perkNewSheet(open, true)).toBe(open);
    expect(perkNewSheet(open, false).sheet).toBe(false);
  });
});

describe('🔴 印刷後 30 秒で閉じる時計（⑥）', () => {
  const printed = 100_000;
  it('新版が出ていなければ今まで通り', () => {
    expect(perkNewAutoCloseDeadline(printed, false, null)).toBe(printed);
    expect(perkNewAutoCloseDeadline(null, false, null)).toBeNull();
  });
  it('出ていて選ぶ前は止める', () => {
    expect(perkNewAutoCloseDeadline(printed, true, PERK_NEW_START)).toBeNull();
    expect(perkNewAutoCloseDeadline(printed, true, null)).toBeNull();
  });
  it('選んだ（結構です）時から 30 秒を数え直す・印刷の締切より早くはしない', () => {
    expect(perkNewAutoCloseDeadline(printed, true, perkNewChoose(PERK_NEW_START, 5, 90_000))).toBe(120_000);
    expect(perkNewAutoCloseDeadline(printed, true, perkNewChoose(PERK_NEW_START, 'DECLINED', 10_000))).toBe(printed);
  });
  it('印刷がまだなら選んでも閉じない', () => {
    expect(perkNewAutoCloseDeadline(null, true, perkNewChoose(PERK_NEW_START, 5, 1))).toBeNull();
  });
});

describe('声（⑨）', () => {
  it('客が全静なら無音で動くだけ', () => {
    expect(perkNewVideoMuted(true)).toBe(true);
    expect(perkNewVideoMuted(false)).toBe(false);
  });
});

describe('🔴 2 分だれも触らなければ閉じる（N2・大王 2026-12-10）', () => {
  it('出た時刻から 2 分・触ると触った時から数え直す・選ぶのも触ったうち', () => {
    expect(PERK_NEW_IDLE_CLOSE_MS).toBe(120_000);
    expect(perkNewIdleDeadline(null, PERK_NEW_START)).toBeNull();
    expect(perkNewIdleDeadline(1_000, PERK_NEW_START)).toBe(121_000);
    expect(perkNewIdleDeadline(1_000, perkNewTouch(PERK_NEW_START, 50_000))).toBe(170_000);
    expect(perkNewIdleDeadline(1_000, perkNewChoose(PERK_NEW_START, 5, 80_000))).toBe(200_000);
    const t = perkNewTouch(PERK_NEW_START, 9);
    expect(perkNewTouch(t, 9)).toBe(t);
  });
  it('選ぶ前に閉じたら「未選択」・選んだ後なら選んだ物のまま（何も送らない）', () => {
    expect(perkNewIdleChoice(PERK_NEW_START)).toBe('UNCHOSEN');
    expect(perkNewIdleChoice(perkNewChoose(PERK_NEW_START, 'DECLINED', 1))).toBeNull();
    expect(perkNewIdleChoice(perkNewChoose(PERK_NEW_START, 5, 1))).toBeNull();
  });
});

describe('🔴 2 分の無操作で閉じた受付を拾い直さない・PC が直して送り直せばまた出す（Codex #60・OCR改善 12-10）', () => {
  it('同じ受付・同じ版は拾わない（特典の画面がすぐ戻らない）', () => {
    expect(perkNewIgnoreIdleClosed({ id: 's1', rev: 'r1' }, 's1', 'r1')).toBe(true);
    expect(perkNewIgnoreIdleClosed({ id: 's1', rev: undefined }, 's1', undefined)).toBe(true);
  });
  it('🔴 同じ受付でも PC が明細を直して送り直した（版が変わった）なら iPad にまた出す', () => {
    expect(perkNewIgnoreIdleClosed({ id: 's1', rev: 'r1' }, 's1', 'r2')).toBe(false);
  });
  it('別の受付・閉じた受付が無いなら拾う', () => {
    expect(perkNewIgnoreIdleClosed({ id: 's1', rev: 'r1' }, 's2', 'r1')).toBe(false);
    expect(perkNewIgnoreIdleClosed(null, 's1', 'r1')).toBe(false);
  });
  it('PC の「再表示」は版が同じでも拾う（再表示の印が変わる）。印も版も同じなら拾わない', () => {
    const before = JSON.stringify({ detailsRev: 'r1', perkChoice: { choice: 'NONE' } });
    const closed = { id: 's1', rev: perkNewShowKey(before) };
    expect(perkNewIgnoreIdleClosed(closed, 's1', perkNewShowKey(JSON.stringify({ detailsRev: 'r1', perkChoice: { choice: 'UNCHOSEN' } })))).toBe(true);
    expect(perkNewIgnoreIdleClosed(closed, 's1', perkNewShowKey(JSON.stringify({ detailsRev: 'r1', ipadReshownAt: '2026-12-10T18:18:19' })))).toBe(false);
    expect(perkNewIgnoreIdleClosed(closed, 's1', perkNewShowKey(JSON.stringify({ detailsRev: 'r2' })))).toBe(false);
    expect(perkNewShowKey('壊れた字')).toBe(perkNewShowKey(null));
  });
});
