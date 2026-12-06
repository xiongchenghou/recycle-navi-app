import type { RegistrationFace } from './invoiceRegistration';

/**
 * 結果の語彙。<b>画面と CSV と ひかえ（DB の verdict 列）が同じ 1 つの集合を使う</b>。
 *
 * - registered     登録あり（T 番号を見せてよい唯一の状態）
 * - notRegistered  法人はあるが登録されていない（正しい答えであって失敗ではない）
 * - expired / disposed  以前は登録されていた
 * - unknown        照会できなかった（通信・上流の都合。「無い」とは言わない）
 * - ambiguous      同名が複数あって、まだ選んでいない（一括）
 * - notFound       法人番号システムに無い（個人事業主の可能性 / 表記ゆれ）
 * - unchecked      まだ調べていない（ひかえ に入れただけ）
 */
export type Verdict =
  | 'registered'
  | 'notRegistered'
  | 'expired'
  | 'disposed'
  | 'unknown'
  | 'ambiguous'
  | 'notFound'
  | 'unchecked';

export function verdictOf(face: RegistrationFace): Verdict {
  switch (face.registered) {
    case 'yes':
      return 'registered';
    case 'no':
      return 'notRegistered';
    case 'expired':
      return 'expired';
    case 'disposed':
      return 'disposed';
    default:
      return 'unknown';
  }
}

/**
 * 🔴 T 番号を画面・CSV に出してよいか。法人番号 API の registrationNumber は「T＋法人番号」の
 * <b>推定</b>で、登録済みの意味ではない。確認できた 1 状態でだけ true。
 */
export function showsRegistrationNumber(verdict: Verdict): boolean {
  return verdict === 'registered';
}

/** 色の系統。accent と別系統の 4 色（緑 / 灰 / 琥珀 / 中立）。赤は本物の故障にしか使わない */
export function verdictTone(verdict: Verdict): 'ok' | 'none' | 'warn' | 'neutral' {
  switch (verdict) {
    case 'registered':
      return 'ok';
    case 'notRegistered':
      return 'none';
    case 'expired':
    case 'disposed':
    case 'notFound':
      return 'warn';
    default:
      return 'neutral';
  }
}
