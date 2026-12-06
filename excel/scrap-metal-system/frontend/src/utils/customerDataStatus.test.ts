import { describe, expect, it } from 'vitest';
import { DATA_STATUS_OPTIONS, dataStatusMarks, type CustomerDataStatus, dataStatusParams, hasDataStatusFilter, toggleDataStatus } from './customerDataStatus';

describe('customerDataStatus（画面側は並べ替えだけ）', () => {
  it('指定した項目だけを API の引数名へ並べ、未指定は送らない', () => {
    expect(dataStatusParams({})).toEqual({});
    expect(dataStatusParams({ idImage: 'MISSING', phone: 'HAS' })).toEqual({ statusIdImage: 'MISSING', statusPhone: 'HAS' });
    expect(dataStatusParams({ name: 'UNSURE', address: 'HAS' })).toEqual({ statusName: 'UNSURE', statusAddress: 'HAS' });
    expect(hasDataStatusFilter({})).toBe(false);
    expect(hasDataStatusFilter({ address: 'MISSING' })).toBe(true);
  });

  it('同じ選択肢をもう一度押すと外れ、別の選択肢へは切り替わり、null は外す。元の値は書き換えない', () => {
    const f = { idImage: 'HAS' as const };
    expect(toggleDataStatus(f, 'idImage', 'HAS')).toEqual({});
    expect(toggleDataStatus(f, 'idImage', 'MISSING')).toEqual({ idImage: 'MISSING' });
    expect(toggleDataStatus(f, 'name', 'SURNAME_ONLY')).toEqual({ idImage: 'HAS', name: 'SURNAME_ONLY' });
    expect(toggleDataStatus(f, 'idImage', null)).toEqual({});
    expect(f).toEqual({ idImage: 'HAS' });
  });

  it('後端の判定を印へ。法人は corporate、姓だけは missing、画像 0 枚は missing、載っていなければ null', () => {
    expect(dataStatusMarks(undefined)).toBeNull();
    expect(dataStatusMarks({ idImageCount: 0, name: 'SURNAME_ONLY', address: false, phone: false })?.map((m) => m.tone))
      .toEqual(['missing', 'missing', 'missing', 'missing']);
    expect(dataStatusMarks({ idImageCount: 3, name: 'CORPORATE', address: true, phone: true })).toEqual([
      { field: 'idImage', tone: 'ok', count: 3 }, { field: 'name', tone: 'corporate' },
      { field: 'address', tone: 'ok' }, { field: 'phone', tone: 'ok' },
    ]);
    expect(dataStatusMarks({ idImageCount: 1, name: 'UNSURE', address: true, phone: true })?.[1])
      .toEqual({ field: 'name', tone: 'unsure' });
    expect(dataStatusMarks({ idImageCount: 1, name: 'FULL', address: true, phone: true })?.[1])
      .toEqual({ field: 'name', tone: 'ok' });
    // 氏名の判定が載っていない（古い応答）なら「姓だけ」と断定せず灰色の「不確定」
    expect(dataStatusMarks({ idImageCount: 1, address: true, phone: true } as unknown as CustomerDataStatus)?.[1])
      .toEqual({ field: 'name', tone: 'unsure' });
  });

  it('選択肢は後端（CustomerDataStatusSql）と同じ値・同じ人数キー。氏名だけ口径 A の 3 段', () => {
    expect(DATA_STATUS_OPTIONS.name).toEqual([
      { value: 'FULL', countKey: 'full' }, { value: 'SURNAME_ONLY', countKey: 'surnameOnly' },
      { value: 'UNSURE', countKey: 'unsure' },
    ]);
    for (const f of ['idImage', 'address', 'phone'] as const) {
      expect(DATA_STATUS_OPTIONS[f].map((o) => o.value)).toEqual(['HAS', 'MISSING']);
    }
  });
});
