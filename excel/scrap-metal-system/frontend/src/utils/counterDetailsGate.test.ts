import { describe, expect, it } from 'vitest';
import { readCounterGate, verbalConfirmationProblem } from './counterDetailsGate';

describe('readCounterGate（門に止められた応答を見分ける・大王 2026-09-27）', () => {
  it('門の code なら伝票・金額・理由を読む', () => {
    expect(readCounterGate({ code: 'COUNTER_DETAILS_UNCONFIRMED', slipId: 7, message: 'm', confirmedTotal: 20000, slipTotal: 25000 }))
      .toEqual({ slipId: 7, message: 'm', confirmedTotal: 20000, slipTotal: 25000 });
  });

  it('金額が分からない（続き伝票）ときは null のまま', () => {
    expect(readCounterGate({ code: 'COUNTER_DETAILS_UNCONFIRMED', slipId: 7, message: 'm' }))
      .toEqual({ slipId: 7, message: 'm', confirmedTotal: null, slipTotal: null });
  });

  it('ほかの 409・伝票の無い応答・壊れた応答は門ではない', () => {
    expect(readCounterGate({ code: 'COUNTER_IDENTITY_MISMATCH', slipId: 7 })).toBeNull();
    expect(readCounterGate({ code: 'COUNTER_DETAILS_UNCONFIRMED' })).toBeNull();
    expect(readCounterGate(null)).toBeNull();
    expect(readCounterGate('x')).toBeNull();
  });
});

describe('verbalConfirmationProblem（口頭確認の理由・備考）', () => {
  it('理由は必須', () => {
    expect(verbalConfirmationProblem(null, '')).toBe('reasonRequired');
  });
  it('「その他」は備考が必須（空白だけも不可）', () => {
    expect(verbalConfirmationProblem('OTHER', '   ')).toBe('noteRequired');
    expect(verbalConfirmationProblem('OTHER', '電話で了承')).toBeNull();
  });
  it('ほかの理由は備考なしで良い・備考は 200 字まで', () => {
    expect(verbalConfirmationProblem('CUSTOMER_LEFT', '')).toBeNull();
    expect(verbalConfirmationProblem('IPAD_UNAVAILABLE', 'あ'.repeat(201))).toBe('noteTooLong');
  });
});
