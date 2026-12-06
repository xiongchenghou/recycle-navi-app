// ========== 非同期リクエストのエポックガード（共通） ==========
// 特定の画面に属さない汎用ユーティリティ。
// 税理士報告(F2)・現場ボード・顧客統合ウィザード(F4) が共用する。

/**
 * 非同期レスポンスの陳腐化（staleness）を検出するエポックガード。
 * - 対象の切替（月・顧客・選択など）の節目で next() を呼びエポックを進める
 * - 各非同期ハンドラーは await 前に current() をキャプチャし、
 *   レスポンス到着時に isCurrent(captured) が false なら結果を破棄する（状態を書き込まない）
 * 画面側では useRef に保持して使用。純オブジェクトのため単体テスト可能。
 */
export interface EpochGuard {
  /** 現在のエポック値（await 前にキャプチャする） */
  current(): number;
  /** エポックを進め、新しいエポック値を返す */
  next(): number;
  /** キャプチャしたエポックがまだ最新か（false ならレスポンスを破棄） */
  isCurrent(captured: number): boolean;
}

export function createEpochGuard(): EpochGuard {
  let epoch = 0;
  return {
    current: () => epoch,
    next: () => ++epoch,
    isCurrent: (captured: number) => captured === epoch,
  };
}
