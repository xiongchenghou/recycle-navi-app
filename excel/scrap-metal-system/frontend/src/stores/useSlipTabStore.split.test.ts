import { beforeEach, describe, expect, it } from 'vitest';
import { useSlipTabStore } from './useSlipTabStore';
import { addSplitPart, deriveSplitParts, moveWholeRow, newSplitPlan, setSplitGomiAt, setSplitMove, setSplitParty, setSplitPayment } from '../utils/slipSplit';
import { buildTabResetPatch, isSubmittableItem } from '../utils/slipTabState';

const store = () => useSlipTabStore.getState();
const tab = () => store().getTab(store().activeTabId)!;
beforeEach(() => {
  useSlipTabStore.setState({ defaultItemRows: 3 });
  store().closeAllTabs();
});

const fill = () => {
  store().updateTabItem(tab().id, 0, { productName: '鉄', grossWeight: '1000', dustRate: '5', unitPrice: '50' });
  store().updateTabItem(tab().id, 1, { productName: '銅', grossWeight: '100', unitPrice: '1000' });
};

describe('拆単（伝票を分ける）の store 動作', () => {
  it('分けると表は各枚の行を枚の順に並べ、合計は分けた後の値になる', () => {
    fill();
    const before = tab().totalAmount;
    const items = tab().items;
    store().applyTabSplit(tab().id, setSplitMove(items, newSplitPlan(items), 0, 1, 380));
    expect(tab().split?.base).toBe(items);
    const rows = tab().items.filter(isSubmittableItem);
    expect(rows.map(r => [r.productName, r.grossWeight])).toEqual([['鉄', '600'], ['銅', '100'], ['鉄', '400']]);
    expect(tab().totalAmount).toBe(before);
    expect(tab().isDirty).toBe(true);
  });

  it('やめると分ける前の表へ戻る', () => {
    fill();
    const original = tab().items;
    store().applyTabSplit(tab().id, setSplitMove(original, newSplitPlan(original), 0, 1, 380));
    // 分け直しは前の base のまま（分けた後の表を base にしない）
    store().applyTabSplit(tab().id, setSplitMove(original, newSplitPlan(original), 0, 1, 190));
    expect(tab().split?.base).toBe(original);
    store().cancelTabSplit(tab().id);
    expect(tab().split).toBeUndefined();
    expect(tab().items).toEqual(original);
  });

  it('重さの無い伝票・販売伝票は分け始めない', () => {
    store().applyTabSplit(tab().id, newSplitPlan(tab().items));
    expect(tab().split).toBeUndefined();
    fill();
    useSlipTabStore.setState(s => ({ tabs: s.tabs.map(t => ({ ...t, slipType: 'SALE' })) }));
    store().applyTabSplit(tab().id, setSplitMove(tab().items, newSplitPlan(tab().items), 0, 1, 380));
    expect(tab().split).toBeUndefined();
  });
});

describe('拆単 PR-B1: 別の方／会社の枚は新しいタブへ', () => {
  it('🔴 2 枚目を別の方にすると新しいタブ（客は空・車号・区分は同じ・選んだ支払・ゴミ代）・元のタブは 1 枚目だけ', () => {
    fill();
    const src = tab();
    store().updateTabFields(src.id, { plateNo: '1234', customerId: 7, customerName: '佐藤', paymentMethod: 'CASH',
      offSlipCharges: [{ chargeTypeId: 1, name: 'ゴミ', unitKind: 'KG', unitLabel: 'kg', quantity: 4, unitPrice: 150, amount: 600 } as never] });
    const items = tab().items;
    let plan = moveWholeRow(newSplitPlan(items), 1, 1);
    plan = setSplitGomiAt(setSplitPayment(setSplitParty(plan, 1, 'OTHER_CORPORATE'), 1, 'MONTHLY'), 1);
    expect(store().applyTabSplit(src.id, plan)).toBe(1);
    const tabs = store().tabs;
    const kept = tabs.find(t => t.id === src.id)!;
    expect(kept.split).toBeUndefined();
    expect(kept.items.filter(isSubmittableItem).map(r => r.productName)).toEqual(['鉄']);
    expect(kept.customerId).toBe(7);
    expect(kept.offSlipCharges).toEqual([]);
    const born = tabs.find(t => t.splitOrigin)!;
    expect(born).toMatchObject({ customerId: undefined, customerName: '', plateNo: '1234', paymentMethod: 'MONTHLY', paymentMethodPicked: true,
      splitOrigin: { tabId: src.id, part: 1, party: 'OTHER_CORPORATE' }, slipType: 'PURCHASE', isDirty: true });
    expect(born.items.filter(isSubmittableItem).map(r => [r.productName, r.itemId])).toEqual([['銅', undefined]]);
    expect(born.offSlipCharges).toHaveLength(1);
    expect(born.totalAmount).toBe(100000);
    // 新しいタブは元のタブのすぐ右・元のタブを見たまま
    expect(store().tabOrder.indexOf(born.id)).toBe(store().tabOrder.indexOf(src.id) + 1);
    expect(store().activeTabId).toBe(src.id);
  });

  it('同じお客様だけなら新しいタブは作らない（今までどおり）', () => {
    fill();
    const items = tab().items;
    expect(store().applyTabSplit(tab().id, moveWholeRow(newSplitPlan(items), 1, 1))).toBe(0);
    expect(store().tabs).toHaveLength(1);
    expect(tab().split).toBeDefined();
  });
});

