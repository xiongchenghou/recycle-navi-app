// 定数だけの別ファイルにしてある: `vi.mock('./client', () => ({ default: … }))` で client を差し替えたテストでも
// 各 api がこの値を読めるように（client.ts に置くと mock に無い export になって呼んだ途端に落ちる）。

/**
 * 待ちの上限（大王 2026-11-13・5.3 方案）。
 *
 * <p>axios の既定は 0＝無期限。網が半分切れた日に応答が来ないと、押した釦が灰色のまま
 * 戻らず catch/finally にも辿り着かない。既定 30 秒で切って、各画面に既にある出口
 * （toast・やり直し）を出させる。本番 14 日で非長ポーリングの ≥30 秒は 161 万件中 13 件。</p>
 *
 * <p>🔴 長ポーリング（後端が 25 秒抱える）は各 api で 35 秒を自分で渡す（apiTimeout.test.ts の守衛）。
 * 個別に timeout を渡した要求はそちらが勝つ。自動の再送はしない（開単は冪等キーがあっても二重の危険を負わない）。</p>
 */
export const DEFAULT_API_TIMEOUT_MS = 30_000;
/** 書き出し・PDF 生成・一括・報表・現金の集計読み。nginx の proxy_read_timeout（既定 60 秒）に揃える */
export const LONG_API_TIMEOUT_MS = 60_000;
/** 写真・xlsx などの上送。回線が細い日に 30 秒で切らない */
export const UPLOAD_API_TIMEOUT_MS = 120_000;
