/**
 * OCR 平板「証明書がない」を PC へ届ける（T3b ③）。
 *
 * <h2>🔴 なぜ送り直すか（本番 10-17・1.0 只読実測）</h2>
 * <p>14 日で受付 1254 件に対し届いたのは 1 回、`id-exit-request` の 409 が 22 回。平板は失敗を
 * `catch { return }` で黙って捨てていたので、<b>客も PC も何も起きていないと思った</b>。
 * 409 の根（読めなかった預かりを「証件あり」と数えた）は後端で直したが、網・瞬断で落ちる便は残る。
 * だから数回だけ間をあけて送り直し、それでもだめなら<b>客に直接声を掛けてもらう</b>（黙らない）。</p>
 *
 * <p>⚠️ 道（客が書く・代わりに打つ…）は選ばない —— 送るのは「知らせ」だけ（裁定 09-18）。
 * 後端は何度受けても最初の時刻を残すので、送り直しで PC の知らせが跳ねることはない。</p>
 */

/** 送り直しの前に待つ時間（1 回目の後に 3 回）。合計 7 秒 —— 客が「反応が無い」と感じる前に答えを出す */
export const NO_ID_RETRY_DELAYS_MS = [1_000, 2_000, 4_000] as const;

/**
 * 1 回の送信の待ち上限。🔴 平板の通路（`counterAgent.ts`）は長ポーリングに合わせて 35 秒待つ ——
 * それを貰うと網が<b>黙って</b>止まったとき 4 回で最悪 2 分半「呼んでいます」のまま（Codex 審査 #883）。
 * 知らせは小さな POST 1 本なので数秒で十分。
 */
export const NO_ID_ATTEMPT_TIMEOUT_MS = 4_000;

/** 全体の締切。これを越える送り直しはせず、客に「直接お声がけください」を出す */
export const NO_ID_TOTAL_DEADLINE_MS = 15_000;

/** 画面に出す状態。`SENDING`＝呼んでいる／`SENT`＝伝えた／`FAILED`＝届かなかった（直接お声がけを頼む） */
export type NoIdNoticeState = 'SENDING' | 'SENT' | 'FAILED';

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * 届くまで送る。
 *
 * @param send 1 回送る。渡された待ち上限（{@link NO_ID_ATTEMPT_TIMEOUT_MS}）で切ること
 * @param alive 待ちの後に見る。偽なら（受付が替わった・頁を離れた）送り直さずに `ABANDONED`
 * @param now 締切（{@link NO_ID_TOTAL_DEADLINE_MS}）を測る時計
 */
export async function sendNoIdNotice(
  send: (timeoutMs: number) => Promise<void>,
  opts: { sleep?: (ms: number) => Promise<void>; alive?: () => boolean; now?: () => number } = {},
): Promise<'SENT' | 'FAILED' | 'ABANDONED'> {
  const sleep = opts.sleep ?? defaultSleep;
  const alive = opts.alive ?? (() => true);
  const now = opts.now ?? Date.now;
  const start = now();
  for (let attempt = 0; ; attempt++) {
    try {
      await send(NO_ID_ATTEMPT_TIMEOUT_MS);
      return 'SENT';
    } catch {
      if (attempt >= NO_ID_RETRY_DELAYS_MS.length) return 'FAILED';
      // 待って送り直しても締切までに答えが出ないなら、今ここで客に言う
      if (now() - start + NO_ID_RETRY_DELAYS_MS[attempt]! >= NO_ID_TOTAL_DEADLINE_MS) return 'FAILED';
    }
    await sleep(NO_ID_RETRY_DELAYS_MS[attempt]!);
    if (!alive()) return 'ABANDONED';
  }
}

/**
 * 平板の読み取り頁で、「証明書がない」の状態から何を出すか（判断を JSX に埋めない・この頁は描画テストが薄い）。
 * - `sent`   … 伝えた（「お伝えしました」＋「少々お待ちください」を常に出す）
 * - `status` … 呼んでいる／届かなかった の 1 行（届かなかったら赤で「直接お声がけください」）
 * - `disabled` … 呼んでいる間だけ釦を押せなくする（連打で何本も送らない）
 */
export function noIdNoticeView(state: NoIdNoticeState | null | undefined): {
  sent: boolean;
  status: null | { key: 'counterTablet.scan.noIdSending' | 'counterTablet.scan.noIdFailed'; failed: boolean };
  disabled: boolean;
} {
  if (state === 'SENT') return { sent: true, status: null, disabled: false };
  if (state === 'SENDING') return { sent: false, status: { key: 'counterTablet.scan.noIdSending', failed: false }, disabled: true };
  if (state === 'FAILED') return { sent: false, status: { key: 'counterTablet.scan.noIdFailed', failed: true }, disabled: false };
  return { sent: false, status: null, disabled: false };
}
