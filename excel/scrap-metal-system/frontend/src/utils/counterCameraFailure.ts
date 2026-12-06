/**
 * OCR のカメラが札（p07）へ倒れた原因の語（大王 2026-11-06）。
 *
 * <p>札の文面は原因が何でも同じで、記録にも原因が無かったため、新しい端末で何十回出ても
 * 「許可なのか・機械なのか・縦向きなのか」を後から切り分けられなかった。
 * 使用統計へ残すのはこの語だけ（客の資料も例外の本文も持たない）。後端は {@code CounterUxVocabulary} の同じ語で受ける。</p>
 *
 * <ul>
 *   <li>{@code camera-no-api}: getUserMedia が無い（HTTPS でない・アプリ内ブラウザ）</li>
 *   <li>{@code camera-denied}: 許可を断られた</li>
 *   <li>{@code camera-busy}: 他に掴まれている（開き直しても駄目だった）</li>
 *   <li>{@code camera-no-scanner}: スキャナが見つからない（内蔵だけ・1 台も無い）</li>
 *   <li>{@code camera-unplugged}: 使っている最中に抜かれた</li>
 *   <li>{@code camera-portrait}: 流が縦向き</li>
 *   <li>{@code camera-open-failed}: それ以外で開けなかった</li>
 *   <li>{@code camera-no-picture}: 流はあるが絵が来ない</li>
 *   <li>{@code camera-open-timeout}: 開く要求が返ってこない</li>
 * </ul>
 */
export type CameraFailure =
  | 'camera-no-api'
  | 'camera-denied'
  | 'camera-busy'
  | 'camera-no-scanner'
  | 'camera-unplugged'
  | 'camera-portrait'
  | 'camera-open-failed'
  | 'camera-no-picture'
  | 'camera-open-timeout';

/** getUserMedia の失敗（例外の名前）を原因の語へ。本文は読まない */
export function cameraFailureOfError(name: string | undefined): CameraFailure {
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'camera-denied';
    case 'NotReadableError':
      return 'camera-busy';
    case 'NotFoundError':
      return 'camera-no-scanner';
    default:
      return 'camera-open-failed';
  }
}
