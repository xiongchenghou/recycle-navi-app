import { describe, expect, it } from 'vitest';
import { counterTabBadgeView } from './counterTabBadge';
import { translate } from '../i18n';

describe('counterTabBadgeView（PC のタブの角標）', () => {
  it('色と理由を画面の形へ・秒は整数で渡す', () => {
    expect(counterTabBadgeView({ pcTabKey: 't1', tone: 'ORANGE', reason: 'STALL_SIGN', seconds: 91.7 }))
      .toEqual({ tabId: 't1', tone: 'orange', titleKey: 'counterBadge.stall.sign', titleParams: { n: 91 } });
  });

  it('全部の理由に三語の一言がある', () => {
    const reasons = ['OFFLINE', 'WAIT_STAFF', 'SCAN_FAIL', 'CAMERA', 'CONTACT_MISSING', 'PLATE_NOT_MINE',
      'STALL_SCAN', 'STALL_PROFILE', 'STALL_SIGN', 'CONFIRMED_STALE', 'CONFIRMED'];
    for (const reason of reasons) {
      const v = counterTabBadgeView({ pcTabKey: 't', tone: 'RED', reason, seconds: 5 });
      expect(v, reason).not.toBeNull();
      for (const loc of ['ja-JP', 'zh-CN', 'en-US'] as const) {
        const text = translate(loc, v!.titleKey, v!.titleParams);
        expect(text, `${loc} ${reason}`).not.toBe(v!.titleKey);
        expect(text).not.toContain('{n}');
      }
    }
  });

  it.each([
    [null], [undefined], [{}], [{ pcTabKey: 't', tone: 'RED' }], [{ tone: 'RED', reason: 'CAMERA' }],
    [{ pcTabKey: 't', tone: 'BLUE', reason: 'CAMERA' }], [{ pcTabKey: 't', tone: 'RED', reason: 'NEW_ONE' }],
  ] as const)('欠けた・知らない形 %j は出さない', (wire) => {
    expect(counterTabBadgeView(wire as never)).toBeNull();
  });
});
