import { describe, expect, it } from 'vitest';
import { taxMaterialReminderState } from './taxMaterialReminder';

describe('taxMaterialReminderState（裁定 207・111）', () => {
  it('未確認があれば出す', () => {
    expect(taxMaterialReminderState({ count: 3, loadFailed: false, shownBefore: false })).toBe('pending');
  });
  it('開いたとき 0 件なら行を出さない', () => {
    expect(taxMaterialReminderState({ count: 0, loadFailed: false, shownBefore: false })).toBe('hidden');
  });
  it('出した行が 0 件になっても消さず、その場で差し替える', () => {
    expect(taxMaterialReminderState({ count: 0, loadFailed: false, shownBefore: true })).toBe('allDone');
  });
  it('読めなかったら 0 件と同じ顔にしない', () => {
    expect(taxMaterialReminderState({ count: null, loadFailed: true, shownBefore: false })).toBe('failed');
    expect(taxMaterialReminderState({ count: 5, loadFailed: true, shownBefore: true })).toBe('failed');
  });
});
