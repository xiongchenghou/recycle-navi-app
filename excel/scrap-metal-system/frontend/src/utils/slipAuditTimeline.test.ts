import { describe, it, expect } from 'vitest';
import { auditActionFace, auditActionLabel, auditOperator, auditTime } from './slipAuditTimeline';
import { PAYMENT_CONFIRM_ACTION_LABEL, PAYMENT_CONFIRM_CANCEL_LABEL } from './slipStatusLabels';

describe('auditActionFace — 内部名を帳簿の言葉へ', () => {
  it('取引の経過が日本語で読める', () => {
    expect(auditActionFace('CREATE').label).toBe('作成');
    // 出どころは正本。字面はここでは固定しない（slipStatusLabels.test.ts が持つ）
    expect(auditActionFace('LEDGER_CONFIRM').label).toBe(PAYMENT_CONFIRM_ACTION_LABEL);
    // ⚠️ 2026-08-14 の改名でここだけ「記帳取消」のまま取り残されていた箇所。
    //    正本を参照する形にして、次の改名で二度と落ちないようにする。
    expect(auditActionFace('CANCEL_LEDGER').label).toBe(PAYMENT_CONFIRM_CANCEL_LABEL);
    expect(auditActionFace('VOID').label).toBe('取消（作廃）');
  });

  it('取消系だけ danger（配色憲法②: 語義色は語義のためだけ）', () => {
    expect(auditActionFace('VOID').tone).toBe('danger');
    expect(auditActionFace('CANCEL_LEDGER').tone).toBe('danger');
    expect(auditActionFace('CANCEL_PRINT').tone).toBe('danger');
    expect(auditActionFace('SIGNATURE_ADDED')).toEqual({ label: '署名追加', tone: 'neutral' });
    expect(auditActionFace('PRINT').tone).toBe('neutral');
    expect(auditActionFace('CREATE').tone).toBe('neutral');
  });

  // V43 で列を広げるまで、この 23 文字は書き込みに失敗して静かに消えていた
  it('VBA_UPDATE_AFTER_LEDGER も訳せる（記帳後に書き換わった＝一番追跡したい事象）', () => {
    const f = auditActionFace('VBA_UPDATE_AFTER_LEDGER');
    expect(f.label).toBe('VBA から更新（記入後）');
    expect(f.tone).toBe('danger');
  });

  it('知らない action は潰さずそのまま出す（新しい動作が画面から消えない）', () => {
    expect(auditActionFace('SOMETHING_NEW').label).toBe('SOMETHING_NEW');
    expect(auditActionFace('SOMETHING_NEW').tone).toBe('neutral');
  });
});

describe('auditOperator — 記録していない経路がある', () => {
  it('印刷などは operator が null で記録される → 空欄ではなく「—」', () => {
    expect(auditOperator(null)).toBe('—');
    expect(auditOperator(undefined)).toBe('—');
    expect(auditOperator('   ')).toBe('—');
  });
  it('あればそのまま', () => {
    expect(auditOperator('四本松 誠')).toBe('四本松 誠');
  });
});

describe('auditTime', () => {
  it('後端の ISO + マイクロ秒を 月/日 時:分 へ', () => {
    expect(auditTime('2026-08-14T13:55:21.032451')).toBe('08/14 13:55');
    expect(auditTime('2026-01-05T09:07:00')).toBe('01/05 09:07');
  });
  it('壊れた値・空でも落ちない', () => {
    expect(auditTime('')).toBe('');
    expect(auditTime(null)).toBe('');
    expect(auditTime('not-a-date')).toBe('');
  });
});

describe('auditActionLabel — 画面（三語）の言葉', () => {
  const t = (k: string) => `[${k}]`;
  it('取引履歴の経過に出ていた内部名を訳す（2026-11-11 実画面: PHOTO_ADD・REASSIGN_CUSTOMER）', () => {
    expect(auditActionLabel('PHOTO_ADD', t)).toBe('[history.audit.photoAdd]');
    expect(auditActionLabel('REASSIGN_CUSTOMER', t)).toBe('[history.audit.reassignCustomer]');
    expect(auditActionLabel('SIGNATURE_ADDED', t)).toBe('[history.audit.signatureAdded]');
  });
  it('知らない action はそのまま出す', () => {
    expect(auditActionLabel('SOMETHING_NEW', t)).toBe('SOMETHING_NEW');
  });
});
