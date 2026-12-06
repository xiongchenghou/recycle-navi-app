import { describe, expect, it } from 'vitest';
import { firstVisitAfterScan, profilePageAfterScan } from './counterFlow';
import tabletSource from '../pages/CounterTabletPage.tsx?raw';

/**
 * 証件を読み終えた直後に入る頁（T の走査・0 の指示 2026-09-26）。
 * COUNTER-CURRENT-STATE「初回の個人：scan → kind → confirm」なのに、2026-09-19（#206）から読み終えた画面が
 * 'confirm' へ直に飛び、登録形式（個人／法人／個人事業主）の頁は「戻る」でしか見られなかった。
 */
describe('読み終えた直後の頁', () => {
  it('🔴 初回の個人 → 上部切替付きご確認', () => {
    expect(profilePageAfterScan('INDIVIDUAL', true)).toBe('confirm');
  });
  it('🔴 初回の法人 → 上部切替付きご確認', () => {
    expect(profilePageAfterScan('CORPORATE', true)).toBe('confirm');
  });
  it('常連 → 同じご確認画面', () => {
    expect(profilePageAfterScan('INDIVIDUAL', false)).toBe('confirm');
    expect(profilePageAfterScan('CORPORATE', false)).toBe('confirm');
  });
});

describe('読み終えた時点で初回か', () => {
  it('🔴 PC が顧客を決めずに送り、証明書でも一人に当たらなければ初回', () => {
    expect(firstVisitAfterScan(false, null)).toBe(true);
  });
  it('🔴 PC が決めていなくても、証明書で一人に当たれば常連（登録形式を訊かない）', () => {
    expect(firstVisitAfterScan(false, { plateNo: '8888' })).toBe(false);
  });
  it('PC が顧客を決めて送ってきたら常連', () => {
    expect(firstVisitAfterScan(true, null)).toBe(false);
    expect(firstVisitAfterScan(undefined, null)).toBe(false);   // 既定は常連あつかい（害が小さいほう）
  });
});

describe('接線: 読み終えた 2 つの経路（見本の証明書・本物の読み取り）は「読み終えた直後の頁」を通る', () => {
  it('母数: 頁の源が読めている', () => {
    expect(tabletSource.length).toBeGreaterThan(10_000);
  });
  it('🔴 handleRead の中では enterConfirmFace を直に呼ばない', () => {
    const start = tabletSource.indexOf('const handleRead = useCallback(');
    const end = tabletSource.indexOf('}, [session, reading, capture', start);
    const body = tabletSource.slice(start, end);
    expect(body.length).toBeGreaterThan(500);
    expect(body).not.toContain('enterConfirmFace()');
    // 読めた 2 経路（見本・本物）とも ✓ を見せる口（showReadOkThenEnter）を通り、その中で 1 回だけ enterAfterScan へ（大王 10-17 草稿 v2）
    expect((body.match(/showReadOkThenEnter\(/g) ?? []).length).toBe(2);
    expect((body.match(/enterAfterScan\(/g) ?? []).length).toBe(1);
  });
});

describe('接線: 再読込などで後端から読み取りを拾い直したときも「読み終えた直後の頁」へ', () => {
  it('🔴 scan から confirm へ直に移さない（初回なら登録形式）', () => {
    expect(tabletSource).not.toContain("prev === 'scan' ? 'confirm' : prev");
    expect(tabletSource).toContain("if (profilePageRef.current === 'scan') confirmFaceEntryRef.current();");
  });
});
