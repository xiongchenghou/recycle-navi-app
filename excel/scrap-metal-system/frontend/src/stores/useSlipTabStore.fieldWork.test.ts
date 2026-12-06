import { beforeEach, describe, expect, it } from 'vitest';
import { useSlipTabStore } from './useSlipTabStore';

const info = (workId: string) => ({
  workId, shiftId: 's1', callNumber: 1,
  plate: { number: '8', region: '相模', class: '300', kana: 'さ' as string | null },
});

beforeEach(() => useSlipTabStore.getState().closeAllTabs());

describe('openFieldWorkTab', () => {
  it('同じ workId は 2 枚目を作らず、既存タブの id を返す', () => {
    const a = useSlipTabStore.getState().openFieldWorkTab(info('w1'));
    const b = useSlipTabStore.getState().openFieldWorkTab(info('w1'));
    expect(a.created).toBe(true);
    expect(b).toEqual({ tabId: a.tabId, created: false });
    expect(useSlipTabStore.getState().tabs.filter((t) => t.fieldWork?.workId === 'w1')).toHaveLength(1);
  });

  it('別の workId は別のタブ。アクティブなタブは奪わない。未保存（isDirty）で閉じる確認が効く', () => {
    const active = useSlipTabStore.getState().activeTabId;
    const a = useSlipTabStore.getState().openFieldWorkTab(info('w1'));
    const b = useSlipTabStore.getState().openFieldWorkTab(info('w2'));
    expect(a.tabId).not.toBe(b.tabId);
    expect(useSlipTabStore.getState().activeTabId).toBe(active);
    expect(useSlipTabStore.getState().getTab(a.tabId)?.isDirty).toBe(true);
  });
});

describe('PC の手直しの印 pcEditedAt（大王問答卡「PC 没手改就只问一次」）', () => {
  const s = () => useSlipTabStore.getState();
  const pc = (id: string) => s().getTab(id)?.fieldWork?.pcEditedAt;

  it('届いた直後・外場の値の取り込み・外場の車番では付かない', () => {
    const { tabId } = s().openFieldWorkTab(info('w1'));
    expect(pc(tabId)).toBeUndefined();
    s().applyFieldReadings(tabId, [{ readingId: 'r1', productId: '', productName: '鉄', gross: '1200', deduction: '0' }], () => '0', 1);
    expect(s().getTab(tabId)?.items.some((i) => i.grossWeight === '1200')).toBe(true);
    expect(pc(tabId)).toBeUndefined();
  });

  it('PC の明細・欄の手入力で付き、最初の時刻のまま変わらない', () => {
    const { tabId } = s().openFieldWorkTab(info('w1'));
    s().updateTabItem(tabId, 0, { unitPrice: '50' });
    const first = pc(tabId);
    expect(first).toEqual(expect.any(Number));
    s().updateTabField(tabId, 'remarks', 'x');
    expect(pc(tabId)).toBe(first);
  });

  it('isDirty を落とす書き戻し（updateTabFields の isDirty:false）では付かない', () => {
    const { tabId } = s().openFieldWorkTab(info('w1'));
    s().updateTabFields(tabId, { remarks: 'y', isDirty: false });
    expect(pc(tabId)).toBeUndefined();
    s().updateTabFields(tabId, { remarks: 'z' });
    expect(pc(tabId)).toEqual(expect.any(Number));
  });

  it('外場でない札には fieldWork を作らない', () => {
    const id = s().activeTabId;
    s().updateTabField(id, 'remarks', 'x');
    expect(s().getTab(id)?.fieldWork).toBeUndefined();
  });
});

