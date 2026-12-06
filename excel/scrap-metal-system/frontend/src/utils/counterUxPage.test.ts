import { describe, expect, it } from 'vitest';
import { counterUxPage, counterProfileUxPage, counterUxControl, counterUxSessionId, counterScanRetryControl, counterPhoneOpenControl } from './counterUxPage';
import { uxControlName } from './counterUxVocabulary';
import type { CounterPageCueInput, CounterProfileCueInput } from './counterPageCue';

const base: CounterPageCueInput = {
  face: 'serving', sale: false, saleSigning: false, saleItemsReady: false, quick: false, step: 'PROFILE',
  profilePage: 'scan', idFace: '', scanPhase: 'IDLE' as CounterPageCueInput['scanPhase'],
  camera: 'READY' as CounterPageCueInput['camera'], noIdSent: false, takeBackApplies: false,
};
const prof: CounterProfileCueInput = {
  notMeAsk: false, rescanAsk: false, editing: null, phonePadOpen: false,
  corporate: false, name: '', canGo: true, fromIdDoc: true, scannedHere: true, confirmReady: true,
};

describe('counterUxPage（受付頁の統計の頁名）', () => {
  it('声を出さない頁にも名前を付ける（待機・取消・オフライン・未登録・置くのを待つ）', () => {
    expect(counterUxPage({ ...base, face: 'idle' })).toBe('idle');
    expect(counterUxPage({ ...base, face: 'cancelled' })).toBe('cancelled');
    expect(counterUxPage({ ...base, face: 'offline' })).toBe('offline');
    expect(counterUxPage({ ...base, face: 'unregistered' })).toBe('unregistered');
    expect(counterUxPage(base)).toBe('p03');
    expect(counterUxPage({ ...base, scanPhase: 'WAITING_STAFF' as CounterPageCueInput['scanPhase'] })).toBe('p03_staff');
  });
  it('声の頁と同じ番号（p04 読取中・p16 署名・p17 明細・p18 完了）', () => {
    expect(counterUxPage({ ...base, scanPhase: 'READING' as CounterPageCueInput['scanPhase'] })).toBe('p04');
    expect(counterUxPage({ ...base, face: 'done' })).toBe('p18');
    // 取り忘れの合図の便は声が黙るが、頁はやはり p16 / p17
    expect(counterUxPage({ ...base, step: 'SIGNATURE', takeBackApplies: true })).toBe('p16');
    expect(counterUxPage({ ...base, step: 'DETAILS', takeBackApplies: true })).toBe('p17');
  });
  it('確認頁（confirm / contact）は内側が持つので null', () => {
    expect(counterUxPage({ ...base, profilePage: 'confirm' })).toBeNull();
    expect(counterUxPage({ ...base, profilePage: 'contact' })).toBeNull();
  });
  it('販売: 明細待ち s0・明細 s1・署名 s2', () => {
    expect(counterUxPage({ ...base, sale: true })).toBe('s0');
    expect(counterUxPage({ ...base, sale: true, saleItemsReady: true })).toBe('s1');
    expect(counterUxPage({ ...base, sale: true, saleItemsReady: true, saleSigning: true })).toBe('s2');
  });
  it('そのほかの段は step_ を付けた小文字', () => {
    expect(counterUxPage({ ...base, step: 'IDENTITY' })).toBe('step_identity');
  });
});

describe('counterProfileUxPage（確認頁の内側）', () => {
  it('声の頁があればそれ（p10 未完・p11_phone 電話・p14 私ではない）', () => {
    expect(counterProfileUxPage({ ...prof, canGo: false })).toBe('p10');
    expect(counterProfileUxPage({ ...prof, phonePadOpen: true })).toBe('p11_phone');
    expect(counterProfileUxPage({ ...prof, notMeAsk: true })).toBe('p14');
  });
  it('欠けた欄ごとの声（p10_phone 等）・直し終えた p10_done は p10／p09 に束ねる', () => {
    expect(counterProfileUxPage({ ...prof, canGo: false, fix: ['phone'] })).toBe('p10');
    expect(counterProfileUxPage({ ...prof, canGo: false, fix: ['name'], nameMismatch: true })).toBe('p10');
    expect(counterProfileUxPage({ ...prof, hadMissing: true })).toBe('p09');
  });
  it('声の無い姿も名前を付ける（使い回しの客の確認 p09）', () => {
    expect(counterProfileUxPage({ ...prof, scannedHere: false })).toBe('p09');
  });
});

