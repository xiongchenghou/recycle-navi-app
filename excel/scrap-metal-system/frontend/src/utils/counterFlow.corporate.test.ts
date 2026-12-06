import { describe, it, expect } from 'vitest';
import {
  CORPORATE_PROFILE_PAGES,
  PROFILE_PAGES,
  counterContactGate,
  counterProgress,
  isAcceptableBirthDate,
  nextProfilePage,
  previousProfilePage,
  profilePages,
} from './counterFlow';

/**
 * 便5 法人分岐（大王裁定 2026-09-18）。
 *
 * 🔴 ここで守るのは「法人だけ 1 枚多い」という<b>枚数</b>と、
 *    「会社の名称・所在地・電話は必須／担当者は名前だけ必須」という<b>止め方</b>。
 *    どちらも画面（JSX）に書くと誰も守れない（並行窓口の作法 ⑦）。
 */
describe('便5 法人の頁の並び', () => {
  it('個人・法人とも2枚（証明書 → 本人資料）', () => {
    expect(profilePages('INDIVIDUAL', false)).toEqual(PROFILE_PAGES);
    expect(profilePages('CORPORATE', false)).toEqual(CORPORATE_PROFILE_PAGES);
    expect(profilePages('CORPORATE', false)).toEqual(['scan', 'confirm']);
  });

  it('法人の担当者も証明書を読む —— 1 枚目は個人と同じ scan', () => {
    expect(profilePages('CORPORATE', false)[0]).toBe('scan');
  });

  it('法人は「ご確認」の次に「ご担当者」へ進み、そこから戻れる', () => {
    expect(nextProfilePage('confirm', 'CORPORATE', false)).toBeNull();
    expect(previousProfilePage('contact', 'CORPORATE', false)).toBe('scan');
    // 最後の頁 = PROFILE を終える合図
    expect(nextProfilePage('contact', 'CORPORATE', false)).toBeNull();
  });

  it('個人のときは「ご確認」が最後（担当者の頁を通らない）', () => {
    expect(nextProfilePage('confirm', 'INDIVIDUAL', false)).toBeNull();
    // ⚠️ 既定値は置かない（渡し忘れをコンパイルエラーにするため）
  });

  it('進度は個人・法人とも4枚。署名と明細が常に最後の 2 枚（この順・2026-09-20）', () => {
    expect(counterProgress('PROFILE', 'scan', 'INDIVIDUAL', false)).toEqual({ current: 1, total: 4 });
    expect(counterProgress('PROFILE', 'confirm', 'INDIVIDUAL', false)).toEqual({ current: 2, total: 4 });
    expect(counterProgress('SIGNATURE', 'confirm', 'INDIVIDUAL', false)).toEqual({ current: 3, total: 4 });
    expect(counterProgress('DETAILS', 'confirm', 'INDIVIDUAL', false)).toEqual({ current: 4, total: 4 });

    expect(counterProgress('PROFILE', 'contact', 'CORPORATE', false)).toEqual({ current: 2, total: 4 });
    expect(counterProgress('SIGNATURE', 'contact', 'CORPORATE', false)).toEqual({ current: 3, total: 4 });
    expect(counterProgress('DETAILS', 'contact', 'CORPORATE', false)).toEqual({ current: 4, total: 4 });
  });
});

describe('便5 ご担当者の頁の門', () => {
  it('お名前だけ必須。フリガナと生年月日は空でも進める（裁定 Q6）', () => {
    expect(counterContactGate({ contactName: '田中 一郎' }).canGo).toBe(true);
    expect(counterContactGate({ contactName: '田中 一郎', furigana: '', birthDate: '' }).canGo).toBe(true);
  });

  it('お名前が空なら止まる', () => {
    const g = counterContactGate({ contactName: ' ' });
    expect(g.canGo).toBe(false);
    expect(g.blocking).toBe('contactName');
    expect(g.messageKey).toBe('counterTablet.contact.name.required');
  });

  it('生年月日が入っていて形が壊れていれば止まる', () => {
    const today = new Date('2026-09-18T00:00:00Z');
    const g = counterContactGate({ contactName: '田中 一郎', birthDate: '1990-13-01', today });
    expect(g.canGo).toBe(false);
    expect(g.blocking).toBe('contactBirthDate');
  });
});

describe('便5 生年月日の受け取り方', () => {
  const today = new Date('2026-09-18T00:00:00Z');

  it('空は「聞いていない」＝受け取る（任意項目）', () => {
    expect(isAcceptableBirthDate('', today)).toBe(true);
    expect(isAcceptableBirthDate(null, today)).toBe(true);
    expect(isAcceptableBirthDate(undefined, today)).toBe(true);
  });

  it('普通の日付は受け取る', () => {
    expect(isAcceptableBirthDate('1972-03-08', today)).toBe(true);
    expect(isAcceptableBirthDate('2026-09-18', today)).toBe(true);   // 今日は可
  });

  it('存在しない日は弾く（Date の繰り上げに騙されない）', () => {
    expect(isAcceptableBirthDate('2026-02-31', today)).toBe(false);
    expect(isAcceptableBirthDate('1990-13-01', today)).toBe(false);
  });

  it('未来日と、人としてあり得ない古さは弾く', () => {
    expect(isAcceptableBirthDate('2026-09-19', today)).toBe(false);
    expect(isAcceptableBirthDate('1800-01-01', today)).toBe(false);
  });

  it('形の違う入力は弾く', () => {
    expect(isAcceptableBirthDate('1990/03/08', today)).toBe(false);
    expect(isAcceptableBirthDate('平成2年3月8日', today)).toBe(false);
  });
});
