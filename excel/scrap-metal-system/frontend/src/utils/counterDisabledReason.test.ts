import { describe, expect, it } from 'vitest';
import { counterProfileOkReason, forceRestartReason, saleConfirmLine } from './counterDisabledReason';

describe('C1 確認頁の主釦: 灰色なら最初に欠けている 1 つを言う', () => {
  const base = { strict: false, canGo: true, fix: [], invoicePending: false, staffPending: false, transient: false } as const;

  it('押せるときは何も言わない', () => {
    expect(counterProfileOkReason(base)).toBeNull();
  });
  it('🔴 係員の確認待ちで灰色 → 「係員が確認しています」（以前は無言）', () => {
    expect(counterProfileOkReason({ ...base, staffPending: true })).toEqual({ key: 'counterTablet.wait.title', tone: 'wait' });
  });
  it('インボイスの確かめが先', () => {
    expect(counterProfileOkReason({ ...base, invoicePending: true, staffPending: true })?.key).toBe('counterTablet.invoice.gate');
  });
  it('厳格な便の直す欄が最優先（赤）', () => {
    expect(counterProfileOkReason({ ...base, strict: true, canGo: false, fix: ['phone'], staffPending: true }))
      .toEqual({ key: 'counterTablet.profile.phoneToGo', tone: 'fix', params: { count: 1 } });
  });
  it('厳格でない便の欠けは釦の字が言っている —— 重ねない', () => {
    expect(counterProfileOkReason({ ...base, canGo: false, fix: ['name'] })).toBeNull();
  });
  it('打っている最中・送信中は言わない（瞬かせない）', () => {
    expect(counterProfileOkReason({ ...base, staffPending: true, transient: true })).toBeNull();
  });
});

describe('C1 販売の確定釦の下の 1 行', () => {
  it('🔴 明細がまだなら灰色の理由（以前は釦ごと隠れていた）', () => {
    expect(saleConfirmLine({ confirmed: false, canConfirm: false, hasItems: false })).toEqual({ key: 'counterTablet.details.waiting', tone: 'wait' });
  });
  it('押せるときは「違うときは係員に」', () => {
    expect(saleConfirmLine({ confirmed: false, canConfirm: true, hasItems: true })?.key).toBe('counterTablet.sale.askStaff');
  });
  it('確定後は空（枠は残る）', () => {
    expect(saleConfirmLine({ confirmed: true, canConfirm: false, hasItems: true })).toBeNull();
  });
});

describe('C1 PC「強制終了して再スキャン」の灰色の理由', () => {
  const ok = { transient: false, uncertain: false, mayManage: true, orderChosen: true, orderRestartable: true, orderActive: true };
  it('押せるときは何も言わない・送信中は言わない', () => {
    expect(forceRestartReason(ok)).toBeNull();
    expect(forceRestartReason({ ...ok, transient: true, uncertain: true })).toBeNull();
  });
  it('🔴 6 条件それぞれに 1 行（以前は灰色のまま無言）', () => {
    expect(forceRestartReason({ ...ok, uncertain: true })).toBe('counterRecovery.reason.uncertain');
    expect(forceRestartReason({ ...ok, mayManage: false })).toBe('counterRecovery.reason.notOwner');
    expect(forceRestartReason({ ...ok, orderChosen: false, orderRestartable: false })).toBe('counterRecovery.reason.chooseOrder');
    expect(forceRestartReason({ ...ok, orderRestartable: false })).toBe('counterRecovery.reason.orderLocked');
    expect(forceRestartReason({ ...ok, orderActive: false })).toBe('counterRecovery.reason.orderNotActive');
  });
  it('🔴 いくつも欠けたら順に最初の 1 つ（A 意見 #1291 ④）: 不確か → 権限 → 未選択 → 確定済み → 非活性', () => {
    const allBad = { ...ok, uncertain: true, mayManage: false, orderChosen: false, orderRestartable: false, orderActive: false };
    expect(forceRestartReason(allBad)).toBe('counterRecovery.reason.uncertain');
    expect(forceRestartReason({ ...allBad, uncertain: false })).toBe('counterRecovery.reason.notOwner');
    expect(forceRestartReason({ ...allBad, uncertain: false, mayManage: true })).toBe('counterRecovery.reason.chooseOrder');
    expect(forceRestartReason({ ...allBad, uncertain: false, mayManage: true, orderChosen: true })).toBe('counterRecovery.reason.orderLocked');
    expect(forceRestartReason({ ...allBad, uncertain: false, mayManage: true, orderChosen: true, orderRestartable: true })).toBe('counterRecovery.reason.orderNotActive');
  });
});

describe('明細の撤回中の iPad の待ち字（D 稿 ①・新しい行を足さず同じ 2 か所を差し替える）', () => {
  it('撤回中は橙の「係員が明細を直しています」・普段は「係員が入力しています」', async () => {
    const { counterDetailsWaiting } = await import('./counterDisabledReason');
    expect(counterDetailsWaiting(true)).toEqual({ key: 'counterTablet.details.withdrawn', tone: 'staff' });
    expect(counterDetailsWaiting(false)).toEqual({ key: 'counterTablet.details.waiting', tone: 'wait' });
    expect(counterDetailsWaiting(undefined)).toEqual({ key: 'counterTablet.details.waiting', tone: 'wait' });
  });
  it('販売の確定釦の下も同じ', () => {
    expect(saleConfirmLine({ confirmed: false, canConfirm: false, hasItems: false, withdrawn: true })).toEqual({ key: 'counterTablet.details.withdrawn', tone: 'staff' });
  });
});
