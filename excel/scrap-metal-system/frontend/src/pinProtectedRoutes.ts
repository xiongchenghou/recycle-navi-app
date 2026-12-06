/**
 * PIN で守る画面の判定（V51 で「会社の方針」から読むようになった）。
 *
 * ⚠️ ここは**データと純関数**。判定を JSX に直書きしない — この画面群は描画テストが薄く、
 * element={} の中に条件を埋めると誰も守れなくなる（CLAUDE.md の既知の落とし穴）。
 *
 * role とは別問題を解いている：role =「誰が見てよいか」／PIN =「いま本人がそこに居るか」。
 */

/**
 * 方針が読めないときに使う既定。
 * ⚠️ 後端 `PinPolicyService.DEFAULT_PROTECTED_PATHS` と<b>常に一致</b>させる
 * （V51 の初期行はそのときの起点であって、以後追加された ADMIN 限定画面ぶんは
 * 両者だけを揃えればよい — V51 の INSERT 自体は凍結済みで書き換えない）。
 * 通信が失敗したら「守らない」ではなく「既定で守る」へ倒すためのもので、
 * 空配列にしてはいけない（それは fail-open になる）。
 * ⚠️ この既定を直しても、本番で稼働中の方針行（DB）は自動更新されない —
 * 反映させるには「PIN策略設置」画面から保存するか、別途移行を書く。
 */
export const DEFAULT_PIN_PROTECTED_PATHS = [
  '/cash', '/ledger', '/petty-cash', '/payables', '/receivables',
  '/dashboard', '/reports', '/tax-reports', '/sales-records', '/purchase-matrix', '/customers',
] as const;

/**
 * 🔴 <b>方針からは絶対に外せない画面。</b>
 *
 * PIN 方針の設定画面（＝どの画面を守るかを決める場所）を外せるようにすると、
 * 「この端末に座った誰か」がそこへ入って<b>保護を全部切れる</b>。
 * それでは関所を置いた意味が無いので、DB の清单とは別にここへ焼いてある。
 *
 * ⚠️ <b>`/settings/pin`（自分の PIN を変える画面）は入れてはいけない。</b>
 * 入れると「PIN を忘れた人は PIN 画面に入れず、入れないから PIN を直せない」
 * という自己ロックになる（パスワードでの自力復旧の入口がそこにあるため）。
 * だから方針の設定は別ルート `/settings/pin-policy` に分けてある。
 */
export const ALWAYS_PIN_PROTECTED = ['/settings/pin-policy'] as const;

/** 既定の秒数・日数。後端の PinPolicyService と同じ値 */
export const DEFAULT_IDLE_LOCK_SECONDS = 180;
export const DEFAULT_PIN_MAX_AGE_DAYS = 10;

/**
 * 完全一致、または配下（'/cash' が '/cashflow' を巻き込まないよう境界を見る）。
 *
 * ⚠️ React Router v6 は既定で `caseSensitive=false`（大小文字を区別しない）かつ
 * パーセントエンコードを復号してからマッチする（`App.tsx` のどのルートも
 * `caseSensitive` を指定していない）。ここが生の文字列比較のままだと、
 * `/CASH` や `/%63ash`（%63=小文字c）が実際には保護画面をそのまま描画するのに、
 * この関数だけ false を返す — 関所が「守っているつもり」で素通りする。
 * 大文字化はモバイルキーボードの URL 手打ちで先頭文字が勝手に大文字化される
 * ことでも起こり得るので、事故というより日常的に起きる。
 *
 * @param paths 会社の方針（`/auth/pin-policy`）。省略時は既定で守る＝fail-closed
 */
export function isPinProtected(
  pathname: string,
  paths: readonly string[] = DEFAULT_PIN_PROTECTED_PATHS,
): boolean {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // 壊れたエスケープシーケンス（例: 単独の '%'）はそのまま生の文字列で判定する
  }
  const candidates = [pathname.toLowerCase(), decoded.toLowerCase()];
  // ALWAYS は方針に何が入っていても足す
  const effective = [...ALWAYS_PIN_PROTECTED, ...paths];
  return effective.some(raw => {
    const p = raw.toLowerCase();
    return candidates.some(c => c === p || c.startsWith(p + '/'));
  });
}
