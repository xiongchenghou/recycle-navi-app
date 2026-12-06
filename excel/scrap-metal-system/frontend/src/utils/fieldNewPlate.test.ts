import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import type { SlipTabState } from '../types';
import { checkFieldNewPlate, fieldNewPlateShown, shouldCheckFieldNewPlate } from './fieldNewPlate';

// 「外場新建」橙標の判断（大王 11-08 卡答・D 稿 QRctRcYn）
const PLATE = { number: '2468', region: '相模', class: '100', kana: 'あ' };
function tab(extra: Partial<SlipTabState> = {}, isNew: boolean | null = true): SlipTabState {
  return {
    id: 't', plateNo: PLATE.number, pendingPlateRegion: PLATE.region, pendingPlateClass: PLATE.class, pendingPlateKana: PLATE.kana,
    fieldWork: { workId: 'W', shiftId: 'S', ...(isNew === null ? {} : { newPlate: { ...PLATE, isNew } }) },
    ...extra,
  } as SlipTabState;
}

describe('fieldNewPlateShown', () => {
  it('🔴 外場の来場で、読んだ車牌が系統に無く、今もその車牌のままなら出す', () => {
    expect(fieldNewPlateShown(tab(), false)).toBe(true);
  });
  it('系統に在った・まだ読んでいない・外場の来場でないなら出さない', () => {
    expect(fieldNewPlateShown(tab({}, false), false)).toBe(false);
    expect(fieldNewPlateShown(tab({}, null), false)).toBe(false);
    expect(fieldNewPlateShown(tab({ fieldWork: undefined }), false)).toBe(false);
    expect(fieldNewPlateShown(undefined, false)).toBe(false);
  });
  it('🔴 PC が外場へ回した来場・外場で消された来場は出さない（「外場から来た」だけ）', () => {
    expect(fieldNewPlateShown(tab({ fieldWork: { workId: 'W', shiftId: 'S', origin: 'PC', newPlate: { ...PLATE, isNew: true } } }), false)).toBe(false);
    expect(fieldNewPlateShown(tab({ fieldWork: { workId: 'W', shiftId: 'S', discardedAt: 1, newPlate: { ...PLATE, isNew: true } } }), false)).toBe(false);
  });
  it('🔴 操作員が直した（どの格でも）・✕ で消した・車番が変わったなら出さない', () => {
    expect(fieldNewPlateShown(tab({ pendingPlateRegion: '湘南' }), false)).toBe(false);
    expect(fieldNewPlateShown(tab({ pendingPlateClass: '300' }), false)).toBe(false);
    expect(fieldNewPlateShown(tab({ pendingPlateKana: 'い' }), false)).toBe(false);
    expect(fieldNewPlateShown(tab({ pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '' }), false)).toBe(false);
    expect(fieldNewPlateShown(tab({ plateNo: '1357' }), false)).toBe(false);
  });
  it('手改の車号（見出しが橙字に替わる）・顧客台帳から入った車牌は出さない', () => {
    expect(fieldNewPlateShown(tab(), true)).toBe(false);
    expect(fieldNewPlateShown(tab({ vehicleFromMaster: { region: true } }), false)).toBe(false);
  });
  it('前後の空白は同じ車牌として比べる', () => {
    expect(fieldNewPlateShown(tab({ pendingPlateRegion: ' 相模 ' }), false)).toBe(true);
  });
});

describe('shouldCheckFieldNewPlate', () => {
  it('外場の来場で車番と車牌が入っていて、この車牌をまだ読んでいなければ読む', () => {
    expect(shouldCheckFieldNewPlate(tab({}, null))).toBe(true);
    expect(shouldCheckFieldNewPlate(tab({ pendingPlateKana: 'い' }))).toBe(true);   // 外場が車牌を直した
    expect(shouldCheckFieldNewPlate(tab())).toBe(false);                             // 読んだ車牌のまま
  });
  it('車番が空・0・車牌が全部空・PC が回した来場は読まない', () => {
    expect(shouldCheckFieldNewPlate(tab({ plateNo: '' }, null))).toBe(false);
    expect(shouldCheckFieldNewPlate(tab({ plateNo: '0' }, null))).toBe(false);
    expect(shouldCheckFieldNewPlate(tab({ pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '' }, null))).toBe(false);
    expect(shouldCheckFieldNewPlate(tab({ fieldWork: { workId: 'W', shiftId: 'S', origin: 'PC' } }))).toBe(false);
  });
});

describe('checkFieldNewPlate', () => {
  let tabId: string;
  const put = (extra: Partial<SlipTabState> = {}) => useSlipTabStore.setState({ tabs: useSlipTabStore.getState().tabs.map((t) => t.id !== tabId ? t : {
    ...t, plateNo: PLATE.number, pendingPlateRegion: PLATE.region, pendingPlateClass: PLATE.class, pendingPlateKana: PLATE.kana,
    fieldWork: { workId: 'W', shiftId: 'S' }, ...extra,
  }) });
  const live = () => useSlipTabStore.getState().getTab(tabId)!;
  beforeEach(() => {
    useSlipTabStore.getState().addTab();
    tabId = useSlipTabStore.getState().activeTabId;
    put();
  });

  it('🔴 系統に無ければ isNew・在れば isNew=false を読んだ車牌ごと持つ', async () => {
    const api = { fieldPlateKnown: vi.fn().mockResolvedValue({ data: { known: false } }) };
    await checkFieldNewPlate(tabId, api as never);
    expect(api.fieldPlateKnown).toHaveBeenCalledWith(PLATE);
    expect(live().fieldWork?.newPlate).toEqual({ ...PLATE, isNew: true });
    put({ pendingPlateKana: 'い', fieldWork: { ...live().fieldWork!, workId: 'W' } });
    api.fieldPlateKnown.mockResolvedValue({ data: { known: true } });
    await checkFieldNewPlate(tabId, api as never);
    expect(live().fieldWork?.newPlate).toEqual({ ...PLATE, kana: 'い', isNew: false });
  });

  it('🔴 読む間に車牌が変わったら答えを捨てる（別の車牌に橙標を付けない）', async () => {
    let answer!: (v: unknown) => void;
    const api = { fieldPlateKnown: vi.fn(() => new Promise((r) => { answer = r; })) };
    const pending = checkFieldNewPlate(tabId, api as never);
    put({ pendingPlateRegion: '湘南' });
    answer({ data: { known: false } });
    await pending;
    expect(live().fieldWork?.newPlate).toBeUndefined();
  });

  it('読めない（網・旧い後端の 404）・答えの形が違うなら何も持たない（営業は止めない）', async () => {
    await checkFieldNewPlate(tabId, { fieldPlateKnown: vi.fn().mockRejectedValue(new Error('404')) } as never);
    expect(live().fieldWork?.newPlate).toBeUndefined();
    await checkFieldNewPlate(tabId, { fieldPlateKnown: vi.fn().mockResolvedValue({ data: {} }) } as never);
    expect(live().fieldWork?.newPlate).toBeUndefined();
  });

  it('同じ車牌を読み終えていれば読み直さない・読む物が無ければ呼ばない', async () => {
    const api = { fieldPlateKnown: vi.fn().mockResolvedValue({ data: { known: false } }) };
    await checkFieldNewPlate(tabId, api as never);
    await checkFieldNewPlate(tabId, api as never);
    expect(api.fieldPlateKnown).toHaveBeenCalledTimes(1);
    put({ pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '' });
    await checkFieldNewPlate(tabId, api as never);
    expect(api.fieldPlateKnown).toHaveBeenCalledTimes(1);
  });
});