describe('外場のゴミの読取（契約 field-gomi-contract §3）', () => {
  const s = () => useSlipTabStore.getState();
  const gomiType = { id: 9, name: 'ゴミ', unitKind: 'KG' as const, unitLabel: 'kg', defaultPrice: 150, showOnEntry: true, sortOrder: 0 };
  const gomi = { readingId: 'g1', productId: 'gomi', productName: '', gross: '130', deduction: '0', tare: '10', dustRate: '0' };
  const iron = { readingId: 'r1', productId: '', productName: '鉄', gross: '1200', deduction: '0' };

  it('ゴミは品目の行でなくゴミ行になり、品目の読取は今までどおり行になる', () => {
    const { tabId } = s().openFieldWorkTab(info('w1'));
    const r = s().applyFieldReadings(tabId, [iron, gomi], () => '0', 1, undefined, true, gomiType);
    expect(r).toMatchObject({ changed: true, conflicts: 0 });
    const tab = s().getTab(tabId)!;
    expect(tab.items.some((i) => i.grossWeight === '130')).toBe(false);
    expect(tab.items.some((i) => i.grossWeight === '1200')).toBe(true);
    expect(tab.offSlipCharges).toEqual([expect.objectContaining({ clientKey: 'field:g1', grossWeight: 130, tareWeight: 10, quantity: 120, unitPrice: 150 })]);
    expect(tab.isDirty).toBe(true);
  });

  it('ゴミの単価が引けていなければ何も当てずに見送る（品目の読取も次の周で一緒に）', () => {
    const { tabId } = s().openFieldWorkTab(info('w1'));
    expect(s().applyFieldReadings(tabId, [iron, gomi], () => '0', 1, undefined, true, null)).toMatchObject({ changed: false, skipped: true });
    const tab = s().getTab(tabId)!;
    expect(tab.offSlipCharges ?? []).toEqual([]);
    expect(tab.items.some((i) => i.grossWeight === '1200')).toBe(false);
  });

  it('外場が品目をゴミに直したら、品目の行を外してゴミ行にする（Codex #1224 P1）', () => {
    const { tabId } = s().openFieldWorkTab(info('w1'));
    const asIron = { ...gomi, productId: '7', productName: '鉄', tare: '10', dustRate: '0' };
    s().applyFieldReadings(tabId, [asIron], () => '0', 1);
    expect(s().getTab(tabId)!.items.some((i) => i.clientItemKey === 'field:g1')).toBe(true);
    const r = s().applyFieldReadings(tabId, [{ ...gomi, prev: asIron }], () => '0', 2, undefined, true, gomiType);
    expect(r.changed).toBe(true);
    const tab = s().getTab(tabId)!;
    expect(tab.items.some((i) => i.clientItemKey === 'field:g1')).toBe(false);
    expect(tab.offSlipCharges).toEqual([expect.objectContaining({ clientKey: 'field:g1', quantity: 120 })]);
  });

  it('外場がゴミを品目に直したら、ゴミ行を外して品目の行にする', () => {
    const { tabId } = s().openFieldWorkTab(info('w1'));
    s().applyFieldReadings(tabId, [gomi], () => '0', 1, undefined, true, gomiType);
    const asIron = { ...gomi, productId: '7', productName: '鉄', prev: gomi };
    expect(s().applyFieldReadings(tabId, [asIron], () => '0', 2).changed).toBe(true);
    const tab = s().getTab(tabId)!;
    expect(tab.offSlipCharges ?? []).toEqual([]);
    expect(tab.items.find((i) => i.clientItemKey === 'field:g1')).toMatchObject({ productName: '鉄', grossWeight: '130' });
  });

  it('操作員が消した読取は、種類が直されても戻さない', () => {
    const { tabId } = s().openFieldWorkTab(info('w1'));
    const asIron = { ...gomi, productId: '7', productName: '鉄' };
    expect(s().applyFieldReadings(tabId, [{ ...gomi, prev: asIron }], () => '0', 2, undefined, true, gomiType).changed).toBe(false);
    expect(s().getTab(tabId)!.offSlipCharges ?? []).toEqual([]);
    // 逆向き: 消したゴミ行の読取が品目に直されても、品目の行を足さない
    const asGomiDeleted = { ...gomi, productId: '7', productName: '鉄', prev: gomi };
    expect(s().applyFieldReadings(tabId, [asGomiDeleted], () => '0', 3).changed).toBe(false);
    expect(s().getTab(tabId)!.items.some((i) => i.clientItemKey === 'field:g1')).toBe(false);
  });

  it('ゴミが無ければ単価は要らない', () => {
    const { tabId } = s().openFieldWorkTab(info('w1'));
    expect(s().applyFieldReadings(tabId, [iron], () => '0', 1).changed).toBe(true);
  });
});