describe('counterUxControl（押された釦の data-testid → 事象）', () => {
  it('戻る・店員を呼ぶ・ふつうの釦を分ける。接頭の counter- は外す', () => {
    expect(counterUxControl('counter-profile-ok', false)).toEqual({ type: 'TAP', control: 'profile-ok' });
    expect(counterUxControl('counter-sign-back', false)).toEqual({ type: 'BACK', control: 'sign-back' });
    expect(counterUxControl('counter-scan-no-id', false)).toEqual({ type: 'CALL_STAFF', control: 'scan-no-id' });
    expect(counterUxControl('counter-sale-ask-staff', false)).toEqual({ type: 'CALL_STAFF', control: 'sale-ask-staff' });
    // 取り忘れの合図は「戻る」ではない
    expect(counterUxControl('counter-take-back-overlay', false)).toEqual({ type: 'TAP', control: 'take-back-overlay' });
  });
  it('押せない（灰色の）主釦を押した＝校验に止められた', () => {
    expect(counterUxControl('counter-profile-ok', true)).toEqual({ type: 'VALIDATION_BLOCK', control: 'profile-ok' });
  });
  it('受付の釦でない・機械の語でない testid は数えない', () => {
    expect(counterUxControl(null, false)).toBeNull();
    expect(counterUxControl('slip-save', false)).toBeNull();
    expect(counterUxControl('counter-row-12345678', false)).toBeNull();
  });
  it('🔴 語彙に無い名前は形が正しくても数えない。鍵盤の 1 字・番号つきの釦は束ねる（#930 審査）', () => {
    expect(counterUxControl('counter-yamada-taro', false)).toBeNull();
    expect(counterUxControl('counter-090-1234', false)).toBeNull();
    expect(counterUxControl('counter-phone-key-7', false)).toEqual({ type: 'TAP', control: 'phone-key' });
    expect(counterUxControl('counter-age-key-3', false)).toEqual({ type: 'TAP', control: 'age-key' });
    expect(counterUxControl('counter-contact-pick-1024', false)).toEqual({ type: 'TAP', control: 'contact-pick' });
    expect(counterUxControl('counter-recovery-7f3a9c2e-1b', false)).toEqual({ type: 'TAP', control: 'recovery' });
    // 語彙に在る固定の名前は束ねない
    expect(counterUxControl('counter-phone-key-back', false)).toEqual({ type: 'BACK', control: 'phone-key-back' });
  });
});

describe('会社名の面（大王 2026-10-18）', () => {
  it('面が出ている間は段より先に p15_company／待ちは p15_company_wait', () => {
    const i = { face: 'serving', sale: false, saleSigning: false, quick: true, step: 'SIGNATURE', profilePage: 'scan', idFace: 'SCAN', scanPhase: 'IDLE', camera: 'READY', noIdSent: false, takeBackApplies: false } as unknown as Parameters<typeof counterUxPage>[0];
    expect(counterUxPage({ ...i, companyFace: 'confirm' })).toBe('p15_company');
    expect(counterUxPage({ ...i, companyFace: 'again' })).toBe('p15_company');
    expect(counterUxPage({ ...i, companyFace: 'waiting' })).toBe('p15_company_wait');
    expect(counterUxPage({ ...i, companyFace: null })).toBe('p16');
  });
});

describe('counterUxSessionId（完了画面は手放した受付の ID で数える）', () => {
  it('完了画面: いまの受付が無くても、手放した受付の ID を付ける（無いと「完了した受付」が 0 件になる）', () => {
    expect(counterUxSessionId('done', null, 'S1')).toBe('S1');
    expect(counterUxSessionId('done', undefined, 'S1')).toBe('S1');
  });
  it('受付中はいまの受付を使い、完了画面以外へ手放した受付を持ち越さない', () => {
    expect(counterUxSessionId('serving', 'S2', 'S1')).toBe('S2');
    expect(counterUxSessionId('idle', null, 'S1')).toBeNull();
    expect(counterUxSessionId('cancelled', null, 'S1')).toBeNull();
  });
});

describe('第①便 読めなかった回数・電話の鍵盤（OCR 改版 2026-11-11）', () => {
  it('読めなかった回数は 1・2・3 以上の 3 つに束ねる', () => {
    expect(counterScanRetryControl(0)).toBeNull();
    expect(counterScanRetryControl(-1)).toBeNull();
    expect(counterScanRetryControl(Number.NaN)).toBeNull();
    expect(counterScanRetryControl(1)).toBe('scan-retry-first');
    expect(counterScanRetryControl(2)).toBe('scan-retry-second');
    expect(counterScanRetryControl(3)).toBe('scan-retry-third');
    expect(counterScanRetryControl(9)).toBe('scan-retry-third');
  });
  it('束ねた名前は全部、送ってよい語彙に載っている', () => {
    for (const n of [1, 2, 3]) expect(uxControlName(counterScanRetryControl(n)!)).toBe(counterScanRetryControl(n));
    expect(uxControlName(counterPhoneOpenControl('090'))).toBe('phone-open-prefilled');
    expect(uxControlName(counterPhoneOpenControl(''))).toBe('phone-open-empty');
  });
  it('電話は番号の有無だけ（空白だけは空と数える）', () => {
    expect(counterPhoneOpenControl('09000000000')).toBe('phone-open-prefilled');
    expect(counterPhoneOpenControl('  ')).toBe('phone-open-empty');
    expect(counterPhoneOpenControl(null)).toBe('phone-open-empty');
    expect(counterPhoneOpenControl(undefined)).toBe('phone-open-empty');
  });
});