describe('拆単 B2: 切り離した枚のタブ（A 審 #1226 の宿題を含む）', () => {
  const detach = () => {
    fill();
    const items = tab().items;
    const originId = tab().id;
    const plan = setSplitParty(setSplitMove(items, newSplitPlan(items), 0, 1, 380), 1, 'OTHER_PERSONAL');
    store().applyTabSplit(originId, plan);
    const child = store().tabs.find(t => t.splitOrigin?.tabId === originId)!;
    return { originId, childId: child.id, before: items };
  };

  it('🔴 同じ方でした: 枚のまま併せて金額を変えない（元へ戻すのとは別の計算・A 審 #1323 変異 S1）', () => {
    const { originId, childId } = detach();
    const sum = (id: string) => store().getTab(id)!.items.filter(isSubmittableItem).reduce((n, it) => n + (parseInt(it.amount) || 0), 0);
    const amounts = [sum(originId), sum(childId)];
    store().updateTabFields(childId, { paymentMethod: store().getTab(originId)!.paymentMethod === 'CASH' ? 'TRANSFER' : 'CASH' });
    expect(store().returnSplitToOrigin(childId, { asSame: true })).toBe(true);
    const merged = store().getTab(originId)!;
    expect(merged.split!.plan.parties).toEqual(['SAME', 'SAME']);
    expect(deriveSplitParts(merged.split!.base, merged.split!.plan).map(p => p.amount)).toEqual(amounts);
    expect(merged.splitSame?.payAligned).toBe(true);
    expect(store().getTab(childId)).toBeUndefined();
  });

  it('🔴 A 審 F1: 元のタブを印刷の後で「新規」にしたら、前の客の枚は次の客の伝票へ戻らない', () => {
    const { originId, childId } = detach();
    store().resetTabToNew(originId, 'x');
    expect(store().previewSplitReturn(childId)).toBeNull();
    expect(store().returnSplitToOrigin(childId)).toBe(false);
    expect(store().getTab(childId)).toBeDefined();
    expect(store().getTab(originId)!.items.filter(isSubmittableItem)).toHaveLength(0);
  });

  it('🔴 A 審 F2: 元のタブをクリアしても同じ。枚のタブをクリアしたらその枚はまとまりから外れる', () => {
    const first = detach();
    store().updateTabFields(first.originId, buildTabResetPatch());
    expect(store().returnSplitToOrigin(first.childId)).toBe(false);
    expect(store().getTab(first.childId)!.splitOrigin).toBeDefined();
    store().updateTabFields(first.childId, buildTabResetPatch());
    expect(store().getTab(first.childId)!.splitOrigin).toBeUndefined();
  });

  it('🔴 裁定 194: 買取は元のタブを保存した後でも戻す（行が併さり、枚は閉じる）', () => {
    const { originId, childId } = detach();
    store().updateTabFields(originId, { savedSlipId: 7 });
    const before = store().getTab(originId)!.items;
    expect(store().returnSplitToOrigin(childId)).toBe(true);
    expect(store().getTab(originId)!.items).not.toBe(before);
    expect(store().getTab(originId)!.items.filter(isSubmittableItem).map(r => [r.productName, r.grossWeight]))
      .toEqual([['鉄', '1000'], ['銅', '100']]);
    expect(store().getTab(childId)).toBeUndefined();
  });

  it('🔴 A 審 F5: 販売は元のタブを保存した後は戻さない（行は動かない）', () => {
    const { originId, childId } = detach();
    store().updateTabFields(originId, { savedSlipId: 7, slipType: 'SALE' });
    const before = store().getTab(originId)!.items;
    expect(store().returnSplitToOrigin(childId)).toBe(false);
    expect(store().getTab(originId)!.items).toBe(before);
    expect(store().getTab(childId)).toBeDefined();
  });

  it('🔴 もう 1 枚切り離しても同じまとまりのまま', () => {
    const { originId } = detach();
    const gen = store().getTab(originId)!.splitGen;
    expect(gen).toBeTruthy();
    expect(store().tabs.find(t => t.splitOrigin?.tabId === originId)!.splitOrigin!.gen).toBe(gen);
  });

  it('🔴 新しいタブは元のタブのすぐ後ろに入る（末尾ではない）', () => {
    const first = tab().id;
    store().addTab();
    const other = store().tabOrder.find(id => id !== first)!;
    store().setActiveTab(first);
    const { childId } = detach();
    expect(store().tabOrder).toEqual([first, childId, other]);
  });

  it('🔴 元へ戻すと行の重さ・金額が分ける前と同じになり、タブが閉じて元のタブへ移る', () => {
    const { originId, childId } = detach();
    const whole = (id: string) => store().getTab(id)!.items.filter(isSubmittableItem).map(r => [r.productName, r.grossWeight, r.netWeight, r.amount]);
    expect(store().returnSplitToOrigin(childId)).toBe(true);
    expect(store().getTab(childId)).toBeUndefined();
    expect(store().activeTabId).toBe(originId);
    expect(whole(originId)).toEqual([['鉄', '1000', '950', '47500'], ['銅', '100', '100', '100000']]);
    expect(store().getTab(originId)!.totalAmount).toBe(147500);
    expect(store().getTab(originId)!.isDirty).toBe(true);
  });

  it('移したゴミ代も元のタブへ戻る', () => {
    fill();
    useSlipTabStore.setState(state => ({ tabs: state.tabs.map(t => ({ ...t, offSlipCharges: [{ kind: 'GOMI', amount: 1000 } as never] })) }));
    const items = tab().items;
    const originId = tab().id;
    const plan = setSplitGomiAt(setSplitParty(setSplitMove(items, newSplitPlan(items), 0, 1, 380), 1, 'OTHER_PERSONAL'), 1);
    store().applyTabSplit(originId, plan);
    expect(store().getTab(originId)!.offSlipCharges).toEqual([]);
    const child = store().tabs.find(t => t.splitOrigin?.tabId === originId)!;
    store().returnSplitToOrigin(child.id);
    expect(store().getTab(originId)!.offSlipCharges).toHaveLength(1);
  });

  it('🔴 同じお客様でも分けた元のタブへ戻しても、枚の行は失わない', () => {
    fill();
    const items = tab().items;
    const originId = tab().id;
    let plan = addSplitPart(newSplitPlan(items));
    plan = moveWholeRow(plan, 1, 1);
    plan = setSplitMove(items, plan, 0, 2, 380);
    plan = setSplitParty(plan, 2, 'OTHER_PERSONAL');
    store().applyTabSplit(originId, plan);
    expect(store().getTab(originId)!.split).toBeTruthy();
    const child = store().tabs.find(t => t.splitOrigin?.tabId === originId)!;
    expect(child.splitOrigin?.part).toBe(2);
    expect(store().returnSplitToOrigin(child.id)).toBe(true);
    const sum = store().getTab(originId)!.items.filter(isSubmittableItem).reduce((a, r) => a + parseFloat(r.grossWeight), 0);
    expect(sum).toBe(1100);
    expect(store().getTab(originId)!.totalAmount).toBe(147500);
  });

  it('🔴 印刷した枚は戻せない（何も変わらない）', () => {
    const { originId, childId } = detach();
    store().setSlipStatus(childId, 'PRINTED' as never);
    const items = store().getTab(originId)!.items;
    expect(store().returnSplitToOrigin(childId)).toBe(false);
    expect(store().getTab(originId)!.items).toBe(items);
    expect(store().getTab(childId)).toBeTruthy();
  });
});
