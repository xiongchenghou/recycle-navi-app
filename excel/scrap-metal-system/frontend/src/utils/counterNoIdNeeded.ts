/**
 * 受付 iPad の確認頁の上の 1 本「今回は証明書は不要です」（大王 2026-11-27 問答卡・D 稿 SH3rsGDV3irvbcfnsK31Sj）。
 *
 * <p>判断はここの純関数だけが持つ（JSX に書かない・並行窓口の作法⑦）。PC の浮き字も同じ問いをここへ聞く。</p>
 *
 * <ul>
 *   <li><b>reused</b> = PC が前回の写しを採用した老客（裁定 23）で、今回この台に何も置いていない。
 *       緑の帯「今回は証明書は不要です」＋声 p10_noid（熟客も言う）＋PC の浮き字。</li>
 *   <li><b>declaration</b> = 証明書なしの申告の道（PC の「身分証が出せない→手入力」・客の「証明書がない」・前回の手入力）。
 *       拿不出来才走的道なので「不要」とは言わない —— 琥珀の帯「今回は証明書なしで進めます」だけ（声は p10_check のまま・PC は出さない）。</li>
 *   <li>null = 今回証明書を読んだ客など。帯の場所は空けたまま（個人の確認頁・裁定 111）。</li>
 * </ul>
 *
 * <p>販売・法人の簡易受付・司機の直接署名は確認頁を通らないので対象外（大王 11-27「本次不做」）。</p>
 */
export type CounterNoIdNeeded = 'reused' | 'declaration' | null;

export interface CounterNoIdNeededInput {
  /** 受付の種類（`display.mode`） */
  mode: string | undefined;
  /** 法人の簡易受付 */
  quick: boolean;
  /** 今回の受付に証件の中身が在る（読んだ物・採用した前回の写しのどちらでも） */
  hasIdDoc: boolean;
  /** 今回この台で証件を読んだ（`counterScannedIdThisVisit`＝取り忘れの合図と同じ判定） */
  scannedHere: boolean;
  /** PC が前回の写しを採用したときの預かり番号（`storedFrontIntakeIdOf`） */
  storedFrontIntakeId: number | null | undefined;
  /** 申告の道で確認頁に来ている（ProfileFace の `declaration`） */
  declaration: boolean;
}

export function counterNoIdNeeded(i: CounterNoIdNeededInput): CounterNoIdNeeded {
  if (i.mode === 'SALE' || i.quick) return null;
  // 前回の写しの採用が先: 採用した写しは idDoc として在るので、申告の道ではない
  if (i.hasIdDoc && i.storedFrontIntakeId != null && !i.scannedHere) return 'reused';
  if (!i.hasIdDoc && i.declaration) return 'declaration';
  return null;
}

/** PC の浮き字（「OCR へ渡す」の後・約 4 秒）を出す時間 */
export const COUNTER_NO_ID_PC_TOAST_MS = 4000;
