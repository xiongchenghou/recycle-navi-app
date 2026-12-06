import { describe, expect, it } from 'vitest';
import { fieldPlateNoticeKind } from './fieldPlateNotice';
import type { FieldPlate } from './fieldOrderTabs';

const plate = (number: string, region = '相模', cls = '100', kana = 'あ'): FieldPlate => ({ number, region, class: cls, kana });

describe('fieldPlateNoticeKind（外場が車番を直したときの PC の橙の一行）', () => {
  it('車番が変わったとき：客を選んで当てたら customerKept・当てられなかったら pcKept', () => {
    expect(fieldPlateNoticeKind('applied', plate('56'), plate('58'), true)).toBe('customerKept');
    expect(fieldPlateNoticeKind('conflict', plate('56'), plate('58'), true)).toBe('pcKept');
    expect(fieldPlateNoticeKind('conflict', plate('56'), plate('58'), false)).toBe('pcKept');
  });

  it('客を選んでいないタブへ当てたとき・当てなかったときは出さない', () => {
    expect(fieldPlateNoticeKind('applied', plate('56'), plate('58'), false)).toBeNull();
    expect(fieldPlateNoticeKind('skipped', plate('56'), plate('58'), true)).toBeNull();
    expect(fieldPlateNoticeKind('same', plate('56'), plate('58'), true)).toBeNull();
  });

  it('車番が同じで地名・分類・かなだけ変わったときは、客を選んでいても食い違っても出さない（A 意見・sameNumberShows）', () => {
    expect(fieldPlateNoticeKind('applied', plate('56', '相模'), plate('56', '横浜'), true)).toBeNull();
    expect(fieldPlateNoticeKind('conflict', plate('56', '相模'), plate('56', '横浜'), true)).toBeNull();
    expect(fieldPlateNoticeKind('conflict', plate('56', '相模', '100', 'あ'), plate('56', '相模', '300', 'さ'), false)).toBeNull();
  });
});
