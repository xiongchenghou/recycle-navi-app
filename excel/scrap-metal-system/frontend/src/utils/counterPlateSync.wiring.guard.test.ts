import { describe, it, expect } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import counterTabletPageSrc from '../pages/CounterTabletPage.tsx?raw';
import counterFacesSrc from '../components/counter/CounterFaces.tsx?raw';
import counterTabletSrc from './counterTablet.ts?raw';

/**
 * 🔴 <b>車牌の両側入力（大王 2026-09-27 09:3x「两边录入」）の繋ぎ目を字面で釘付けにする。</b>
 *
 * <p>判断は `counterPlateSync.ts` の純関数が持つが、それを呼ぶ所が 1 つ落ちても
 * 例外もテストの赤も出ず、<b>片側から入れた値が相手に届かないだけ</b>になる。
 * PC の送り（打った枠だけ）・PC の取り込み・iPad の送り・iPad の取り込み・面板の開閉の知らせ・
 * iPad の白名単が車牌の正本を落とさないこと、を全部見る。</p>
 */
function codeOnly(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const count = (src: string, needle: string) => codeOnly(src).split(needle).length - 1;

describe('車牌の両側入力の繋ぎ目', () => {
  it('読めている（母数）', () => {
    expect(slipFormSrc.length).toBeGreaterThan(100_000);
    expect(counterTabletPageSrc.length).toBeGreaterThan(20_000);
    expect(counterFacesSrc.length).toBeGreaterThan(20_000);
  });

  it('PC: 操作員が今変えた枠だけを送り、客が書いた枠を取り込む', () => {
    expect(count(slipFormSrc, 'plateToSend(last.values, now)')).toBe(1);
    // The only additional field is PC ownership for a completed P0 receipt, not another vehicle value.
    expect(count(slipFormSrc, "counterLatestSessionRef.current?.status === 'COMPLETED' && transactionProfileContext(counterLatestSessionRef.current)")).toBe(1);
    expect(count(slipFormSrc, 'putCounterPlate(id, {...fields,...(historyCarKey ? {historyCar:historyCarKey} : {}),...(completedProfile ? {pcTabKey:tabId} : {})})')).toBe(1);
    // 届かなかった枠は控えを戻す（A の査読 #374）
    expect(count(slipFormSrc, 'plateSendFailed(cur.values, last.values, keys)')).toBe(1);
    expect(count(slipFormSrc, "plateToAdopt(canon, local, 'OPERATOR', busy)")).toBe(1);
    // 車牌詳細が開いている間は取り込まない
    expect(count(slipFormSrc, 'plateDetailOpenRef.current = plateDetailOpen')).toBe(1);
  });

  it('iPad: 🔴 客はナンバーを送らない（係員だけが PC で入れる・大王 2026-10-18）。係員が書いた枠は取り込んで印を付ける。個人・会社の両方の頁に繋ぐ', () => {
    expect(count(counterTabletPageSrc, 'saveCounterPlate(')).toBe(0);
    expect(count(counterTabletPageSrc, 'onChangePlate=')).toBe(0);
    expect(count(counterTabletPageSrc, "plateChangedByOther(prev, canon, 'CUSTOMER')")).toBe(1);
    // 個人・法人は ProfileFace を共有し、partyKind で表示欄だけを切り替える。
    expect(count(counterTabletPageSrc, 'plateFresh={plateFresh}')).toBe(1);
    expect(count(counterTabletPageSrc, "companySummary={partyKind === 'CORPORATE' ? shownCompany : undefined}")).toBe(1);
  });

  it('係員の枠には一言を添える', () => {
    expect(count(counterFacesSrc, 'fresh={plateFresh}')).toBe(1);
    expect(count(counterFacesSrc, "note={plateFresh.length > 0 ? t('counterTablet.plate.syncedByStaff') : null}")).toBe(1);
  });

  it('iPad の白名単が車牌の正本（plateSync）を落とさない', () => {
    expect(count(counterTabletSrc, 'plate: plateFromDisplaySync(obj)')).toBe(1);
  });
});
