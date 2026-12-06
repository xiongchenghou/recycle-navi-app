import { describe, expect, it } from 'vitest';
import { headingStatusPlan, type HeadingStatusInput } from './slipHeadingStatus';

const none: HeadingStatusInput = { forcedPrint: false, status: false, viewMode: false, accounting: false, actions: false, photo: false };

describe('伝票番号の席の札（方案 A）', () => {
  it('何も無ければ札も +N も無い', () => {
    expect(headingStatusPlan(none)).toEqual({ primary: null, more: [] });
  });

  it('強制印刷の印は他の札より先に見せる（裁定 92: 伝票番号の横）', () => {
    expect(headingStatusPlan({ ...none, forcedPrint: true, status: true, viewMode: true }))
      .toEqual({ primary: 'forcedPrint', more: ['status', 'viewMode'] });
  });

  it('状態 → 閲覧 → 計上の順で 1 枚だけ見せ、残りは +N', () => {
    expect(headingStatusPlan({ ...none, status: true, viewMode: true, accounting: true }))
      .toEqual({ primary: 'status', more: ['viewMode', 'accounting'] });
    expect(headingStatusPlan({ ...none, accounting: true })).toEqual({ primary: 'accounting', more: [] });
  });

  it('送信済みと写真は見せる 1 枚にならず、いつも +N の中', () => {
    expect(headingStatusPlan({ ...none, actions: true, photo: true })).toEqual({ primary: null, more: ['actions', 'photo'] });
    expect(headingStatusPlan({ ...none, status: true, photo: true })).toEqual({ primary: 'status', more: ['photo'] });
  });
});
