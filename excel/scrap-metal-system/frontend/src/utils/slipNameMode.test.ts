import { describe, expect, it } from 'vitest';
import { registrationEnteredText, showsTradeName, slipNameChoice, slipNameForTab, slipNameModeFromSaved, slipNamePayload } from './slipNameMode';

const sole = { customerId: 7, storedKind: 'SOLE_PROPRIETOR', tradeName: ' 山田商店 ', registration: 'T9234567890123' };

describe('slipNameChoice（個人事業主の名義・D 草稿 v2）', () => {
  it('既定は屋号＋番号（屋号は前後の空白を落とす）', () => {
    expect(slipNameChoice(sole)).toEqual({ switchVisible: true, mode: 'TRADE', printedTradeName: '山田商店', invoiceNumberSuppressed: null });
  });

  it('個人名義は屋号なし・番号を刷らない', () => {
    expect(slipNameChoice({ ...sole, mode: 'PERSONAL', modeFor: 7 }))
      .toEqual({ switchVisible: true, mode: 'PERSONAL', printedTradeName: null, invoiceNumberSuppressed: 'PERSONAL' });
  });

  it('別の客で選んだ名義は効かない（客を選び直したら屋号へ戻る）', () => {
    expect(slipNameChoice({ ...sole, mode: 'PERSONAL', modeFor: 8 }).mode).toBe('TRADE');
  });

  it('区分が明示の個人事業主でなければ開関を出さず何も送らない（推定は使わない）', () => {
    for (const storedKind of [null, 'INDIVIDUAL', 'CORPORATE']) {
      expect(slipNameChoice({ ...sole, storedKind, mode: 'PERSONAL', modeFor: 7 }))
        .toEqual({ switchVisible: false, mode: 'TRADE', printedTradeName: null, invoiceNumberSuppressed: null });
    }
  });

  it('屋号も番号も無い個人事業主・客未決は開関なし', () => {
    expect(slipNameChoice({ ...sole, tradeName: ' ', registration: '' }).switchVisible).toBe(false);
    expect(slipNameChoice({ ...sole, customerId: null }).switchVisible).toBe(false);
  });

  it('番号だけで屋号の無い個人事業主: 開関は出る・宛名は本人の名前のまま', () => {
    expect(slipNameChoice({ ...sole, tradeName: null })).toMatchObject({ switchVisible: true, printedTradeName: null, invoiceNumberSuppressed: null });
  });

  it('客が番号違いと言った伝票は屋号のまま番号だけ刷らない印を保つ・個人名義にしたら PERSONAL', () => {
    expect(slipNameChoice({ ...sole, loadedSuppressed: 'CUSTOMER_DENIED' }))
      .toMatchObject({ printedTradeName: '山田商店', invoiceNumberSuppressed: 'CUSTOMER_DENIED' });
    expect(slipNameChoice({ ...sole, loadedSuppressed: 'CUSTOMER_DENIED', mode: 'PERSONAL', modeFor: 7 }).invoiceNumberSuppressed).toBe('PERSONAL');
  });

  it('保存済みの個人名義は開き直しても個人', () => {
    expect(slipNameModeFromSaved({ customerId: 7, invoiceNumberSuppressed: 'PERSONAL' })).toEqual({ slipNameMode: 'PERSONAL', slipNameModeFor: 7 });
    expect(slipNameModeFromSaved({ customerId: 7, invoiceNumberSuppressed: 'CUSTOMER_DENIED' })).toEqual({});
  });
});

describe('档案の屋号欄と登録の記録', () => {
  it('屋号の欄は明示の個人事業主だけ', () => {
    expect(showsTradeName('SOLE_PROPRIETOR')).toBe(true);
    expect(showsTradeName('INDIVIDUAL')).toBe(false);
    expect(showsTradeName(null)).toBe(false);
  });
  it('登録の記録は月日 時分＋登録者（居なければ時刻だけ）', () => {
    expect(registrationEnteredText('2026-10-30T14:05:33', ' 田中 ')).toEqual({ key: 'customerDetail.registrationEntered', vars: { at: '10/30 14:05', by: '田中' } });
    expect(registrationEnteredText('2026-10-30T14:05:33', null)).toEqual({ key: 'customerDetail.registrationEnteredNoBy', vars: { at: '10/30 14:05' } });
  });
  it('販売の伝票は名義を切り替えない', () => {
    expect(slipNameForTab({ customerId: 7, customerSlipNameFor: 7, customerStoredKind: 'SOLE_PROPRIETOR', customerTradeName: '山田商店', slipType: 'SALE' }))
      .toMatchObject({ switchVisible: false, printedTradeName: null });
    expect(slipNameForTab({ customerId: 7, customerSlipNameFor: 7, customerStoredKind: 'SOLE_PROPRIETOR', customerTradeName: '山田商店', slipType: 'PURCHASE' }))
      .toMatchObject({ switchVisible: true, printedTradeName: '山田商店' });
  });
  it('🔴 屋号・区分は取ってきた客にだけ効く（A を選んだ後に B へ替えた・B の取得が未着／失敗でも A の屋号を刷らない・Codex #1257 P2）', () => {
    const stale = { customerId: 8, customerSlipNameFor: 7, customerStoredKind: 'SOLE_PROPRIETOR', customerTradeName: '山田商店', slipType: 'PURCHASE' };
    expect(slipNameForTab(stale)).toEqual({ switchVisible: false, mode: 'TRADE', printedTradeName: null, invoiceNumberSuppressed: null });
    expect(slipNamePayload({ ...stale, customerSlipNameFor: undefined })).toEqual({ printedTradeName: null, invoiceNumberSuppressed: null });
  });
});
