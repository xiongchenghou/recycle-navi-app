/**
 * 便3 後半: iPad が「見せる内容が変わったか」を聞きに行く<b>間合い</b>。
 *
 * <h2>なぜ純関数に出すのか</h2>
 *
 * <p>この画面には描画テストが無い。巡回の間合いを効果の中に直接書くと、
 * 「後端が古くて長ポーリングが効いていないのに、待っているつもりで回り続ける」
 * という形が誰にも見えない（例外もテスト失敗も出ず、<b>画面が遅いだけ</b>）。</p>
 *
 * <h2>2 つの世界を 1 つの関数で扱う</h2>
 *
 * <p>前端と後端は別々に配布されるので、<b>新しい iPad が古い後端に当たる便が必ず在る</b>。
 * 後端が版（`version`）を返さなければ長ポーリングは成立しないので、
 * その便は今までどおり 2 秒の巡回へ落ちる。</p>
 *
 * <p>🔴 <b>黙って落ちない。</b>`why` に理由を残す —— 「速くなったはずなのに速くない」を
 * 追える形にしておかないと、配布の順番を間違えた日に原因が判らなくなる。</p>
 */

/** 長ポーリングが使えない便の巡回間隔（従来の値） */
export const COUNTER_SESSION_POLL_FALLBACK_MS = 2_000;

export interface CounterSessionPollInput {
  /** 直前の応答が名乗ってきた版。後端が古ければ null */
  version: string | null;
  /** 直前の要求が失敗したか（回線断・後端停止） */
  failed: boolean;
}

export interface CounterSessionPollDecision {
  /** 次の要求まで待つミリ秒。0 なら即座に出し直す（後端が握って待ってくれる） */
  delayMs: number;
  /** 調査用。画面には出さない */
  why: 'long-poll' | 'no-version' | 'failed';
}

/**
 * 次の要求までどれだけ待つか。
 *
 * <p>🔴 <b>失敗したら必ず待つ。</b>この判定を外すと、後端が落ちている間ずっと
 * `delayMs: 0` が返り、<b>倒れた後端へ全速力で叩き続ける</b>。
 * 変異（この 1 行を消す）で赤くなることを確かめてある。</p>
 *
 * <p>⚠️ ただし <b>2 つの判定の順序は結果を変えない</b> —— どちらが先でも
 * 返る `delayMs` は同じ 2 秒で、違うのは調査用の `why` だけ。
 * 順序を入れ替える変異では赤くならないので、順序の守衛は<b>置いていない</b>
 * （置いても飾りになる）。</p>
 */
export function decideCounterSessionPoll(
  input: CounterSessionPollInput,
): CounterSessionPollDecision {
  if (input.failed) return { delayMs: COUNTER_SESSION_POLL_FALLBACK_MS, why: 'failed' };
  if (input.version == null || input.version === '') {
    return { delayMs: COUNTER_SESSION_POLL_FALLBACK_MS, why: 'no-version' };
  }
  return { delayMs: 0, why: 'long-poll' };
}
