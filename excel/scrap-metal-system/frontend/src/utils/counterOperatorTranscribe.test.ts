import { describe, expect, it } from 'vitest';
import {
  checkOperatorTranscribe,
  EMPTY_OPERATOR_TRANSCRIBE_FORM,
  readOperatorInputState,
  type OperatorTranscribeForm,
} from './counterOperatorTranscribe';
import { parseCounterDisplay } from './counterTablet';

const ok: OperatorTranscribeForm = { name: '合成 次郎', address: '合成県合成市1-2-3', phone: '09000000001', age: '41', registrationKind: 'INDIVIDUAL' };

describe('代理入力の検証（後端と同じ範囲）', () => {
  it('すべて埋まれば body を返す。電話はハイフン入りに揃え、全角数字は半角へ', () => {
    const full = (v: string) => v.replace(/[0-9]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
    const r = checkOperatorTranscribe({ ...ok, phone: full('09000000001'), age: full('41') });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.body).toEqual({ name: '合成 次郎', address: '合成県合成市1-2-3', phone: '090-0000-0001', age: '41', registrationKind: 'INDIVIDUAL' });
  });

  it.each([
    ['name', { name: '  ' }],
    ['name', { name: 'あ'.repeat(101) }],
    ['address', { address: '' }],
    ['address', { address: 'あ'.repeat(301) }],
    ['phone', { phone: '' }],
    ['phone', { phone: '12345678' }],
    ['phone', { phone: '1'.repeat(16) }],
    ['age', { age: '' }],
    ['age', { age: '0' }],
    ['age', { age: '121' }],
    ['age', { age: '四十一' }],
  ])('%s が範囲外なら断る（%j）', (field, patch) => {
    const r = checkOperatorTranscribe({ ...ok, ...patch });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors)).toEqual([field]);
  });

  it('個人事業主は通り、前後の余白は落とす', () => {
    const r = checkOperatorTranscribe({ ...ok, name: '  合成 次郎  ', registrationKind: 'SOLE_PROPRIETOR' });
    expect(r.ok && r.body.name).toBe('合成 次郎');
    expect(r.ok && r.body.registrationKind).toBe('SOLE_PROPRIETOR');
  });

  it('空の初期値は通らない（4 欄ぜんぶ指摘される）', () => {
    const r = checkOperatorTranscribe(EMPTY_OPERATOR_TRANSCRIBE_FORM);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(['address', 'age', 'name', 'phone']);
  });
});

describe('受付から「代理入力」の状態を読む', () => {
  const base = { mode: 'PURCHASE' as const, displayJson: '{"idExitRoute":"OPERATOR_INPUT"}' };

  it('道が OPERATOR_INPUT の受付だけ active。まだ渡していなければ transcribed=false', () => {
    expect(readOperatorInputState(base)).toEqual({ active: true, transcribed: false });
    expect(readOperatorInputState({ ...base, displayJson: '{"idExitRoute":"CUSTOMER_INPUT"}' }).active).toBe(false);
    expect(readOperatorInputState({ ...base, displayJson: '{}' }).active).toBe(false);
    expect(readOperatorInputState(null).active).toBe(false);
    expect(readOperatorInputState({ ...base, displayJson: 'not json' }).active).toBe(false);
  });

  it('🔴 販売・証明書あり・署名後・収下後は閉じる（署名後は置き換えられない）', () => {
    expect(readOperatorInputState({ ...base, mode: 'SALE' }).active).toBe(false);
    expect(readOperatorInputState({ ...base, intakeId: 7 }).active).toBe(false);
    expect(readOperatorInputState({ ...base, signedAt: '2026-10-07T10:00:00' }).active).toBe(false);
    expect(readOperatorInputState({ ...base, collectedAt: '2026-10-07T10:00:00' }).active).toBe(false);
  });

  it('server の印が在れば transcribed。渡した値を初期値として返す', () => {
    const state = readOperatorInputState({
      ...base,
      displayJson: '{"idExitRoute":"OPERATOR_INPUT","operatorTranscription":{"version":"v1","operatorName":"合成担当者","at":"2026-10-07T10:00:00"}}',
      submittedJson: '{"declared":{"name":"合成 次郎","address":"合成県","phone":"090-0000-0001","age":"41","registrationKind":"SOLE_PROPRIETOR"}}',
    });
    expect(state).toMatchObject({ active: true, transcribed: true, operatorName: '合成担当者' });
    expect(state.form).toEqual({ name: '合成 次郎', address: '合成県', phone: '090-0000-0001', age: '41', registrationKind: 'SOLE_PROPRIETOR' });
  });

  it('🔴 PC の受付行は display を持たない —— 後端が明示する idExitRoute / operatorTranscription だけで読める（2026-10-10 実ブラウザで入口が出なかった）', () => {
    const pcRow = { mode: 'PURCHASE' as const };
    expect(readOperatorInputState({ ...pcRow, idExitRoute: 'OPERATOR_INPUT' })).toEqual({ active: true, transcribed: false });
    expect(readOperatorInputState({ ...pcRow, idExitRoute: 'CUSTOMER_INPUT' }).active).toBe(false);
    expect(readOperatorInputState(pcRow).active).toBe(false);
    const state = readOperatorInputState({
      ...pcRow,
      idExitRoute: 'OPERATOR_INPUT',
      operatorTranscription: { version: 'v1', operatorName: '合成担当者', at: '2026-10-07T10:00:00' },
      submittedJson: '{"declared":{"name":"合成 次郎","address":"合成県","phone":"090-0000-0001","age":"41","registrationKind":"INDIVIDUAL"}}',
    });
    expect(state).toMatchObject({ active: true, transcribed: true, operatorName: '合成担当者', at: '2026-10-07T10:00:00' });
    expect(state.form?.name).toBe('合成 次郎');
    // 署名後は明示の道があっても閉じる
    expect(readOperatorInputState({ ...pcRow, idExitRoute: 'OPERATOR_INPUT', signedAt: '2026-10-07T10:00:00' }).active).toBe(false);
  });
});

describe('iPad は転記済みの受付を「確認の顔」で出す', () => {
  const parse = (display: object) => parseCounterDisplay(JSON.stringify(display));

  it('転記の版が在れば道は CUSTOMER_INPUT 扱い（待ち顔にしない）・版を持つ', () => {
    const d = parse({ idExitRoute: 'OPERATOR_INPUT', operatorTranscription: { version: 'v1' } });
    expect(d.idExitRoute).toBe('CUSTOMER_INPUT');
    expect(d.operatorTranscriptionVersion).toBe('v1');
  });

  it('転記がまだなら今までどおり待ち顔（OPERATOR_INPUT）', () => {
    const d = parse({ idExitRoute: 'OPERATOR_INPUT' });
    expect(d.idExitRoute).toBe('OPERATOR_INPUT');
    expect(d.operatorTranscriptionVersion).toBeUndefined();
  });

  it('形が化けた印は転記なしへ倒す', () => {
    for (const bad of [null, 'v1', 5, {}, { version: '' }, { version: 3 }]) {
      const d = parse({ idExitRoute: 'OPERATOR_INPUT', operatorTranscription: bad });
      expect(d.idExitRoute).toBe('OPERATOR_INPUT');
      expect(d.operatorTranscriptionVersion).toBeUndefined();
    }
  });

  it('客が自分で入力する道（CUSTOMER_INPUT）には影響しない', () => {
    expect(parse({ idExitRoute: 'CUSTOMER_INPUT' }).idExitRoute).toBe('CUSTOMER_INPUT');
  });
});
