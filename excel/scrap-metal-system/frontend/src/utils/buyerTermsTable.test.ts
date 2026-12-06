import { describe, expect, it } from 'vitest';
import { draftOf, filterTermsRows, isDirty, isSendable, isUnset, readDraft } from './buyerTermsTable';

const unset = { closingDay: null, paymentDay: null };
const set = { closingDay: 20, paymentDay: 10 };

describe('buyerTermsTable', () => {
  it('前の値をそのまま欄へ出し、同じなら unchanged', () => {
    expect(draftOf(set)).toEqual({ closing: '20', payment: '10' });
    expect(draftOf(unset)).toEqual({ closing: '', payment: '' });
    expect(readDraft(set, draftOf(set)).state).toBe('unchanged');
    expect(readDraft(unset, draftOf(unset)).state).toBe('unchanged');
  });

  it('DB に片方だけ入った買主は、触るまで unchanged（開いた瞬間から打ちかけに数えない）', () => {
    const half = { closingDay: 31, paymentDay: null };
    expect(readDraft(half, draftOf(half)).state).toBe('unchanged');
    expect(isDirty(readDraft(half, draftOf(half)).state)).toBe(false);
    expect(readDraft(half, { closing: '31', payment: '25' }).state).toBe('ready');
    expect(readDraft(half, { closing: '', payment: '' }).state).toBe('clear');
  });

  it('両方入れたら ready（全角・前後の空白も読む）', () => {
    expect(readDraft(unset, { closing: '３１', payment: ' 25 ' })).toEqual({ state: 'ready', closingDay: 31, paymentDay: 25 });
    expect(readDraft(set, { closing: '20', payment: '15' })).toEqual({ state: 'ready', closingDay: 20, paymentDay: 15 });
  });

  it('片方だけは needBoth、範囲外・小数・字は invalidRange', () => {
    expect(readDraft(unset, { closing: '20', payment: '' }).state).toBe('needBoth');
    expect(readDraft(set, { closing: '', payment: '10' }).state).toBe('needBoth');
    for (const bad of ['0', '32', '1.5', 'a', '-1', '100']) {
      expect(readDraft(unset, { closing: bad, payment: '10' }).state).toBe('invalidRange');
    }
  });

  it('条件のある買主を両方空にしたら clear、もともと空なら unchanged', () => {
    expect(readDraft(set, { closing: '', payment: '' })).toEqual({ state: 'clear', closingDay: null, paymentDay: null });
    expect(readDraft(unset, { closing: ' ', payment: '' }).state).toBe('unchanged');
  });

  it('送れるのは ready と clear だけ・打ちかけは unchanged 以外全部', () => {
    expect(['ready', 'clear'].every(s => isSendable(s as never))).toBe(true);
    expect(['unchanged', 'needBoth', 'invalidRange'].some(s => isSendable(s as never))).toBe(false);
    expect(isDirty('needBoth')).toBe(true);
    expect(isDirty('unchanged')).toBe(false);
  });

  it('未設定だけに絞る（並びは変えない）', () => {
    const rows = [{ id: 1, ...set }, { id: 2, ...unset }, { id: 3, closingDay: 20, paymentDay: null }, { id: 4, ...unset }];
    expect(filterTermsRows(rows, 'unset').map(r => r.id)).toEqual([2, 3, 4]);
    expect(filterTermsRows(rows, 'all').map(r => r.id)).toEqual([1, 2, 3, 4]);
    expect(isUnset(set)).toBe(false);
  });
});
